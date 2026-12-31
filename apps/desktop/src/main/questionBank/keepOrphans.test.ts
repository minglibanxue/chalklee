import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { migrateQuestionArchive } from "../workspace/archiveMigration";
import { ARCHIVE_GUIDE, ensureArchiveGuide } from "../workspace/archiveGuide";
import { ARCHIVE_GUIDE_NAME, LEGACY_COLLECTION_FOLDER, archivePreview, assertTrashImpact, QUESTION_COLLECTION_FOLDER, indexQuestionBankEntry, keptQuestionTags, questionCollectionDocumentName } from "../../shared/questionBank/search";
import { questionIdentity } from "../../shared/questionBank/questionFace";
import { scanWorkspace } from "../workspace/files";
import { AgentWorkspaceService } from "../agent/workspace";
import { archiveSelection } from "./archiveSelection";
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
async function openIndex(renames?: Awaited<ReturnType<typeof migrateQuestionArchive>>) {
  const index = new QuestionBankIndex({ rebuildDelayMs: 0, persistDelayMs: 0 });
  indices.push(index);
  await index.open(root, (await scanWorkspace(root)).root, undefined, renames);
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

describe("monthly archive volumes", () => {
  const service = () => new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined });
  const volume = (n: number) => path.join(root, QUESTION_COLLECTION_FOLDER, questionCollectionDocumentName(new Date(), n) + ".chalklee");
  const many = (count: number) => Array.from({ length: count }, (_, i) =>
    question("volume" + i, "已知第 " + (i + 1) + " 组数据中的样本均值，求所有样本的总和。"));

  it("splits a large paper in order, keeps groups intact and preserves pictures, search and provenance in both volumes", async () => {
    const group = { type: "questionGroup", attrs: { id: "group", number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: "mat" }, content: [{ type: "paragraph", attrs: { id: "matP" }, content: [text("两筐苹果一共二十个。")] }] },
      { type: "subQuestionList", attrs: { id: "list" }, content: [
        question("part1", "第一筐有几个苹果？", {}, "img"), question("part2", "第二筐有几个苹果？")
      ] }
    ] };
    await writePaper(a, [...many(199), group, question("end", "如图，求阴影部分的面积并说明理由。", {}, "img")], [{ id: "img", data: png }]);
    const index = await openIndex(), docs = service();
    const result = await archiveSelection(index, docs, [a], true);
    expect(result.kept).toBe(201);
    expect(result.relativePaths).toEqual([1, 2].map(i => QUESTION_COLLECTION_FOLDER + "/" + path.basename(volume(i))));
    const locations = result.locations!;
    expect(locations.map(item => item.path)).toEqual([...Array(200).fill(volume(1)), volume(2)]);
    for (const offset of [199, 200]) {
      const item = locations[offset], last = await index.snapshot(item.path, item.questionId);
      expect(last.node.type).toBe(offset === 199 ? "questionGroup" : "question");
      expect(new Uint8Array(last.assets[0].data)).toEqual(png);
      expect((await index.entry(item.path, item.questionId))?.copiedFrom?.questionId).toBe(offset === 199 ? "group" : "end");
    }
    expect((await index.orphans([a], true, {})).existing).toHaveLength(201);
    expect((await index.orphans([a], true)).questions).toEqual([]);
    expect(index.search({ query: "阴影部分", archive: "saved" }).total).toBe(1);
  }, 20000);

  it("leaves an oversized legacy paper intact and verifies all new volumes before allowing deletion", async () => {
    await writePaper(volume(1), Array.from({ length: 201 }, (_, i) => question("old" + i, "老师以前收录的第 " + i + " 道应用题。")));
    const before = await readFile(volume(1));
    await writePaper(a, many(401));
    const index = await openIndex();
    const result = await archiveSelection(index, service(), [a], false);
    expect(result.kept).toBe(401);
    expect(result.locations?.map(location => location.path)).toEqual([
      ...Array(200).fill(volume(2)), ...Array(200).fill(volume(3)), volume(4)
    ]);
    expect(await readFile(volume(1))).toEqual(before);
    expect((await archiveSelection(index, service(), [a], false)).kept).toBe(0);
  }, 20000);

  it("serializes simultaneous screenshot and similar-question saves at a volume boundary", async () => {
    await writePaper(volume(1), many(199));
    const index = await openIndex();
    const similar = await index.snapshot(a, "a1");
    const [capture, saved] = await Promise.all([
      service().collectContent([{ type: "question", stem: ["截图里的新题"] }]), service().collectQuestionNode(similar.node)
    ]);
    expect([capture[0].path, saved.path].sort()).toEqual([volume(1), volume(2)].sort());
    for (const [file, count] of [[volume(1), 200], [volume(2), 1]] as const) {
      const { document } = await readChalkLeeArchive(await readFile(file));
      expect(document.content.content.filter(node => node.type === "question")).toHaveLength(count);
    }
  });

  it("keeps a small paper together, resumes the latest volume and ignores numbered copies", async () => {
    const docs = service();
    await writePaper(volume(1), many(199));
    const copy = volume(9).replace(".chalklee", " 副本.chalklee");
    await writePaper(copy, [question("other", "我的副本")]);
    const before = await readFile(volume(1)), beforeCopy = await readFile(copy);
    const index = await openIndex();
    const incoming = await Promise.all(["a1", "a2"].map(async id => ({ snapshot: await index.snapshot(a, id), tags: [] })));
    const [result] = await docs.keepQuestions(incoming);
    expect(result.path).toBe(volume(2));
    expect(result.questionIds).toHaveLength(2);
    expect(await readFile(volume(1))).toEqual(before);
    expect(await readFile(copy)).toEqual(beforeCopy);
    await rm(volume(1));
    expect(await service().collectionDocument()).toBe(volume(2));
    expect((await service().collectQuestionNode(incoming[0].snapshot.node)).path).toBe(volume(2));
    expect((await service().collectContent([{ type: "question", stem: ["下一道截图里的题目"] }]))[0].path).toBe(volume(2));
  });

  it("can retry a blocked second write without replacing an existing file or re-archiving the first volume", async () => {
    await writePaper(volume(1), many(199));
    const index = await openIndex(), docs = service();
    const targets = [{ path: a, questionId: "a2" }, { path: b, questionId: "b1" }];
    const source = await readFile(a);
    const create = docs.createDocument.bind(docs);
    vi.spyOn(docs, "createDocument").mockImplementationOnce(async (...args) => {
      await writeFile(volume(2), "文件被占用", { flag: "wx" });
      return create(...args);
    });
    await expect(archiveSelection(index, docs, [a, b], true, targets)).rejects.toThrow("已存在");
    expect(await readFile(a)).toEqual(source);
    expect(await readFile(volume(2), "utf8")).toBe("文件被占用");
    const first = await readFile(volume(1));
    await rm(volume(2));
    const result = await archiveSelection(index, docs, [a, b], true, targets);
    expect(result).toMatchObject({ kept: 1, existing: 1, path: volume(2) });
    expect(await readFile(volume(1))).toEqual(first);
  });
});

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

  it.each([false, true])("checks the latest selected paper even before a watcher event (fresh: %s)", async fresh => {
    const index = await openIndex();
    await writePaper(a, [question("a1", SHARED), question("a5", "刚保存进讲义A的新题，索引还没跟上时也要算进去")]);
    expect((await index.orphans([a], fresh)).questions.map(item => item.questionId)).toEqual(["a5"]);
  });

  it("protects distinct faces in search, replacement and trash, including after restoring packed pages", async () => {
    const pairs = (first: boolean) => {
      const blank = { ...text("　　"), marks: [{ type: "underline" }] };
      const items = [
        [text("填一个数字，使这个两位数是7的倍数："), ...(first ? [blank, text("3。")] : [text("3"), blank, text("。")])],
        [text("请计算下面算式的结果：" + (first ? "2×(3+4)" : "2×3+4"))],
        [text("已知函数 h(x)=x+1，求下列函数的导数："), { type: "mathInline", attrs: { latex: first ? "y=\\sin h(x)" : "y=\\sinh(x)" } }],
        [text("请比较左右两边的温度：" + (first ? "x ＋ 5" : "x+5"))]
      ];
      return items.map((content, i) => {
        const id = (first ? "a" : "b") + i;
        return { ...question(id, ""), content: [{ type: "questionStem", attrs: { id: id + "_s" }, content: [
          { type: "paragraph", attrs: { id: id + "_p" }, content }
        ] }] };
      });
    };
    await writePaper(a, pairs(true));
    await writePaper(b, [...pairs(false), ...Array.from({ length: 65 }, (_, i) => question("n" + i, "另一份试卷中的第" + i + "题"))]);
    for (let pass = 0; pass < 2; pass++) {
      const index = await openIndex();
      expect(["两位数", "算式", "导数", "温度"].map(query => index.search({ query }).total)).toEqual([2, 2, 2, 1]);
      for (const id of ["a0", "a1", "a2", "a3"]) {
        expect(await index.isLastCopy(indexQuestionBankEntry((await index.entry(a, id))!))).toBe(id !== "a3");
      }
      for (const fresh of [false, true]) {
        expect((await index.orphans([a], fresh)).questions.map(item => item.questionId)).toEqual(["a0", "a1", "a2"]);
      }
      index.close();
    }
  });

  it.each([false, true])("rechecks a surviving paper that changed ahead of its watcher (fresh: %s)", async fresh => {
    const index = await openIndex();
    await writePaper(b, [question("b1", "已经换成了另一个问题，请给出理由。")]);
    expect((await index.orphans([a], fresh)).questions.map(q => q.questionId)).toContain("a1");
  });

  it("rejects stale previews even when the number of affected questions stays the same", async () => {
    const index = await openIndex();
    const original = archivePreview(await index.orphans([a]));
    const revision = { selectionRevision: original.selectionRevision!, impactRevision: original.impactRevision! };
    expect(revision.selectionRevision).toBeTruthy();
    expect(revision.impactRevision).toBeTruthy();
    assertTrashImpact(revision, archivePreview(await index.orphans([a])));
    expect(() => assertTrashImpact(revision, original, true)).toThrow("没有删除");
    await writePaper(a, [question("a1", SHARED), question("a2", "修改了解析，题数完全不变。"),
      question("a3", "第二道只有这里保存的题目。"), question("a4", ALSO_IN_C)]);
    const changed = archivePreview(await index.orphans([a]));
    expect(changed.count).toBe(original.count);
    expect(() => assertTrashImpact(revision, changed)).toThrow("没有删除");
  });

  it.each([QUESTION_COLLECTION_FOLDER, LEGACY_COLLECTION_FOLDER] as const)("creates a readable guide only inside %s without replacing a teacher's notes", async folder => {
    const docs = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined });
    const directory = path.join(root, folder), guide = path.join(directory, ARCHIVE_GUIDE_NAME);
    await ensureArchiveGuide(root, folder);
    await expect(stat(directory)).rejects.toMatchObject({ code: "ENOENT" });
    if (folder === LEGACY_COLLECTION_FOLDER) await mkdir(directory);
    const month = await docs.collectionDocument();
    expect(path.dirname(month)).toBe(directory);
    expect(await readFile(guide, "utf8")).toBe(ARCHIVE_GUIDE);
    await expect(stat(path.join(root, ARCHIVE_GUIDE_NAME))).rejects.toMatchObject({ code: "ENOENT" });
    const listed = async () => (await scanWorkspace(directory, { workspaceRoot: root })).root.children.map(node => node.name);
    expect(await listed()).toEqual([path.basename(month)]);
    await writeFile(guide, "自己的归档说明");
    await docs.collectionDocument();
    expect(await readFile(guide, "utf8")).toBe("自己的归档说明");
    expect(await listed()).toContain(ARCHIVE_GUIDE_NAME);
    await rm(guide);
    await Promise.all([ensureArchiveGuide(root, folder), ensureArchiveGuide(root, folder)]);
    expect(await readFile(guide, "utf8")).toBe(ARCHIVE_GUIDE);
  });

  it("archives every distinct complete version on demand, follows it from the basket and keeps its origin", async () => {
    const index = await openIndex();
    const documents = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined });
    const entry = (await index.entry(a, "a2"))!;
    await index.writeBasket([{ relativePath: entry.relativePath, questionId: entry.questionId, contentHash: entry.contentHash }]);
    expect(index.archiveSummary(a)).toEqual({ total: 4, saved: 0 });
    const plan = await index.orphans([a], true, {});
    expect(plan.questions.map(q => q.questionId)).toEqual(["a1", "a2", "a3", "a4"]);
    const [saved] = await documents.keepQuestions(await Promise.all(plan.questions.map(async item => ({
      snapshot: await index.snapshot(item.path, item.questionId), tags: keptQuestionTags(item.tags, item.years, item.grades)
    }))));
    await index.update(saved.path);
    await index.flush();
    const again = await index.orphans([a], true, {});
    expect(again.questions.map(q => q.questionId)).toEqual([]);
    expect(again.existing).toHaveLength(4);
    expect(index.archiveSummary(a)).toEqual({ total: 4, saved: 4 });
    expect(index.search({ query: "", archive: "unsaved" }).total).toBe(0);
    expect(index.search({ query: "", archive: "saved" }).total).toBe(4);
    expect((await index.orphans([saved.path])).atRisk).toBe(0);
    await rm(a);
    index.remove(a);
    await index.flush();
    expect((await index.readBasket())[0]).toMatchObject({ status: "ready", relativePath: saved.relativePath, questionId: saved.questionIds[1] });
    expect(await index.archivedVersion(entry.relativePath, entry.questionId, entry.archiveKey!)).toMatchObject({ questionId: saved.questionIds[1] });
    expect(await index.archivedVersion(entry.relativePath, entry.questionId, "changed")).toBeNull();
    const results = index.search({ query: "讲义A 反比例函数", archive: "saved" });
    expect(results.items[0]?.copiedFrom).toMatchObject({ relativePath: entry.relativePath, number: entry.number });
    expect((await index.orphans([saved.path])).atRisk).toBe(2);
    expect((await index.orphans([saved.path, b])).mixed).toBe(true);
  });

  it("follows a migrated paper with pictures in the basket and as the source of another paper", async () => {
    const name = "2020年1月.chalklee";
    const legacy = path.join(root, LEGACY_COLLECTION_FOLDER, name);
    await writePaper(legacy, [question("old", "如图，求原图中三角形的面积和周长。", {}, "img")], [{ id: "img", data: png }]);
    const bytes = await readFile(legacy);
    const index = await openIndex();
    const entry = (await index.entry(legacy, "old"))!;
    await index.writeBasket([{ relativePath: entry.relativePath, questionId: entry.questionId, contentHash: entry.contentHash }]);
    const docs = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined });
    const [saved] = await docs.keepQuestions([{ snapshot: await index.snapshot(legacy, "old"), tags: [] }]);
    await index.update(saved.path);
    await index.flush();
    index.close();
    await writePaper(path.join(root, QUESTION_COLLECTION_FOLDER, name), [question("other", "求方程的实数解，并说明理由。")]);
    const moved = "归档题目/2020年1月 副本.chalklee";
    for (let i = 0; i < 2; i++) {
      const reopened = await openIndex(await migrateQuestionArchive(root, async () => {}));
      expect(await readFile(path.join(root, moved))).toEqual(bytes);
      expect((await reopened.readBasket())[0]).toMatchObject({ status: "ready", relativePath: moved, questionId: "old" });
      const copy = await reopened.entry(path.join(root, QUESTION_COLLECTION_FOLDER, path.basename(saved.path)), saved.questionIds[0]);
      expect(copy?.copiedFrom).toMatchObject({ relativePath: moved, questionId: "old" });
      expect(await docs.collectionDocument()).toBe(path.join(root, QUESTION_COLLECTION_FOLDER, path.basename(saved.path)));
      reopened.close();
    }
  });

  it("protects different solutions, notes and linked pictures, and keeps using legacy month files", async () => {
    const q = question("a1", SHARED);
    const solution = { type: "questionAnalysis", attrs: { id: "analysis" }, content: [
      { type: "paragraph", attrs: { id: "hint" }, content: [text("另一种证明")] }
    ] };
    await writePaper(a, [{ ...q, content: [...q.content, solution] }]);
    const old = path.join(root, "收录题目", questionCollectionDocumentName() + ".chalklee");
    await writePaper(old, [question("k1", SHARED, { note: "保留批注" })]);
    const index = await openIndex();
    const docs = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined });
    expect(await docs.collectionDocument()).toBe(old);
    expect((await index.orphans([a])).questions).toMatchObject([{ questionId: "a1", different: true }]);
    expect(await index.isLastCopy(indexQuestionBankEntry((await index.entry(a, "a1"))!))).toBe(true);
    expect((await index.orphans([a, b], true)).questions).toHaveLength(2);
    expect((await index.orphans([a], true, { targets: [{ path: a, questionId: "a1" }] })).questions).toHaveLength(1);
    await writeFile(a, "not a readable archive");
    await expect(index.orphans([a], true)).rejects.toThrow("读取");
  });

  it("checks the preview against the written archive before the original leaves the library", async () => {
    const index = await openIndex();
    const before = index.search({ query: "" }).total;
    const preview = archivePreview(await index.orphans([a]));
    const revision = { selectionRevision: preview.selectionRevision!, impactRevision: preview.impactRevision! };
    expect(preview).toMatchObject({ total: 4, count: 2 });
    const { questions } = await index.orphans([a], true);
    const snapshots = await Promise.all(questions.map(item => index.snapshot(item.path, item.questionId, true)));
    const documents = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined });
    const [saved] = await documents.keepQuestions(snapshots.map((snapshot, i) => ({ snapshot, tags: keptQuestionTags(snapshot.node.attrs.tags as string[] ?? [], questions[i].years, questions[i].grades) })));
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

    await index.update(saved.path);
    await index.flush();
    const verified = archivePreview(await index.orphans([a]));
    expect(verified.count).toBe(0);
    assertTrashImpact(revision, verified, true);
    // A goes to the bin only after all its questions have a surviving copy.
    await rm(a);
    await index.remove(a);
    await index.flush();
    const after = index.search({ query: "" });
    expect(after.total).toBe(before);
    expect(index.search({ query: "反比例函数 解析式" }).items.map(item => item.relativePath)).toEqual([saved.relativePath]);
    expect(index.search({ query: "", grade: 9, tags: ["反比例函数"] }).total).toBe(1);
  });
});

