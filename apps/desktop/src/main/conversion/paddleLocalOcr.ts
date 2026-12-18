import { postLocalPage, type LocalOcrService } from "./localServiceOcr";
import { OcrError, type OcrReference, type PageRecognizer } from "./ocrReference";
import { PADDLE_LAYOUT_OPTIONS, paddleBlocks } from "./paddleLayout";
import { structuredOcrPage } from "./structuredOcr";

const SERVICE: LocalOcrService = {
  model: "PaddleOCR-VL", label: "PaddleOCR-VL 本地服务", noService: "这个地址没有找到 PaddleOCR-VL 服务，请检查服务地址。",
  reason: body => typeof body?.errorMsg === "string" && body.errorMsg !== "Success" ? body.errorMsg : undefined
};

export interface PaddleLocalConnection { baseUrl: string; fetch?: typeof fetch }

/** Pages recognized by PaddleOCR-VL deployed on the teacher's own computer or a school server, through its `/layout-parsing` API. */
export class PaddleLocalPageRecognizer implements PageRecognizer {
  constructor(private readonly connection: PaddleLocalConnection) {}

  async recognize(png: string, _fileName: string, signal: AbortSignal): Promise<OcrReference> {
    const { blocks, size } = paddleBlocks(await this.parse(png, signal), SERVICE.label);
    return structuredOcrPage("paddleocr-vl-local", blocks, size);
  }

  /** A connection test only needs a parsed page: its small test image need not contain readable words. */
  async check(png: string, signal: AbortSignal): Promise<void> {
    paddleBlocks(await this.parse(png, signal), SERVICE.label);
  }

  private async parse(png: string, signal: AbortSignal): Promise<unknown> {
    const body = await postLocalPage(SERVICE, this.connection.baseUrl, "/layout-parsing", {
      file: png, fileType: 1, ...PADDLE_LAYOUT_OPTIONS
    }, signal, this.connection.fetch);
    if (Number(body.errorCode ?? 0) !== 0) throw new OcrError(`PaddleOCR-VL 未能识别这一页${SERVICE.reason(body) ? `：${SERVICE.reason(body)!.slice(0, 200)}` : ""}。`);
    return body;
  }
}
