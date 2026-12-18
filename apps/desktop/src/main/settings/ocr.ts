import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { rm } from "node:fs/promises";
import { activeChoice, uniqueName } from "../../shared/settings/addedServices";
import {
  AI_STUDIO_OCR_MODELS, isOcrProvider, MINERU_OCR_MODELS, OCR_BUILT_IN_LABELS, OCR_NONE, ocrKeyLabel, ocrProvider, QWEN_OCR_MODELS, QWEN_OCR_WORKSPACE_ID,
  type OcrModel, type OcrConfigDraft, type OcrConfigView, type OcrConnectionTest, type OcrKeyField, type OcrProviderId, type OcrSettingsView,
  type OcrSwitched
} from "../../shared/settings/ocr";
import { AiStudioPageRecognizer } from "../conversion/aiStudioOcr";
import { checkBaiduOcrAccess } from "../conversion/baiduOcr";
import { checkDeepSeekKey } from "../conversion/deepseekOcr";
import { Doc2xPageRecognizer } from "../conversion/doc2xOcr";
import { GlmLocalPageRecognizer } from "../conversion/glmLocalOcr";
import { MineruLocalPageRecognizer } from "../conversion/mineruLocalOcr";
import { PaddleLocalPageRecognizer } from "../conversion/paddleLocalOcr";
import { pageRecognizer, type ConversionOcr } from "../conversion/pageOcr";
import { SoMarkPageRecognizer } from "../conversion/somarkOcr";
import { draftKey, draftName, readSettingsFile, seal, serializer, settingsFile, textField, unseal, writeSettingsFile } from "./addedServices";

interface StoredOcrConfig {
  id: string; name: string; provider: OcrProviderId; encryptedApiKey?: string; encryptedSecretKey?: string; workspaceId?: string;
  model?: OcrModel;
  /** The service's address; its key is only sent there. */
  baseUrl?: string;
}
interface StoredOcrSettings {
  /** Absent until the person chooses or a model is added. */
  choice?: string;
  /** What external AI applications read with; absent until chosen on the 外部连接 page. */
  external?: string;
  /** Lets external AI applications go on with another OCR added once the balance of the one they read with runs out. */
  externalFallback?: true;
  configs: StoredOcrConfig[];
}
const FILE = "ocr-settings.json";
const BAIDU: OcrProviderId = "baidu-paddleocr-vl";
const STORED_FIELDS = { apiKey: "encryptedApiKey", secretKey: "encryptedSecretKey" } as const;
/** Before several models could be added, the one model was kept at the top level of the file. */
const EARLIER_ID = "paddleocr-vl";
const serialized = serializer();

function storedConfig(item: unknown): StoredOcrConfig[] {
  if (!item || typeof item !== "object") return [];
  const value = item as Record<string, unknown>;
  if (typeof value.id !== "string" || !value.id || !isOcrProvider(value.provider)) return [];
  const { label, models } = ocrProvider(value.provider);
  return [{
    id: value.id, name: textField(value.name)?.trim() || label, provider: value.provider,
    encryptedApiKey: textField(value.encryptedApiKey), encryptedSecretKey: textField(value.encryptedSecretKey), workspaceId: textField(value.workspaceId),
    ...(models ? { model: models.find(model => model === value.model) ?? models[0] } : {}),
    baseUrl: textField(value.baseUrl)
  }];
}
async function readSettings(): Promise<StoredOcrSettings> {
  const value = await readSettingsFile(FILE, "无法读取文字识别设置，请重新保存设置。");
  if (!value) return { configs: [] };
  if (Array.isArray(value.configs)) return {
    ...(typeof value.choice === "string" ? { choice: value.choice } : {}),
    ...(typeof value.external === "string" ? { external: value.external } : {}),
    ...(value.externalFallback === true ? { externalFallback: true as const } : {}),
    configs: value.configs.flatMap(storedConfig)
  };
  // The earlier model stays chosen when it was turned on; turned off, it only declined that model.
  const configs = storedConfig({ ...value, id: EARLIER_ID, provider: BAIDU }).filter(item => item.encryptedApiKey && item.encryptedSecretKey);
  const choice = value.enabled === true || value.choice === "custom" ? EARLIER_ID : value.choice === OCR_NONE ? OCR_NONE : undefined;
  return { ...(choice && (choice !== EARLIER_ID || configs.length) ? { choice } : {}), configs };
}
async function save(settings: StoredOcrSettings) {
  if (settings.choice || settings.external || settings.externalFallback || settings.configs.length) await writeSettingsFile(FILE, settings);
  else await rm(settingsFile(FILE), { force: true });
}
const configView = (item: StoredOcrConfig): OcrConfigView => ({
  id: item.id, name: item.name, provider: item.provider, hasApiKey: Boolean(item.encryptedApiKey), hasSecretKey: Boolean(item.encryptedSecretKey),
  ...(item.model ? { model: item.model } : {}),
  ...(item.workspaceId ? { workspaceId: item.workspaceId } : {}),
  ...(item.baseUrl ? { baseUrl: item.baseUrl } : {})
});
const ownChoice = (settings: StoredOcrSettings) => activeChoice(settings.choice, { none: OCR_NONE, ids: settings.configs.map(item => item.id) });
/**
 * External AI applications decide for themselves whether to read a page with OCR, so one is offered whenever there is
 * one: until the teacher chooses on the 外部连接 page, the model ChalkLee AI converts with, else the first added.
 */
