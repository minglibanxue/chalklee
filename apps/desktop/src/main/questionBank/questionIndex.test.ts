import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, pruneChalkLeeProvenance, readChalkLeeArchive, validateChalkLeeSemantics, type ChalkLeeDocument, mergeChalkLeeTextRuns } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { mergeChalkLeeDocuments, splitChalkLeeDocument } from "../../shared/document/combine";
import { prepareQuestionInsertion } from "../../shared/questionBank/questionCopy";
import { indexQuestionBankEntry } from "../../shared/questionBank/search";
import { QuestionBankIndex } from "./questionIndex";
import { PaperReader } from "./paperIndexData";
import { scanWorkspace } from "../workspace/files";
import { openWorkspaceArchiveValidationCache } from "../workspace/archiveValidationCache";
import { encodePng, renderDrawing, ring, triangle } from "../../test-fixtures/png";

const text = (value: string) => ({ type: "text", text: value });
const paragraph = (id: string, ...content: unknown[]) => ({ type: "paragraph", attrs: { id }, content });
const question = (id: string, stem: string, image?: string) => ({
  type: "question",
  attrs: { id, number: { mode: "auto" } },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [
    paragraph(`${id}_p`, text(stem)),
    ...(image ? [{ type: "image", attrs: { id: `${id}_img`, assetId: image, widthPt: 120 } }] : [])
  ] }]
});
const png = (byte: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, byte]);

async function writePaper(file: string, questions: unknown[], assets: Array<{ id: string; data: Uint8Array }> = [], note?: string, knowledgeMarked = false) {
  const document: ChalkLeeDocument = createEmptyChalkLeeDocument(path.basename(file));
  if (note) document.metadata.note = note;
  // Unmarked, as documents made before knowledge was said on its blocks: it is found by their headings.
  if (!knowledgeMarked) delete document.metadata.knowledgeMarked;
  document.content.content = questions as ChalkLeeDocument["content"]["content"];
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, await createChalkLeeArchive(document, assets.map(asset => ({ id: asset.id, path: `assets/${asset.id}.png`, mediaType: "image/png", data: asset.data }))));
}

let root: string;
const indices = new Set<QuestionBankIndex>();
function createIndex(options: ConstructorParameters<typeof QuestionBankIndex>[0] = {}) {
  const index = new QuestionBankIndex(options);
  indices.add(index);
  return index;
}
const changed = vi.fn();
beforeEach(async () => {
  changed.mockClear();
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-question-bank-")));
  await writePaper(path.join(root, "初三", "函数卷.chalklee"), [question("q1", "反比例函数的图象经过点 A", "img1"), question("q2", "二次函数的顶点坐标")], [{ id: "img1", data: png(1) }, { id: "unused", data: png(2) }]);
  await writePaper(path.join(root, "高三", "数列卷.chalklee"), [question("q3", "等比数列的前 n 项和")]);
});
afterEach(async () => { for (const index of indices) index.close(); indices.clear(); await rm(root, { recursive: true, force: true }); });

async function openIndex(options: ConstructorParameters<typeof QuestionBankIndex>[0] = {}, archiveValidationCacheDirectory?: string) {
  const index = createIndex({ changed, rebuildDelayMs: 0, persistDelayMs: 0, ...options });
  await index.open(root, (await scanWorkspace(root, { archiveValidationCacheDirectory })).root, archiveValidationCacheDirectory);
  await index.flush();
  return index;
}

