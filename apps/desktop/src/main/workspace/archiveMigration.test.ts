import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ARCHIVE_GUIDE_NAME, archiveWorkspaceResolver, LEGACY_COLLECTION_FOLDER, QUESTION_COLLECTION_FOLDER } from "../../shared/questionBank/archivePaths";
import { createEmptyWhiteboardData } from "../../shared/whiteboard/types";
import { ARCHIVE_GUIDE, ensureArchiveGuide } from "./archiveGuide";
import { migrateQuestionArchive } from "./archiveMigration";
import { listFavorites, setFavorites } from "./favorites";
import { readQuestionWhiteboard, writeQuestionWhiteboard } from "./whiteboard";

vi.mock("electron", () => ({ nativeImage: {} }));
let root: string, old: string, current: string;
const tasks = vi.fn(async (_workspace: string, _source: string, _target: string) => {});
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-archive-")));
  old = path.join(root, LEGACY_COLLECTION_FOLDER);
  current = path.join(root, QUESTION_COLLECTION_FOLDER);
  tasks.mockClear();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

it("leaves empty workspaces and nested folders alone", async () => {
  await mkdir(path.join(root, "讲义", "收录题目"), { recursive: true });
  expect(await migrateQuestionArchive(root, tasks)).toBeUndefined();
  expect(await readdir(root)).toEqual(["讲义"]);
  expect(await readdir(path.join(root, "讲义"))).toEqual(["收录题目"]);
});

it("renames the old archive once and relocates references without changing content", async () => {
  await mkdir(old);
  const name = "试题.chalklee", relativePath = "收录题目/" + name;
  const data = Buffer.from([4, 0, 0xff, 1]);
  await writeFile(path.join(old, name), data);
  await writeFile(path.join(old, ARCHIVE_GUIDE_NAME), "我的说明");
  await setFavorites(root, [old, path.join(old, name)], true);
  const directory = path.join(root, ".chalklee", "question-bank");
  await mkdir(directory);
  const basket = path.join(directory, "basket.json");
  const record = { relativePath, insertedInto: [relativePath, "其他/试题.chalklee"], draft: { origin: { relativePath }, text: relativePath } };
  await writeFile(basket, JSON.stringify({ version: 1, items: [record] }));
  const removed = path.join(directory, "removed.json");
  await writeFile(removed, JSON.stringify({ version: 1, items: [{ relativePath, questionId: "q" }] }));
  expect(await Promise.all([migrateQuestionArchive(root, tasks), migrateQuestionArchive(root, tasks)])).toEqual([[], []]);
  expect(await migrateQuestionArchive(root, tasks)).toEqual([]);
  expect(tasks).toHaveBeenCalledExactlyOnceWith(root, old, current);
  expect(await readFile(path.join(current, name))).toEqual(data);
  expect(await readFile(path.join(current, ARCHIVE_GUIDE_NAME), "utf8")).toBe("我的说明");
  expect(await listFavorites(root)).toEqual([current, path.join(current, name)]);
  const moved = "归档题目/" + name;
  expect(JSON.parse(await readFile(basket, "utf8")).items).toEqual([{
    relativePath: moved, insertedInto: [moved, "其他/试题.chalklee"], draft: { origin: { relativePath: moved }, text: relativePath }
  }]);
  expect(JSON.parse(await readFile(removed, "utf8")).items).toEqual([{ relativePath: moved, questionId: "q" }]);
  await expect(readdir(old)).rejects.toMatchObject({ code: "ENOENT" });
});