function externalChoice(settings: StoredOcrSettings): string {
  if (settings.external === OCR_NONE || settings.configs.some(item => item.id === settings.external)) return settings.external!;
  const own = ownChoice(settings);
  return own !== OCR_NONE ? own : settings.configs[0]?.id ?? OCR_NONE;
}
const view = (settings: StoredOcrSettings): OcrSettingsView => ({
  choice: ownChoice(settings),
  configs: settings.configs.map(configView),
  external: externalChoice(settings),
  externalFallback: settings.externalFallback === true
});
function savedConfig(settings: StoredOcrSettings, id: string): StoredOcrConfig {
  const config = settings.configs.find(item => item.id === id);
  if (!config) throw new Error("这个 OCR 模型已被删除，请重新添加。");
  return config;
}
function selectedModel<T extends OcrModel>(models: readonly T[], value: unknown): T {
  if (value === undefined) return models[0];
  const model = models.find(item => item === value);
  if (!model) throw new Error("请选择当前提供商支持的识别模型。");
  return model;
}
function qwenWorkspace(value: unknown): string {
  const id = textField(value)?.trim();
  if (!id || !QWEN_OCR_WORKSPACE_ID.test(id)) throw new Error("请填写有效的百炼业务空间 ID。");
  return id;
}

/**
 * A self-hosted service's address as people copy it, from the address bar of its API page too;
 * a path before the API's own, as behind a reverse proxy, is kept.
 */
export function normalizeServiceUrl(value: unknown): string {
  let url: URL;
  try { url = new URL(textField(value)?.trim() ?? ""); } catch { throw new Error("请填写完整的服务地址，例如 http://127.0.0.1:8000。"); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("服务地址应以 http:// 或 https:// 开头。");
  if (url.username || url.password || url.search || url.hash) throw new Error("服务地址不能包含凭据、查询参数或锚点。");
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/(?:\/v1)?\/(?:docs|redoc|openapi\.json|health|tasks|file_parse|layout-parsing|glmocr\/parse)$/i, "").replace(/\/v1$/i, "") || "/";
  return url.href.replace(/\/$/, "");
}
const sameOrigin = (left: string | undefined, right: string | undefined) => {
  try { return Boolean(left && right) && new URL(left!).origin === new URL(right!).origin; } catch { return false; }
};
/** A typed key; an optional one left empty is none at all, and undefined keeps the saved one. */
function typedKey(draft: OcrConfigDraft, provider: OcrProviderId, field: OcrKeyField, optional = false): string | null | undefined {
  const value = draft[field];
  if (optional && typeof value === "string" && !value.trim()) return null;
  return draftKey(value, ocrKeyLabel(provider, field));
}
/** A saved key goes only to the address it was entered for. */
function keptKey(previous: StoredOcrConfig | undefined, field: OcrKeyField, baseUrl: string | undefined): string | undefined {
  const sealed = previous?.[STORED_FIELDS[field]];
  if (sealed && baseUrl && !sameOrigin(previous!.baseUrl, baseUrl)) throw new Error(`更换服务地址后，请重新填写或清空 ${ocrKeyLabel(previous!.provider, field)}。`);
  return sealed;
}

