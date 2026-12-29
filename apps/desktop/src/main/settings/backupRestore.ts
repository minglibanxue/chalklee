import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { BACKUP_SECTIONS, BACKUP_PREFERENCES, type PreferencePatch, type Preferences } from "../../shared/settings/backup";
import { digest } from "./backup";
import { collectBackup, files, fileKeys, preferences, type BackupData, type FileContents, type FileKey, type LocalSecrets } from "./backupData";
import { mergeBackup } from "./backupMerge";

const changed = "本机设置已更改，请重新选择备份。";
const pending = "settings-import-pending.json";
const last = "settings-before-import.json";
const snapshotSchema = z.object({
  undo: z.boolean(),
  files: z.partialRecord(z.enum(fileKeys), z.object({ before: z.string().nullable(), after: z.string().nullable() })),
  before: z.record(z.string(), z.string().nullable()), after: z.record(z.string(), z.string().nullable())
}).strict();
type Snapshot = z.infer<typeof snapshotSchema>;
export type ApplyPreferences = (patch: PreferencePatch, expected: PreferencePatch) => Promise<void>;

async function read(file: string) {
  try {
    const info = await lstat(file);
    if (!info.isFile()) throw new Error("无效的设置文件。");
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("无法读取当前设置，请检查文件权限。");
  }
}
export async function readBackupSources(directory: string, keys: FileKey[] = fileKeys) {
  const result: FileContents = {};
  for (const key of keys) result[key] = await read(path.join(directory, files[key]));
  return result;
}
async function replace(file: string, value: string | null) {
  if (value === null) { await rm(file, { force: true }); return; }
  const temporary = file + "." + randomUUID() + ".next";
  try {
    await writeFile(temporary, value, { mode: 0o600, flag: "wx", flush: true });
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
}
const hash = (value: string | null) => value === null ? null : digest(value);
const history = (directory: string, name: string) => path.join(directory, "backups", name);

type Plan = { directory: string; source: FileContents; changes: FileContents; patch: PreferencePatch; prefs: Preferences; undo: boolean; interrupted?: string };
export function hasChanges(plan: Plan) { return Boolean(Object.keys(plan.changes).length || Object.keys(plan.patch).length); }

export async function planImport(directory: string, prefs: Preferences, data: BackupData, secrets: LocalSecrets): Promise<Plan> {
  if (await read(history(directory, pending)) !== null) throw new Error("上次导入中断，请先撤销上次导入。");
  const source = await readBackupSources(directory, fileKeys.filter(key => data[key]?.length));
  const merged = mergeBackup(source, prefs, data, secrets);
  return { directory, source, changes: merged.changes, patch: merged.preferences, prefs, undo: false };
}

async function previous(directory: string) {
  const interrupted = await read(history(directory, pending));
  const value = interrupted ?? await read(history(directory, last));
  if (value === null) return null;
  const snapshot = snapshotSchema.parse(JSON.parse(value));
  return { ...snapshot, interrupted: interrupted ?? undefined };
}
export async function canUndoBackup(directory: string) {
  const snapshot = await previous(directory);
  return Boolean(snapshot && (snapshot.interrupted || !snapshot.undo));
}
export async function planUndo(directory: string, prefs: Preferences): Promise<Plan> {
  const snapshot = await previous(directory);
  if (!snapshot || snapshot.undo && !snapshot.interrupted) throw new Error("没有可撤销的导入。");
  const source = await readBackupSources(directory, fileKeys.filter(key => snapshot.files[key]));
  const changes: FileContents = {};
  const conflict = "导入后这些设置已更改，为保留新内容，无法直接撤销。";
  for (const key of fileKeys) {
    const entry = snapshot.files[key];
    if (!entry) continue;
    if (snapshot.interrupted && source[key] === entry.before) continue;
    if (hash(source[key] ?? null) !== entry.after) throw new Error(conflict);
    changes[key] = entry.before;
  }
  // Local snapshots are never accepted by the portable file picker.
  collectBackup(changes, {}, BACKUP_SECTIONS);
  const patch: PreferencePatch = {};
  for (const key of Object.keys(snapshot.before)) {
    if (snapshot.interrupted && (prefs[key] ?? null) === snapshot.before[key]) continue;
    if (!BACKUP_PREFERENCES.includes(key) || (prefs[key] ?? null) !== snapshot.after[key]) throw new Error(conflict);
    patch[key] = snapshot.before[key];
  }
  preferences(Object.fromEntries(Object.entries(snapshot.before).filter(([, value]) => value !== null)));
  if (snapshot.interrupted && !Object.keys(changes).length && !Object.keys(patch).length) {
    await rm(history(directory, pending));
  }
  return { directory, source, changes, patch, prefs, undo: true, interrupted: snapshot.interrupted };
}

/** Run only after the live editor has approved saving and all other settings writers have stopped. */
export async function commitRestore(plan: Plan, apply: ApplyPreferences) {
  if (!hasChanges(plan)) return;
  const { directory, source, changes, patch, prefs } = plan;
  const snapshot: Snapshot = { files: {}, undo: plan.undo, before: {}, after: patch };
  const keys = fileKeys.filter(key => Object.hasOwn(changes, key));
  for (const key of keys) {
    if (await read(path.join(directory, files[key])) !== source[key]) throw new Error(changed);
    snapshot.files[key] = { before: source[key] ?? null, after: hash(changes[key] ?? null) };
  }
  for (const key of Object.keys(patch)) snapshot.before[key] = prefs[key] ?? null;
  const journal = history(directory, pending);
  await mkdir(path.dirname(journal), { recursive: true, mode: 0o700 });
  if (await read(journal) !== (plan.interrupted ?? null)) throw new Error(changed);
  if (!plan.interrupted) await replace(journal, JSON.stringify(snapshot));
  const written: FileKey[] = [];
  let applied = false;
  try {
    for (const key of keys) {
      await replace(path.join(directory, files[key]), changes[key]!);
      written.push(key);
    }
    if (Object.keys(patch).length) { await apply(patch, snapshot.before); applied = true; }
    if (plan.interrupted) await rm(journal);
    else await rename(journal, history(directory, last));
  } catch {
    const rollback = written.map(key => replace(path.join(directory, files[key]), snapshot.files[key]!.before));
    if (applied) rollback.push(apply(snapshot.before, patch));
    if ((await Promise.allSettled(rollback)).some(result => result.status === "rejected")) {
      throw new Error("无法完整回退，已保留数据目录中 backups 文件夹下的恢复快照。");
    }
    if (!plan.interrupted) await rm(journal, { force: true });
    throw new Error("设置写入失败，已恢复原有设置。");
  }
}
