import { OcrError, type OcrReference, type PageRecognizer } from "./ocrReference";
import { structuredOcrPage, type StructuredBlock } from "./structuredOcr";
import { serviceTurns } from "./serviceTurns";

const LABEL = "PaddleOCR-VL 本地服务";
const NO_SERVICE = "这个地址没有找到 PaddleOCR-VL 服务，请检查服务地址。";
/**
 * A self-hosted service parses one page after another; a second waiting there keeps it busy between pages, and the
 * rest wait here rather than time out in its queue.
 */
const PAGES_AT_ONCE = 2;
/** Once a page's turn comes. The first page may wait for models to load, and a computer without a GPU is slow. */
const PAGE_TIMEOUT = 10 * 60_000;
const MAX_JSON = 16 * 1024 * 1024;
/** Block names some versions use, under those the transcript reads; the rest already are PaddleOCR-VL's own. */
const TYPES: Record<string, string> = { formula: "display_formula", equation: "display_formula", vertical_text: "text", chart: "image" };

export interface PaddleLocalConnection { baseUrl: string; fetch?: typeof fetch }

const turnAt = serviceTurns(PAGES_AT_ONCE);

/** The one page of a `/layout-parsing` answer, with its blocks' corners in the page image's pixels. */
export function paddleLocalBlocks(value: unknown): { blocks: StructuredBlock[]; size: { width: number; height: number } } {
  const pages = (value as any)?.result?.layoutParsingResults;
  if (!Array.isArray(pages) || pages.length !== 1) throw new OcrError(`${LABEL}返回的页数与原稿不一致。`);
  const page = pages[0]?.prunedResult;
  const size = { width: Number(page?.width), height: Number(page?.height) };
  if (!(size.width > 0 && size.height > 0)) throw new OcrError(`${LABEL}返回的页面尺寸无效。`);
  const items = page?.parsing_res_list;
  if (!Array.isArray(items)) throw new OcrError(`${LABEL}没有返回带坐标的版面。`);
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

  private parse(png: string, signal: AbortSignal): Promise<unknown> {
    return turnAt(this.connection.baseUrl, signal, async () => {
      const timeout = AbortSignal.timeout(PAGE_TIMEOUT);
      try {
        return await this.request(png, AbortSignal.any([signal, timeout]));
      } catch (error) {
        signal.throwIfAborted();
        if (timeout.aborted) throw new OcrError(`${LABEL}等待识别结果超时。`);
        throw error;
      }
    });
  }

  private async request(png: string, signal: AbortSignal): Promise<unknown> {
    let response: Response;
    try {
      response = await (this.connection.fetch ?? fetch)(`${this.connection.baseUrl}/layout-parsing`, {
        method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", signal,
        // Coordinates must describe the page as sent: no turning or flattening first. Charts stay pictures, and
        // nothing needed only for its own Markdown or previews is made.
        body: JSON.stringify({
          file: png, fileType: 1, useDocOrientationClassify: false, useDocUnwarping: false, useChartRecognition: false,
          visualize: false, prettifyMarkdown: false, returnMarkdownImages: false
        })
      });
    } catch {
      signal.throwIfAborted();
      // A service that cannot be reached would fail every page.
      throw new OcrError(`无法连接 ${LABEL}，请确认服务已经启动、地址正确。`, true);
    }
    let body: any;
    try {
      const text = await response.text();
      body = text.length > MAX_JSON ? undefined : JSON.parse(text);
    } catch {
      signal.throwIfAborted();
      body = undefined;
    }
    const reason = typeof body?.errorMsg === "string" && body.errorMsg !== "Success" ? `：${body.errorMsg.slice(0, 200)}` : "";
    if (response.status === 404 || response.status === 405) throw new OcrError(NO_SERVICE, true);
    if (response.status === 401 || response.status === 403) throw new OcrError(`${LABEL}拒绝了请求（HTTP ${response.status}），请确认服务没有开启访问验证。`, true);
    if (response.status === 503) throw new OcrError(`${LABEL}暂时不可用，可能还在加载模型，请稍后重试。`);
    if (response.status === 500) throw new OcrError(`PaddleOCR-VL 未能识别这一页${reason}。`);
    if (!response.ok) throw new OcrError(`${LABEL}请求失败（HTTP ${response.status}）${reason}。`);
    if (body === undefined) throw new OcrError(`${LABEL}返回了无法读取的结果。`);
    if (Number(body.errorCode ?? 0) !== 0) throw new OcrError(`PaddleOCR-VL 未能识别这一页${reason}。`);
    return body;
  }
}
