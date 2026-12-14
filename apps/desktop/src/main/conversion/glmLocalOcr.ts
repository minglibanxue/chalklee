import { postLocalPage, type LocalOcrService } from "./localServiceOcr";
import { OcrError, type OcrReference, type PageRecognizer } from "./ocrReference";
import { structuredOcrPage, type StructuredBlock } from "./structuredOcr";

const SERVICE: LocalOcrService = {
  model: "GLM-OCR", label: "GLM-OCR 本地服务", noService: "这个地址没有找到 GLM-OCR 解析服务，请检查服务地址。",
  reason: body => typeof body?.error === "string" ? body.error : undefined
};
/** The SDK's own coarse labels, for a block that lacks its layout model's label. */
const TYPES: Record<string, string> = { formula: "display_formula", vertical_text: "text", chart: "image" };

export interface GlmLocalConnection { baseUrl: string; fetch?: typeof fetch }

/**
 * The one page of a `/glmocr/parse` answer. Boxes are corners scaled to 0..1000 of the page, and each block keeps its
 * layout model's label (PP-DocLayoutV3, the names the transcript reads) beside the SDK's coarse one.
 */
export function glmLocalBlocks(value: unknown): StructuredBlock[] {
  const pages = (value as any)?.layout_details ?? (value as any)?.json_result;
  if (!Array.isArray(pages) || pages.length !== 1 || !Array.isArray(pages[0])) throw new OcrError(`${SERVICE.label}没有返回完整的单页版面。`);
  return pages[0].map((block: any) => {
    const label = typeof block?.native_label === "string" ? block.native_label : typeof block?.label === "string" ? block.label : undefined;
    return { type: label && (TYPES[label] ?? label), text: typeof block?.content === "string" ? block.content : "", box: block?.bbox_2d };
  });
}

/** Pages recognized by GLM-OCR deployed with its SDK's parsing service, on the teacher's own computer or a school server. */
export class GlmLocalPageRecognizer implements PageRecognizer {
  constructor(private readonly connection: GlmLocalConnection) {}

  async recognize(png: string, _fileName: string, signal: AbortSignal): Promise<OcrReference> {
    return structuredOcrPage("glm-ocr-local", glmLocalBlocks(await this.parse(png, signal)));
  }

  /** A connection test only needs a parsed page: its small test image need not contain readable words. */
  async check(png: string, signal: AbortSignal): Promise<void> {
    glmLocalBlocks(await this.parse(png, signal));
  }

  private parse(png: string, signal: AbortSignal): Promise<unknown> {
    return postLocalPage(SERVICE, this.connection.baseUrl, "/glmocr/parse", { images: [`data:image/png;base64,${png}`] }, signal, this.connection.fetch);
  }
}
