import { AiStudioPageRecognizer } from "./aiStudioOcr";
import { BaiduPageRecognizer, type BaiduOcrCredentials } from "./baiduOcr";
import { DeepSeekPageRecognizer, type DeepSeekOcrConnection } from "./deepseekOcr";
import { Doc2xPageRecognizer, type Doc2xConnection } from "./doc2xOcr";
import { GlmPageRecognizer, QwenPageRecognizer } from "./cloudPageOcr";
import { GlmLocalPageRecognizer, type GlmLocalConnection } from "./glmLocalOcr";
import { MineruLocalPageRecognizer, type MineruLocalConnection } from "./mineruLocalOcr";
import { MineruPageRecognizer } from "./mineruOcr";
import { PaddleLocalPageRecognizer, type PaddleLocalConnection } from "./paddleLocalOcr";
import type { PageRecognizer } from "./ocrReference";
import { SoMarkPageRecognizer, type SoMarkConnection } from "./somarkOcr";

export { OcrError } from "./ocrReference";
import { ocrModelName, OCR_PROVIDERS, type AiStudioOcrModel, type MineruOcrModel, type QwenOcrModel } from "../../shared/settings/ocr";

/** The OCR chosen for a conversion, with what it needs to connect. */
export type ConversionOcr =
  | { provider: "deepseek"; connection: DeepSeekOcrConnection }
  | { provider: "baidu-paddleocr-vl"; credentials: BaiduOcrCredentials }
  | { provider: "aistudio-paddleocr-vl"; apiKey: string; model: AiStudioOcrModel }
  | { provider: "glm-ocr"; apiKey: string }
  | { provider: "mineru"; apiKey: string; model: MineruOcrModel }
  | { provider: "qwen-ocr"; apiKey: string; workspaceId: string; model: QwenOcrModel }
  | ({ provider: "mineru-local" } & MineruLocalConnection)
  | ({ provider: "paddleocr-vl-local" } & PaddleLocalConnection)
  | ({ provider: "glm-ocr-local" } & GlmLocalConnection)
  | ({ provider: "somark" } & SoMarkConnection)
  | ({ provider: "doc2x" } & Doc2xConnection);

/** The service's name among the providers, as the teacher picked it in settings. */
export function ocrServiceName(ocr: ConversionOcr): string {
  if ("model" in ocr) return ocrModelName(ocr.provider, ocr.model);
  return OCR_PROVIDERS.find(provider => provider.id === ocr.provider)?.label ?? ocr.provider;
}

export function pageRecognizer(ocr: ConversionOcr): PageRecognizer {
  switch (ocr.provider) {
    case "deepseek": return new DeepSeekPageRecognizer(ocr.connection);
    case "baidu-paddleocr-vl": return new BaiduPageRecognizer(ocr.credentials);
    case "aistudio-paddleocr-vl": return new AiStudioPageRecognizer(ocr.apiKey, ocr.model);
    case "glm-ocr": return new GlmPageRecognizer(ocr.apiKey);
    case "qwen-ocr": return new QwenPageRecognizer(ocr.apiKey, ocr.workspaceId, ocr.model);
    case "mineru": return new MineruPageRecognizer(ocr.apiKey, ocr.model);
    case "mineru-local": return new MineruLocalPageRecognizer(ocr);
    case "paddleocr-vl-local": return new PaddleLocalPageRecognizer(ocr);
    case "glm-ocr-local": return new GlmLocalPageRecognizer(ocr);
    case "somark": return new SoMarkPageRecognizer(ocr);
    case "doc2x": return new Doc2xPageRecognizer(ocr);
  }
}
