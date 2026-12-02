import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";
import { partlyConverted } from "../../shared/conversion/parts";
import type { ImportFollowUp, ImportRecord } from "../../shared/conversion/types";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
vi.mock("electron", () => ({ nativeImage: {} }));
vi.mock("../settings/ai", () => ({ getAiCredentials: vi.fn() }));
import { reconcileImportAnswers, type ImportAnswerEntry } from "./answers";
import { partialOriginal, recordConvertedPart } from "./partMerge";
import { applyConversion, partTargetPage } from "./proofread";

const HASH = "a".repeat(64), PAGES = 40;
let serial = 0;
const fresh = () => `node_${++serial}`;
const line = (page: number, key: string, value: string): any => ({ type: "paragraph", attrs: { id: `page_${page}_${key}` }, content: [{ type: "text", text: value }] });
const title = (page: number, key: string, value: string): any => ({ ...line(page, key, value), type: "heading", attrs: { id: `page_${page}_${key}`, level: 2 } });
const picture = (page: number, assetId: string): any => ({ type: "image", attrs: { id: `page_${page}_${assetId}_node`, assetId, widthPt: 100, heightPt: 50, alt: "" } });
const question = (label: string, ...stem: any[]): any => ({ type: "question", attrs: { id: fresh(), kind: "free-response", number: { mode: "fixed", label } }, content: [{ type: "questionStem", attrs: { id: fresh() }, content: stem }] });
const answer = (label: string, ...content: any[]): any => ({ ...question(label), answerOnly: true, content: [{ type: "questionAnswer", attrs: { id: fresh() }, content }] });