/** What a model needs to connect, from typed keys or, where the form leaves them unchanged, the saved ones. */
function connection(provider: OcrProviderId, key: (field: OcrKeyField) => string | undefined, details: { model?: OcrModel; workspaceId?: string; baseUrl?: string }): ConversionOcr {
  const required = (field: OcrKeyField) => {
    const value = key(field);
    if (!value) throw new Error(`请填写 ${ocrKeyLabel(provider, field)}。`);
    return value;
  };
  switch (provider) {
    case "deepseek": return { provider, connection: { apiKey: required("apiKey") } };
    case "baidu-paddleocr-vl": return { provider, credentials: { apiKey: required("apiKey"), secretKey: required("secretKey") } };
    case "aistudio-paddleocr-vl": return { provider, apiKey: required("apiKey"), model: selectedModel(AI_STUDIO_OCR_MODELS, details.model) };
    case "qwen-ocr": return { provider, apiKey: required("apiKey"), workspaceId: qwenWorkspace(details.workspaceId), model: selectedModel(QWEN_OCR_MODELS, details.model) };
    case "mineru": return { provider, apiKey: required("apiKey"), model: selectedModel(MINERU_OCR_MODELS, details.model) };
    case "mineru-local": {
      const apiKey = key("apiKey");
      return { provider, baseUrl: normalizeServiceUrl(details.baseUrl ?? ocrProvider(provider).baseUrl), ...(apiKey ? { apiKey } : {}) };
    }
    case "paddleocr-vl-local": case "glm-ocr-local": return { provider, baseUrl: normalizeServiceUrl(details.baseUrl ?? ocrProvider(provider).baseUrl) };
    case "somark": {
      // The documented base ends in /api/v1; the recognizer adds that path back when it calls /parse/sync.
      const baseUrl = normalizeServiceUrl(details.baseUrl ?? ocrProvider(provider).baseUrl).replace(/\/api$/i, "");
      return { provider, apiKey: required("apiKey"), baseUrl };
    }
    case "doc2x": return { provider, apiKey: required("apiKey"), baseUrl: normalizeServiceUrl(details.baseUrl ?? ocrProvider(provider).baseUrl) };
    default: return { provider, apiKey: required("apiKey") };
  }
}
const savedConnection = (config: StoredOcrConfig) => connection(config.provider, field => {
  const sealed = config[STORED_FIELDS[field]];
  return sealed ? unseal(sealed, ocrKeyLabel(config.provider, field)) : undefined;
}, config);
/** Keeps a choice the person made, or a model that is still there; otherwise the new model takes over. */
const keepsChoice = (settings: StoredOcrSettings) => settings.choice === OCR_NONE || settings.configs.some(item => item.id === settings.choice);

export function getOcrSettings(): Promise<OcrSettingsView> { return serialized(async () => view(await readSettings())); }
export function revealOcrKey(id: string, field: OcrKeyField): Promise<string> {
  return serialized(async () => {
    const config = savedConfig(await readSettings(), id);
    return unseal(config[STORED_FIELDS[field]], ocrKeyLabel(config.provider, field));
  });
}