it("keeps both copies, their own boards, favorites and nested folders, and just one generated guide", async () => {
  const file = "12月.chalklee", copy = "12月 副本 2.chalklee";
  for (const folder of [old, current]) {
    await mkdir(path.join(folder, "专题"), { recursive: true });
    await writeFile(path.join(folder, "专题", "说明.md"), folder);
    await writeFile(path.join(folder, file), folder);
    const board = createEmptyWhiteboardData(path.basename(folder) + "/" + file, "doc", "q");
    board.pages[0].id = path.basename(folder);
    await writeQuestionWhiteboard(root, path.join(folder, file), board);
  }
  await writeFile(path.join(current, "12月 副本.chalklee"), "已有副本");
  await ensureArchiveGuide(root, LEGACY_COLLECTION_FOLDER);
  await ensureArchiveGuide(root, QUESTION_COLLECTION_FOLDER);
  await setFavorites(root, [old, current, path.join(old, file), path.join(current, file), path.join(old, "专题")], true);
  const names = await migrateQuestionArchive(root, tasks);
  const moved = path.join(current, copy);
  expect(await readFile(moved, "utf8")).toBe(old);
  expect(await readFile(path.join(current, file), "utf8")).toBe(current);
  expect(await readFile(path.join(current, "12月 副本.chalklee"), "utf8")).toBe("已有副本");
  expect(await readFile(path.join(current, "专题 副本", "说明.md"), "utf8")).toBe(old);
  expect(await readFile(path.join(current, "专题", "说明.md"), "utf8")).toBe(current);
  expect(await listFavorites(root)).toEqual([current, moved, path.join(current, file), path.join(current, "专题 副本")]);
  expect((await readQuestionWhiteboard(root, moved, "doc", "q", { uniqueDocumentInWorkspace: false }))?.pages[0].id).toBe("收录题目");
  expect((await readQuestionWhiteboard(root, path.join(current, file), "doc", "q", { uniqueDocumentInWorkspace: false }))?.pages[0].id).toBe("归档题目");
  expect(await readFile(path.join(current, ARCHIVE_GUIDE_NAME), "utf8")).toBe(ARCHIVE_GUIDE);
  expect((await readdir(current)).filter(name => name.endsWith(".md"))).toEqual([ARCHIVE_GUIDE_NAME]);
  await expect(readdir(old)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await migrateQuestionArchive(root, tasks)).toEqual(names);
  const resolve = archiveWorkspaceResolver(root, names);
  expect(resolve(path.join(old, file))).toBe(moved);
  expect(resolve(path.join(old, "专题", "说明.md"))).toBe(path.join(current, "专题 副本", "说明.md"));
  expect(resolve(path.join(root, "收录题目备份", file))).toBe(path.join(root, "收录题目备份", file));
  expect(archiveWorkspaceResolver("D:\\数学", names)("D:\\数学\\收录题目\\12月.chalklee")).toBe("D:\\数学\\归档题目\\12月 副本 2.chalklee");
});

it("leaves a blocking file, a symlink or an active conversion untouched and retries on the next open", async () => {
  await mkdir(old);
  await writeFile(path.join(old, "原件.md"), "保留");
  await writeFile(current, "占用");
  expect(await migrateQuestionArchive(root, tasks)).toBeUndefined();
  expect(await readFile(current, "utf8")).toBe("占用");
  await rm(current);
  await symlink(old, current, "junction");
  expect(await migrateQuestionArchive(root, tasks)).toBeUndefined();
  await rm(current);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await migrateQuestionArchive(root, tasks, async () => { throw new Error("busy"); });
  expect(await readFile(path.join(old, "原件.md"), "utf8")).toBe("保留");
  expect(tasks).not.toHaveBeenCalled();
  const directory = path.join(root, ".chalklee", "question-bank");
  await mkdir(directory, { recursive: true });
  const basket = path.join(directory, "basket.json");
  await writeFile(basket, JSON.stringify({ version: 1, items: [{ relativePath: "收录题目/原件.md" }] }));
  tasks.mockRejectedValueOnce(new Error("busy"));
  await migrateQuestionArchive(root, tasks);
  expect(await readFile(path.join(current, "原件.md"), "utf8")).toBe("保留");
  expect(JSON.parse(await readFile(basket, "utf8")).items[0].relativePath).toBe("归档题目/原件.md");
  await migrateQuestionArchive(root, tasks);
  await migrateQuestionArchive(root, tasks);
  expect(tasks).toHaveBeenCalledTimes(2);
  expect(await readdir(current)).toEqual(["原件.md"]);
});
