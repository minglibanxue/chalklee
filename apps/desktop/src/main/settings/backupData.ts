import { z } from "zod";
import type { ChalkLeeBoxStyle } from "@chalklee/format";
import { FILTER_ROWS_KEY, parseFilterRows } from "../../shared/questionBank/filterRows";
import { BACKUP_PREFERENCES, type BackupSection, type BackupSummary, type Preferences } from "../../shared/settings/backup";
import { AI_PROVIDER_PRESETS } from "../../shared/settings/aiProviders";
import { isOcrProvider, ocrProvider, QWEN_OCR_WORKSPACE_ID } from "../../shared/settings/ocr";
import { isSearchProvider, searchProviderHasFetch } from "../../shared/settings/webSearch";
import { findPresetProblem, MAX_FIND_PRESETS } from "../../shared/settings/findPresets";
import { chalkLeeBoxStyleProblem } from "../../shared/document/boxStyleCheck";
import { chalkLeeLayoutFramesAsBoxes, type ChalkLeeLayout } from "../../shared/document/layouts";
import type { PartStyle } from "../../shared/document/savedPartStyle";
import { MAX_MEMORY_ITEMS, MAX_MEMORY_LENGTH } from "../agent/assistant/memory";
import { isLayout, MAX_SAVED_LAYOUTS } from "./layouts";
import { validPart } from "./partStyles";
import { MAX_SAVED_BOX_STYLES } from "./boxStyles";

export const files = {
  layouts: "layouts.json", boxes: "box-styles.json", parts: "part-styles.json", searches: "find-presets.json",
  ai: "ai-settings.json", ocr: "ocr-settings.json", search: "search-settings.json", memory: "assistant-memory.json"
} as const;
export type FileKey = keyof typeof files;
export type FileContents = Partial<Record<FileKey, string | null>>;
export const fileKeys = Object.keys(files) as FileKey[];
export const serviceGroups = ["ai", "ocr", "search"] as const;
const sectionOf = (name: FileKey): BackupSection => name === "boxes" || name === "parts" ? "styles"
  : name === "ocr" || name === "search" ? "services" : name;
export const filesFor = (sections: BackupSection[]) => fileKeys.filter(name => sections.includes(sectionOf(name)));

const validUrl = (text: string, ai = false) => {
  try {
    const url = new URL(text);
    return text.length <= 2048 && !url.username && !url.password && !url.search && !url.hash &&
      (url.protocol === "https:" || url.protocol === "http:" && (!ai || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)));
  } catch { return false; }
};
const name = z.string().trim().min(1).max(60);
const model = z.string().trim().min(1).max(180);
// These projections are used in both directions. Never pass through command paths, proxy addresses or stored secrets.
const aiConfig = z.object({
  name, nameIsCustom: z.boolean().optional(), provider: z.string(), baseUrl: z.string(),
  api: z.enum(["openai-completions", "openai-responses", "anthropic-messages"]),
  models: z.array(model).min(1).max(50), structureModel: model.optional()
}).refine(item => {
  const preset = AI_PROVIDER_PRESETS.find(entry => entry.id === item.provider);
  if (!preset) return false;
  return preset.cli ? item.baseUrl === "" && item.models.length === 1 && !/\s/.test(item.models[0])
    : preset.apis.includes(item.api) && validUrl(item.baseUrl, true);
});
const ocrConfig = z.object({
  name, provider: z.string(), model: model.optional(), workspaceId: z.string().regex(QWEN_OCR_WORKSPACE_ID).optional(),
  baseUrl: z.string().optional()
}).refine(item => {
  if (!isOcrProvider(item.provider)) return false;
  const preset = ocrProvider(item.provider);
  return (!item.model || preset.models?.some(value => value === item.model)) &&
    (item.provider !== "qwen-ocr" || Boolean(item.workspaceId)) &&
    (preset.baseUrl ? validUrl(item.baseUrl ?? "") : item.baseUrl === undefined);
});
const searchConfig = z.object({ name, provider: z.string(), searchBaseUrl: z.string(), fetchBaseUrl: z.string() })
  .refine(item => isSearchProvider(item.provider) && validUrl(item.searchBaseUrl) &&
    (searchProviderHasFetch(item.provider) ? validUrl(item.fetchBaseUrl) : item.fetchBaseUrl === ""));

