import { textWithName } from "./aiProviders";

/** OCR models, each added with its own keys. */
export type OcrProviderId = "deepseek" | "baidu-paddleocr-vl" | "glm-ocr" | "qwen-ocr" | "mineru" | "somark" | "doc2x" | "paddleocr-vl-local" | "glm-ocr-local" | "mineru-local";
export type OcrKeyField = "apiKey" | "secretKey";
export interface OcrProvider {
  id: OcrProviderId; label: string; keys: readonly OcrKeyField[];
  /**
   * Deployed by the teacher or the school, listed apart under 本地部署 by `menuLabel`, which needs no word for that.
   * Its name elsewhere, `label`, still says so.
   */
  local?: { menuLabel: string };
  /** Where to get the keys; a self-hosted service has none to get. */
  keyUrl?: string;
  /** The keys may be left empty, as a self-hosted service without one asks for none. */
  keysOptional?: boolean;
  /** The service address; a fixed default may be changed for a self-hosted or proxied service. */
  baseUrl?: string;
  pricingUrl?: string; note?: string;
}
export const OCR_PROVIDERS: readonly OcrProvider[] = [{
  id: "deepseek",
  label: "DeepSeek OCR",
  keys: ["apiKey"],
  keyUrl: "https://platform.deepseek.com/api_keys"
}, {
  id: "baidu-paddleocr-vl",
  label: "百度智能云 PaddleOCR-VL",
  keys: ["apiKey", "secretKey"],
  // Applications, with their API Key and Secret Key, are listed in the OCR console.
  keyUrl: "https://console.bce.baidu.com/ai-engine/ocr/overview/index",
  pricingUrl: "https://cloud.baidu.com/doc/OCR/s/rmvt5uvkv",
  note: "免费额度用完后按页计费。"
}, {
  id: "glm-ocr",
  label: "智谱 GLM-OCR",
  keys: ["apiKey"],
  keyUrl: "https://bigmodel.cn/apikey/platform",
  pricingUrl: "https://bigmodel.cn/pricing"
}, {
  id: "qwen-ocr",
  label: "百炼 Qwen-OCR",
  keys: ["apiKey"],
  keyUrl: "https://help.aliyun.com/zh/model-studio/get-api-key",
  note: "请填写已开通文档解析模型邀测权限的北京业务空间。"
}, {
  id: "mineru",
  label: "MinerU",
  keys: ["apiKey"],
  keyUrl: "https://mineru.net/apiManage/token",
  note: "使用精度版文档解析，上传页面后等待识别结果。"
}, {
  id: "somark",
  label: "SoMark",
  keys: ["apiKey"],
  keyUrl: "https://docs.somark.cn/api-reference",
  baseUrl: "https://somark.cn",
  note: "按页计费。"
}, {
  id: "doc2x",
  label: "Doc2X",
  keys: ["apiKey"],
  keyUrl: "https://open.noedgeai.com/",
  baseUrl: "https://v2.doc2x.noedgeai.com",
  note: "按页计费。未充值的账户一次只识别一页，转换扫描件会慢一些。"
}, {
  id: "paddleocr-vl-local",
  label: "PaddleOCR-VL 本地部署",
  local: { menuLabel: "PaddleOCR-VL" },
  keys: [],
  // The port `paddlex --serve` and PaddleOCR's own serving guide start on.
  baseUrl: "http://127.0.0.1:8080",
  note: "支持按 PaddleOCR 文档部署的 PaddleOCR-VL 服务。"
}, {
  id: "glm-ocr-local",
  label: "GLM-OCR 本地部署",
  local: { menuLabel: "GLM-OCR" },
  keys: [],
  // The port of the SDK's parsing service, `python -m glmocr.server`; the model service behind it is another.
  baseUrl: "http://127.0.0.1:5002",
  note: "支持 GLM-OCR SDK 自带的解析服务。"
}, {
  id: "mineru-local",
  label: "MinerU 本地部署",
  local: { menuLabel: "MinerU" },
  keys: ["apiKey"],
  keysOptional: true,
  baseUrl: "http://127.0.0.1:8000",
  note: "支持 MinerU 2.2 及以上版本的 API 服务。"
}];
export const QWEN_OCR_MODEL = "qwen-vl-ocr-2026-09-28";
export const QWEN_OCR_WORKSPACE_ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
export const isOcrProvider = (value: unknown): value is OcrProviderId => OCR_PROVIDERS.some(provider => provider.id === value);
export const ocrProvider = (id: OcrProviderId): OcrProvider => OCR_PROVIDERS.find(provider => provider.id === id) ?? OCR_PROVIDERS[1];

/** Scanned pages read by the conversion model itself, without OCR. */
export const OCR_NONE = "conversion";
/** Names of the built-in choices; an added model cannot take one. */
export const OCR_BUILT_IN_LABELS: Record<string, string> = { [OCR_NONE]: "不用 OCR" };

export interface OcrConfigView {
  id: string;
  name: string;
  provider: OcrProviderId;
  hasApiKey: boolean;
  hasSecretKey: boolean;
  workspaceId?: string;
  baseUrl?: string;
}
export interface OcrSettingsView {
  /** Who recognizes scanned pages now: the conversion model, or an added model by its id. */
  choice: string;
  configs: OcrConfigView[];
  /**
   * The added model external AI applications may read scanned pages with, or none. Until chosen on the 外部连接 page it
   * is the one ChalkLee AI converts with, else the first added.
   */
  external: string;
  /** External AI applications go on with another OCR added once the balance of the one they read with runs out. */
  externalFallback: boolean;
}
export interface OcrConfigDraft {
  /** Omit to add a model, which then becomes the choice. */
  id?: string;
  /** A model added from the 外部连接 page becomes the external AI applications' choice instead. */
  external?: boolean;
  name?: string;
  /** A new model's provider; a saved one keeps its own. */
  provider?: OcrProviderId;
  /** Omit either to keep the saved one; an empty optional key removes it. */
  apiKey?: string;
  secretKey?: string;
  workspaceId?: string;
  /** The service's address, when it has one. */
  baseUrl?: string;
}
export interface OcrConnectionTest { latencyMs: number }

/**
 * Says the balance of one OCR ran out and which went on, by the names the teacher gave them, as “DeepSeek OCR 余额不足，
 * 已改用百度智能云识别”; `who`, as 外部 AI, says what reads with it.
 */
/** One OCR going on for another whose balance ran out, by the names the teacher gave them; `external`: for external AI. */
export interface OcrSwitched { from: string; to: string; external: boolean }

export const ocrSwitchedText = ({ from, to }: { from: string; to: string }, who = "") =>
  `${textWithName("", from, "余额不足，")}${textWithName(`${who}已改用`, to, "识别")}`;
