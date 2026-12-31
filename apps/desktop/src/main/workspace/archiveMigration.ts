import { randomUUID } from "node:crypto";
import { lstat, readFile, readdir, realpath, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ARCHIVE_GUIDE_NAME, archivePathResolver, LEGACY_COLLECTION_FOLDER, QUESTION_COLLECTION_FOLDER, type ArchiveRenames } from "../../shared/questionBank/archivePaths";
import { ARCHIVE_GUIDE } from "./archiveGuide";
import { relocateNoteMarks } from "./conversionMarks";
import { relocateFavorites } from "./favorites";
import { moveWithoutReplace } from "./fileOperations";
import { workspaceStorageDirectory } from "./storage";
import { relocateQuestionWhiteboards } from "./whiteboard";

type Relocate = (root: string, from: string, to: string) => Promise<unknown>;
type Migration = { version: 1; pending: boolean; renamed: ArchiveRenames };
const RECORD = "archive-migration.json";
const running = new Map<string, Promise<ArchiveRenames | undefined>>();
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
const inspect = (file: string) => lstat(file).catch(error => { if (missing(error)) return null; throw error; });
const safeName = (name: unknown): name is string => typeof name === "string" && name !== "." && name !== ".." && /^[^/\\\0]+$/.test(name);

async function readRecord(root: string): Promise<Migration | undefined> {
  try {
    const file = path.join(await workspaceStorageDirectory(root, ["question-bank"], false), RECORD);
    if (!(await lstat(file)).isFile()) throw new Error("归档迁移记录不是普通文件。");
    const value = JSON.parse(await readFile(file, "utf8"));
    if (value?.version !== 1 || typeof value.pending !== "boolean" || !Array.isArray(value.renamed) ||
        !value.renamed.every((pair: unknown) => Array.isArray(pair) && pair.length === 2 && pair.every(safeName))) {
      throw new Error("归档迁移记录无法读取。");
    }
    return value;
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

async function saveJson(file: string, value: unknown) {
  const temp = file + "." + randomUUID() + ".next";
  try {
    await writeFile(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

/** Only rewrite known references. Preserve draft text, unknown fields and all other workspaces. */
async function updateQuestionRecords(file: string, renamed: ArchiveRenames) {
  const resolve = archivePathResolver(renamed);
  const stats = await inspect(file);
  if (!stats) return;
  if (!stats.isFile()) throw new Error("无法安全更新题库记录。");
  const data = JSON.parse(await readFile(file, "utf8"));
  if (data?.version !== 1 || !Array.isArray(data.items)) return;
  let changed = false;
  const remap = (value: unknown) => {
    const next = typeof value === "string" ? resolve(value) : value;
    if (value !== next) changed = true;
    return next;
  };
  for (const item of data.items) {
    if (typeof item?.relativePath === "string") item.relativePath = remap(item.relativePath);
    if (Array.isArray(item?.insertedInto)) item.insertedInto = item.insertedInto.map(remap);
    const origin = item?.draft?.origin;
    if (typeof origin?.relativePath === "string") origin.relativePath = remap(origin.relativePath);
  }
  if (changed) await saveJson(file, data);
}

const nameKey = (name: string) => name.normalize("NFC").toLowerCase();

async function planMerge(from: string, to: string, renamed: Map<string, string>) {
  const entries = await readdir(from, { withFileTypes: true });
  const existing = new Set((await readdir(to)).map(nameKey));
  const reserved = new Set([...existing, ...entries.map(entry => nameKey(entry.name))]);
  const moves: [string, string][] = [];
  let redundantGuide: string | undefined;
  for (const entry of entries) {
    const name = entry.name;
    if (!safeName(name) || !(entry.isFile() || entry.isDirectory())) throw new Error("归档目录中有无法自动移动的项目。");
    const source = path.join(from, name);
    renamed.delete(name);
    let target = name;
    if (existing.has(nameKey(name))) {
      const destination = path.join(to, name);
      if (name === ARCHIVE_GUIDE_NAME && entry.isFile() && (await inspect(destination))?.isFile() &&
          await readFile(source, "utf8") === ARCHIVE_GUIDE && await readFile(destination, "utf8") === ARCHIVE_GUIDE) {
        redundantGuide = source;
        continue;
      }
      const ext = entry.isDirectory() ? "" : path.extname(name);
      const stem = name.slice(0, name.length - ext.length);
      let n = 0;
      do { n++; target = stem + " 副本" + (n > 1 ? " " + n : "") + ext; } while (reserved.has(nameKey(target)));
      reserved.add(nameKey(target));
      renamed.set(name, target);
    }
    moves.push([source, path.join(to, target)]);
  }
  return { moves, redundantGuide };
}

async function migrate(root: string, relocateTasks: Relocate, beforeMove?: () => Promise<void>) {
  const from = path.join(root, LEGACY_COLLECTION_FOLDER), to = path.join(root, QUESTION_COLLECTION_FOLDER);
  const previous = await readRecord(root);
  const old = await inspect(from);
  if (!old && !previous) return;
  const target = await inspect(to);
  // Never follow links, replace a file occupying the name, or make a new folder just by opening a workspace.
  if (old && !old.isDirectory() || target && !target.isDirectory()) return;
  if (!old && (!previous?.pending || !target)) return target ? previous?.renamed : undefined;
  if (old) await beforeMove?.();
  const renamed = new Map(old && !target ? [] : previous?.renamed);
  const merge = old && target ? await planMerge(from, to, renamed) : null;
  const directory = await workspaceStorageDirectory(root, ["question-bank"], true);
  const record = path.join(directory, RECORD);
  const state: Migration = { version: 1, pending: true, renamed: [...renamed] };
  // Save collision names before moving anything. Interrupted runs pick up the remaining files on the next open.
  if (old) {
    await saveJson(record, state);
    if (!merge) await moveWithoutReplace(from, to);
    else {
      const done: [string, string][] = [];
      try {
        for (const move of merge.moves) {
          await moveWithoutReplace(...move);
          done.push(move);
        }
        if (merge.redundantGuide && await readFile(merge.redundantGuide, "utf8") === ARCHIVE_GUIDE &&
            await readFile(path.join(to, ARCHIVE_GUIDE_NAME), "utf8") === ARCHIVE_GUIDE) await unlink(merge.redundantGuide);
        await rmdir(from);
      } catch (error) {
        for (const [before, after] of done.reverse()) await moveWithoutReplace(after, before).catch(() => undefined);
        throw error;
      }
    }
  }

  // Individual exceptions must follow their own copies before moving the rest by prefix.
  const follow = async (relocate: Relocate) => {
    for (const [name, replacement] of state.renamed) {
      await relocate(root, path.join(from, name), path.join(to, replacement));
    }
    await relocate(root, from, to);
  };
  // Finish each store independently before opening the index, even if another store is temporarily unavailable.
  const results = await Promise.allSettled([
    follow(relocateFavorites), follow(relocateQuestionWhiteboards), follow(relocateNoteMarks), follow(relocateTasks),
    updateQuestionRecords(path.join(directory, "basket.json"), state.renamed),
    updateQuestionRecords(path.join(directory, "removed.json"), state.renamed)
  ]);
  try {
    for (const result of results) if (result.status === "rejected") throw result.reason;
    await saveJson(record, { ...state, pending: false });
  } catch (error) {
    // Files are already in place. Leave the record pending so a read-only or busy store can recover.
    console.warn("[workspace] 下次打开时继续更新归档关联", error);
  }
  return state.renamed;
}

/** Called before loading a workspace's editors, file watcher and question index. */
export async function migrateQuestionArchive(workspace: string, relocateTasks: Relocate, beforeMove?: () => Promise<void>): Promise<ArchiveRenames | undefined> {
  const root = await realpath(workspace);
  let task = running.get(root);
  if (!task) {
    task = migrate(root, relocateTasks, beforeMove).catch(error => {
      console.warn("[workspace] 暂时无法迁移收录题目，原有目录仍可使用", error);
      return undefined;
    }).finally(() => running.delete(root));
    running.set(root, task);
  }
  return task;
}