/** The model being edited, with the saved keys where the form leaves them unchanged. */
export function ocrDraftConnection(draft: OcrConfigDraft): Promise<ConversionOcr> {
  return serialized(async () => {
    const saved = draft.id === undefined ? undefined : savedConfig(await readSettings(), draft.id);
    const service = ocrProvider(saved?.provider ?? draft.provider ?? BAIDU);
    const baseUrl = service.baseUrl ? normalizeServiceUrl(draft.baseUrl ?? saved?.baseUrl ?? service.baseUrl) : undefined;
    return connection(service.id, field => {
      const typed = typedKey(draft, service.id, field, service.keysOptional);
      if (typed !== undefined) return typed ?? undefined;
      const sealed = keptKey(saved, field, baseUrl);
      return sealed ? unseal(sealed, ocrKeyLabel(service.id, field)) : undefined;
    }, { model: draft.model ?? saved?.model, workspaceId: draft.workspaceId ?? saved?.workspaceId, baseUrl });
  });
}

/** The OCR used for converting originals, or nothing when the conversion model reads scanned pages itself. */
export async function conversionOcr(): Promise<ConversionOcr | undefined> {
  return (await chosenConversionOcr())?.ocr;
}

/** An OCR added in settings, to read with. */
export interface ChosenOcr { id: string; name: string; ocr: ConversionOcr }

/** The OCR external AI applications may read scanned pages with, and its name. */
export async function externalOcr(): Promise<ChosenOcr | undefined> {
  try {
    const settings = await readSettings();
    const config = settings.configs.find(item => item.id === externalChoice(settings));
    return config ? { id: config.id, name: config.name, ocr: savedConnection(config) } : undefined;
  } catch {
    return undefined;
  }
}

/** The OCR ChalkLee AI converts with, and its name. */
export async function chosenConversionOcr(): Promise<ChosenOcr | undefined> {
  // Unreadable settings must not stop a conversion that works without OCR.
  try {
    const settings = await readSettings();
    const config = settings.configs.find(item => item.id === ownChoice(settings));
    return config ? { id: config.id, name: config.name, ocr: savedConnection(config) } : undefined;
  } catch {
    return undefined;
  }
}

const switches = new EventEmitter();
/** Hears of each OCR that becomes a choice because the balance of the one before ran out. */
export function onOcrSwitched(listener: (switched: OcrSwitched) => void): () => void {
  switches.on("switched", listener);
  return () => { switches.off("switched", listener); };
}

/**
 * The balance of the OCR in use (`from`) ran out: another one added becomes the choice, as choosing it in settings
 * does, the other side's own first, then in the order added; never one whose balance ran out already (`skip`). When
 * another was chosen since, it goes on with that one; none when there is no other.
 */
function switchForBalance(external: boolean, from: string, skip: readonly string[]): Promise<ChosenOcr | undefined> {
  return serialized(async () => {
    const settings = await readSettings();
    const current = external ? externalChoice(settings) : ownChoice(settings), other = external ? ownChoice(settings) : externalChoice(settings);
    const ready = (config: StoredOcrConfig | undefined): ChosenOcr | undefined => {
      if (!config || config.id === from || skip.includes(config.id)) return undefined;
      try { return { id: config.id, name: config.name, ocr: savedConnection(config) }; } catch { return undefined; }
    };
    if (current !== from) return ready(settings.configs.find(item => item.id === current));
    const next = [settings.configs.find(item => item.id === other), ...settings.configs].map(ready).find(Boolean);
    if (!next) return undefined;
    await save(external ? { ...settings, external: next.id } : { ...settings, choice: next.id });
    const before = settings.configs.find(item => item.id === from)?.name;
    if (before) switches.emit("switched", { from: before, to: next.name, external } satisfies OcrSwitched);
    return next;
  });
}

/** For external AI applications: the new OCR becomes their choice on the 外部 AI 连接 page. */
export const switchExternalOcrForBalance = (from: string, skip: readonly string[]) => switchForBalance(true, from, skip);
/** For ChalkLee AI's conversions: the new OCR becomes the 文字识别 chosen on its page. */
export const switchConversionOcrForBalance = (from: string, skip: readonly string[]) => switchForBalance(false, from, skip);

