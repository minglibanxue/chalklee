/**
 * 设置备份: one JSON file carrying the teacher's named settings (templates, styles, saved searches, paired devices,
 * service configurations) and the desktop window's whitelisted localStorage entries. Caches, logs, conversion tasks and
 * this computer's bridge token stay out.
 */
export const SETTINGS_BACKUP_FORMAT = "chalklee-settings";
export const SETTINGS_BACKUP_VERSION = 1;
export const SETTINGS_BACKUP_MAX_BYTES = 10 * 1024 * 1024;

/** The data-folder files a backup carries, in the order shown to the teacher. */
export const SETTINGS_BACKUP_FILES = [
  "layouts.json",
  "box-styles.json",
  "find-presets.json",
  "remote-access.json",
  "ai-settings.json",
  "ocr-settings.json",
  "search-settings.json",
  "app-preferences.json",
  "assistant-memory.json",
  "workspace-state.json"
] as const;
export type SettingsBackupFile = (typeof SETTINGS_BACKUP_FILES)[number];

export const SETTINGS_BACKUP_FILE_LABELS: Readonly<Record<SettingsBackupFile, string>> = {
  "layouts.json": "我的模板",
  "box-styles.json": "我的样式",
  "find-presets.json": "常用搜索",
  "remote-access.json": "远程访问与已配对设备",
  "ai-settings.json": "ChalkLee AI 与模型配置",
  "ocr-settings.json": "文字识别（OCR）设置",
  "search-settings.json": "联网搜索设置",
  "app-preferences.json": "应用偏好（托盘、外部 AI 连接开关）",
  "assistant-memory.json": "ChalkLee AI 长期记忆",
  "workspace-state.json": "最近工作区"
};

/** localStorage entries the desktop window keeps (appearance, fonts, saved searches, panel sizes…) share these prefixes. */
export const SETTINGS_BACKUP_LOCAL_STORAGE_PREFIXES = ["chalklee.", "chalklee-", "chalklee:"] as const;
/** Device credentials stay on the device: never written into a backup file. */
export const SETTINGS_BACKUP_LOCAL_STORAGE_EXCLUDED: readonly string[] = ["chalklee-remote-device", "chalklee-remote-removed", "chalklee-remote-workspace"];
export const SETTINGS_BACKUP_MAX_LOCAL_STORAGE_KEYS = 500;
export const SETTINGS_BACKUP_MAX_LOCAL_VALUE_LENGTH = 1_000_000;

export function isSettingsBackupLocalStorageKey(key: unknown): key is string {
  return typeof key === "string" && key.length > 0 && key.length <= 300
    && SETTINGS_BACKUP_LOCAL_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix))
    && !SETTINGS_BACKUP_LOCAL_STORAGE_EXCLUDED.includes(key);
}

/** Keeps only the whitelisted entries with text values, dropping oversized ones rather than carrying them in a backup. */
export function cleanSettingsBackupLocalStorage(entries: Readonly<Record<string, unknown>>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (Object.keys(clean).length >= SETTINGS_BACKUP_MAX_LOCAL_STORAGE_KEYS) break;
    if (isSettingsBackupLocalStorageKey(key) && typeof value === "string" && value.length <= SETTINGS_BACKUP_MAX_LOCAL_VALUE_LENGTH) clean[key] = value;
  }
  return clean;
}

export interface SettingsBackup {
  format: typeof SETTINGS_BACKUP_FORMAT;
  version: number;
  appVersion: string;
  exportedAt: string;
  /** Each included data-folder file's parsed JSON, under its file name. */
  files: Record<string, unknown>;
  /** Whitelisted localStorage entries of the desktop window. */
  localStorage: Record<string, string>;
}

export interface SettingsBackupSummary {
  exportedAt: string;
  appVersion: string;
  /** Data-folder files the backup carries, in SETTINGS_BACKUP_FILES order. */
  files: SettingsBackupFile[];
  localStorageCount: number;
}

export interface SettingsBackupExportResult {
  canceled: boolean;
  filePath?: string;
  summary?: SettingsBackupSummary;
}

/** A chosen backup file, read and checked, waiting for the teacher to confirm. */
export interface SettingsBackupPreview {
  filePath: string;
  summary: SettingsBackupSummary;
}

export interface SettingsBackupApplyResult {
  /** Data-folder files written from the backup. */
  restored: SettingsBackupFile[];
  /** Where this computer's settings before the import were saved, to return to if needed. */
  snapshotPath: string;
  /** The whitelisted localStorage entries of the backup, for the window to write. */
  localStorage: Record<string, string>;
  summary: SettingsBackupSummary;
}