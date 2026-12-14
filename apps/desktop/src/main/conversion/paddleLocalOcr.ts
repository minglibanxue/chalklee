import { postLocalPage, type LocalOcrService } from "./localServiceOcr";
import { OcrError, type OcrReference, type PageRecognizer } from "./ocrReference";
import { structuredOcrPage, type StructuredBlock } from "./structuredOcr";

const SERVICE: LocalOcrService = {
  model: "PaddleOCR-VL", label: "PaddleOCR-VL 本地服务", noService: "这个地址没有找到 PaddleOCR-VL 服务，请检查服务地址。",
  reason: body => typeof body?.errorMsg === "string" && body.errorMsg !== "Success" ? body.errorMsg : undefined
};
/** Block names some versions use, under those the transcript reads; the rest already are PaddleOCR-VL's own. */
const TYPES: Record<string, string> = { formula: "display_formula", equation: "display_formula", vertical_text: "text", chart: "image" };

export interface PaddleLocalConnection { baseUrl: string; fetch?: typeof fetch }

/** The one page of a `/layout-parsing` answer, with its blocks' corners in the page image's pixels. */
export function paddleLocalBlocks(value: unknown): { blocks: StructuredBlock[]; size: { width: number; height: number } } {
  const pages = (value as any)?.result?.layoutParsingResults;
  if (!Array.isArray(pages) || pages.length !== 1) throw new OcrError(`${SERVICE.label}返回的页数与原稿不一致。`);
  const page = pages[0]?.prunedResult;
  const size = { width: Number(page?.width), height: Number(page?.height) };
  if (!(size.width > 0 && size.height > 0)) throw new OcrError(`${SERVICE.label}返回的页面尺寸无效。`);
  const items = page?.parsing_res_list;
  if (!Array.isArray(items)) throw new OcrError(`${SERVICE.label}没有返回带坐标的版面。`);
  return {
    blocks: items.map((item: any) => {
      const label = typeof item?.block_label === "string" ? item.block_label : undefined;
      return { type: label && (TYPES[label] ?? label), text: typeof item?.block_content === "string" ? item.block_content : "", box: item?.block_bbox };
    }),
    size
  };
}

/** Pages recognized by PaddleOCR-VL deployed on the teacher's own computer or a school server, through its `/layout-parsing` API. */
export class PaddleLocalPageRecognizer implements PageRecognizer {
  constructor(private readonly connection: PaddleLocalConnection) {}

  async recognize(png: string, _fileName: string, signal: AbortSignal): Promise<OcrReference> {
    const { blocks, size } = paddleLocalBlocks(await this.parse(png, signal));
    return structuredOcrPage("paddleocr-vl-local", blocks, size);
  }

  /** A connection test only needs a parsed page: its small test image need not contain readable words. */
  async check(png: string, signal: AbortSignal): Promise<void> {
    paddleLocalBlocks(await this.parse(png, signal));
  }

  private async parse(png: string, signal: AbortSignal): Promise<unknown> {
    // Coordinates must describe the page as sent: no turning or flattening first. Charts stay pictures, and nothing
    // needed only for its own Markdown or previews is made.
    const body = await postLocalPage(SERVICE, this.connection.baseUrl, "/layout-parsing", {
      file: png, fileType: 1, useDocOrientationClassify: false, useDocUnwarping: false, useChartRecognition: false,
      visualize: false, prettifyMarkdown: false, returnMarkdownImages: false
    }, signal, this.connection.fetch);
    if (Number(body.errorCode ?? 0) !== 0) throw new OcrError(`PaddleOCR-VL 未能识别这一页${SERVICE.reason(body) ? `：${SERVICE.reason(body)!.slice(0, 200)}` : ""}。`);
    return body;
  }
}