describe("workspace question bank index", () => {
  it("keeps full and short papers searchable across a background scan and cache reload", async () => {
    const large = Array.from({ length: 65 }, (_, n) => question(`q${n}`, `求圆锥体积，半径为${n}厘米`));
    await writePaper(path.join(root, "立体几何.chalklee"), large, [], "期末复习");
    await Promise.all(Array.from({ length: 125 }, (_, n) =>
      writePaper(path.join(root, `练习${n}.chalklee`), [question(`s${n}`, `平移${n}个单位`)])));
    const illustrated = createEmptyChalkLeeDocument("图文练习");
    illustrated.content.content = [question("picture", "在图中标出圆心", "img0")] as ChalkLeeDocument["content"]["content"];
    await writeFile(path.join(root, "图文练习.chalklee"), await createChalkLeeArchive(illustrated, [
      { id: "img0", mediaType: "image/png", path: "assets/img0.png", data: encodePng(renderDrawing(ring, 150, 90, 6)) },
      { id: "img1", mediaType: "image/png", path: "assets/img1.png", data: new Uint8Array(16 * 1024 * 1024) }
    ], { storeCompressedImages: true }));
    const workerPath = fileURLToPath(new URL("./paperWorker.ts", import.meta.url));
    const packed = vi.fn(), exited = vi.fn(), started = vi.fn();
    const reader = new PaperReader(job => {
      started();
      const worker = new Worker(`require("tsx/cjs"); require(${JSON.stringify(workerPath)})`, {
        eval: true, workerData: job, transferList: [job.bytes.buffer]
      });
      worker.on("message", reply => { if (reply.result?.packed) packed(); });
      return worker.once("exit", exited);
    });
    const totals: [number, number][] = [];
    const first = createIndex({
      largePaperReader: reader, rebuildDelayMs: 0,
      changed: ({ status }) => {
        const results = first.search({ query: "", limit: 1 });
        totals.push([status.questionCount, results.total]);
      }
    });
    await first.open(root, (await scanWorkspace(root)).root);
    await first.flush();
    expect(totals.some(([count]) => count > 0 && count < 194)).toBe(true);
    expect(totals.every(([count, found]) => count === found)).toBe(true);
    expect(packed).toHaveBeenCalledOnce();
    expect(exited.mock.calls.length).toBe(started.mock.calls.length);
    const reopened = await openIndex();
    for (const index of [first, reopened]) {
      expect(index.search({ query: "平移" }).total).toBe(125);
      expect(index.search({ query: "圆心" }).items).toMatchObject([{ questionId: "picture", imageCount: 1 }]);
      expect(index.search({ query: "圆锥 期末" }).total).toBe(65);
      expect(index.search({ query: "半径为64" }).items).toMatchObject([{ questionId: "q64", documentNote: "期末复习" }]);
      expect(index.search({ query: "反比例" }).items).toMatchObject([{ questionId: "q1" }]);
    }
  });

  it("indexes and updates large illustrated papers without retaining the reader or losing their notes", async () => {
    const file = path.join(root, "图文.chalklee");
    const document = createEmptyChalkLeeDocument("图文");
    document.metadata.note = "配图练习";
    const figure = encodePng(renderDrawing(ring, 150, 90, 6));
    const assets = [figure, new Uint8Array(16 * 1024 * 1024)].map((data, i) =>
      ({ id: "img" + i, mediaType: "image/png", path: `assets/img${i}.png`, data }));
    const save = async (stem: string) => {
      document.content.content = [question("diagram", stem, "img0")] as ChalkLeeDocument["content"]["content"];
      await writeFile(file, await createChalkLeeArchive(document, assets, { storeCompressedImages: true }));
    };
    const workerPath = fileURLToPath(new URL("./paperWorker.ts", import.meta.url));
    const results: number[] = [];
    const exited = vi.fn();
    const largePaperReader = new PaperReader(job => {
      const worker = new Worker(`require("tsx/cjs"); require(${JSON.stringify(workerPath)})`, {
        eval: true, workerData: job, transferList: [job.bytes.buffer]
      });
      worker.on("message", reply => { if (reply.result) results.push(reply.result.added.size); });
      return worker.once("exit", exited);
    });
    await save("求图中圆环面积");
    const index = await openIndex({ largePaperReader });
    expect(index.search({ query: "圆环" }).items).toMatchObject([{ questionId: "diagram", documentNote: "配图练习" }]);
    await save("求图中阴影面积");
    await index.update(file);
    await index.flush();
    expect(index.search({ query: "圆环" }).total).toBe(0);
    expect(index.search({ query: "阴影" }).total).toBe(1);
    expect(results).toEqual([1, 0]);
    expect(exited).toHaveBeenCalledTimes(2);
  });

  it("recovers a transferred paper on worker failure and discards queued reads after switching workspaces", async () => {
    const location = { path: path.join(root, "高三", "数列卷.chalklee"), relativePath: "高三/数列卷.chalklee", documentTitle: "数列卷" };
    const start = vi.fn(() => new Worker("process.exit(1)", { eval: true }));
    const reader = new PaperReader(job => {
      structuredClone(job.bytes, { transfer: [job.bytes.buffer] });
      return start();
    });
    const first = reader.read(root, location, new Map(), () => true);
    let current = true;
    const queued = reader.read(root, location, new Map(), () => current);
    current = false;
    expect((await first)?.entries).toMatchObject([{ questionId: "q3" }]);
    expect(await queued).toBeUndefined();
    expect(start).toHaveBeenCalledOnce();
  });

  it("finds a lesson missing from a cached paper that placed its explanation and example in columns", async () => {
    const paper = path.join(root, "电路讲义.chalklee");
    await writePaper(paper, [
      { type: "heading", attrs: { id: "key", level: 2 }, content: [text("【考点一】电路分析")] },
      { type: "box", attrs: { id: "cols", kind: "分栏", columns: { count: 2 } }, content: [
        paragraph("words", text("电阻串联后相当于增加了导体的长度，总电阻比任何一个分电阻都大。")),
        question("example", "两个电阻串联后，总电阻是多少？")
      ] }
    ]);
    const index = await openIndex();
    index.close();
    const file = path.join(root, ".chalklee", "question-bank", "index.json");
    const cache = JSON.parse(await readFile(file, "utf8"));
    const old = cache.documents.find((item: { relativePath: string }) => item.relativePath === "电路讲义.chalklee");
    delete old.knowledge;
    delete old.knowledgeRule;
    delete old.knowledgeState;
    await writeFile(file, JSON.stringify(cache));
    const reopened = await openIndex();
    expect(reopened.searchKnowledge({ query: "电阻" }).items).toMatchObject([{ knowledgeId: "key" }]);
    expect((await reopened.knowledgeSnapshot(paper, "key")).nodes.map(node => node.attrs?.id)).toEqual(["key", "words"]);
  });

  it("lists knowledge from saved lectures, keeps it in the cache and reads it back with its pictures", async () => {
    const lecture = path.join(root, "初三", "函数讲义.chalklee");
    await writePaper(lecture, [
      { type: "heading", attrs: { id: "h1", level: 2 }, content: [text("考点一 反比例函数的图象")] },
      paragraph("p1", text("反比例函数的图象是双曲线，k>0 时两支分别在第一、三象限，k<0 时在第二、四象限。")),
      { type: "image", attrs: { id: "fig", assetId: "img9", widthPt: 120 } },
      { ...question("q9", "已知反比例函数的图象经过点 (1, 2)……"), attrs: { id: "q9", number: { mode: "auto" }, tags: ["反比例函数"] } }
    ], [{ id: "img9", data: png(9) }]);
    // Gone through already, a marked lecture is not offered again; a test paper never is.
    await writePaper(path.join(root, "初三", "已整理.chalklee"), [
      { type: "heading", attrs: { id: "m1", level: 2, knowledge: { title: "一次函数的性质", lastBlockId: "m1p" } }, content: [text("方法提炼")] },
      paragraph("m1p", text("k>0 时 y 随 x 的增大而增大，k<0 时 y 随 x 的增大而减小，b 决定与 y 轴交点的位置。"))
    ], [], undefined, true);
    const olderTime = new Date(Date.UTC(2026, 0, 1));
    const newerTime = new Date(Date.UTC(2026, 0, 2));
    await utimes(lecture, olderTime, olderTime);
    await utimes(path.join(root, "初三", "已整理.chalklee"), newerTime, newerTime);
    await writePaper(path.join(root, "初三", "期中.chalklee"), [question("t1", "一次函数的图象"), question("t2", "勾股定理")]);
    const index = await openIndex();
    const found = index.searchKnowledge({ query: "双曲线" });
    expect(found.items).toMatchObject([{ knowledgeId: "h1", title: "考点一 反比例函数的图象", tags: ["反比例函数"], imageCount: 1 }]);
    expect(found.pending).toBe(1);
    expect(index.searchKnowledge({ query: "", documents: ["初三/已整理.chalklee"] })).toMatchObject({
      pending: 0, items: [{ knowledgeId: "m1" }]
    });
    expect(index.searchKnowledge({ query: "", sort: "document" }).items.map(item => item.knowledgeId)).toEqual(["h1", "m1"]);
    expect(index.searchKnowledge({ query: "", sort: "recent" }).items.map(item => item.knowledgeId)).toEqual(["m1", "h1"]);
    expect(index.knowledgeToOrganize({ folders: ["初三"] })).toEqual({ documents: [{ path: lecture, relativePath: "初三/函数讲义.chalklee" }], marked: 1 });
    expect(index.knowledgeToOrganize({ folders: ["初二"] }).documents).toEqual([]);
    expect(index.searchKnowledge({ query: "一次函数" }).items).toMatchObject([{ knowledgeId: "m1", title: "一次函数的性质", marked: true }]);
    expect(found.facets.tagTree?.used).toEqual(["反比例函数"]);
    const snapshot = await index.knowledgeSnapshot(lecture, "h1");
    expect(snapshot.nodes.map(node => node.attrs?.id)).toEqual(["h1", "p1", "fig"]);
    expect(snapshot.assets.map(asset => asset.id)).toEqual(["img9"]);
    expect(snapshot.document.content.content).toHaveLength(3);
    await expect(index.knowledgeSnapshot(lecture, "q9")).rejects.toThrow("这段知识已不存在");
    index.close();

    const reopened = await openIndex();
    const listed = reopened.searchKnowledge({ query: "" });
    expect(listed.items.map(item => item.knowledgeId).sort()).toEqual(["h1", "m1"]);
    expect(listed.pending).toBe(1);
    // Both lectures are in 初三, so their knowledge is for 九年级.
    expect(listed.facets.grades).toEqual([{ value: 9, count: 2 }]);
    reopened.close();

    // Knowledge cached before it had grades is read again from its document.
    const file = path.join(root, ".chalklee", "question-bank", "index.json");
    const cache = JSON.parse(await readFile(file, "utf8"));
    for (const document of cache.documents) for (const entry of document.knowledge ?? []) { delete entry.ownGrades; delete entry.autoGrades; }
    await writeFile(file, JSON.stringify(cache));
    const older = await openIndex();
    expect(older.searchKnowledge({ query: "", grade: 9 }).items.map(item => item.knowledgeId).sort()).toEqual(["h1", "m1"]);
  });

  it("finds a document's questions by its note, lists the note for file searches and keeps it in the cache once", async () => {
    const paper = path.join(root, "初三", "期中.chalklee");
    await writePaper(paper, [question("q4", "一次函数的图象"), question("q5", "勾股定理")], [], "实验中学 2024 秋季期中，均分 78");
    const fixedTime = new Date(Date.UTC(2026, 0, 1));
    await utimes(paper, fixedTime, fixedTime);
    const first = await openIndex();
    expect(first.search({ query: "实验中学" }).items.map(item => item.questionId).sort()).toEqual(["q4", "q5"]);
    expect(first.search({ query: "实验中学 勾股" }).items.map(item => item.questionId)).toEqual(["q5"]);
    expect(first.documentNotes()).toEqual([{ path: paper, note: "实验中学 2024 秋季期中，均分 78" }]);
    await first.flush();
    first.close();
    const cache = JSON.parse(await readFile(path.join(root, ".chalklee", "question-bank", "index.json"), "utf8"));
    const cached = cache.documents.find((document: { relativePath: string }) => document.relativePath === "初三/期中.chalklee");
    expect(cached.note).toBe("实验中学 2024 秋季期中，均分 78");
    expect(JSON.stringify(cached.entries)).not.toContain("实验中学");
    const reopened = await openIndex();
    expect(reopened.search({ query: "实验中学" }).total).toBe(2);
    expect(reopened.documentNotes()).toEqual([{ path: paper, note: "实验中学 2024 秋季期中，均分 78" }]);
  });

  it("finds a question by the teacher's note on it", async () => {
    const noted = { ...question("q6", "相似三角形的判定"), attrs: { id: "q6", number: { mode: "auto" }, note: "3 班错得多，讲评时多讲对应边" } };
    await writePaper(path.join(root, "初三", "讲评.chalklee"), [noted, question("q7", "圆周角定理")]);
    const index = await openIndex();
    const found = index.search({ query: "讲评时多讲" }).items;
    expect(found.map(item => item.questionId)).toEqual(["q6"]);
    expect(found[0].note).toBe("3 班错得多，讲评时多讲对应边");
  });

  it("finds questions by their citation, and a copy taken out of its paper carries the paper's citation", async () => {
    const paper = path.join(root, "初三", "二模.chalklee");
    const document = createEmptyChalkLeeDocument("二模");
    document.metadata.citation = "2018 蛟川二模";
    document.content.content = [
      { ...question("q8", "若 a、b 满足"), attrs: { id: "q8", number: { mode: "auto" }, citation: "2016 保送" } },
      question("q9", "已知非负数 a、b、c")
    ] as ChalkLeeDocument["content"]["content"];
    await writeFile(paper, await createChalkLeeArchive(document, []));
    const index = await openIndex();
    expect(index.search({ query: "蛟川" }).items.map(item => [item.questionId, item.citation])).toEqual([["q9", "2018 蛟川二模"]]);
    expect(index.search({ query: "保送" }).items.map(item => [item.questionId, item.citation])).toEqual([["q8", "2016 保送"]]);
    expect((await index.snapshot(paper, "q9")).node.attrs.citation).toBe("2018 蛟川二模");
    expect((await index.snapshot(paper, "q8")).node.attrs.citation).toBe("2016 保送");
  });

  it("says whether a copy's type is told by its paper or only read from its shape", async () => {
    const paper = path.join(root, "初三", "期末.chalklee");
    const document = createEmptyChalkLeeDocument("期末");
    document.content.content = [
      question("q11", "计算下列各题"),
      { type: "heading", attrs: { id: "h1", level: 2 }, content: [{ type: "text", text: "三、解答题（共 3 小题）" }] },
      question("q12", "已知二次函数的图象经过点 A")
    ] as ChalkLeeDocument["content"]["content"];
    await writeFile(paper, await createChalkLeeArchive(document, []));
    const index = await openIndex();
    expect((await index.snapshot(paper, "q11")).typeGiven).toBe(false);
    expect((await index.snapshot(paper, "q12")).typeGiven).toBe(true);
  });

  it("takes a paper's citation from its file's name where the teacher wrote none", async () => {
    const paper = path.join(root, "初三", "2018年宁波市蛟川书院二模数学试卷（解析版）.chalklee");
    const document = createEmptyChalkLeeDocument("二模");
    document.content.content = [question("q10", "已知实数 x、y")] as ChalkLeeDocument["content"]["content"];
    await writeFile(paper, await createChalkLeeArchive(document, []));
    const index = await openIndex();
    expect(index.search({ query: "实数" }).items.map(item => item.citation)).toEqual(["2018 宁波蛟川二模"]);
    expect((await index.snapshot(paper, "q10")).node.attrs.citation).toBe("2018 宁波蛟川二模");
  });

  it.each([true, false])("opens a copied workspace with existing cache=%s and returns paths in the copy", async keepCache => {
    const fixedTime = new Date(Date.UTC(2026, 0, 1));
    for (const file of ["初三/函数卷.chalklee", "高三/数列卷.chalklee"]) await utimes(path.join(root, file), fixedTime, fixedTime);
    const source = await openIndex();
    const [entry] = source.search({ query: "反比例" }).items;
    await source.writeBasket([{ relativePath: entry.relativePath, questionId: entry.questionId, contentHash: entry.contentHash, addedAt: 1, insertedInto: [] }]);
    await source.writeTagTree({ groups: [{ id: "math", name: "知识点", children: ["函数"] }], tags: [] });
    await source.flush();
    source.close();
    const copied = `${root}-copy`;
    let clone: QuestionBankIndex | undefined;
    try {
      await cp(root, copied, { recursive: true, preserveTimestamps: true });
      if (!keepCache) await rm(path.join(copied, ".chalklee"), { recursive: true });
      const before = await readFile(path.join(copied, entry.relativePath));
      const changes = vi.fn();
      clone = createIndex({ changed: changes, rebuildDelayMs: 0 });
      await clone.open(copied, (await scanWorkspace(copied)).root);
      await clone.flush();
      expect(changes.mock.calls[0][0].status.state).toBe(keepCache ? "ready" : "indexing");
      const result = clone.search({ query: "反比例" });
      expect(result.total).toBe(1);
      expect(result.status).toMatchObject({ state: "ready", questionCount: 3, failedDocuments: 0 });
      expect(result.items[0].path).toBe(path.join(copied, entry.relativePath));
      expect((await clone.snapshot(result.items[0].path, entry.questionId)).assets.map(asset => asset.id)).toEqual(["img1"]);
      expect(await readFile(path.join(copied, entry.relativePath))).toEqual(before);
      if (keepCache) {
        expect((await clone.readBasket())[0]).toMatchObject({ status: "ready", entry: { path: path.join(copied, entry.relativePath) } });
        expect((await clone.readTagTree()).groups[0].name).toBe("知识点");
      } else {
        expect(await clone.readBasket()).toEqual([]);
        expect(await clone.readTagTree()).toEqual({ groups: [], tags: [] });
      }
    } finally { clone?.close(); await rm(copied, { recursive: true, force: true }); }
  });

  it("keeps per-question regions through cache restore and refreshes after a correction", async () => {
    const file = path.join(root, "宁波", "练习.chalklee");
    const first = question("local", "计算三角形的面积。");
    const other = question("other", "北京到杭州的路程是多少？");
    await writePaper(file, [first, { ...other, attrs: { ...other.attrs, region: "上海" } }]);
    const fresh = await openIndex();
    expect(fresh.search({ query: "", region: "浙江" }).items.map(q => q.questionId)).toEqual(["local"]);
    fresh.close();
    const reopened = await openIndex();
    expect(reopened.search({ query: "", region: "上海" }).items).toMatchObject([{ ownRegion: "上海", autoRegion: "浙江/宁波" }]);
    await writePaper(file, [first, other]);
    await reopened.update(file);
    await reopened.flush();
    expect(reopened.search({ query: "", region: "浙江/宁波" }).total).toBe(2);
    expect(reopened.search({ query: "", region: "上海" }).total).toBe(0);
  });

  it("rebuilds an outdated cache without touching papers, basket or tag groups", async () => {
    const directory = path.join(root, ".chalklee", "question-bank");
    await mkdir(directory, { recursive: true });
    const outdated = JSON.stringify({ version: 35, documents: [] });
    const basket = JSON.stringify({ version: 1, items: [{ relativePath: "高三/数列卷.chalklee", questionId: "q3", contentHash: "old-hash", addedAt: 1, insertedInto: ["组卷.chalklee"] }] });
    const tags = JSON.stringify({ version: 1, groups: [{ id: "k", name: "知识点", children: ["等比"] }], tags: ["待整理"] });
    const paper = path.join(root, "高三", "数列卷.chalklee"), before = await readFile(paper);
    await writeFile(path.join(directory, "index.json"), outdated);
    await writeFile(path.join(directory, "basket.json"), basket);
    await writeFile(path.join(directory, "tags.json"), tags);
    const index = await openIndex();
    expect(index.search({ query: "等比" }).items[0].questionId).toBe("q3");
    expect((await index.readBasket())[0]).toMatchObject({ questionId: "q3", status: "changed", insertedInto: ["组卷.chalklee"] });
    expect((await index.readTagTree()).groups[0].name).toBe("知识点");
    expect(await readFile(paper)).toEqual(before);
    const cache = JSON.parse(await readFile(path.join(directory, "index.json"), "utf8"));
    expect(cache.version).toBe(36);
    expect(cache.documents).toHaveLength(2);
    expect(await readFile(path.join(directory, "basket.json"), "utf8")).toBe(basket);
    expect(await readFile(path.join(directory, "tags.json"), "utf8")).toBe(tags);
  });

  it("rebuilds a corrupt JSON cache and retries a failed paper after it is repaired", async () => {
    const directory = path.join(root, ".chalklee", "question-bank");
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "index.json"), "incomplete JSON");
    const broken = path.join(root, "坏卷.chalklee");
    await writeFile(broken, "incomplete archive");
    const index = await openIndex();
    expect(index.search({ query: "函数" }).total).toBe(2);
    expect(index.search({ query: "" }).status).toMatchObject({ state: "ready", failedDocuments: 1 });
    expect(JSON.parse(await readFile(path.join(directory, "index.json"), "utf8")).version).toBe(36);
    await writePaper(broken, [question("fixed", "修复后的题目")]);
    await index.update(broken);
    await index.flush();
    expect(index.search({ query: "修复" }).items[0].questionId).toBe("fixed");
    expect(index.search({ query: "" }).status.failedDocuments).toBe(0);
  });

  it("indexes every ChalkLee and skips unchanged files in the current cache", async () => {
    const series = path.join(root, "高三", "数列卷.chalklee");
    const fixedTime = new Date(Date.UTC(2026, 0, 1));
    await utimes(series, fixedTime, fixedTime);
    const index = await openIndex();
    const result = index.search({ query: "函数" });
    expect(result.items.map(item => [item.relativePath, item.questionId])).toEqual([["初三/函数卷.chalklee", "q1"], ["初三/函数卷.chalklee", "q2"]]);
    expect(result.status).toMatchObject({ state: "ready", indexedDocuments: 2, totalDocuments: 2, questionCount: 3, failedDocuments: 0 });
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ status: expect.objectContaining({ state: "ready" }) }));
    const cache = JSON.parse(await readFile(path.join(root, ".chalklee", "question-bank", "index.json"), "utf8"));
    expect(cache.documents.map((document: { relativePath: string }) => document.relativePath).sort()).toEqual(["初三/函数卷.chalklee", "高三/数列卷.chalklee"]);

    // Same size and time but unreadable bytes: only the cache can still answer.
    const size = (await stat(series)).size;
    await writeFile(series, new Uint8Array(size));
    await utimes(series, fixedTime, fixedTime);
    const cachedIndex = createIndex({ rebuildDelayMs: 0 });
    await cachedIndex.open(root, (await scanWorkspace(root)).root);
    expect(cachedIndex.search({ query: "等比" }).items.map(item => item.questionId)).toEqual(["q3"]);
    // A basket pick must not trust size and mtime after the paper was replaced.
    expect(await cachedIndex.entry(series, "q3")).toBeNull();
    await cachedIndex.shutdown();
  });

  it("reuses unchanged basket entries after reopening and rechecks edited or removed papers", async () => {
    const file = path.join(root, "高三", "数列卷.chalklee");
    const initial = await openIndex();
    const old = await initial.entry(file, "q3");
    await initial.shutdown();
    const index = await openIndex();
    const ready = index.search({ query: "等比" });
    expect(await index.entry(file, "q3")).toEqual(old);
    await index.flush();
    expect(index.searchIfChanged({ query: "等比" }, ready.searchVersion!)).toBeNull();
    await writePaper(file, [question("q3", "刚保存的等差数列")]);
    expect(await index.entry(file, "q3")).toMatchObject({ stem: "刚保存的等差数列" });
    await rm(file);
    expect(await index.entry(file, "q3")).toBeNull();
    await index.shutdown();
  });

  it("repairs damaged packed question pages from the saved paper", async () => {
    const paper = path.join(root, "长卷.chalklee");
    await writePaper(paper, Array.from({ length: 81 }, (_, n) => question("large" + n, "长卷练习" + n)));
    await openIndex();
    const file = path.join(root, ".chalklee", "question-bank", "index.json");
    const cache = JSON.parse(await readFile(file, "utf8"));
    const stored = cache.documents.find((doc: { relativePath: string }) => doc.relativePath === "长卷.chalklee");
    expect(stored.pages.length).toBeGreaterThan(1);
    stored.pages[1] = "corrupt";
    await writeFile(file, JSON.stringify(cache));
    const repaired = await openIndex();
    expect(repaired.search({ query: "长卷练习" }).total).toBe(81);
    expect((await repaired.entry(paper, "large80"))?.stem).toBe("长卷练习80");
  });

  it.each([false, true])("protects separate crops even of similar drawings with scan cache=%s", async cached => {
    const stem = "如图所示，用弹簧测力计拉着木块在水平桌面上做匀速直线运动，下列说法正确的是";
    const figure = (drawing: typeof ring, width: number, height: number, margin: number) => [{ id: "fig", data: encodePng(renderDrawing(drawing, width, height, margin)) }];
    await writePaper(path.join(root, "物理", "原卷.chalklee"), [question("o1", stem, "fig")], figure(ring, 120, 90, 6));
    await writePaper(path.join(root, "物理", "重印.chalklee"), [question("r1", stem, "fig")], figure(ring, 260, 195, 30));
    await writePaper(path.join(root, "物理", "另一卷.chalklee"), [question("x1", stem, "fig")], figure(triangle, 120, 90, 6));
    const index = await openIndex({}, cached ? path.join(root, ".archive-validation") : undefined);
    const groups = index.search({ query: "弹簧测力计" }).items.map(item => [item.questionId, ...item.duplicates.map(copy => copy.questionId)].sort().join(" "));
    expect(groups.sort()).toEqual(["o1", "r1", "x1"]);
    const original = indexQuestionBankEntry((await index.entry(path.join(root, "物理", "原卷.chalklee"), "o1"))!);
    const different = indexQuestionBankEntry((await index.entry(path.join(root, "物理", "另一卷.chalklee"), "x1"))!);
    expect(await index.isLastCopy(original)).toBe(true);
    expect(await index.isLastCopy(different)).toBe(true);
    expect((await index.orphans([original.path], true)).questions.map(q => q.questionId)).toEqual(["o1"]);
  });

  it("follows saves, additions and removals", async () => {
    const index = await openIndex();
    const now = Date.now();
    expect(await index.overview(now)).toMatchObject({ documents: 2, questions: 3, recentDocuments: 2, recentQuestions: 3 });
    const file = path.join(root, "高三", "数列卷.chalklee");
    expect(index.search({ query: "等比" }).total).toBe(1);
    await writePaper(file, [question("q3", "等差数列的通项公式")]);
    await index.update(file);
    await index.flush();
    expect(index.search({ query: "等比" }).total).toBe(0);
    expect(index.search({ query: "等差" }).items.map(item => item.questionId)).toEqual(["q3"]);

    const added = path.join(root, "高三", "新卷.chalklee");
    await writePaper(added, [question("q4", "等差中项")]);
    await index.update(added);
    expect(await index.overview(now)).toMatchObject({ documents: 3, recentDocuments: 3 });
    await index.flush();
    expect(await index.overview(now)).toMatchObject({ questions: 4, recentQuestions: 4 });
    expect(index.search({ query: "等差" }).total).toBe(2);
    expect(index.search({ query: "" }).status.totalDocuments).toBe(3);

    await index.remove(path.join(root, "高三"));
    expect(await index.overview(now)).toMatchObject({ documents: 1, recentDocuments: 1 });
    await index.flush();
    expect(await index.overview(now)).toMatchObject({ questions: 2, recentQuestions: 2 });
    expect(index.search({ query: "等差" }).total).toBe(0);
    expect(index.search({ query: "" }).status).toMatchObject({ totalDocuments: 1, questionCount: 2 });
  });

  it("updates a saved paper and removes one without rewriting the base cache; reopening uses the correct questions", async () => {
    const index = await openIndex();
    const base = path.join(root, ".chalklee", "question-bank", "index.json");
    const before = await readFile(base);
    const file = path.join(root, "高三", "数列卷.chalklee");
    const removed = path.join(root, "初三", "函数卷.chalklee");
    await writePaper(file, [question("q3", "新题：等差数列的通项公式")]);
    await index.update(file);
    await rm(removed);
    await index.remove(removed);
    await index.flush();
    expect(await readFile(base)).toEqual(before);
    const reopened = await openIndex();
    expect(reopened.search({ query: "" }).items.map(item => item.stem)).toEqual(["新题：等差数列的通项公式"]);
    expect(reopened.search({ query: "" }).status.totalDocuments).toBe(1);
    // A damaged delta is only a cache failure, never a lost paper.
    await writeFile(path.join(path.dirname(base), "index-changes.json"), "incomplete");
    const repaired = await openIndex();
    expect(repaired.search({ query: "等差数列" }).total).toBe(1);
    expect(repaired.search({ query: "函数" }).total).toBe(0);
  });

  it("ignores a previous delta after a large batch compacts the cache", async () => {
    const index = await openIndex();
    const directory = path.join(root, ".chalklee", "question-bank");
    const original = path.join(root, "高三", "数列卷.chalklee");
    await writePaper(original, [question("q3", "第一次修改的题目")]);
    await index.update(original); await index.flush();
    const oldOverlay = await readFile(path.join(directory, "index-changes.json"));
    const files = Array.from({ length: 129 }, (_, n) => path.join(root, `书卷${n}.chalklee`));
    await Promise.all(files.map((file, n) => writePaper(file, [question(`q${n}`, `批量整理后的第${n}题`)])));
    await writePaper(original, [question("q3", "最后一次修改的题目")]);
    await Promise.all([...files, original].map(file => index.update(file))); await index.flush();
    // Simulate a stop after the new base was written but before the previous
    // overlay was removed. Its old base id must not shadow the current paper.
    await writeFile(path.join(directory, "index-changes.json"), oldOverlay);
    const reopened = await openIndex();
    expect(reopened.search({ query: "最后一次修改" }).total).toBe(1);
    expect(reopened.search({ query: "第一次修改" }).total).toBe(0);
    expect(reopened.search({ query: "批量整理后" }).total).toBe(129);
  });

  it("keeps independent packed questions in order as a copy appears, moves and disappears", async () => {
    const a = path.join(root, "主卷.chalklee"), b = path.join(root, "副卷.chalklee");
    const stem = (n: number) => `一块矩形草坪的面积为 ${n} 平方米，请写出其长和宽的一组可能取值。`;
    const originals = Array.from({ length: 130 }, (_, i) => question("row" + i, stem(i + 100)));
    await writePaper(a, originals);
    const index = await openIndex();
    const rows = (bank: QuestionBankIndex) => bank.search({ query: "矩形草坪", limit: 200 }).items;
    const expected = originals.map(q => q.attrs.id);
    expect(rows(index).map(q => q.questionId)).toEqual(expected);
    for (const i of [64, 5]) {
      await writePaper(b, [question("copy", stem(i + 100))]);
      await index.update(b);
      const copies = index.copies(b, "copy");
      expect(copies.map(q => q.questionId)).toEqual(["copy", expected[i]]);
      expect(index.copies(a, "row129").map(q => q.questionId)).toEqual(["row129"]);
      expect(rows(index)).toHaveLength(expected.length);
      expect(rows(index).filter(q => q.duplicates.length)).toHaveLength(1);
    }
    await index.flush();
    const reopened = await openIndex();
    expect(reopened.copies(a, "row5").map(q => q.questionId)).toEqual(["row5", "copy"]);
    await reopened.remove(b);
    await reopened.flush();
    expect(rows(reopened).map(q => q.questionId)).toEqual(expected);
    expect(rows(reopened).every(q => !q.duplicates.length)).toBe(true);
  });

  it("keeps differing words apart as neighbouring questions change", async () => {
    const a = path.join(root, "甲.chalklee"), b = path.join(root, "乙.chalklee");
    const stem = "下列关于光合作用和呼吸作用的说法中，正确的是哪一项，请根据所学知识作出判断";
    const neighbour = "同一套试卷的第123道题，请根据已知条件列出计算过程";
    await writePaper(a, [question("a0", neighbour), question("a1", stem)]);
    await writePaper(b, [question("b0", neighbour), question("b1", stem.replace("光合作用", "光台作用"))]);
    const index = await openIndex();
    expect(index.search({ query: "呼吸作用" }).total).toBe(2);
    await writePaper(b, [question("b0", neighbour.replace("123", "456")), question("b1", stem.replace("光合作用", "光台作用"))]);
    await index.update(b); await index.flush();
    expect(index.search({ query: "呼吸作用" }).total).toBe(2);
    await writePaper(b, [question("b0", neighbour), question("b1", stem.replace("光合作用", "光台作用"))]);
    await index.update(b); await index.flush();
    expect(index.search({ query: "呼吸作用" }).total).toBe(2);
  });

  it("settles a burst of updates and does not bring a removed paper back into the index", async () => {
    const index = await openIndex();
    const files = Array.from({ length: 12 }, (_, i) => path.join(root, `新增-${i}.chalklee`));
    await Promise.all(files.map((file, i) => writePaper(file, [question(`q${i}`, `批量新增题目第${i}题`)])));
    const updates = files.flatMap(file => [index.update(file), index.update(file)]);
    await rm(files[11]);
    await index.remove(files[11]);
    await Promise.all(updates);
    await index.flush();
    expect(index.search({ query: "批量新增题目" }).total).toBe(11);
    expect(index.search({ query: "" }).status.totalDocuments).toBe(13);
    const reopened = await openIndex();
    expect(reopened.search({ query: "批量新增题目" }).total).toBe(11);
  });

  it("uses scanned creation times for cached papers and expires the weekly overview at the boundary", async () => {
    const firstIndex = await openIndex();
    firstIndex.close();
    const { root: tree } = await scanWorkspace(root);
    const oldest = Date.UTC(2026, 0, 1), newer = oldest + 86_400_000, week = 7 * 86_400_000;
    for (const folder of tree.children) {
      if (folder.kind !== "directory") continue;
      for (const file of folder.children) {
        if (file.kind === "file") file.createdAt = folder.name === "初三" ? oldest : newer;
      }
    }
    const index = createIndex();
    await index.open(root, tree);
    expect(await index.overview(oldest + week - 1)).toMatchObject({ documents: 2, questions: 3, recentDocuments: 2, recentQuestions: 3 });
    expect(await index.overview(oldest + week)).toMatchObject({ recentDocuments: 1, recentQuestions: 1 });
    expect(await index.overview(newer + week)).toMatchObject({ recentDocuments: 0, recentQuestions: 0 });
    expect(await index.overview(oldest + week - 1)).toMatchObject({ recentDocuments: 2, recentQuestions: 3 });
  });

  it("returns a saved question with only the images it references", async () => {
    const index = await openIndex();
    const snapshot = await index.snapshot(path.join(root, "初三", "函数卷.chalklee"), "q1");
    expect(snapshot.location).toMatchObject({ relativePath: "初三/函数卷.chalklee", documentTitle: "函数卷", questionId: "q1", number: "1" });
    expect(snapshot.node).toMatchObject({ type: "question", attrs: { id: "q1" } });
    expect(snapshot.assets.map(asset => [asset.id, asset.mediaType, new Uint8Array(asset.data)[4]])).toEqual([["img1", "image/png", 1]]);
    await expect(index.snapshot(path.join(root, "初三", "函数卷.chalklee"), "gone")).rejects.toThrow("题目已不存在");
    await expect(index.snapshot(path.join(root, "..", "outside.chalklee"), "q1")).rejects.toThrow();
  });

  it("defers solution-only pictures in folded previews, including inside a question group", async () => {
    const paper = path.join(root, "图文题组.chalklee");
    const image = (id: string, assetId: string) => ({ type: "image", attrs: { id, assetId, widthPt: 120 } });
    const sub = question("sub", "结合材料解答。", "stem");
    await writePaper(paper, [{
      type: "questionGroup", attrs: { id: "group", number: { mode: "auto" } }, content: [
        { type: "questionMaterial", attrs: { id: "material" }, content: [image("material-figure", "shared")] },
        { type: "subQuestionList", attrs: { id: "sub-list" }, content: [{ ...sub, content: [
          ...sub.content,
          { type: "questionAnswer", attrs: { id: "answer" }, content: [image("answer-figure", "answer"), image("repeat", "shared")] },
          { type: "questionAnalysis", attrs: { id: "analysis" }, content: [image("analysis-figure", "analysis")] }
        ] }] }
      ]
    }], ["analysis", "answer", "shared", "stem", "unused"].map((id, index) => ({ id, data: png(index) })));
    const index = await openIndex();
    const preview = await index.snapshot(paper, "group", false);
    const full = await index.snapshot(paper, "group");
    expect(preview.node).toEqual(full.node);
    expect(preview.location).toEqual(full.location);
    expect(preview.assets.map(asset => asset.id)).toEqual(["shared", "stem"]);
    expect(preview.deferredAssetIds).toEqual(["analysis", "answer"]);
    expect(full.deferredAssetIds).toBeUndefined();
    expect(full.assets.map(asset => [asset.id, new Uint8Array(asset.data)[4]])).toEqual([
      ["analysis", 0], ["answer", 1], ["shared", 2], ["stem", 3]
    ]);
  });

  it("refreshes cached figures when a paper is replaced with the same size and modified time", async () => {
    const paper = path.join(root, "初三", "函数卷.chalklee");
    const fixedTime = new Date(Date.UTC(2026, 0, 1));
    const document = createEmptyChalkLeeDocument("函数卷");
    document.content.content = [question("q1", "反比例函数的图象", "img1")] as ChalkLeeDocument["content"]["content"];
    const saveFigure = async (file: string, byte: number) => {
      const archive = await createChalkLeeArchive(document, [{ id: "img1", path: "assets/img1.png", mediaType: "image/png", data: png(byte) }]);
      const zip = await JSZip.loadAsync(archive);
      // Store entries without compression so changing the figure hash cannot change the archive length.
      await writeFile(file, await zip.generateAsync({ type: "uint8array", compression: "STORE" }));
      await utimes(file, fixedTime, fixedTime);
      return stat(file);
    };
    const before = await saveFigure(paper, 1);
    const index = await openIndex();
    const thumbnailByte = async () => new Uint8Array((await index.thumbnail(paper, "q1"))!.data)[4];
    expect(await thumbnailByte()).toBe(1);

    const replacement = path.join(root, "replacement.chalklee");
    const after = await saveFigure(replacement, 2);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    expect(after.size).toBe(before.size);
    await rename(replacement, paper);
    expect(await thumbnailByte()).toBe(2);
  });

  it("validates a changed archive in full before previewing, even if its size and modified time match the scanned file", async () => {
    const paper = path.join(root, "初三", "函数卷.chalklee");
    const directory = path.join(root, ".archive-validation");
    const zip = await JSZip.loadAsync(await readFile(paper));
    const bytes = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
    const timestamp = new Date(Date.UTC(2026, 0, 1));
    await writeFile(paper, bytes);
    await utimes(paper, timestamp, timestamp);
    const before = await stat(paper);
    const workspace = await scanWorkspace(root, { archiveValidationCacheDirectory: directory });
    const cache = await openWorkspaceArchiveValidationCache(directory, root);
    expect(cache.has(createHash("sha256").update(bytes).digest("hex"))).toBe(true);
    const index = createIndex();
    await index.open(root, workspace.root, directory);
    expect((await index.snapshot(paper, "q1", false)).assets.map(asset => asset.id)).toEqual(["img1"]);

    // This change leaves the requested picture intact but breaks another asset in the same archive.
    zip.file("assets/unused.png", png(3));
    const replacement = path.join(root, "replacement.chalklee");
    await writeFile(replacement, await zip.generateAsync({ type: "uint8array", compression: "STORE" }));
    await utimes(replacement, timestamp, timestamp);
    const after = await stat(replacement);
    expect(after.size).toBe(before.size);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    await rename(replacement, paper);
    await expect(index.snapshot(paper, "q1", false)).rejects.toThrow("素材校验失败：assets/unused.png");
  });

  it("keeps the basket per workspace and reports changed, moved and missing questions", async () => {
    const index = await openIndex();
    const [q1] = index.search({ query: "反比例" }).items;
    const [q3] = index.search({ query: "等比" }).items;
    const saved = await index.writeBasket([
      { relativePath: q1.relativePath, questionId: q1.questionId, contentHash: q1.contentHash, addedAt: 1, insertedInto: ["新卷.chalklee", "新卷.chalklee"] },
      { relativePath: q3.relativePath, questionId: q3.questionId, contentHash: q3.contentHash, addedAt: 2, insertedInto: [] },
      { relativePath: "../escape.chalklee", questionId: "x", contentHash: "1", addedAt: 3, insertedInto: [] }
    ]);
    expect(saved.map(item => [item.questionId, item.status, item.insertedInto])).toEqual([["q1", "ready", ["新卷.chalklee"]], ["q3", "ready", []]]);
    expect((await index.readBasket()).map(item => item.entry?.stem)).toEqual(["反比例函数的图象经过点 A", "等比数列的前 n 项和"]);

    await writePaper(path.join(root, "初三", "函数卷.chalklee"), [question("q1", "反比例函数的图象经过点 B")]);
    await rename(path.join(root, "高三", "数列卷.chalklee"), path.join(root, "数列卷（移动）.chalklee"));
    const reopened = await openIndex();
    expect((await reopened.readBasket()).map(item => [item.questionId, item.status, item.relativePath])).toEqual([
      ["q1", "changed", "初三/函数卷.chalklee"],
      ["q3", "ready", "数列卷（移动）.chalklee"]
    ]);
    await writePaper(path.join(root, "初三", "函数卷.chalklee"), [question("q2", "二次函数的顶点坐标")]);
    const afterDelete = await openIndex();
    expect((await afterDelete.readBasket())[0]).toMatchObject({ questionId: "q1", status: "missing", entry: null });
  });

  it("takes a subquestion into the basket by itself, with its group's material and its share of the summary answer", async () => {
    const paper = path.join(root, "一年级", "第十三周练习.chalklee");
    const sub = (id: string, label: string, stem: string) => ({ type: "question", attrs: { id, number: { mode: "fixed", label } },
      content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, text(stem))] }] });
    const worksheet = (second: string) => ({ type: "questionGroup", attrs: { id: "g1", number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: "g1_m" }, content: [paragraph("g1_mp", text("选一选。画“√”。"))] },
      { type: "subQuestionList", attrs: { id: "g1_l" }, content: [sub("s1", "(1)", "猜一猜，下图中哪个点是 17？"), sub("s2", "(2)", second)] },
      { type: "questionAnswer", attrs: { id: "g1_a" }, content: [paragraph("g1_ap", text("（1）乙（2）17"))] }
    ] });
    await writePaper(paper, [question("q0", "数一数"), worksheet("小玲用 7 颗珠子表示一个数，这个数是多少？")]);
    const index = await openIndex();
    const entry = (await index.entry(paper, "s2"))!;
    expect(entry).toMatchObject({ questionId: "s2", partOf: "g1", number: "2(2)", group: true, subQuestionCount: 1, answer: expect.stringContaining("17") });
    expect(entry.answer).not.toContain("乙");
    const [item] = await index.writeBasket([{ relativePath: entry.relativePath, questionId: "s2", groupId: "g1", contentHash: entry.contentHash, addedAt: 1, insertedInto: [] }]);
    expect(item).toMatchObject({ status: "ready", groupId: "g1", entry: { questionId: "s2", partOf: "g1" } });

    const snapshot = await index.snapshot(paper, "s2", true, true);
    expect(snapshot.contentHash).toBe(entry.contentHash);
    expect(snapshot.node.type).toBe("questionGroup");
    const list = (snapshot.node.content as Array<{ type: string; content?: Array<{ attrs: { id: string } }> }>).find(child => child.type === "subQuestionList")!;
    expect(list.content!.map(child => child.attrs.id)).toEqual(["s2"]);
    // Read without `part`, a subquestion is still itself alone, as the whiteboard shows it.
    expect((await index.snapshot(paper, "s2")).node.type).toBe("question");

    const moved = path.join(root, "第十三周练习.chalklee");
    await rename(paper, moved);
    const afterMove = await openIndex();
    const followed = await afterMove.readBasket();
    expect(followed[0]).toMatchObject({ status: "ready", relativePath: "第十三周练习.chalklee", groupId: "g1" });
    // The app saves the basket as it now reads.
    await afterMove.writeBasket(followed);
    await writePaper(moved, [question("q0", "数一数"), worksheet("小玲用 8 颗珠子表示一个数，这个数是多少？")]);
    expect((await (await openIndex()).readBasket())[0]).toMatchObject({ status: "changed", relativePath: "第十三周练习.chalklee" });
    await writePaper(moved, [question("q0", "数一数")]);
    expect((await (await openIndex()).readBasket())[0]).toMatchObject({ status: "missing", entry: null });
  });

  it("keeps knowledge in the basket among its questions, saved where a version knowing only questions passes it over", async () => {
    const lecture = path.join(root, "初三", "函数讲义.chalklee");
    await writePaper(lecture, [
      { type: "heading", attrs: { id: "h1", level: 2 }, content: [text("考点一 反比例函数的图象")] },
      paragraph("p1", text("反比例函数的图象是双曲线，k>0 时两支分别在第一、三象限，k<0 时在第二、四象限。")),
      { ...question("q9", "已知反比例函数的图象经过点 (1, 2)……"), attrs: { id: "q9", number: { mode: "auto" }, tags: ["反比例函数"] } }
    ]);
    const index = await openIndex();
    const [piece] = index.searchKnowledge({ query: "双曲线" }).items;
    const [q1] = index.search({ query: "反比例函数的图象经过点 A" }).items;
    const saved = await index.writeBasket([
      { relativePath: piece.relativePath, questionId: "", knowledgeId: "h1", contentHash: piece.contentHash, addedAt: 1, insertedInto: [] },
      { relativePath: q1.relativePath, questionId: q1.questionId, contentHash: q1.contentHash, addedAt: 2, insertedInto: [] },
      // Added from the paper before the library had read it.
      { relativePath: piece.relativePath, questionId: "", knowledgeId: "h1", contentHash: "", addedAt: 3, insertedInto: [] }
    ]);
    expect(saved.map(item => [item.knowledgeId ?? item.questionId, item.status, item.knowledge?.title ?? item.entry?.stem])).toEqual([
      ["h1", "ready", "考点一 反比例函数的图象"],
      ["q1", "ready", "反比例函数的图象经过点 A"]
    ]);
    // Without a question id, a version that reads only questions skips the knowledge and keeps the rest.
    const file = JSON.parse(await readFile(path.join(root, ".chalklee", "question-bank", "basket.json"), "utf8"));
    expect(file.items.map((item: Record<string, unknown>) => [item.questionId, item.knowledgeId])).toEqual([[undefined, "h1"], ["q1", undefined]]);

    const fresh = await index.writeBasket([{ relativePath: piece.relativePath, questionId: "", knowledgeId: "h1", contentHash: "", addedAt: 1, insertedInto: [] }]);
    expect(fresh[0]).toMatchObject({ status: "ready", contentHash: piece.contentHash });
    // Saved with what was found, so an edit afterwards shows as changed.
    expect(JSON.parse(await readFile(path.join(root, ".chalklee", "question-bank", "basket.json"), "utf8")).items[0].contentHash).toBe(piece.contentHash);

    await writePaper(lecture, [
      { type: "heading", attrs: { id: "h1", level: 2 }, content: [text("考点一 反比例函数的图象")] },
      paragraph("p1", text("反比例函数的图象是双曲线，k 的符号决定两支所在的象限。"))
    ]);
    await index.writeBasket([{ relativePath: piece.relativePath, questionId: "", knowledgeId: "h1", contentHash: piece.contentHash, addedAt: 1, insertedInto: [] }]);
    const changedOne = await openIndex();
    expect((await changedOne.readBasket())[0]).toMatchObject({ knowledgeId: "h1", status: "changed" });
    await rename(lecture, path.join(root, "讲义（移动）.chalklee"));
    await writePaper(path.join(root, "讲义（移动）.chalklee"), [
      { type: "heading", attrs: { id: "h1", level: 2 }, content: [text("考点一 反比例函数的图象")] },
      paragraph("p1", text("反比例函数的图象是双曲线，k>0 时两支分别在第一、三象限，k<0 时在第二、四象限。")),
      { ...question("q9", "已知反比例函数的图象经过点 (1, 2)……"), attrs: { id: "q9", number: { mode: "auto" }, tags: ["反比例函数"] } }
    ]);
    const moved = await openIndex();
    expect((await moved.readBasket())[0]).toMatchObject({ knowledgeId: "h1", status: "ready", relativePath: "讲义（移动）.chalklee" });
    await writePaper(path.join(root, "讲义（移动）.chalklee"), [question("q9", "已知反比例函数的图象经过点 (1, 2)……")]);
    const gone = await openIndex();
    expect((await gone.readBasket())[0]).toMatchObject({ knowledgeId: "h1", status: "missing", knowledge: null });
  });

  it("reads a just-saved question from the paper for the basket before the index rebuilds", async () => {
    const index = await openIndex({ rebuildDelayMs: 60_000 });
    const file = path.join(root, "初三", "新卷.chalklee");
    await writePaper(file, [question("q9", "刚保存的新题")]);
    const entry = await index.entry(file, "q9");
    expect(entry).toMatchObject({ relativePath: "初三/新卷.chalklee", questionId: "q9", stem: "刚保存的新题" });
    expect(await index.entry(file, "absent")).toBeNull();
    const [item] = await index.writeBasket([{ relativePath: entry!.relativePath, questionId: "q9", contentHash: entry!.contentHash, addedAt: 1, insertedInto: [] }]);
    expect(item).toMatchObject({ status: "ready", entry: { stem: "刚保存的新题" } });
    await index.shutdown();
  });

  it("keeps the tag groups per workspace, normalized, and counts search results by them", async () => {
    const tagged = question("q3", "等比数列的前 n 项和");
    await writePaper(path.join(root, "高三", "数列卷.chalklee"), [{ ...tagged, attrs: { ...tagged.attrs, tags: ["等比数列"] } }]);
    const index = await openIndex();
    expect(await index.readTagTree()).toEqual({ groups: [], tags: [] });
    const request = { query: "", limit: 1 };
    const firstPage = index.search(request);
    expect(index.searchIfChanged(request, firstPage.searchVersion!)).toBeNull();
    expect(firstPage.facets.tagTree).toMatchObject({ all: 3, untagged: 2, used: ["等比数列"], groups: [] });
    const expanded = index.search({ query: "", limit: 3 });
    expect(expanded.items).toHaveLength(3);
    expect(expanded.items.slice(0, 1)).toEqual(firstPage.items);
    expect(expanded.facets).toEqual(firstPage.facets);
    expect(index.search({ query: "", limit: 1 })).toEqual(firstPage);
    const saved = await index.writeTagTree({ groups: [{ id: "k", name: " 知识点 ", children: ["函数", "函数", "初三", { id: "k", name: "数列", children: ["等比数列"] }] }, { name: "" }], tags: [" 待整理 ", "函数"] });
    expect(saved.groups).toHaveLength(1);
    expect(saved.groups[0]).toMatchObject({ id: "k", name: "知识点", children: ["函数", { name: "数列", children: ["等比数列"] }] });
    expect(saved.tags).toEqual(["待整理"]);
    const after = index.searchIfChanged(request, firstPage.searchVersion!);
    expect(after).toEqual(index.search(request));
    if (!after) throw new Error("Tag groups changed without invalidating the search");
    expect(after.revision).toBe(firstPage.revision);
    expect(after.items).toEqual(firstPage.items);
    expect(after.facets.tagTree?.groups).toEqual([
      { value: saved.groups[0].id, count: 1 },
      { value: (saved.groups[0].children[1] as { id: string }).id, count: 1 }
    ]);
    expect(index.searchIfChanged(request, after.searchVersion!)).toBeNull();
    index.close();
    expect(index.searchIfChanged(request, after.searchVersion!)).toMatchObject({ total: 0, status: { state: "idle" } });

    const reopened = await openIndex();
    expect(await reopened.readTagTree()).toEqual(saved);
    reopened.close();
    await expect(reopened.writeTagTree({ groups: [], tags: [] })).rejects.toThrow("尚未打开工作区");
  });

  it("finds a question by a tag set on one of its subquestions, also once reopened from the cache", async () => {
    const paper = path.join(root, "高三", "力学卷.chalklee"), part = question("s2", "求小球的动能");
    await writePaper(paper, [{ type: "questionGroup", attrs: { id: "g1", number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: "g1_m" }, content: [paragraph("g1_mp", text("小球从斜面顶端由静止滑下"))] },
      { type: "subQuestionList", attrs: { id: "g1_list" }, content: [question("s1", "求小球的速度"), { ...part, attrs: { ...part.attrs, tags: ["动能定理"] } }] }
    ] }]);
    const check = (index: QuestionBankIndex) => {
      const { items, facets } = index.search({ query: "", tagUnits: [["动能定理"]] });
      expect(items.map(item => [item.questionId, item.tags, item.subQuestions.map(sub => sub.tags)])).toEqual([["g1", [], [undefined, ["动能定理"]]]]);
      expect(facets.tagTree).toMatchObject({ untagged: 3, used: ["动能定理"] });
      expect(index.search({ query: "动能定理" }).total).toBe(1);
      // Renaming a tag looks for its papers here.
      expect(index.documentsWithTags(["动能定理"])).toEqual([{ path: paper, questions: 1 }]);
    };
    const index = await openIndex();
    check(index);
    index.close();
    check(await openIndex());
  });

  it("takes a question out of the library with every copy, leaving the documents as they are, and puts it back", async () => {
    const stem = "已知二次函数的图象经过原点和点 (2, 0)，求它的顶点坐标";
    const first = path.join(root, "初三", "期中.chalklee"), second = path.join(root, "初三", "期中（讲评）.chalklee");
    await writePaper(first, [question("d1", stem), question("d4", "一元二次方程根的判别式与根的个数")]);
    await writePaper(second, [question("d2", stem)]);
    const bytes = async () => [await readFile(first), await readFile(second)].map(data => createHash("sha256").update(data).digest("hex"));
    const before = await bytes();
    const index = await openIndex();
    expect(index.search({ query: "顶点坐标 原点" }).items[0].duplicates).toHaveLength(1);
    const total = index.search({ query: "" }).total;
    expect((await index.overview()).questions).toBe(total);

    const taken = await index.setRemoved([{ path: first, questionId: "d1" }], true);
    expect(taken.questions).toBe(1);
    expect(taken.removed.map(item => item.questionId).sort()).toEqual(["d1", "d2"]);
    expect(index.search({ query: "顶点坐标 原点" }).total).toBe(0);
    const listed = index.search({ query: "" });
    expect(listed.total).toBe(total - 1);
    expect(listed.facets.removed).toBe(1);
    expect((await index.overview()).questions).toBe(total - 1);
    const out = index.search({ query: "", removed: true });
    expect(out.items.map(item => item.questionId)).toEqual(["d1"]);
    expect(out.facets.removed).toBe(1);
    expect(index.search({ query: "", removed: true, document: "初三/期中（讲评）.chalklee" }).items.map(item => item.questionId)).toEqual(["d2"]);
    const stored = JSON.parse(await readFile(path.join(root, ".chalklee", "question-bank", "removed.json"), "utf8"));
    expect(stored.items.map((item: { relativePath: string }) => item.relativePath).sort()).toEqual(["初三/期中.chalklee", "初三/期中（讲评）.chalklee"]);
    expect(await bytes()).toEqual(before);

    // Put back from the other copy: every record of the question goes.
    const back = await index.setRemoved([{ path: second, questionId: "d2" }], false);
    expect(back.removed).toEqual([]);
    expect(index.search({ query: "顶点坐标 原点" }).total).toBe(1);
    expect(index.search({ query: "" }).facets.removed).toBe(0);
    expect(await bytes()).toEqual(before);
  });

  it("keeps a question out after the workspace reopens, its document moves and a new copy of it is saved", async () => {
    const index = await openIndex();
    const paper = path.join(root, "高三", "数列卷.chalklee");
    await index.setRemoved([{ path: paper, questionId: "q3" }, { path: path.join(root, "..", "outside.chalklee"), questionId: "x" }], true);
    expect(index.search({ query: "等比" }).total).toBe(0);
    index.close();

    const reopened = await openIndex();
    expect(reopened.search({ query: "等比" }).total).toBe(0);
    expect((await reopened.readRemoved()).removed).toEqual([{ path: paper, questionId: "q3" }]);
    const moved = path.join(root, "数列卷（终版）.chalklee");
    await rename(paper, moved);
    await reopened.remove(paper);
    await reopened.update(moved);
    await reopened.flush();
    expect(reopened.search({ query: "等比" }).total).toBe(0);
    expect(reopened.search({ query: "等比", removed: true }).items.map(item => item.relativePath)).toEqual(["数列卷（终版）.chalklee"]);
    const stored = JSON.parse(await readFile(path.join(root, ".chalklee", "question-bank", "removed.json"), "utf8"));
    expect(stored.items.map((item: { relativePath: string }) => item.relativePath)).toEqual(["数列卷（终版）.chalklee"]);

    // A paper converted later with the same question merges with it, so it stays out too.
    const later = path.join(root, "高三", "复习卷.chalklee");
    await writePaper(later, [question("q8", "等比数列的前 n 项和")]);
    await reopened.update(later);
    await reopened.flush();
    expect(reopened.search({ query: "等比" }).total).toBe(0);
    expect((await reopened.readRemoved()).removed.map(item => item.questionId).sort()).toEqual(["q3", "q8"]);
  });

  it("lists one document's questions, showing that document's copy", async () => {
    const stem = "已知等差数列的首项为 1，公差为 2，求第 10 项";
    await writePaper(path.join(root, "高三", "复习卷.chalklee"), [question("r1", stem), question("r2", "数学归纳法证明不等式的基本步骤")]);
    await writePaper(path.join(root, "高三", "周测.chalklee"), [question("r3", stem)]);
    const index = await openIndex();
    const listed = index.search({ query: "", document: "高三/周测.chalklee", sort: "document" });
    expect(listed.items.map(item => [item.questionId, item.relativePath])).toEqual([["r3", "高三/周测.chalklee"]]);
    expect(listed.items[0].duplicates.map(copy => copy.questionId)).toEqual(["r1"]);
    expect(index.search({ query: "", document: "高三/复习卷.chalklee", sort: "document" }).items.map(item => item.questionId)).toEqual(["r1", "r2"]);
    expect(index.search({ query: "归纳", document: "高三/复习卷.chalklee" }).items.map(item => item.questionId)).toEqual(["r2"]);
  });
});

