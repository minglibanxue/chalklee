import { FILTER_ROWS_KEY } from "../questionBank/filterRows";

export const BACKUP_LABELS = {
  layouts: "我的模板", styles: "我的样式", searches: "常用搜索", preferences: "界面与编辑偏好",
  ai: "ChalkLee AI 配置", services: "文字识别与联网搜索配置", keys: "API Key 和其他服务密钥", memory: "ChalkLee AI 长期记忆"
} as const;
export type BackupSection = keyof typeof BACKUP_LABELS;
export const BACKUP_SECTIONS = Object.keys(BACKUP_LABELS) as BackupSection[];
export const sensitiveSection = (key: BackupSection) => key === "keys" || key === "memory";
export type BackupProtection = "none" | "sensitive" | "all";
export type Preferences = Record<string, string>;
export type PreferencePatch = Record<string, string | null>;
export interface BackupSummary {
  counts: Partial<Record<BackupSection, number>>;
  aiKeys: number;
  serviceKeys: number;
  unavailable?: BackupSection[];
  appVersion: string;
  exportedAt: string;
}
export interface BackupPreview {
  ticket: string;
  protection: BackupProtection;
  /** A whole-file backup reveals nothing until the password has been verified. */
  summary?: BackupSummary;
}
export interface BackupSelection { sections: BackupSection[]; password?: string }
export interface BackupExport extends BackupSelection { protection: BackupProtection; preferences: Preferences }
export interface BackupImport extends BackupSelection { ticket: string; preferences: Preferences }
export const selectedKeys = (summary: BackupSummary, sections: BackupSection[]) =>
  (sections.includes("ai") ? summary.aiKeys : 0) + (sections.includes("services") ? summary.serviceKeys : 0);

// Exact, portable preferences only. No tab sessions, recent documents, accounts or workspace-specific entries.
export const BACKUP_PREFERENCES = [
  "chalklee.appearance.mode", "chalklee.appearance.color", "chalklee.document.latinFont", "chalklee.document.chineseFont",
  "chalklee.math.favorites", "chalklee:chalklee-auto-save", "chalklee.paper.ruler", "chalklee.paper.question-stripes",
  "chalklee.outline.depth", "chalklee.sidebar-widths", "chalklee.typeset-width", "chalklee.sourceScrollLinked",
  "chalklee.question-library.show-solutions", "chalklee.question-library.show-citations", "chalklee.question-library.card-stripes",
  "chalklee.question-library.expand-long", "chalklee.question-library.match-all", FILTER_ROWS_KEY
];

export interface BackupApi {
  settingsBackupSummary(preferences: Preferences): Promise<BackupSummary>;
  exportSettingsBackup(input: BackupExport): Promise<string | null>;
  chooseSettingsBackup(): Promise<BackupPreview | null>;
  unlockSettingsBackup(ticket: string, password: string): Promise<BackupPreview>;
  applySettingsBackup(input: BackupImport): Promise<"cancelled" | "unchanged">;
  canUndoSettingsBackup(): Promise<boolean>;
  undoSettingsBackup(preferences: Preferences): Promise<"cancelled" | "unchanged">;
}