// A synthetic 320×160 PNG that reads “123”. Testing a provider never sends the user's document.
const OCR_TEST_PAGE = "iVBORw0KGgoAAAANSUhEUgAAAUAAAACgCAAAAABYyOpAAAABBUlEQVR42u3asQ4AEAxAwf7/T7OZDKSRoPfmiritiWhKFQgAAgQIUAABAgQogAABAhRAgAABCiBAgAAFECBAgAIIECBAAQQIEKAAAgQIUAABAgQogAABAgQogAABAhRAgAAB6lbAGK3MzMpNAwQIECBAgAABAgQIsA5g/ml75wACBAgQIECAAAECBAjQKgcQIECAAAECBAgQIMCXAE/eAhAgQIAAAQIECBAgwN8BTy5nZb+3AQQIECBAgAABAgQIsHwAAQIECFAAAQIEKIAAAQIUQIAAAQogQIAABRAgQIACCBAgQAEECBCgAAIECFAAAQIEKIAAAQIEKIAAAQIUQIAAAWq3DgMulq6leAGpAAAAAElFTkSuQmCC";

/** Checks access with a free probe when available; otherwise sends one synthetic page. */
export async function testOcrConnection(draft: OcrConfigDraft): Promise<OcrConnectionTest> {
  const ocr = await ocrDraftConnection(draft);
  const started = Date.now();
  const signal = new AbortController().signal;
  if (ocr.provider === "deepseek") await checkDeepSeekKey(ocr.connection, signal);
  else if (ocr.provider === "baidu-paddleocr-vl") await checkBaiduOcrAccess(ocr.credentials, signal);
  else if (ocr.provider === "aistudio-paddleocr-vl") await new AiStudioPageRecognizer(ocr.apiKey, ocr.model).check(OCR_TEST_PAGE, signal);
  else if (ocr.provider === "mineru-local") await new MineruLocalPageRecognizer(ocr).check(OCR_TEST_PAGE, signal);
  else if (ocr.provider === "paddleocr-vl-local") await new PaddleLocalPageRecognizer(ocr).check(OCR_TEST_PAGE, signal);
  else if (ocr.provider === "glm-ocr-local") await new GlmLocalPageRecognizer(ocr).check(OCR_TEST_PAGE, signal);
  else if (ocr.provider === "somark") await new SoMarkPageRecognizer(ocr).check(OCR_TEST_PAGE, signal);
  else if (ocr.provider === "doc2x") await new Doc2xPageRecognizer(ocr).check(OCR_TEST_PAGE, signal);
  else await pageRecognizer(ocr).recognize(OCR_TEST_PAGE, "chalklee-ocr-test.png", signal);
  return { latencyMs: Date.now() - started };
}

export function chooseOcr(choice: string): Promise<OcrSettingsView> {
  return serialized(async () => {
    const settings = await readSettings();
    if (choice !== OCR_NONE) savedConfig(settings, choice);
    const next = { ...settings, choice };
    await save(next);
    return view(next);
  });
}

export function chooseExternalOcr(choice: string): Promise<OcrSettingsView> {
  return serialized(async () => {
    const settings = await readSettings();
    if (choice !== OCR_NONE) savedConfig(settings, choice);
    const next = { ...settings, external: choice };
    await save(next);
    return view(next);
  });
}

/** Whether external AI applications may go on with another OCR added once the balance of theirs runs out; off by default. */
export async function externalOcrFallbackAllowed(): Promise<boolean> {
  return (await readSettings()).externalFallback === true;
}

/**
 * Turns going on with another OCR for external AI applications on or off. Their own setting: it spends another account's
 * money only on what they read, and the teacher who uses only them never opens ChalkLee AI's page.
 */
export function setExternalOcrFallback(enabled: boolean): Promise<OcrSettingsView> {
  return serialized(async () => {
    const { externalFallback: _earlier, ...settings } = await readSettings();
    const next: StoredOcrSettings = enabled ? { ...settings, externalFallback: true } : settings;
    await save(next);
    return view(next);
  });
}

/** Only DeepSeek uses its companion OCR automatically; all other models recognize pages themselves. */
export function selectOcrForConversionModel(deepseek: boolean): Promise<void> {
  return serialized(async () => {
    const settings = await readSettings();
    const matches = deepseek ? settings.configs.filter(item => item.provider === "deepseek" && item.encryptedApiKey) : [];
    const choice = (matches.find(item => item.id === settings.choice) ?? matches[0])?.id ?? OCR_NONE;
    if (choice === settings.choice) return;
    await save({ ...settings, choice });
  });
}

