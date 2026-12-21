import { describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeInlineNode } from "@chalklee/format";
import { expandPdfImportBlocks } from "../../main/conversion/pdfReply";
import { importAppearance } from "../conversion/importDocument";
import { prepareWordImport } from "../conversion/prepareWord";
import { conciseInline } from "../conversion/inlineText";
import { updateAgentBlocks } from "../agent/documentEditing";
import { parseLatexDocument } from "../latex/document";
import { questionContentKey } from "../questionBank/contentEdit";
import { createChalkLeeDocx } from "./docxExport";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { chalkLeeMarkMeanings, chalkLeeMarksWithoutFont } from "./textMarks";

const WAVY = { type: "underline", attrs: { style: "wavy" } } as const, DOTS = { type: "textStyle", attrs: { emphasis: "dot" } } as const;
const reader = vi.fn(async (data: Uint8Array) => ({ data, mediaType: "image/png", width: 100, height: 50 }));
const text = (value: string, ...marks: unknown[]) => ({ type: "text", text: value, ...(marks.length ? { marks } : {}) }) as ChalkLeeInlineNode;
const inline = (value: string) => conciseInline(value, { text: (words, marks) => words ? [{ type: "text", text: words, ...(marks.length ? { marks } : {}) }] : [] } as Parameters<typeof conciseInline>[1]);
const runs = (value: unknown): any[] => !value || typeof value !== "object" ? [] : Array.isArray(value) ? value.flatMap(runs)
  : (value as any).type === "text" ? [value] : Object.values(value).flatMap(runs);
const marksOf = (value: unknown, words: string) => runs(value).find(run => run.text === words)?.marks;

describe("波浪线 and 着重号", () => {
  it("come back from a Word file the document was exported to", async () => {
    const document = createEmptyChalkLeeDocument("语文练习");
    document.content.content.push({ type: "paragraph", attrs: { id: "p" }, content: [
      text("解释加点的"), text("词语", DOTS), text("，翻译画线的"), text("句子", WAVY), text("，不是"), text("这句", { type: "underline" }), text("。")
    ] });
    const bytes = await createChalkLeeDocx(await readChalkLeeArchive(await createChalkLeeArchive(document, [])), {}, reader);
    const read = await prepareWordImport({ sourcePath: "/w/练习.docx", sourceHash: "source", page: importAppearance().page, units: [], warnings: [] },
      bytes.slice().buffer as ArrayBuffer, new AbortController().signal, async () => ({ dataUrl: "", widthPt: 1, heightPt: 1 }));
    expect(marksOf(read.units, "词语")).toEqual([expect.objectContaining({ type: "textStyle", attrs: expect.objectContaining({ emphasis: "dot" }) })]);
    expect(marksOf(read.units, "句子")).toContainEqual(WAVY);
    expect(marksOf(read.units, "这句")).toContainEqual({ type: "underline" });
  });

  it("are read from a LaTeX original without a warning", () => {
    const model = parseLatexDocument({ main: new TextEncoder().encode(String.raw`\documentclass{ctexart}\begin{document}解释\CJKunderdot{加点}的词，翻译\uwave{画线}的句子。\end{document}`), files: {} }, new AbortController().signal);
    const [block] = model.sections[0].blocks;
    const styles = block.kind === "paragraph" ? block.inlines.flatMap(item => item.kind === "text" ? [[item.text, Boolean(item.style.emphasis), Boolean(item.style.underline && item.style.wavy)]] : []) : [];
    expect(styles).toContainEqual(["加点", true, false]);
    expect(styles).toContainEqual(["画线", false, true]);
    expect(model.warnings.join("")).not.toContain("加点");
  });

  it("are written as tags by a model and over words already coloured", () => {
    expect(inline("<wave>画线</wave>和<dot><b>加点</b></dot>")).toEqual([text("画线", WAVY), text("和"), text("加点", DOTS, { type: "bold" })]);
    const [paragraph]: any = expandPdfImportBlocks([{ type: "paragraph", text: "解释<dot>绝</dot>字" }], []);
    expect(marksOf(paragraph, "绝")).toEqual([DOTS]);

    const document = createEmptyChalkLeeDocument("语文练习");
    document.content.content.push({ type: "paragraph", attrs: { id: "p" }, content: [text("会当凌绝顶", { type: "textStyle", attrs: { color: "#C00000" } })] });
    const edited = updateAgentBlocks(document, [{ id: "p", find: "绝", replace: "<dot>绝</dot>" }]);
    expect(marksOf(edited.document.content, "绝")).toEqual([{ type: "textStyle", attrs: { color: "#C00000", emphasis: "dot" } }]);
  });

  it("make a fill-in line that keeps its answer, written by a model in the text or over words already there", () => {
    const [paragraph]: any = expandPdfImportBlocks([{ type: "paragraph", text: "输入值的集合叫<blank>定义域</blank>。" }], []);
    const line = paragraph.content.find((node: any) => node.type === "blank");
    expect(line.attrs).toMatchObject({ answer: "定义域", widthPt: 60 });
    const document = createEmptyChalkLeeDocument("讲义");
    document.content.content.push({ type: "paragraph", attrs: { id: "p" }, content: [text("分式的分母不能为零")] });
    const edited: any = updateAgentBlocks(document, [{ id: "p", find: "分母不能为零", replace: "<blank>分母不能为零</blank>" }]).document;
    const made = edited.content.content.at(-1).content.find((node: any) => node.type === "blank");
    expect(made.attrs.answer).toBe("分母不能为零");
  });

  it("are part of what a question says, unlike its font and colours", () => {
    const question = (...marks: unknown[]) => ({ type: "question", attrs: { id: "q", number: { mode: "auto" } }, content: [
      { type: "questionStem", attrs: { id: "s" }, content: [{ type: "paragraph", attrs: { id: "p" }, content: [text("会当凌绝顶", ...marks)] }] }] }) as never;
    const key = (...marks: unknown[]) => questionContentKey(question(...marks), new Map() as never);
    expect(new Set([key(), key({ type: "underline" }), key(WAVY), key(DOTS)]).size).toBe(4);
    expect(key({ type: "textStyle", attrs: { color: "#C00000" } })).toBe(key());
    expect(chalkLeeMarkMeanings([{ type: "underline" }, { type: "bold" }])).toEqual(["bold", "underline"]);
    expect(chalkLeeMarksWithoutFont([{ type: "textStyle", attrs: { color: "#C00000", emphasis: "dot" } }, { type: "textStyle", attrs: { color: "#C00000" } }])).toEqual([DOTS]);
  });
});