const style = z.object({ name: name.max(20) });
const boxes = style.extend({ style: z.custom<ChalkLeeBoxStyle>(value => !chalkLeeBoxStyleProblem(value)) });
const parts = style.extend({ style: z.custom<PartStyle>(value => validPart(value as PartStyle)) });
const condition = z.object({ query: z.string(), regexp: z.boolean() }).refine(item => !findPresetProblem(item));
const layout = z.custom<ChalkLeeLayout>(value => isLayout(value) && value.name.length <= 40);
export const favorites = z.array(z.string().min(1)).max(30);
export function preferences(value: unknown): Preferences {
  const input = z.record(z.string(), z.unknown()).parse(value);
  const data: Preferences = {};
  for (const key of BACKUP_PREFERENCES) {
    if (!Object.hasOwn(input, key)) continue;
    const text = z.string().max(256_000).parse(input[key]);
    if (key === "chalklee.math.favorites") favorites.parse(JSON.parse(text));
    else if (key === FILTER_ROWS_KEY) parseFilterRows(text);
    else if (key === "chalklee.sidebar-widths") z.object({ left: z.number(), right: z.number() }).strict().parse(JSON.parse(text));
    else if (key === "chalklee.appearance.mode") z.enum(["light", "dark", "system"]).parse(text);
    else if (key === "chalklee.appearance.color") z.enum(["blue", "green", "purple", "orange", "red", "yellow"]).parse(text);
    else if (key === "chalklee.outline.depth") z.string().regex(/^(?:[0-6]|questions|headings)$/).parse(text);
    else if (key === "chalklee.typeset-width") z.string().regex(/^\d+(?:\.\d+)?$/).parse(text);
    else if (key.startsWith("chalklee.document.")) z.string().min(1).max(200).parse(text);
    else z.enum(["true", "false"]).parse(text);
    data[key] = text;
  }
  return data;
}

export const publicSchema = z.object({
  layouts: z.array(layout).max(MAX_SAVED_LAYOUTS).optional(),
  boxes: z.array(boxes).max(MAX_SAVED_BOX_STYLES).optional(), parts: z.array(parts).max(3000).optional(),
  searches: z.array(condition).max(MAX_FIND_PRESETS).optional(),
  preferences: z.record(z.string(), z.string()).transform(preferences).optional(),
  ai: z.array(aiConfig).max(500).optional(), ocr: z.array(ocrConfig).max(500).optional(), search: z.array(searchConfig).max(500).optional()
}).strict();
export type PublicData = z.infer<typeof publicSchema>;
export const privateSchema = z.object({
  keys: z.array(z.object({
    group: z.enum(serviceGroups), index: z.number().int().nonnegative(), field: z.enum(["encryptedApiKey", "encryptedSecretKey"]),
    value: z.string().min(1).max(4096)
  }).strict()).max(2000).optional(),
  memory: z.array(z.string().trim().min(1).max(MAX_MEMORY_LENGTH)).max(MAX_MEMORY_ITEMS).optional()
}).strict();
export type PrivateData = z.infer<typeof privateSchema>;
export type BackupData = PublicData & PrivateData;
export interface LocalSecrets { open(value: string): string; seal(value: string): string }
export const arrayKey = (key: FileKey) => key === "boxes" || key === "parts" ? "styles" : key === "searches" ? "presets"
  : key === "memory" ? "items" : key === "ai" ? "services" : key === "layouts" ? "layouts" : "configs";