/** Adds a model, which becomes the choice, or changes one; every key it needs is required, and an omitted key keeps the saved one. */
export function saveOcrConfig(draft: OcrConfigDraft): Promise<OcrSettingsView> {
  return serialized(async () => {
    const settings = await readSettings();
    const previous = draft.id === undefined ? undefined : savedConfig(settings, draft.id);
    const provider = previous?.provider ?? draft.provider ?? BAIDU;
    if (!isOcrProvider(provider)) throw new Error("暂不支持这个识别服务。");
    const others = settings.configs.filter(item => item !== previous);
    const taken = [...others.map(item => item.name), ...Object.values(OCR_BUILT_IN_LABELS)];
    const name = draftName(draft.name) ?? uniqueName(ocrProvider(provider).label, taken);
    if (taken.some(item => item.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new Error(`已有名为“${name}”的选项，请换一个名称。`);
    const config: StoredOcrConfig = { id: previous?.id ?? randomUUID(), name, provider };
    const { keys, keysOptional, baseUrl, models } = ocrProvider(provider);
    if (models) config.model = selectedModel(models, draft.model ?? previous?.model);
    if (provider === "qwen-ocr") config.workspaceId = qwenWorkspace(draft.workspaceId ?? previous?.workspaceId);
    if (baseUrl) config.baseUrl = normalizeServiceUrl(draft.baseUrl ?? previous?.baseUrl ?? baseUrl);
    for (const field of keys) {
      const key = typedKey(draft, provider, field, keysOptional);
      const sealed = key ? seal(key) : key === null ? undefined : keptKey(previous, field, config.baseUrl);
      if (sealed) config[STORED_FIELDS[field]] = sealed;
    }
    if (!keysOptional && keys.some(field => !config[STORED_FIELDS[field]])) throw new Error(`请填写 ${keys.map(field => ocrKeyLabel(provider, field)).join(" 和 ")}。`);
    const next: StoredOcrSettings = previous
      ? { ...settings, configs: settings.configs.map(item => item === previous ? config : item) }
      : { ...settings, ...(draft.external ? { external: config.id } : { choice: config.id }), configs: [...settings.configs, config] };
    await save(next);
    return view(next);
  });
}

/**
 * Companion OCR (DeepSeek OCR or Zhipu GLM-OCR) with a copy of the key of a model configuration just added,
 * unless there is one already. It becomes the choice unless the person chose something that is still there.
 */
export function addCompanionOcr(provider: "deepseek" | "glm-ocr", apiKey: string): Promise<void> {
  return serialized(async () => {
    const settings = await readSettings();
    if (settings.configs.some(item => item.provider === provider)) return;
    const name = uniqueName(ocrProvider(provider).label, [...settings.configs.map(item => item.name), ...Object.values(OCR_BUILT_IN_LABELS)]);
    const config: StoredOcrConfig = { id: randomUUID(), name, provider, encryptedApiKey: seal(apiKey) };
    await save({ ...settings, choice: keepsChoice(settings) ? settings.choice : config.id, configs: [...settings.configs, config] });
  });
}

export function addDeepSeekOcr(apiKey: string): Promise<void> { return addCompanionOcr("deepseek", apiKey); }

/**
 * Removes a model and its keys; when it was the choice, the conversion model takes over. External AI applications
 * then read with the one they would have had before choosing.
 */
export function deleteOcrConfig(id: string): Promise<OcrSettingsView> {
  return serialized(async () => {
    const settings = await readSettings();
    const next: StoredOcrSettings = {
      ...(settings.choice && settings.choice !== id ? { choice: settings.choice } : {}),
      ...(settings.external && settings.external !== id ? { external: settings.external } : {}),
      ...(settings.externalFallback ? { externalFallback: true as const } : {}),
      configs: settings.configs.filter(item => item.id !== id)
    };
    await save(next);
    return view(next);
  });
}