describe("documents a question was put into", () => {
  const ORIGINAL = "node_1a0d2825-e749-4208-a22d-f95cb3254e8a", GROUP = "node_2b0d2825-e749-4208-a22d-f95cb3254e8a";
  const original = () => path.join(root, "原卷.chalklee"), test = () => path.join(root, "组卷", "周测.chalklee"), exam = () => path.join(root, "组卷", "月考.chalklee");
  /** A new document made of questions as the basket puts them in. */
  const putInto = async (index: QuestionBankIndex, file: string, ids: Array<[file: string, id: string, part?: boolean]>, edit?: (document: ChalkLeeDocument) => void) => {
    const document = createEmptyChalkLeeDocument(path.basename(file));
    const prepared = prepareQuestionInsertion(await Promise.all(ids.map(([from, id, part]) => index.snapshot(from, id, true, part))), { document, manifest: { assets: [] } });
    document.content.content = prepared.nodes as ChalkLeeDocument["content"]["content"];
    document.provenance = prepared.provenance;
    edit?.(document);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, await createChalkLeeArchive(document, []));
    await index.update(file);
    return prepared.questionIds;
  };
  const uses = (index: QuestionBankIndex, file: string, id = ORIGINAL) => (index.whereabouts(file, id)?.uses ?? []).map(use => `${use.documentTitle}${use.changed ? " 改过" : use.part ? " 部分" : ""}`).sort();

  it("keeps a national question out of the destination city's results after insertion", async () => {
    const national = path.join(root, "2025年新高考Ⅰ卷.chalklee");
    await writePaper(national, [question(ORIGINAL, "求函数在闭区间上的最大值。")]);
    const index = await openIndex();
    const [copy] = await putInto(index, test(), [[national, ORIGINAL]], document => { document.metadata.region = "浙江/杭州"; });
    await index.flush();
    const request = { query: "", documents: ["组卷/周测.chalklee"] };
    expect(index.search(request).items).toMatchObject([{ questionId: copy, citation: expect.stringContaining("新高考") }]);
    expect(index.search({ ...request, region: "浙江/杭州" }).total).toBe(0);
    expect(index.search({ ...request, region: "浙江" }).total).toBe(0);
  });

  it("recomputes regions after a move and rename, preserving independent sources through two transfers and reopening", async () => {
    const original = path.join(root, "练习.chalklee");
    const local = path.join(root, "杭州", "练习.chalklee");
    const national = path.join(root, "杭州", "2025年高考数学真题（新高考Ⅰ）.chalklee");
    const cited = question("c", "求球的表面积。"), manual = question("m", "求圆柱体积。");
    await writePaper(original, [
      question("a", "求梯形的面积。"),
      { ...cited, attrs: { ...cited.attrs, citation: "2025 新高考II" } },
      { ...manual, attrs: { ...manual.attrs, region: "上海", citation: "2025 新高考I卷" } }
    ]);
    const before = await readFile(original);
    const index = await openIndex();
    const read = (bank: QuestionBankIndex, file: string, region?: string) => bank.search({
      query: "", region, documents: [path.relative(root, file).split(path.sep).join("/")], sort: "document"
    }).items.map(q => [q.region, q.ownRegion]);
    const none = [undefined, undefined], chosen = ["上海", "上海"], city = ["浙江/杭州", undefined];
    expect(read(index, original)).toEqual([none, none, chosen]);
    const move = async (from: string, to: string) => {
      await mkdir(path.dirname(to), { recursive: true });
      await rename(from, to);
      await index.remove(from);
      await index.update(to);
      await index.flush();
    };
    await move(original, local);
    expect(read(index, local)).toEqual([city, none, chosen]);
    const kept = path.join(root, "收录题目", "2026年1月.chalklee");
    const [saved] = await putInto(index, kept, [[local, "a"]]);
    await move(local, national);
    expect(read(index, national)).toEqual([none, none, chosen]);
    const ids = await putInto(index, test(), [[national, "a"], [national, "c"], [national, "m"], [kept, saved]],
      doc => { doc.metadata.region = "浙江/宁波"; });
    await index.flush();
    // The first and last are the same question, kept before and after renaming.
    // A regional filter must pick the matching copy even when only one card is shown.
    expect(read(index, test(), "浙江")).toEqual([city]);
    expect(read(index, test(), "浙江/宁波")).toEqual([]);
    await putInto(index, exam(), ids.map(id => [test(), id]), doc => { doc.metadata.region = "北京"; });
    await index.flush();
    index.close();
    const reopened = await openIndex();
    expect(read(reopened, exam(), "北京")).toEqual([]);
    expect(read(reopened, exam(), "浙江")).toEqual([city]);
    expect(read(reopened, exam(), "上海")).toEqual([chosen]);
    expect(read(reopened, kept)).toEqual([city]);
    expect(await readFile(national)).toEqual(before);
  });

  it("keeps undated national and joint papers separate from an unknown source across two insertions", async () => {
    const national = path.join(root, "全国甲卷.chalklee");
    const joint = path.join(root, "江浙沪联考.chalklee");
    await writePaper(national, [question("n", "写出椭圆的标准方程。")]);
    await writePaper(joint, [question("j", "求数列的前十项和。")]);
    await writePaper(original(), [question("u", "计算两点之间的距离。")]);
    const index = await openIndex();
    const local = path.join(root, "2025年杭州中考.chalklee");
    const [n, j, u] = await putInto(index, local, [[national, "n"], [joint, "j"], [original(), "u"]]);
    await index.flush();
    const listed = (file: string, region?: string) => index.search({ query: "", region, documents: [path.relative(root, file).split(path.sep).join("/")] }).items;
    expect(listed(local, "浙江/杭州").map(q => q.questionId)).toEqual([u]);
    const saved = (await readChalkLeeArchive(await readFile(local))).document;
    expect(saved.content.content.filter(node => node.type === "question").map(node => node.attrs.citation)).toEqual([undefined, undefined, undefined]);
    await putInto(index, exam(), [[local, n], [local, j]], doc => { doc.metadata.region = "上海"; });
    await index.flush();
    expect(listed(exam())).toHaveLength(2);
    expect(listed(exam(), "上海")).toHaveLength(0);
    expect(listed(exam(), "浙江")).toHaveLength(0);
  });

  it("counts saves, edits, deletions and renames as they happen, and the same after reopening", async () => {
    const sub = (id: string, stem: string) => ({ ...question(id, stem), attrs: { id, number: { mode: "fixed", label: "(1)" } } });
    await writePaper(original(), [question(ORIGINAL, "已知抛物线经过原点，求它的解析式"), { type: "questionGroup", attrs: { id: GROUP, number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: "m" }, content: [paragraph("mp", text("根据下面的材料回答问题"))] },
      { type: "subQuestionList", attrs: { id: "l" }, content: [sub("s1", "材料中的人物是谁"), sub("s2", "材料发生在什么地方")] }] }]);
    const index = await openIndex();
    expect(uses(index, original())).toEqual([]);
    await putInto(index, test(), [[original(), ORIGINAL], [original(), "s2", true]]);
    const [copy] = await putInto(index, exam(), [[original(), ORIGINAL]]);
    expect(uses(index, original())).toEqual(["周测", "月考"]);
    expect(uses(index, original(), GROUP)).toEqual(["周测 部分"]);
    expect(index.search({ query: "抛物线" }).items).toMatchObject([{ relativePath: "原卷.chalklee", uses: [{ copied: true }, { copied: true }] }]);

    // Changed where it was put, it is still a use of the original.
    const archive = await index.snapshot(exam(), copy);
    const changed = structuredClone(archive.node) as unknown as { content: Array<{ content: Array<{ content: unknown[] }> }> };
    changed.content[0].content[0].content = [text("已知抛物线经过点 A，求它的解析式")];
    await putInto(index, exam(), [[original(), ORIGINAL]], document => { document.content.content = [{ ...changed, attrs: { ...archive.node.attrs, id: copy } }] as never; document.provenance!.anchors![0].nodeId = copy; });
    expect(uses(index, original())).toEqual(["周测", "月考 改过"]);
    expect(index.whereabouts(exam(), copy)?.sources).toMatchObject([{ relativePath: "原卷.chalklee" }]);

    const renamed = path.join(root, "初三", "期中卷.chalklee");
    await rename(original(), renamed);
    await index.remove(original());
    await index.update(renamed);
    expect(uses(index, renamed)).toEqual(["周测", "月考 改过"]);
    expect(uses(index, renamed, GROUP)).toEqual(["周测 部分"]);
    await rename(test(), path.join(root, "单元测.chalklee"));
    await index.remove(test());
    await index.update(path.join(root, "单元测.chalklee"));
    expect(uses(index, renamed)).toEqual(["单元测", "月考 改过"]);
    await index.flush();
    expect(uses(await openIndex(), renamed)).toEqual(["单元测", "月考 改过"]);

    await rm(exam());
    await index.remove(exam());
    expect(uses(index, renamed)).toEqual(["单元测"]);
    await writePaper(path.join(root, "单元测.chalklee"), [question("other", "换成了别的题目")]);
    await index.update(path.join(root, "单元测.chalklee"));
    expect(uses(index, renamed)).toEqual([]);
    expect(index.whereabouts(renamed, "missing")).toBeNull();
  });

  it("does not take merged or split files for uses, also those made before it was recorded", async () => {
    await writePaper(original(), [question(ORIGINAL, "已知抛物线经过原点，求它的解析式")]);
    const index = await openIndex();
    const archive = await readChalkLeeArchive(new Uint8Array(await readFile(original())));
    const source = { relativePath: "原卷.chalklee", document: archive.document, assets: [], data: {} };
    const [part] = splitChalkLeeDocument(source, [{ name: "第一讲", firstId: ORIGINAL }]), merged = mergeChalkLeeDocuments([source, source], "合并");
    const old = structuredClone(part.document);
    for (const item of old.provenance!.sources) delete item.combined;
    for (const [name, document] of [["拆分", part.document], ["合并", merged.document], ["以前的拆分", old]] as const) {
      const file = path.join(root, `${name}.chalklee`);
      await writeFile(file, await createChalkLeeArchive(document, []));
      await index.update(file);
    }
    expect(uses(index, original())).toEqual([]);
    expect(new Set(index.whereabouts(original(), ORIGINAL)!.sources.map(item => item.documentTitle))).toEqual(new Set(["以前的拆分", "原卷", "合并", "拆分"]));
  });
});