export type StoredFile = Record<string, unknown>;
export function readLibrary(key: FileKey, text: string | null): { file: StoredFile; entries: unknown[] } {
  const file = text === null ? { ...(key === "ai" ? { version: 2, activeId: null } : ["ocr", "search"].includes(key) ? {} : { version: 1 }), [arrayKey(key)]: [] }
    : z.record(z.string(), z.unknown()).parse(JSON.parse(text));
  if (key === "ai" ? file.version !== 2 : !["ocr", "search"].includes(key) && file.version !== 1) throw new Error("设置版本不兼容。");
  const entries = file[arrayKey(key)];
  if (!Array.isArray(entries)) throw new Error("设置内容不完整。");
  return { file, entries };
}

export function validateData(data: BackupData) {
  const unique = new Set<string>();
  for (const { group, index, field } of data.keys ?? []) {
    const item = data[group]?.[index];
    const key = [group, index, field].join("/");
    const allowed = item && (group === "ocr" ? isOcrProvider(item.provider) && ocrProvider(item.provider).keys.includes(field === "encryptedSecretKey" ? "secretKey" : "apiKey")
      : field === "encryptedApiKey" && (group !== "ai" || !AI_PROVIDER_PRESETS.find(preset => preset.id === item.provider)?.cli));
    if (!allowed || unique.has(key)) throw new Error("密钥与服务配置不匹配。");
    unique.add(key);
  }
}

export function summarize(data: BackupData, appVersion: string, exportedAt: string): BackupSummary {
  const counts = {
    layouts: data.layouts?.length ?? 0, styles: (data.parts?.length ?? 0) + (data.boxes?.length ?? 0),
    searches: data.searches?.length ?? 0, preferences: Object.keys(data.preferences ?? {}).length,
    ai: data.ai?.length ?? 0, services: (data.ocr?.length ?? 0) + (data.search?.length ?? 0),
    keys: data.keys?.length ?? 0, memory: data.memory?.length ?? 0
  };
  const aiKeys = data.keys?.filter(key => key.group === "ai").length ?? 0;
  return { counts, appVersion, exportedAt, aiKeys, serviceKeys: counts.keys - aiKeys };
}

export function collectBackup(contents: FileContents, prefs: Preferences, sections: BackupSection[], open?: LocalSecrets["open"]): BackupData {
  const plain: Record<string, unknown> = {};
  const keys: PrivateData["keys"] = [];
  let memory: unknown;
  for (const key of filesFor(sections)) {
    const text = contents[key];
    if (text == null) continue;
    const { entries } = readLibrary(key, text);
    if (!entries.length) continue;
    if (key === "memory") memory = entries;
    else if (key === "layouts") plain.layouts = entries.map(entry => chalkLeeLayoutFramesAsBoxes(entry as ChalkLeeLayout));
    else plain[key] = entries;
    if ((key === "ai" || key === "ocr" || key === "search") && sections.includes("keys")) {
      entries.forEach((item, index) => {
        for (const field of ["encryptedApiKey", "encryptedSecretKey"] as const) {
          const sealed = (item as StoredFile)[field];
          if (typeof sealed === "string" && sealed) keys.push({ group: key, index, field, value: open ? open(sealed) : "locked" });
        }
      });
    }
  }
  if (sections.includes("preferences")) plain.preferences = prefs;
  const data = { ...publicSchema.parse(plain), ...privateSchema.parse({ keys: keys.length ? keys : undefined, memory }) };
  validateData(data);
  return data;
}

export function selectBackup(data: BackupData, sections: BackupSection[]): BackupData {
  const output: BackupData = {};
  for (const key of filesFor(sections)) if (data[key]) Object.assign(output, { [key]: data[key] });
  if (sections.includes("preferences")) output.preferences = data.preferences;
  if (sections.includes("keys")) output.keys = data.keys?.filter(item => sections.includes(sectionOf(item.group)));
  if (!Object.values(summarize(output, "", "").counts).some(Boolean)) throw new Error("请选择要导入的内容。");
  return output;
}
