import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";

vi.mock("electron", () => ({ nativeImage: { createFromDataURL: vi.fn() } }));
vi.mock("../settings/ai", () => ({ getAiCredentials: vi.fn(async () => { throw new Error("converting by rules asks no model"); }) }));

const { importAppearance, importText } = await import("../../shared/conversion/importDocument");
const { compileMarkerRules, defaultMarkerRules } = await import("../../shared/conversion/markerRules");
const { prepareWordImport } = await import("../../shared/conversion/prepareWord");
const { createEmptyChalkLeeDocument } = await import("../../shared/document/newDocument");
const { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS } = await import("../../shared/document/layouts");
const { createChalkLeeDocx } = await import("../../shared/document/docxExport");
const { importDocumentByRules } = await import("./ruleImport");

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=";
let id = 0;
const paragraph = (text: string) => ({ type: "paragraph" as const, attrs: { id: `p${++id}` }, content: [{ type: "text" as const, text }] });
const region = (type: string, content: unknown[], attrs: object = {}) => ({ type, attrs: { id: `r${++id}`, ...attrs }, content });
const choices = (values: string[]) => region("optionGroup", values.map((value, index) => ({ type: "option", attrs: { id: `o${++id}`, label: "ABCD"[index] }, content: [paragraph(value)] })));
const question = (parts: unknown[], attrs: object = {}) => ({ type: "question", attrs: { id: `q${++id}`, number: { mode: "auto" }, ...attrs }, content: parts });
const picture = (pair?: string) => ({ type: "image", attrs: { id: `i${++id}`, assetId: "picture", widthPt: 90, ...(pair ? { imagePairId: pair } : {}) } });

let root = "";
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ""; });

/** What a question read back holds, in words: its stem, choices, answer and analysis, and whether ChalkLee AI wrote them. */
function summary(node: any): unknown {
  const part = (type: string) => node.content.filter((each: any) => each.type === type);
  const words = (nodes: any[]) => nodes.flatMap((each: any) => each.content ?? []).map(importText).join("").replace(/\s+/g, "");
  return {
    stem: words([...part("questionStem"), ...part("questionMaterial")]),
    choices: part("optionGroup").flatMap((group: any) => group.content.map((option: any) => words([option]))),
    answer: words(part("questionAnswer")), analysis: words(part("questionAnalysis")),
    ai: [...part("questionAnswer"), ...part("questionAnalysis")].filter((each: any) => each.attrs.origin === "ai").length,
    ...(node.attrs.note ? { note: node.attrs.note } : {}),
    ...(node.type === "questionGroup" ? { questions: part("subQuestionList").flatMap((list: any) => list.content.map(summary)) } : {})
  };
}

/** The document exported to Word and converted back by rules. */
async function readBack(document: ChalkLeeDocument): Promise<ChalkLeeDocument> {
  root ||= await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-word-round-trip-")));
  const archive = await readChalkLeeArchive(await createChalkLeeArchive(document, [{ id: "picture", path: "assets/picture.png", mediaType: "image/png", data: new Uint8Array(Buffer.from(png, "base64")) }]));
  const bytes = await createChalkLeeDocx(archive, {}, async data => ({ data, mediaType: "image/png", width: 120, height: 90 }));
  const sourcePath = path.join(root, "期中练习.docx");
  await writeFile(sourcePath, bytes);
  const signal = new AbortController().signal;
  const input = await prepareWordImport({ sourcePath, sourceHash: createHash("sha256").update(bytes).digest("hex"), page: importAppearance().page, units: [], warnings: [],
    splitRules: compileMarkerRules(defaultMarkerRules()) }, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, signal,
    async (_asset, width, height) => ({ dataUrl: `data:image/png;base64,${png}`, widthPt: width ?? 90, heightPt: height ?? 68 }));
  const result = await importDocumentByRules(root, input, signal, () => {});
  return (await readChalkLeeArchive(new Uint8Array(await readFile(result.file.path)))).document;
}