describe("writing parts into the teacher's document", () => {
  let root: string, file: string;
  beforeEach(async () => { root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-parts-"))); file = path.join(root, "书.chalklee"); });
  afterEach(() => rm(root, { recursive: true, force: true }));

  /** What a run over these pages hands over, with its answers matched or waiting. */
  async function run(blocks: any[], range: { from: number; to: number; context?: number[] }, pictures: Record<string, number[]> = {}, followUp?: ImportFollowUp) {
    const part = { context: [], ...range }, entries: ImportAnswerEntry[] = [];
    const document: ChalkLeeDocument = { ...createEmptyChalkLeeDocument("书"), id: `document_00000000-0000-4000-8000-${String(++serial).padStart(12, "0")}` };
    const anchors: any[] = [];
    const visit = (node: any) => {
      if (node.attrs?.id?.startsWith("page_")) anchors.push({ nodeId: node.attrs.id, sourceId: "original", locator: { kind: "pdf", page: Number(node.attrs.id.split("_")[1]) } });
      node.content?.forEach(visit);
    };
    for (const block of blocks) {
      visit(block);
      if (block.answerOnly) { delete block.answerOnly; entries.push({ nodeId: block.attrs.id, parents: [], continuesPrevious: false, unit: "", unitIndex: 0 }); }
    }
    document.content.content = blocks;
    document.provenance = { method: "import", sources: [{ id: "original", type: "pdf", fileName: "书.pdf", sha256: HASH }], anchors };
    const { report, pending, keyTitles } = reconcileImportAnswers(document, entries, false, partialOriginal({ part, pageCount: PAGES }));
    recordConvertedPart(document, document, part, PAGES, false);
    const bytes = await createChalkLeeArchive(document, Object.entries(pictures).map(([id, data]) => ({ id, path: `assets/${id}.png`, mediaType: "image/png", data: new Uint8Array(data) })));
    const record: ImportRecord = { documentId: document.id, sourceName: "书.pdf", sourcePath: "书.pdf", sourceHash: HASH, model: "m", createdAt: document.metadata.createdAt, warnings: [], questionCount: 0, unitCount: 0,
      conversion: { strategy: "autonomous-v1", status: "converted", structureModel: "m", cachedUnits: 0, answers: { ...report, pending, keyTitles }, ...(followUp ? { followUp } : {}),
        calls: [{ stage: "agent", model: "m", input: 1, output: 1, cacheRead: 0, totalTokens: 10 }],
        units: [...part.context, ...Array.from({ length: part.to - part.from + 1 }, (_, index) => part.from + index)].map(page => ({ id: `page_${page}`, label: `第 ${page} 页`, page, status: "converted" as const })) } };
    return { document, bytes, record, part };
  }
  async function start(...args: Parameters<typeof run>) {
    const { document, bytes, record } = await run(...args);
    const history = path.join(root, ".chalklee", "history", document.id);
    await mkdir(history, { recursive: true });
    await writeFile(path.join(history, "initial.chalklee"), bytes);
    await writeFile(path.join(history, "import.json"), JSON.stringify(record));
    await writeFile(file, bytes);
    return history;
  }
  async function add(...args: Parameters<typeof run>) {
    const { bytes, record, part } = await run(...args);
    return applyConversion(root, file, root, { initial: bytes, delivered: bytes, notices: [], record, part: { range: part, pageCount: PAGES } });
  }
  const read = async () => readChalkLeeArchive(await readFile(file));
  async function edit(change: (document: ChalkLeeDocument) => void) {
    const archive = await read(), document = structuredClone(archive.document);
    change(document);
    await writeFile(file, await createChalkLeeArchive(document, archive.manifest.assets.map(asset => ({ ...asset, data: archive.assets[asset.id] }))));
  }
  const lines = async () => (await read()).document.content.content.map(block => importText(block).replace(/\s+/g, " ").trim());
  const stem = (document: ChalkLeeDocument, at: number) => (document.content.content[at] as any).content[0].content[0].content[0];

  it("adds a part, keeps the teacher's work, and remembers all parts for the next", async () => {
    const history = await start([title(1, "t", "第一讲"), question("1", line(1, "a", "第一题")), question("2", line(2, "a", "第二题"))], { from: 1, to: 10 }, {}, { questions: ["1"], pages: [], items: [{ question: "1", page: 1, reason: "看不清" }] });
    await edit(document => {
      stem(document, 2).text = "第二题（老师改过）";
      document.content.content.push({ type: "paragraph", attrs: { id: "teacher" }, content: [{ type: "text", text: "老师加的小结" }] } as any);
      document.content.content.splice(1, 1);
    });
    const result = await add([title(11, "t", "第二讲"), question("1", line(11, "a", "第二讲第一题"))], { from: 11, to: 20, context: [10] }, {}, { questions: [], pages: [12], items: [{ page: 12, reason: "保留原图" }, { page: 10, reason: "相邻页已经提示过" }] });
    // The question the teacher deleted stays deleted, and their changes and their own text stay where they put them.
    expect(await lines()).toEqual(["第一讲", "第二题（老师改过）", "第二讲", "第二讲第一题", "老师加的小结"]);
    const { document } = await read();
    expect(document.provenance!.sources[0]).toMatchObject({ coverage: "partial", pageCount: PAGES, convertedParts: [{ from: 1, to: 10 }, { from: 11, to: 20 }] });
    expect(result!.record).toMatchObject({ documentId: document.id, questionCount: 2, unitCount: 20, conversion: { calls: [{ totalTokens: 10 }, { totalTokens: 10 }],
      followUp: { questions: ["1"], pages: [12], items: [{ question: "1", page: 1, reason: "看不清" }, { page: 12, reason: "保留原图" }] } } });
    expect(JSON.parse(await readFile(path.join(history, "import.json"), "utf8"))).toEqual(JSON.parse(JSON.stringify(result!.record)));
    expect(await readFile(path.join(history, "versions.json"), "utf8")).toContain("转换第 11–20 页前");
    await add([title(21, "t", "第三讲")], { from: 21, to: 30, context: [20] });
    expect((await lines()).slice(0, 5)).toEqual(["第一讲", "第二题（老师改过）", "第二讲", "第二讲第一题", "第三讲"]);
  });

  it("completes a question cut off by a part, and adds it whole after one the teacher changed", async () => {
    const half = () => question("5", line(10, "a", "第五题的前半句，"));
    const whole = () => [question("5", line(10, "a", "第五题的前半句，"), line(11, "a", "第五题的后半句。")), question("6", line(11, "b", "第六题"))];
    await start([half()], { from: 1, to: 10 });
    const untouched = (await read()).document.content.content[0].attrs.id;
    await add(whole(), { from: 11, to: 20, context: [10] });
    expect(await lines()).toEqual(["第五题的前半句， 第五题的后半句。", "第六题"]);
    expect((await read()).document.content.content[0].attrs.id).toBe(untouched);

    await start([half()], { from: 1, to: 10 });
    await edit(document => { stem(document, 0).text = "老师改过的前半句，"; });
    const result = await add(whole(), { from: 11, to: 20, context: [10] });
    expect(await lines()).toEqual(["老师改过的前半句，", "第五题的前半句， 第五题的后半句。", "第六题"]);
    expect(result!.record.warnings).toEqual([expect.objectContaining({ message: expect.stringContaining("完整的一份放在后面") })]);
    await add([title(21, "t", "第三讲")], { from: 21, to: 30, context: [20] });
    expect(await lines()).toEqual(["老师改过的前半句，", "第五题的前半句， 第五题的后半句。", "第六题", "第三讲"]);
  });

  it("brings answers to questions the teacher has changed, but not over an answer they wrote", async () => {
    await start([title(1, "t", "第一讲"), question("1", line(1, "a", "第一题")), question("2", line(2, "a", "第二题")), question("3", line(3, "a", "第三题"))], { from: 1, to: 10 });
    await edit(document => {
      stem(document, 1).text = "第一题（老师改过）";
      (document.content.content[2] as any).content.push({ type: "questionAnswer", attrs: { id: "teacher_answer" }, content: [{ type: "paragraph", attrs: { id: "teacher_answer_p" }, content: [{ type: "text", text: "老师写的答案" }] }] });
    });
    const result = await add([title(39, "k", "习题解答"), title(39, "c", "第一讲"), answer("1", line(39, "a1", "原书答案一")), answer("2", line(39, "a2", "原书答案二")), answer("3", line(39, "a3", "原书答案三")),
      title(40, "c", "第二讲"), answer("1", line(40, "a1", "第二讲的答案"))], { from: 39, to: 40 });
    const solutions = (await read()).document.content.content.filter(block => block.type === "question").map((block: any) => [importText(block.content[0]).trim(), ...block.content.slice(1).map((region: any) => importText(region).trim())]);
    expect(solutions).toEqual([["第一题（老师改过）", "原书答案一"], ["第二题", "老师写的答案"], ["第三题", "原书答案三"]]);
    expect(result!.record.conversion!.answers).toMatchObject({ matched: 3, unmatched: 0, waiting: 1, pending: [expect.objectContaining({ number: "1" })] });
    expect(await lines()).toContain("第二讲的答案");
    await add([title(11, "t", "第二讲"), question("1", line(11, "a", "第二讲第一题"))], { from: 11, to: 38, context: [10, 39] });
    const done = await read();
    expect(importText(done.document.content.content.find(block => importText(block).startsWith("第二讲第一题"))!)).toContain("第二讲的答案");
    expect(done.document.provenance!.sources[0].coverage).toBe("whole");
    expect(await lines()).not.toContain("习题解答");
    expect((await lines()).join()).not.toContain("待关联");
  });

  it("shows each part's own picture when both call theirs the same", async () => {
    await start([picture(10, "page_10_figure_1")], { from: 1, to: 10 }, { page_10_figure_1: [1, 1] });
    await add([question("1", line(11, "a", "看图"), picture(11, "page_10_figure_1"))], { from: 11, to: 20 }, { page_10_figure_1: [2, 2] });
    const archive = await read();
    const shown = archive.document.content.content.map((block: any) => block.type === "image" ? block.attrs.assetId : block.content[0].content[1].attrs.assetId);
    expect(shown.map((id: string) => [...archive.assets[id]])).toEqual([[1, 1], [2, 2]]);
  });

  it("still points to the picture and paragraph to check after they got other ids", async () => {
    await start([question("1", line(10, "a", "第一批"), picture(10, "page_10_figure_1"))], { from: 1, to: 10 }, { page_10_figure_1: [1] },
      { questions: ["1"], pages: [], items: [{ question: "1", page: 10, nodeId: "page_10_a", assetId: "page_10_figure_1", reason: "第一批的图" }] });
    const clash = { ...line(11, "b", "和第一批用了同一个编号"), attrs: { id: "page_10_a" } };
    const result = await add([question("1", clash, picture(11, "page_10_figure_1"))], { from: 11, to: 20 }, { page_10_figure_1: [2] },
      { questions: ["1"], pages: [], items: [{ question: "1", page: 11, nodeId: "page_10_a", assetId: "page_10_figure_1", reason: "第二批的图" }] });
    const archive = await read(), items = result!.record.conversion!.followUp!.items!;
    expect(items.map(item => item.reason)).toEqual(["第一批的图", "第二批的图"]);
    expect(items.map(item => [...archive.assets[item.assetId!]])).toEqual([[1], [2]]);
    const texts = new Map<string, string>();
    const visit = (node: any) => { if (node.attrs?.id) texts.set(node.attrs.id, importText(node).trim()); node.content?.forEach(visit); };
    visit(archive.document.content);
    expect(items.map(item => texts.get(item.nodeId!))).toEqual(["第一批", "和第一批用了同一个编号"]);
  });

  it("brings a part back after the version before it was restored", async () => {
    await start([question("1", line(1, "a", "第一批"))], { from: 1, to: 10 });
    const before = await readFile(file);
    const second = () => [question("2", line(11, "a", "第二批"))];
    await add(second(), { from: 11, to: 20, context: [10] });
    await writeFile(file, before);
    expect(partlyConverted((await read()).document.provenance)!.parts).toEqual([{ from: 1, to: 10 }]);
    await add(second(), { from: 11, to: 20, context: [10] });
    expect(await lines()).toEqual(["第一批", "第二批"]);

    // Undoing takes out the content but leaves the list of parts as it was.
    await edit(document => { document.content.content.pop(); document.provenance!.anchors = document.provenance!.anchors!.filter(anchor => anchor.locator.page !== 11); });
    await add(second(), { from: 11, to: 20, context: [10] });
    expect(await lines()).toEqual(["第一批", "第二批"]);
  });

  it("writes nothing when the document or its record is missing", async () => {
    const history = await start([question("1", line(1, "a", "第一批"))], { from: 1, to: 10 });
    expect(await partTargetPage(root, file, HASH)).toMatchObject({ size: expect.any(String) });
    expect(await partTargetPage(root, file, "b".repeat(64))).toBeNull();
    const before = await readFile(file);
    await rm(path.join(history, "initial.chalklee"));
    expect(await partTargetPage(root, file, HASH)).toBeNull();
    expect(await add([question("2", line(11, "a", "第二批"))], { from: 11, to: 20 })).toBeNull();
    expect(await readFile(file)).toEqual(before);
    await rm(file);
    expect(await partTargetPage(root, file, HASH)).toBeNull();
  });
});