describe("keeping a question before replacement", () => {
  it("asks the editor to verify open copies unless a different saved paper still holds the question", async () => {
    await writePaper(b, [question("b1", SHARED), question("b2", SHARED)]);
    const index = await openIndex();
    const original = indexQuestionBankEntry((await index.entry(a, "a1"))!);
    const live = { ...original, openPaths: [a, b] };
    const openCopies = [{ path: b, questionId: "b1" }, { path: b, questionId: "b2" }];
    expect(await index.isLastCopy(live)).toEqual({ openCopies });

    await writePaper(c, [question("c1", SHARED)]);
    await index.update(c);
    expect(await index.isLastCopy(live)).toBe(false);
    // Both files change on disk before their watcher events arrive.
    await writePaper(c, [question("c1", ALSO_IN_C)]);
    await writePaper(b, [question("b1", SHARED), question("b2", ALSO_IN_C)]);
    expect(await index.isLastCopy(live)).toEqual({ openCopies: openCopies.slice(0, 1) });
  });

  it("asks without claiming uniqueness while the workspace is still being indexed", async () => {
    const index = await openIndex();
    const live = indexQuestionBankEntry((await index.entry(a, "a2"))!);
    const opening = index.open(root, (await scanWorkspace(root)).root);
    expect(await index.isLastCopy(live)).toBe("unknown");
    await opening;
    expect(await index.isLastCopy(live)).toBe(true);
  });

  it("does not claim a short question is unique, but recognizes a known source", async () => {
    await writePaper(a, [question("a", "计算：2＋3。")]);
    await writePaper(b, [question("b", "计算：2＋3。")]);
    const index = await openIndex();
    const live = indexQuestionBankEntry((await index.entry(a, "a"))!);
    expect(await index.isLastCopy(live)).toBe("unknown");
    const inserted = { ...live, questionId: "new", copiedFrom: { relativePath: "初三/讲义B.chalklee", questionId: "b" } };
    expect(await index.isLastCopy(inserted)).toBe(false);
    const differentSource = { ...inserted, copiedFrom: { relativePath: "别的卷.chalklee", questionId: "b" } };
    expect(await index.isLastCopy(differentSource)).toBe("unknown");
    await index.writeBasket([{ relativePath: live.relativePath, questionId: live.questionId, contentHash: live.contentHash }]);
    await rm(a);
    index.remove(a);
    await index.flush();
    expect((await index.readBasket())[0]).toMatchObject({ status: "missing", questionId: "a" });
  });

  it("still checks known copies when a paper could not be indexed", async () => {
    await writeFile(c, "unreadable");
    const index = await openIndex();
    expect(await index.isLastCopy(indexQuestionBankEntry((await index.entry(a, "a1"))!))).toBe(false);
    expect(await index.isLastCopy(indexQuestionBankEntry((await index.entry(a, "a2"))!))).toBe("unknown");
  });

  it("leaves a file occupying the collection folder name intact and explains how to retry", async () => {
    const conflict = path.join(root, QUESTION_COLLECTION_FOLDER);
    await writeFile(conflict, "已有文件");
    const documents = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined });
    await expect(documents.collectionDocument()).rejects.toThrow("改名");
    expect(await readFile(conflict, "utf8")).toBe("已有文件");
  });

  it("distinguishes plain-text equations before and after an unsaved edit, including after reopening the index", async () => {
    const stem = (equation: string) => `请写出方程 ${equation} 的解，并检验结果。`;
    await writePaper(a, [question("plus", stem("x＋5＝12"))]);
    await writePaper(b, [question("minus", stem("x－5＝12"))]);
    const index = await openIndex();
    expect(index.search({ query: "请写出方程" }).total).toBe(2);
    const plus = indexQuestionBankEntry((await index.entry(a, "plus"))!);
    const minus = indexQuestionBankEntry((await index.entry(b, "minus"))!);
    expect(await index.isLastCopy(plus)).toBe(true);
    expect(await index.isLastCopy({ ...minus, path: a, questionId: "plus" })).toBe(false);
    index.close();

    const reopened = await openIndex();
    expect(await reopened.isLastCopy(plus)).toBe(true);
    await writePaper(b, [question("other", stem("x + 5 = 12"))]);
    await reopened.update(b);
    expect(await reopened.isLastCopy(plus)).toBe(false);
    expect(await reopened.isLastCopy({ ...minus, path: a, questionId: "plus" })).toBe(true);
  });

  it("shows both equations and protects the original when the order of operands differs", async () => {
    await writePaper(a, [question("a", "解下列方程并写出过程：x－5＝12。")]);
    await writePaper(b, [question("b", "解下列方程并写出过程：－5x＝12。")]);
    const index = await openIndex();
    const live = indexQuestionBankEntry((await index.entry(a, "a"))!);
    expect(await index.isLastCopy(live)).toBe(true);
    expect(index.search({ query: "解下列方程" }).total).toBe(2);
  });

  it("keeps the position of an inline picture and an empty table cell through replacement and a cache reload", async () => {
    const pair = (prefix: string, first: boolean) => {
      const withStem = (id: string, ...content: unknown[]) => ({
        type: "question", attrs: { id, number: { mode: "auto" } },
        content: [{ type: "questionStem", attrs: { id: id + "_stem" }, content }]
      });
      const paragraph = (id: string, ...content: unknown[]) => ({ type: "paragraph", attrs: { id }, content });
      const box = { type: "imageInline", attrs: { id: prefix + "_box", assetId: prefix, widthPt: 12 } };
      const row = (id: string, values: string[]) => ({
        type: "tableRow", attrs: { id }, content: values.map((value, i) => ({
          type: "tableCell", attrs: { id: id + i }, content: [paragraph(id + i + "_p", ...(value ? [text(value)] : []))]
        }))
      });
      return [
        withStem(prefix + "1", paragraph(prefix + "_number", text("在方框里填一个数字，使这个两位数是七的倍数："),
          ...(first ? [box, text("3")] : [text("3"), box]))),
        withStem(prefix + "2", paragraph(prefix + "_people", text("两组共有十二人，请填写表格中空缺的人数。")),
          { type: "table", attrs: { id: prefix + "_table" }, content: [
            row(prefix + "_header", ["甲组", "乙组"]), row(prefix + "_values", first ? ["5", ""] : ["", "5"])
          ] })
      ];
    };
    await writePaper(a, pair("a", true), [{ id: "a", data: png }]);
    await writePaper(b, pair("b", false), [{ id: "b", data: png }]);
    const index = await openIndex();
    const originals = await Promise.all(["a1", "a2"].map(async id => indexQuestionBankEntry((await index.entry(a, id))!)));
    const queries = ["七的倍数", "两组共有"];
    for (const [i, original] of originals.entries()) {
      expect(await index.isLastCopy(original)).toBe(true);
      expect(index.search({ query: queries[i] }).total).toBe(2);
    }
    index.close();
    const reopened = await openIndex();
    for (const original of originals) expect(await reopened.isLastCopy(original)).toBe(true);
    const modified = (await stat(a)).mtimeMs;
    const documents = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined });
    const [saved] = await documents.keepQuestions(await Promise.all(originals.map(item => reopened.questionToKeep(a, item.questionId, modified))));
    await writePaper(a, [question("new", "换入另一道题")]);
    await reopened.update(a);
    await reopened.update(saved.path);
    await reopened.flush();
    for (const [i, original] of originals.entries()) {
      expect(await reopened.isLastCopy(original)).toBe(false);
      expect(reopened.search({ query: queries[i] }).items.map(item => item.path).sort()).toEqual([b, saved.path].sort());
    }
  });

  it("keeps the two readings of a repeated word distinct across papers and after reopening", async () => {
    const reading = (id: string, first: boolean) => {
      const word = (marked: boolean) => ({ ...text("重"), ...(marked ? { marks: [{ type: "underline" }] } : {}) });
      const content = [text("写出画线字的读音："), word(first), text("新核对货物的"), word(!first), text("量。")];
      return { type: "question", attrs: { id, number: { mode: "auto" } }, content: [
        { type: "questionStem", attrs: { id: id + "_stem" }, content: [{ type: "paragraph", attrs: { id: id + "_p" }, content }] }
      ] };
    };
    await writePaper(a, [reading("a", true)]);
    await writePaper(b, [reading("b", false)]);
    const index = await openIndex();
    const live = indexQuestionBankEntry((await index.entry(a, "a"))!);
    const other = indexQuestionBankEntry((await index.entry(b, "b"))!);
    expect(index.search({ query: "画线字" }).total).toBe(2);
    expect(await index.isLastCopy(live)).toBe(true);
    // Moving the underline in the editor can make the other paper a match before saving.
    expect(await index.isLastCopy({ ...other, path: a, questionId: "a" })).toBe(false);
    index.close();
    const reopened = await openIndex();
    expect(await reopened.isLastCopy(live)).toBe(true);
    await writePaper(b, [reading("b", true)]);
    await reopened.update(b);
    await reopened.flush();
    expect(await reopened.isLastCopy(live)).toBe(false);
    expect(reopened.search({ query: "画线字" }).total).toBe(1);
  });

  it("preserves a group when the same condition applies to different subquestions", async () => {
    const group = (id: string, after: number) => {
      const material = (key: string, value: string) => ({ type: "questionMaterial", attrs: { id: key },
        content: [{ type: "paragraph", attrs: { id: key + "_p" }, content: [text(value)] }] });
      const parts: unknown[] = ["一", "两", "三"].map((count, i) => question(id + i, `此时${count}筐共有几个苹果？`));
      parts.splice(after, 0, material(id + "_more", "每筐再放入两个苹果。"));
      return { type: "questionGroup", attrs: { id, number: { mode: "auto" } }, content: [
        material(id + "_intro", "有三筐苹果，每筐原来有八个。"), { type: "subQuestionList", attrs: { id: id + "_list" }, content: parts }
      ] };
    };
    await writePaper(a, [group("a", 1)]);
    await writePaper(b, [group("b", 2)]);
    const index = await openIndex();
    const live = indexQuestionBankEntry((await index.entry(a, "a"))!);
    expect(index.search({ query: "每筐再放入" }).total).toBe(2);
    expect(await index.isLastCopy(live)).toBe(true);
    await writePaper(b, [group("b", 1)]);
    await index.update(b);
    await index.flush();
    expect(await index.isLastCopy(live)).toBe(false);
    expect(index.search({ query: "每筐再放入" }).total).toBe(1);
  });

  it("checks the current question against saved copies, even when trying several replacements before saving", async () => {
    const index = await openIndex();
    const shared = indexQuestionBankEntry((await index.entry(a, "a1"))!);
    const only = indexQuestionBankEntry((await index.entry(a, "a2"))!);
    expect(await index.isLastCopy(shared)).toBe(false);
    expect(await index.isLastCopy(only)).toBe(true);
    const changed = questionIdentity(question("a1", SHARED.replace("2", "7")), new Map());
    expect(await index.isLastCopy({ ...shared, ...changed })).toBe(true);
    expect(await index.isLastCopy({ ...only, path: b, questionId: "just-inserted" })).toBe(false);
    const edited = questionIdentity(question("edited", only.stem, {}, "img"), new Map([["img", "new"]]));
    expect(await index.isLastCopy({ ...only, path: b, questionId: "edited", ...edited })).toBe(true);
    // The other paper was deleted before the watcher could notify the library.
    await rm(b);
    expect(await index.isLastCopy(shared)).toBe(true);
    await index.setRemoved([{ path: a, questionId: "a2" }], true);
    expect(await index.isLastCopy(only)).toBe(false);
  });

  it("keeps only the selected question and its picture, solutions and tags after the paper changes", async () => {
    const index = await openIndex();
    const q = question("a2", "修改后的反比例函数题，求函数的解析式", { tags: ["函数"], citation: "2025 期中" }, "img");
    const solution = (type: string, value: string) => ({ type, attrs: { id: type }, content: [
      { type: "paragraph", attrs: { id: type + "_p" }, content: [text(value)] }
    ] });
    await writePaper(a, [question("a1", "这一题不用保留"), { ...q, content: [...q.content,
      solution("questionAnswer", "原题答案"), solution("questionAnalysis", "原题解析")] }], [{ id: "img", data: png }]);
    const modified = (await stat(a)).mtimeMs;
    await expect(index.questionToKeep(a, "a2", modified - 1)).rejects.toThrow("变动");
    await expect(index.questionToKeep(a, "missing", modified)).rejects.toThrow("变动");
    const documents = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: () => undefined });
    const [saved] = await documents.keepQuestions([await index.questionToKeep(a, "a2", modified)]);
    const archive = await readChalkLeeArchive(await readFile(saved.path));
    expect(archive.document.content.content.filter(node => node.type === "question")).toHaveLength(1);
    expect(archive.assets[archive.manifest.assets[0].id]).toEqual(png);
    await writePaper(a, [question("a1", "这一题不用保留"), question("a5", "新换上去的题")]);
    await index.update(a);
    await index.update(saved.path);
    await index.flush();
    expect(index.search({ query: "修改后的反比例函数题" }).items).toMatchObject([{
      path: saved.path, answer: "原题答案", analysis: "原题解析", tags: ["函数", "2025年", "九年级"]
    }]);
  });
});

describe("keptQuestionTags", () => {
  it("adds the paper's year and grade unless the question is tagged with one", () => {
    expect(keptQuestionTags(["函数"], [2025], [9])).toEqual(["函数", "2025年", "九年级"]);
    expect(keptQuestionTags(["2024", "初三"], [2025], [8])).toEqual(["2024", "初三"]);
    expect(keptQuestionTags([], [], [])).toEqual([]);
  });
});