describe("a paper exported to Word", () => {
  it("is read back by rules question by question, with ChalkLee AI's answers and the teacher's notes", async () => {
    const document: ChalkLeeDocument = createEmptyChalkLeeDocument("期中练习");
    document.content.content.push(...[
      { type: "heading", attrs: { id: "section", level: 2 }, content: [{ type: "text", text: "一、选择题" }] },
      question([region("questionStem", [paragraph("下列说法正确的是（）")]), choices(["函数值随自变量的增大而减小", "图象经过第二、四象限", "比例系数是二", "图象不经过原点"]),
        region("questionAnswer", [paragraph("C")], { origin: "ai" }), region("questionAnalysis", [paragraph("代入点的坐标求出比例系数。")], { origin: "ai" })], { note: "三班错得多" }),
      question([region("questionStem", [paragraph("下列图形中，是轴对称图形的是（）"), picture("pair")]), choices(["甲", "乙", "丙", "丁"]), region("questionAnswer", [paragraph("A")])]),
      question([region("questionStem", [paragraph("下列图形中，是中心对称图形的是（）"), picture("pair")]), choices(["甲", "乙", "丙", "丁"]), region("questionAnswer", [paragraph("B")])]),
      { type: "questionGroup", attrs: { id: "group", number: { mode: "auto" } }, content: [
        region("questionMaterial", [paragraph("阅读下面的材料，回答问题。")]),
        region("subQuestionList", [
          question([region("questionStem", [paragraph("材料的主旨是什么？")]), region("questionAnswer", [paragraph("热爱劳动")])]),
          question([region("questionStem", [paragraph("作者的态度是什么？")]), region("questionAnswer", [paragraph("赞同")], { origin: "ai" })])
        ])
      ] }] as ChalkLeeDocument["content"]["content"]);
    // A template's white words on a dark tag are a look: they must not come back as words nobody can see.
    document.appearance = applyChalkLeeLayout(document, CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "斜标")!).appearance;
    const back = await readBack(document);
    expect(JSON.stringify(back.content)).not.toMatch(/"color":"(?:#fff(?:fff)?|white)"/i);
    expect(JSON.stringify(back.content)).toContain("一、选择题");
    const questions = (back.content.content as any[]).filter(block => block.type === "question" || block.type === "questionGroup").map(summary);
    expect(questions).toEqual([
      { stem: "下列说法正确的是（）", choices: ["函数值随自变量的增大而减小", "图象经过第二、四象限", "比例系数是二", "图象不经过原点"], answer: "C", analysis: "代入点的坐标求出比例系数。", ai: 2, note: "三班错得多" },
      { stem: "下列图形中，是轴对称图形的是（）", choices: ["甲", "乙", "丙", "丁"], answer: "A", analysis: "", ai: 0 },
      // The pictures printed side by side after the second question's choices, with their captions, stay with it.
      { stem: "下列图形中，是中心对称图形的是（）第2题图第3题图", choices: ["甲", "乙", "丙", "丁"], answer: "B", analysis: "", ai: 0 },
      { stem: "阅读下面的材料，回答问题。", choices: [], answer: "", analysis: "", ai: 0, questions: [
        { stem: "材料的主旨是什么？", choices: [], answer: "热爱劳动", analysis: "", ai: 0 },
        { stem: "作者的态度是什么？", choices: [], answer: "赞同", analysis: "", ai: 1 }
      ] }
    ]);
  });

  it("is read back the same wherever the bracket to answer in is printed", async () => {
    for (const place of ["right", "beforeNumber"] as const) {
      const document = createEmptyChalkLeeDocument(`单元卷 ${place}`);
      document.appearance.answerBracket = place;
      document.content.content.push(...[
        question([region("questionStem", [paragraph("下列说法正确的是（　　）")]), choices(["甲", "乙", "丙", "丁"])]),
        question([region("questionStem", [paragraph("下列图形中，是轴对称图形的是（　　）。")]), choices(["甲", "乙", "丙", "丁"])])
      ] as ChalkLeeDocument["content"]["content"]);
      const questions = ((await readBack(document)).content.content as any[]).filter(block => block.type === "question").map(summary) as any[];
      expect(questions.map(each => [each.stem.replace(/[（）。]/g, ""), each.choices.length, each.answer]), place).toEqual([["下列说法正确的是", 4, ""], ["下列图形中，是轴对称图形的是", 4, ""]]);
    }
  });
});
