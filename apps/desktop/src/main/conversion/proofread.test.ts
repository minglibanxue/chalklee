import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, validateChalkLeeSemantics } from "@chalklee/format";
import type { ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import type { ImportRecord } from "../../shared/conversion/types";
import type { WorkspaceFileNode } from "../../shared/contracts";
vi.mock("electron", () => ({ nativeImage: {} }));
vi.mock("../settings/ai", () => ({ getAiCredentials: vi.fn() }));
import { listDocumentVersions, readDocumentVersion } from "../workspace/versions";
import { applyProofread, mergeProofread } from "./proofread";

const text = (value: string, marks?: unknown[]) => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
const paragraph = (id: string, value: string, marks?: unknown[]) => ({ type: "paragraph", attrs: { id }, content: [text(value, marks)] });
const question = (id: string, number: string, stem: string, image?: string, marks?: unknown[]) => ({ type: "question", attrs: { id, kind: "solution", number: { mode: "fixed", label: number } },
  content: [{ type: "questionStem", attrs: { id: `${id}-stem` }, content: [paragraph(`${id}-p`, stem, marks), ...(image ? [{ type: "image", attrs: { id: `${id}-image`, assetId: image, widthPt: 100, heightPt: 50 } }] : [])] }] });
const paper = (blocks: any[]): ChalkLeeDocument => {
  const document = createEmptyChalkLeeDocument("试卷");
  document.id = "document_00000000-0000-4000-8000-000000000001";
  document.content.content = blocks as any;
  document.provenance = { method: "import", sources: [{ id: "original", type: "pdf", fileName: "试卷.pdf", sha256: "a".repeat(64) }], anchors: [] };
  return document;
};
const side = (document: ChalkLeeDocument, assets: Record<string, Uint8Array> = {}) => ({ document, bytes: (id: string) => assets[id], assets: Object.entries(assets).map(([id, data]) => ({ id, path: `assets/${id}.png`, mediaType: "image/png", data })) });
const blocks = (document: ChalkLeeDocument) => document.content.content as any[];
const stemText = (block: any) => block.content[0].content[0].content[0].text;
const ids = (document: ChalkLeeDocument) => blocks(document).map(block => block.attrs.id);

describe("merging a proofread into the teacher's draft", () => {
  it("keeps the rest of a merged question when the teacher's edit prevents accepting the replacement", () => {
    const draft = paper([question("a", "1", "求甲。"), question("b", "挑战1", "求乙。"), question("c", "2", "求丙。"), paragraph("extra", "页眉")]);
    const again = paper([question("new-a", "1", "求甲。挑战1 求乙。"), question("new-c", "2", "求丙。")]);
    const teacher = structuredClone(draft);
    blocks(teacher)[0] = question("a", "1", "求甲。（必做）");
    const merged = mergeProofread(side(draft), side(again), side(teacher));
    expect(ids(merged.document)).toEqual(["a", "b", "c"]);
    expect(blocks(merged.document).map(stemText)).toEqual(["求甲。（必做）", "求乙。", "求丙。"]);
    expect(merged).toMatchObject({ kept: ["a"], applied: 1 });

    // With no conflict the two blocks really do become one. Do not repeat 乙.
    const clean = mergeProofread(side(draft), side(again), side(structuredClone(draft)));
    expect(ids(clean.document)).toEqual(["a", "c"]);
    expect(blocks(clean.document).map(stemText)).toEqual(["求甲。挑战1 求乙。", "求丙。"]);
    expect(clean.kept).toEqual([]);
  });

  it("does not erase a neighbour when the destination of a merge was deleted", () => {
    const draft = paper([question("a", "1", "第一题"), paragraph("b", "保留的说明")]);
    const teacher = paper([paragraph("b", "保留的说明")]);
    const again = paper([question("new-a", "1", "第一题 保留的说明")]);
    expect(mergeProofread(side(draft), side(again), side(teacher)).document.content).toEqual(teacher.content);
  });

  it("takes every correction when the teacher left the draft as it was, keeping ids", () => {
    const draft = paper([paragraph("title", "期中试卷"), question("q1", "1", "计算 $a-b$"), question("q2", "2", "第二题"), { type: "heading", attrs: { id: "extra", level: 2 }, content: [text("页眉")] }]);
    const proofread = paper([paragraph("t-title", "期中试卷"), question("t-q1", "1", "计算 $a+b$"), question("t-q2", "2", "第二题"), paragraph("t-note", "补上的说明")]);
    proofread.appearance = { ...proofread.appearance, body: { ...proofread.appearance.body, fontSizePt: 12 } };
    const merge = mergeProofread(side(draft), side(proofread), side(structuredClone(draft)));
    expect(ids(merge.document)).toEqual(["title", "q1", "q2", "t-note"]);
    expect(stemText(blocks(merge.document)[1])).toBe("计算 $a+b$");
    // The revised question keeps its own ids inside, so selections and the question basket still find it.
    expect(blocks(merge.document)[1].content[0].attrs.id).toBe("q1-stem");
    expect(merge).toMatchObject({ applied: 3, kept: [] });
    expect(merge.ids.get("t-q1")).toBe("q1"); expect(merge.ids.get("t-q2")).toBe("q2");
    expect(merge.document.appearance.body.fontSizePt).toBe(12);
  });

  it("brings the styles new questions are set in, where the teacher has a layout of their own", () => {
    const draft = paper([question("q1", "1", "第一题")]), teacher = structuredClone(draft);
    const name = draft.appearance.defaults.questionStyleRef, kept = `${name}.keep-together`;
    teacher.appearance.questionStyles[name] = { ...teacher.appearance.questionStyles[name], spaceAfterPt: 33 };
    teacher.appearance.body = { ...teacher.appearance.body, fontSizePt: 17 };
    const proofread = paper([question("t-q1", "1", "第一题"), question("t-q2", "2", "第二题")]);
    proofread.appearance.questionStyles[kept] = { ...proofread.appearance.questionStyles[name], breakInside: "avoid" };
    blocks(proofread)[1].attrs.styleRef = kept;
    const { document } = mergeProofread(side(draft), side(proofread), side(teacher));
    expect(validateChalkLeeSemantics(document)).toEqual([]);
    expect(document.appearance.questionStyles[kept]).toMatchObject({ breakInside: "avoid", spaceAfterPt: 33 });
  });

  it("keeps the styles of the teacher's questions, where the paper takes the conversion's layout", () => {
    const draft = paper([question("q1", "1", "第一题"), question("q2", "2", "第二题")]);
    const name = draft.appearance.defaults.questionStyleRef, kept = `${name}.keep-together`;
    draft.appearance.questionStyles[kept] = { ...draft.appearance.questionStyles[name], breakInside: "avoid" };
    blocks(draft)[1].attrs.styleRef = kept;
    const teacher = structuredClone(draft);
    blocks(teacher)[1].content[0].content[0].content[0].text = "第二题（老师改过）";
    const proofread = paper([question("t-q1", "1", "第一题。"), question("t-q2", "2", "第二题。")]);
    const { document } = mergeProofread(side(draft), side(proofread), side(teacher));
    expect(stemText(blocks(document)[1])).toBe("第二题（老师改过）");
    expect(validateChalkLeeSemantics(document)).toEqual([]);
  });

  it("keeps a question the teacher changed, without mistaking the editor's own normalisation for an edit", () => {
    const bold = [{ type: "bold" }, { type: "textStyle", attrs: { fontSizePt: 12 } }];
    const draft = paper([question("q1", "1", "计算 $a-b$"), question("q2", "2", "如图", "fig", bold)]);
    const teacher = structuredClone(draft);
    blocks(teacher)[0].content[0].content[0].content[0].text = "计算 $a-b$（老师改过）";
    // Saved by the editor: marks reordered, defaults filled in, and a tag the teacher added.
    const saved = blocks(teacher)[1];
    saved.attrs.tags = ["几何"];
    saved.content[0].content[0].content[0].marks = [...bold].reverse();
    Object.assign(saved.content[0].content[1].attrs, { layout: "block", textAlign: "center" });
    const proofread = paper([question("t-q1", "1", "计算 $a+b$"), question("t-q2", "2", "如图所示", "fig", bold)]);
    const figure = { fig: new Uint8Array([1]) };
    const merge = mergeProofread(side(draft, figure), side(proofread, figure), side(teacher, figure));
    expect(stemText(blocks(merge.document)[0])).toBe("计算 $a-b$（老师改过）");
    expect(stemText(blocks(merge.document)[1])).toBe("如图所示");
    expect(blocks(merge.document)[1].attrs).toMatchObject({ id: "q2", tags: ["几何"] });
    expect(merge).toMatchObject({ applied: 1, kept: ["q1"] });
  });

  it("does not take the automatic numbers any edit saves a paper numbered 1, 2, 3… with for the teacher's changes", () => {
    const draft = paper([question("q1", "1", "计算 $a-b$"), question("q2", "2", "第二题"), question("q3", "3", "第三题")]);
    const teacher = structuredClone(draft);
    for (const block of blocks(teacher)) block.attrs.number = { mode: "auto" };
    blocks(teacher)[1].content[0].content[0].content[0].text = "第二题（老师改过）";
    const proofread = paper([question("t-q1", "1", "计算 $a+b$"), question("t-q2", "2", "第二题。"), question("t-q3", "3", "第三题")]);
    const merge = mergeProofread(side(draft), side(proofread), side(teacher));
    expect(blocks(merge.document).map(stemText)).toEqual(["计算 $a+b$", "第二题（老师改过）", "第三题"]);
    expect(blocks(merge.document).map(block => block.attrs.number)).toEqual([{ mode: "auto" }, { mode: "auto" }, { mode: "auto" }]);
    expect(merge).toMatchObject({ applied: 1, kept: ["q2"] });
  });

  it("keeps the printed number of a question a new one without a number now stands before, but not one the teacher had moved on", () => {
    const unnumbered = (id: string, text: string) => { const node = question(id, "1", text) as any; node.attrs.number = { mode: "none" }; return node; };
    const draft = paper([question("q1", "1", "第一题"), question("q2", "2", "第二题"), question("q3", "3", "第三题")]);
    const again = paper([question("t-q1", "1", "第一题"), unnumbered("t-n", "巧练 求最小值"), question("t-q2", "2", "第二题"), question("t-q3", "3", "第三题")]);
    const teacher = structuredClone(draft);
    for (const block of blocks(teacher)) block.attrs.number = { mode: "auto" };
    const numbers = (merge: ReturnType<typeof mergeProofread>) => blocks(merge.document).map(block => block.attrs.number.label ?? block.attrs.number.mode);
    expect(numbers(mergeProofread(side(draft), side(again), side(teacher)))).toEqual(["auto", "none", "2", "3"]);
    // The teacher put a question of their own first: 第一题 had become 2, and what follows goes on being counted.
    const own = question("mine", "1", "老师加的题") as any;
    own.attrs.number = { mode: "auto" };
    blocks(teacher).unshift(own);
    expect(numbers(mergeProofread(side(draft), side(again), side(teacher)))).toEqual(["auto", "auto", "none", "auto", "auto"]);
  });

  it("keeps the tags a teacher added when converting again tags the question too", () => {
    const part = (id: string, number: string, stem: string) => question(id, number, stem);
    const group = (id: string, stem: string) => ({ type: "questionGroup", attrs: { id, kind: "composite", number: { mode: "fixed", label: "3" } },
      content: [{ type: "questionMaterial", attrs: { id: `${id}-m` }, content: [paragraph(`${id}-mp`, stem)] }, { type: "subQuestionList", attrs: { id: `${id}-l` }, content: [part(`${id}-1`, "(1)", "求 a")] }] });
    // What was delivered is compared without tags; the teacher's copy carries the last conversion's tags and their own.
    const delivered = paper([question("q1", "1", "计算 $a-b$"), group("g", "已知函数")]);
    const teacher = structuredClone(delivered);
    blocks(teacher)[0].attrs.tags = ["整式运算", "老师的标签"];
    blocks(teacher)[1].content[1].content[0].attrs.tags = ["函数", "压轴"];
    const again = paper([question("t-q1", "1", "计算 $a+b$"), group("t-g", "已知函数 f(x)")]);
    blocks(again)[0].attrs.tags = ["整式运算", "代数式"];
    blocks(again)[1].content[1].content[0].attrs.tags = ["函数"];
    const merge = mergeProofread(side(delivered), side(again), side(teacher));
    expect(stemText(blocks(merge.document)[0])).toBe("计算 $a+b$");
    expect(blocks(merge.document)[0].attrs.tags).toEqual(["整式运算", "老师的标签", "代数式"]);
    expect(blocks(merge.document)[1].content[0].content[0].content[0].text).toBe("已知函数 f(x)");
    expect(blocks(merge.document)[1].content[1].content[0].attrs.tags).toEqual(["函数", "压轴"]);
  });

  it("keeps the type and difficulty the paper holds when converting again labels the question differently", () => {
    const delivered = paper([question("q1", "1", "计算 $a-b$"), question("q2", "2", "第二题")]);
    const teacher = structuredClone(delivered);
    Object.assign(blocks(teacher)[0].attrs, { typeName: "计算题", difficulty: "hard" });
    const again = paper([question("t-q1", "1", "计算 $a+b$"), question("t-q2", "2", "第二题")]);
    Object.assign(blocks(again)[0].attrs, { typeName: "解答题", difficulty: "easy" });
    Object.assign(blocks(again)[1].attrs, { difficulty: "medium" });
    const merge = mergeProofread(side(delivered), side(again), side(teacher));
    expect(stemText(blocks(merge.document)[0])).toBe("计算 $a+b$");
    expect(blocks(merge.document)[0].attrs).toMatchObject({ typeName: "计算题", difficulty: "hard" });
    expect(blocks(merge.document)[1].attrs).toMatchObject({ difficulty: "medium" });
  });

  it("does not report a correction the teacher already made", () => {
    const draft = paper([question("q1", "1", "计算 $a-b$")]);
    const teacher = paper([question("q1", "1", "计算 $a+b$")]);
    const merge = mergeProofread(side(draft), side(paper([question("t-q1", "1", "计算 $a+b$")])), side(teacher));
    expect(merge).toMatchObject({ applied: 0, kept: [] });
  });

  it("follows the teacher's order and additions, and gives a re-cropped figure its own picture", () => {
    const draft = paper([question("q1", "1", "如图", "fig"), question("q2", "2", "第二题")]);
    const teacher = paper([paragraph("mine", "老师加的说明"), question("q2", "2", "第二题"), question("q1", "1", "如图", "fig")]);
    const proofread = paper([question("t-q1", "1", "如图", "fig"), question("t-q2", "2", "第二题"), question("t-q3", "3", "漏掉的第三题")]);
    const before = new Uint8Array([1, 2, 3]), after = new Uint8Array([4, 5, 6]);
    const merge = mergeProofread(side(draft, { fig: before }), side(proofread, { fig: after }), side(teacher, { fig: before }));
    expect(ids(merge.document)).toEqual(["mine", "q2", "t-q3", "q1"]);
    const image = blocks(merge.document)[3].content[0].content[1].attrs;
    expect(image.assetId).toMatch(/^fig_[0-9a-f]{8}$/);
    expect(merge.assets).toEqual([expect.objectContaining({ id: image.assetId, path: `assets/${image.assetId}.png`, data: after })]);
  });
});

describe("writing a proofread into the converted document", () => {
  let root = "";
  afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });
  it("updates the teacher's file in place, keeps the draft as a version and records what is left to check", async () => {
    root = await mkdtemp(path.join(tmpdir(), "cm-proofread-"));
    const draft = paper([question("q1", "1", "计算 $a-b$"), question("q2", "2", "如图", "fig")]);
    const figure = { id: "fig", path: "assets/fig.png", mediaType: "image/png", data: new Uint8Array([1]) };
    const history = path.join(root, ".chalklee", "history", draft.id);
    await mkdir(history, { recursive: true });
    await writeFile(path.join(history, "initial.chalklee"), await createChalkLeeArchive(draft, [figure]));
    const existing = { documentId: draft.id, sourceName: "试卷.pdf", sourcePath: ".chalklee/sources/a.pdf", sourceHash: "a".repeat(64), model: "test", createdAt: draft.metadata.createdAt,
      warnings: [], questionCount: 2, unitCount: 1, conversion: { strategy: "autonomous-v1", status: "converted", proofread: "pending", structureModel: "test", cachedUnits: 0,
        calls: [{ stage: "document-agent", model: "test", input: 1, output: 1, cacheRead: 0, totalTokens: 10 }] } } satisfies ImportRecord;
    await writeFile(path.join(history, "import.json"), JSON.stringify(existing));
    const teacher = structuredClone(draft);
    blocks(teacher)[0].content[0].content[0].content[0].text = "计算 $a-b$（老师改过）";
    const filePath = path.join(root, "试卷.chalklee");
    await writeFile(filePath, await createChalkLeeArchive(teacher, [figure]));
    const file: WorkspaceFileNode = { kind: "file", id: filePath, fileId: filePath, path: filePath, name: "试卷.chalklee", extension: "chalklee", size: 1, modifiedAt: 1, status: "unparsed" };
    const proofread = paper([question("t-q1", "1", "计算 $a+b$"), question("t-q2", "2", "如图所示", "fig")]);
    const changed = vi.fn();
    const result = await applyProofread({ root, file, by: "ChalkLee AI", changed }, {
      document: proofread, assets: [figure], notices: [{ message: "第2题图中字母不清，请核对", nodeId: "t-q2-p" }],
      record: { ...existing, conversion: { ...existing.conversion, proofread: "done", calls: [{ stage: "agent-source-review", model: "test", input: 1, output: 1, cacheRead: 0, totalTokens: 5 }] } }
    });
    expect(result).toMatchObject({ applied: 1, kept: 1 });
    expect(changed).toHaveBeenCalledWith(filePath, "changed");
    const saved = await readChalkLeeArchive(await readFile(filePath));
    expect(saved.document.id).toBe(draft.id);
    expect(blocks(saved.document).map(stemText)).toEqual(["计算 $a-b$（老师改过）", "如图所示"]);
    const record = JSON.parse(await readFile(path.join(history, "import.json"), "utf8")) as ImportRecord;
    expect(record.conversion).toMatchObject({ proofread: "done", calls: [{ totalTokens: 10 }, { totalTokens: 5 }] });
    expect(record.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: "第2题图中字母不清，请核对", questionIds: ["q2"] }),
      expect.objectContaining({ questionIds: ["q1"], message: expect.stringContaining("保留了你的版本") })
    ]));
    const versions = JSON.parse(await readFile(path.join(history, "versions.json"), "utf8"));
    expect(JSON.stringify(versions)).toContain("ChalkLee AI 校对前");
  });

  it("leaves the figure it re-cropped out of the file, and the version before keeps it", async () => {
    root = await mkdtemp(path.join(tmpdir(), "cm-proofread-"));
    const draft = paper([question("q1", "1", "如图", "fig")]);
    const figure = (data: number) => ({ id: "fig", path: "assets/fig.png", mediaType: "image/png", data: new Uint8Array([data]) });
    const history = path.join(root, ".chalklee", "history", draft.id);
    await mkdir(history, { recursive: true });
    await writeFile(path.join(history, "initial.chalklee"), await createChalkLeeArchive(draft, [figure(1)]));
    const record = { documentId: draft.id, sourceName: "试卷.pdf", sourcePath: ".chalklee/sources/a.pdf", sourceHash: "a".repeat(64), model: "test", createdAt: draft.metadata.createdAt,
      warnings: [], questionCount: 1, unitCount: 1, conversion: { strategy: "autonomous-v1", status: "converted", proofread: "done", structureModel: "test", cachedUnits: 0, calls: [] } } satisfies ImportRecord;
    await writeFile(path.join(history, "import.json"), JSON.stringify(record));
    const filePath = path.join(root, "试卷.chalklee");
    await writeFile(filePath, await createChalkLeeArchive(draft, [figure(1)]));
    const file: WorkspaceFileNode = { kind: "file", id: filePath, fileId: filePath, path: filePath, name: "试卷.chalklee", extension: "chalklee", size: 1, modifiedAt: 1, status: "unparsed" };
    await applyProofread({ root, file, by: "ChalkLee AI", changed: vi.fn() }, { document: paper([question("t-q1", "1", "如图", "fig")]), assets: [figure(2)], notices: [], record });

    const saved = await readChalkLeeArchive(await readFile(filePath));
    expect(saved.manifest.assets.map(asset => [asset.id.replace(/_[0-9a-f]{8}$/, "_…"), [...saved.assets[asset.id]]])).toEqual([["fig_…", [2]]]);
    const [before] = (await listDocumentVersions(root, filePath, await readFile(filePath))).versions;
    expect((await readChalkLeeArchive(await readDocumentVersion(root, draft.id, before.id))).assets.fig).toEqual(new Uint8Array([1]));
  });
});
