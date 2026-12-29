import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  cleanSettingsBackupLocalStorage, SETTINGS_BACKUP_FILE_LABELS, SETTINGS_BACKUP_FILES, SETTINGS_BACKUP_FORMAT, SETTINGS_BACKUP_MAX_BYTES,
  SETTINGS_BACKUP_VERSION, type SettingsBackup, type SettingsBackupFile, type SettingsBackupSummary
} from "../../shared/settings/backup";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const optionalArray = (value: unknown) => value === undefined || Array.isArray(value);

/** Each included file has just enough shape that restoring it cannot break the screen that reads it. */
const FILE_SHAPES: Readonly<Record<SettingsBackupFile, (value: unknown) => boolean>> = {
  "layouts.json": value => isRecord(value) && Array.isArray(value.layouts),
  "box-styles.json": value => isRecord(value) && Array.isArray(value.styles),
  "find-presets.json": value => isRecord(value) && Array.isArray(value.presets),
  "remote-access.json": value => isRecord(value) && typeof value.enabled === "boolean" && optionalArray(value.devices) && optionalArray(value.shared),
  "ai-settings.json": value => isRecord(value) && value.version === 2 && Array.isArray(value.services),
  "ocr-settings.json": isRecord,
  "search-settings.json": isRecord,
  "app-preferences.json": isRecord,
  "assistant-memory.json": value => isRecord(value) && optionalArray(value.items),
  "workspace-state.json": value => isRecord(value) && (value.workspaceRoot == null || typeof value.workspaceRoot === "string") && optionalArray(value.recentWorkspaces)
};

async function readJsonFile(file: string): Promise<{ state: "missing" } | { state: "invalid" } | { state: "ok"; value: unknown }> {
  let text: string;
  try { text = await readFile(file, "utf8"); }
  catch { return { state: "missing" }; }
  try { return { state: "ok", value: JSON.parse(text) }; }
  catch { return { state: "invalid" }; }
}

async function writeJsonAtomically(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.next`;
  await writeFile(temporary, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
  await rename(temporary, file);
}

/**
 * Everything a backup of this computer holds now: the whitelisted files that exist, plus the window's localStorage
 * entries. A damaged file stops an export so the teacher hears about it; the snapshot before an import skips it, so a
 * damaged file does not block putting a good backup in its place.
 */
export async function createSettingsBackup(directory: string, options: { appVersion: string; localStorage?: Readonly<Record<string, unknown>>; now?: Date; lenient?: boolean }): Promise<SettingsBackup> {
  const files: Record<string, unknown> = {};
  for (const name of SETTINGS_BACKUP_FILES) {
    const read = await readJsonFile(path.join(directory, name));
    if (read.state === "missing") continue;
    if (read.state === "invalid" || !FILE_SHAPES[name](read.value)) {
      if (options.lenient) continue;
      throw new Error(`本机的“${SETTINGS_BACKUP_FILE_LABELS[name]}”文件已损坏（${name}），请先处理它再备份。`);
    }
    files[name] = read.value;
  }
  return {
    format: SETTINGS_BACKUP_FORMAT, version: SETTINGS_BACKUP_VERSION,
    appVersion: options.appVersion, exportedAt: (options.now ?? new Date()).toISOString(),
    files, localStorage: cleanSettingsBackupLocalStorage(options.localStorage ?? {})
  };
}

export function settingsBackupSummary(backup: SettingsBackup): SettingsBackupSummary {
  return {
    exportedAt: backup.exportedAt, appVersion: backup.appVersion,
    files: SETTINGS_BACKUP_FILES.filter(name => Object.hasOwn(backup.files, name)),
    localStorageCount: Object.keys(backup.localStorage).length
  };
}

/** Checks a parsed backup file: right kind and version, known files with a workable shape, whitelisted localStorage keys only. */
export function parseSettingsBackup(value: unknown): SettingsBackup {
  if (!isRecord(value) || value.format !== SETTINGS_BACKUP_FORMAT) throw new Error("这不是 ChalkLee 的设置备份文件。");
  if (typeof value.version !== "number" || !Number.isInteger(value.version) || value.version < 1) throw new Error("备份文件的版本无法识别。");
  if (value.version > SETTINGS_BACKUP_VERSION) throw new Error("这个备份来自更新版本的 ChalkLee，请先升级 ChalkLee 再导入。");
  if (value.files !== undefined && !isRecord(value.files)) throw new Error("备份文件内容不完整。");
  const files: Record<string, unknown> = {};
  for (const [name, content] of Object.entries((value.files as Record<string, unknown> | undefined) ?? {})) {
    if (!(SETTINGS_BACKUP_FILES as readonly string[]).includes(name)) continue;
    const file = name as SettingsBackupFile;
    if (!FILE_SHAPES[file](content)) throw new Error(`备份中的“${SETTINGS_BACKUP_FILE_LABELS[file]}”（${file}）内容不完整或已损坏。`);
    files[file] = content;
  }
  if (value.localStorage !== undefined && !isRecord(value.localStorage)) throw new Error("备份的界面偏好内容不完整。");
  return {
    format: SETTINGS_BACKUP_FORMAT, version: SETTINGS_BACKUP_VERSION,
    appVersion: typeof value.appVersion === "string" ? value.appVersion.slice(0, 40) : "",
    exportedAt: typeof value.exportedAt === "string" && !Number.isNaN(Date.parse(value.exportedAt)) ? value.exportedAt : "",
    files, localStorage: cleanSettingsBackupLocalStorage(isRecord(value.localStorage) ? value.localStorage : {})
  };
}

export async function writeSettingsBackupFile(filePath: string, backup: SettingsBackup): Promise<void> {
  const text = JSON.stringify(backup, null, 2);
  if (Buffer.byteLength(text, "utf8") > SETTINGS_BACKUP_MAX_BYTES) throw new Error("要备份的设置内容过大。");
  await writeFile(filePath, text, { encoding: "utf8", mode: 0o600 });
}

export async function readSettingsBackupFile(filePath: string): Promise<SettingsBackup> {
  let size: number;
  try { size = (await stat(filePath)).size; }
  catch { throw new Error("找不到这个备份文件。"); }
  if (size > SETTINGS_BACKUP_MAX_BYTES) throw new Error("备份文件超过 10 MB，可能不是 ChalkLee 的设置备份。");
  const text = await readFile(filePath, "utf8");
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new Error("备份文件不是有效的 JSON，可能已损坏。"); }
  return parseSettingsBackup(value);
}

/**
 * Puts a backup's data-folder files in place. The settings before the import are saved to `backups/` first, so a
 * mistaken import can be returned from; files the backup does not carry are left as they are.
 */
export async function restoreSettingsBackup(directory: string, backup: SettingsBackup, options: { appVersion: string; localStorage?: Readonly<Record<string, unknown>>; now?: Date }): Promise<{ restored: SettingsBackupFile[]; snapshotPath: string }> {
  const now = options.now ?? new Date();
  const current = await createSettingsBackup(directory, { appVersion: options.appVersion, localStorage: options.localStorage, now, lenient: true });
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const snapshotPath = path.join(directory, "backups", `settings-before-import-${stamp}.json`);
  await mkdir(path.dirname(snapshotPath), { recursive: true });
  await writeSettingsBackupFile(snapshotPath, current);
  const restored: SettingsBackupFile[] = [];
  for (const name of SETTINGS_BACKUP_FILES) {
    if (!Object.hasOwn(backup.files, name)) continue;
    await writeJsonAtomically(path.join(directory, name), backup.files[name]);
    restored.push(name);
  }
  return { restored, snapshotPath };
}