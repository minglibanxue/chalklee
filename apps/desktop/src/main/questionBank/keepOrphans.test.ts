import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { QUESTION_COLLECTION_FOLDER, keptQuestionTags, questionCollectionDocumentName } from "../../shared/questionBank/search";
import { scanWorkspace } from "../workspace/files";
import { AgentWorkspaceService } from "../agent/workspace";
import { QuestionBankIndex } from "./questionIndex";

vi.mock("electron", () => ({ nativeImage: {} }));

const text = (value: string) => ({ type: "text", text: value });
const question = (id: string, stem: string, extra: Record<string, unknown> = {}, image?: string) => ({
  type: "question",
  attrs: { id, number: { mode: "auto" }, ...extra },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [
    { type: "paragraph", attrs: { id: `${id}_p` }, content: [text(stem)] },
    ...(image ? [{ type: "image", attrs: { id: `${id}_img`, assetId: image, widthPt: 120 } }] : [])
  ] }]
});
const SHARED = "已知二次函数的图象经过原点和点 (2, 0)，求它的顶点坐标";
const ALSO_IN_C = "一元二次方程根的判别式与根的个数之间有什么关系，请举例说明";
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7]);

async function writePaper(file: string, questions: unknown[], assets: Array<{ id: string; data: Uint8Array }> = []) {
  const document: ChalkLeeDocument = createEmptyChalkLeeDocument(path.basename(file, ".chalklee"));
  document.content.content = questions as ChalkLeeDocument["content"]["content"];
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, await createChalkLeeArchive(document, assets.map(asset => ({ id: asset.id, path: `assets/${asset.id}.png`, mediaType: "image/png", data: asset.data }))));
}

let root: string, a: string, b: string, c: string;
const indices: QuestionBankIndex[] = [];
async function openIndex() {
  const index = new QuestionBankIndex({ rebuildDelayMs: 0, persistDelayMs: 0 });
  indices.push(index);
  await index.open(root, (await scanWorkspace(root)).root);
  await index.flush();
  return index;
}
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-keep-orphans-")));
  a = path.join(root, "初三", "讲义A.chalklee");
  b = path.join(root, "初三", "讲义B.chalklee");
  c = path.join(root, "初三", "旧", "讲义C.chalklee");
  await writePaper(a, [
    question("a1", SHARED),
    question("a2", "如图，反比例函数的图象经过点 A，求这个函数的解析式", { tags: ["反比例函数"], citation: "2025 蛟川期中" }, "img"),
    question("a3", "这道题老师已经移出了题库，删除文档时不用再留下"),
    question("a4", ALSO_IN_C)
  ], [{ id: "img", data: png }]);
  await writePaper(b, [question("b1", SHARED)]);
  await writePaper(c, [question("c4", ALSO_IN_C)]);
});
afterEach(async () => { for (const index of indices.splice(0)) index.close(); await rm(root, { recursive: true, force: true }); });