describe("ChalkLee provenance pruning", () => {
  it("drops anchors of deleted nodes and question-bank sources left without anchors", () => {
    const document = createEmptyChalkLeeDocument("新卷");
    document.content.content = [question("kept", "保留") as ChalkLeeDocument["content"]["content"][number]];
    document.provenance = {
      method: "manual",
      sources: [
        { id: "import", type: "pdf", fileName: "原稿.pdf" },
        { id: "bank-kept", type: "chalklee", fileName: "甲.chalklee", relativePath: "甲.chalklee" },
        { id: "bank-gone", type: "chalklee", fileName: "乙.chalklee", relativePath: "乙.chalklee" }
      ],
      anchors: [
        { nodeId: "kept", sourceId: "bank-kept", locator: { kind: "chalklee", nodeId: "q1" } },
        { nodeId: "deleted", sourceId: "bank-gone", locator: { kind: "chalklee", nodeId: "q2" } },
        { nodeId: "deleted_paragraph", sourceId: "import", locator: { kind: "pdf", page: 1 } }
      ]
    };
    expect(validateChalkLeeSemantics(document).map(issue => issue.code)).toEqual(["missing-anchor-node", "missing-anchor-node"]);
    const pruned = pruneChalkLeeProvenance(document);
    expect(validateChalkLeeSemantics(pruned)).toEqual([]);
    expect(pruned.provenance?.sources.map(source => source.id)).toEqual(["import", "bank-kept"]);
    expect(pruned.provenance?.anchors?.map(anchor => anchor.nodeId)).toEqual(["kept"]);
    expect(pruneChalkLeeProvenance(pruned)).toBe(pruned);
  });
});