describe("questions only trashed documents hold", () => {
  it("are the ones in no document left behind and not taken out of the library, each once", async () => {
    const index = await openIndex();
    await index.setRemoved([{ path: a, questionId: "a3" }], true);
    const ids = async (entries: string[]) => (await index.orphans(entries)).questions.map(item => item.questionId);

    // a1 is in B too, a4 in C, a3 was taken out: 3 library questions in A, 1 only in A.
    expect(await index.orphans([a])).toMatchObject({ ready: true, total: 3 });
    expect(await ids([a])).toEqual(["a2"]);
    expect(await index.orphans([b])).toMatchObject({ ready: true, total: 1 });
    expect(await ids([b])).toEqual([]);
    // A question two trashed documents share is counted and kept once.
    expect(await index.orphans([a, path.dirname(c)])).toMatchObject({ ready: true, total: 3 });
    expect(await ids([a, path.dirname(c)])).toEqual(["a2", "a4"]);
    expect(await ids([path.join(root, "初三")])).toEqual(["a1", "a2", "a4"]);
    // The paper's grade, read from its folder, goes along for the tags.
    expect((await index.orphans([a])).questions[0]).toMatchObject({ grades: [9], tags: ["反比例函数"] });
  });

  it("leave out what 收录题目 holds, and nothing is offered when the collection itself would go", async () => {
    const month = path.join(root, QUESTION_COLLECTION_FOLDER, `${questionCollectionDocumentName()}.chalklee`);
    const earlier = path.join(root, QUESTION_COLLECTION_FOLDER, "2020年1月.chalklee");
    await writePaper(month, [question("k1", "收录过的题，删除收录文档时不再收录一次")]);
    await writePaper(earlier, [question("k2", "上个月收录的题，删除那份文档就是不要了")]);
    const index = await openIndex();
    expect((await index.orphans([earlier])).questions).toEqual([]);
    expect((await index.orphans([month, a])).questions).toEqual([]);
    expect((await index.orphans([path.join(root, QUESTION_COLLECTION_FOLDER), a])).questions).toEqual([]);
  });

  it("are read from what was saved just now when asked fresh", async () => {
    const index = await openIndex();
    await writePaper(a, [question("a1", SHARED), question("a5", "刚保存进讲义A的新题，索引还没跟上时也要算进去")]);
    expect((await index.orphans([a], true)).questions.map(item => item.questionId)).toEqual(["a5"]);
  });

  it("are kept in 收录题目 as they were, so the library loses none when their document goes", async () => {
    const index = await openIndex();
    const before = index.search({ query: "" }).total;
    const { questions } = await index.orphans([a], true);
    const snapshots = await Promise.all(questions.map(item => index.snapshot(item.path, item.questionId, true)));
    const documents = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined });
    const saved = await documents.keepQuestions(snapshots.map((snapshot, i) => ({ snapshot, tags: keptQuestionTags(snapshot.node.attrs.tags as string[] ?? [], questions[i].years, questions[i].grades) })));
    expect(saved.relativePath).toBe(`${QUESTION_COLLECTION_FOLDER}/${questionCollectionDocumentName()}.chalklee`);

    const archive = await readChalkLeeArchive(await readFile(saved.path));
    const kept = archive.document.content.content.filter(node => node.type === "question") as unknown as Array<{ attrs: Record<string, unknown>; content: unknown[] }>;
    // a2 and a3, in A's order; a1 and a4 stay in B and C.
    expect(kept).toHaveLength(2);
    const [copy, other] = kept;
    expect(JSON.stringify(other)).toContain("这道题老师已经移出了题库");
    // Its year is the one its citation names.
    expect(copy.attrs).toMatchObject({ tags: ["反比例函数", "2025年", "九年级"], citation: "2025 蛟川期中" });
    // Its picture comes along.
    expect(archive.manifest.assets).toHaveLength(1);
    expect(archive.assets[archive.manifest.assets[0].id]).toEqual(png);

    // A goes to the bin: every question is still in the library, a2 now from 收录题目.
    await rm(a);
    await index.remove(a);
    await index.update(saved.path);
    await index.flush();
    const after = index.search({ query: "" });
    expect(after.total).toBe(before);
    expect(index.search({ query: "反比例函数 解析式" }).items.map(item => item.relativePath)).toEqual([saved.relativePath]);
    expect(index.search({ query: "", grade: 9, tags: ["反比例函数"] }).total).toBe(1);
  });
});

describe("keptQuestionTags", () => {
  it("adds the paper's year and grade unless the question is tagged with one", () => {
    expect(keptQuestionTags(["函数"], [2025], [9])).toEqual(["函数", "2025年", "九年级"]);
    expect(keptQuestionTags(["2024", "初三"], [2025], [8])).toEqual(["2024", "初三"]);
    expect(keptQuestionTags([], [], [])).toEqual([]);
  });
});
