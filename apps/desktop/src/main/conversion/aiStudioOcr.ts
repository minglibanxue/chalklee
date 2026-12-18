import { setTimeout as delay } from "node:timers/promises";
import type { AiStudioOcrModel } from "../../shared/settings/ocr";
import { OcrError, pngSize, type OcrReference, type PageRecognizer } from "./ocrReference";
import { PADDLE_LAYOUT_OPTIONS, paddleBlocks } from "./paddleLayout";
import { structuredOcrPage } from "./structuredOcr";

const JOBS = "https://paddleocr.aistudio-app.com/api/v2/ocr/jobs";
const LABEL = "飞桨星河社区";
const MAX_RESULT_BYTES = 16 * 1024 * 1024;

// A daily page limit (12001) and a bad token can both return HTTP 403.
async function jobRequest(url: string, token: string, signal: AbortSignal, form?: FormData) {
  for (let waits = 0; ; waits++) {
    const response = await fetch(url, {
      method: form ? "POST" : "GET", headers: { Authorization: `Bearer ${token}` }, body: form, redirect: "error", signal
    });
    const reply = await response.json().catch(() => undefined);
    signal.throwIfAborted();
    const code = Number(reply?.code ?? 0);
    if (code === 12001) throw new OcrError("飞桨星河社区今日识别额度已用完。", true);
    if (response.status === 401 || response.status === 403 || code === 401) {
      throw new OcrError("飞桨星河社区 Access Token 无效或已过期，请重新填写。", true);
    }
    // Retry only explicit refusals. A lost response may mean the page is already being processed.
    if (code === 10010 || code === 12002 || response.status === 429) {
      if (waits === 3) throw new OcrError("飞桨星河社区请求过多，请稍后重试。");
      await delay(1000 * 2 ** waits, undefined, { signal });
      continue;
    }
    if (code === 11003 || reply?.data?.state === "failed") throw new OcrError("飞桨星河社区未能解析这一页。");
    if (!response.ok || code !== 0) throw new OcrError(`飞桨星河社区请求失败（${code || response.status}）。`);
    if (!reply?.data) throw new OcrError("飞桨星河社区没有返回任务信息。");
    return reply.data;
  }
}

function resultUrl(value: unknown): URL {
  const error = new OcrError("飞桨星河社区返回的识别结果地址无效。");
  if (typeof value !== "string") throw error;
  let url: URL;
  try { url = new URL(value); } catch { throw error; }
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
    !(url.hostname.endsWith(".bcebos.com") || url.hostname.endsWith(".baidubce.com") ||
      url.hostname === "paddleocr.aistudio-app.com" || url.hostname === "aistudio.baidu.com")) throw error;
  return url;
}

/** The signed BOS link and any redirects are fetched without the AI Studio token. */
async function download(value: unknown, signal: AbortSignal) {
  let url = resultUrl(value);
  for (let redirects = 0; ; redirects++) {
    const response = await fetch(url.href, { redirect: "manual", signal });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location && redirects < 3) {
        url = resultUrl(location);
        continue;
      }
      throw new OcrError("无法下载飞桨星河社区的识别结果。");
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_RESULT_BYTES) throw new OcrError("飞桨星河社区返回的单页识别结果过大。");
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => undefined); }
    // One image yields one JSONL record. Reject extra records instead of using the wrong page.
    try { return JSON.parse(Buffer.concat(chunks, size).toString("utf8").trim()); }
    catch { throw new OcrError("飞桨星河社区返回的单页识别结果无效。"); }
  }
}

// Older pipelines reject options from newer layout models.
function parseOptions(model: AiStudioOcrModel) {
  const image = { useDocOrientationClassify: false, useDocUnwarping: false, visualize: false };
  if (model === "PP-OCRv5") return image;
  if (model.startsWith("PP-Structure")) return { ...image, useChartRecognition: false, useFormulaRecognition: true };
  if (model === "PaddleOCR-VL-1.8") return { ...PADDLE_LAYOUT_OPTIONS, layoutShapeMode: "rect", useLayoutDeform: false };
  return { ...image, useChartRecognition: false, prettifyMarkdown: false, ...(model === "PaddleOCR-VL" ? {} : { layoutShapeMode: "rect" }) };
}

/** Text recognition reports one rectangle per line in the uploaded image, without layout categories. */
function textLines(value: unknown, image: Buffer) {
  const pages = (value as any)?.result?.ocrResults;
  if (!Array.isArray(pages) || pages.length !== 1) throw new OcrError("飞桨星河社区返回的页数与原稿不一致。");
  const { rec_texts: texts, rec_boxes: boxes } = pages[0]?.prunedResult ?? {};
  if (!Array.isArray(texts) || !Array.isArray(boxes) || texts.length !== boxes.length || texts.some(text => typeof text !== "string")) {
    throw new OcrError("飞桨星河社区返回的文字和位置不匹配。");
  }
  return { blocks: texts.map((text, i) => ({ type: "text", text, box: boxes[i] })), size: pngSize(image) };
}

export class AiStudioPageRecognizer implements PageRecognizer {
  constructor(private readonly token: string, private readonly model: AiStudioOcrModel) {}

  async recognize(png: string, _fileName: string, signal: AbortSignal): Promise<OcrReference> {
    const { blocks, size } = await this.parse(png, signal);
    return structuredOcrPage("aistudio-paddleocr-vl", blocks, size);
  }

  async check(png: string, signal: AbortSignal): Promise<void> {
    // The synthetic image can have a valid layout with no readable text.
    await this.parse(png, signal);
  }

  private async parse(png: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const timeout = AbortSignal.timeout(300_000);
    const task = AbortSignal.any([signal, timeout]);
    const form = new FormData();
    const image = Buffer.from(png, "base64");
    form.set("model", this.model);
    form.set("optionalPayload", JSON.stringify(parseOptions(this.model)));
    form.set("file", new Blob([image], { type: "image/png" }), "page.png");
    try {
      const { jobId } = await jobRequest(JOBS, this.token, task, form);
      if (typeof jobId !== "string" || !/^[a-z0-9_-]+$/i.test(jobId)) throw new OcrError("飞桨星河社区没有返回有效的任务编号。");
      for (;;) {
        await delay(1500, undefined, { signal: task });
        const job = await jobRequest(`${JOBS}/${jobId}`, this.token, task);
        if (job.state === "pending" || job.state === "running") continue;
        if (job.state !== "done") throw new OcrError("飞桨星河社区返回的任务状态无效。");
        const result = await download(job.resultUrl?.jsonUrl, task);
        return this.model === "PP-OCRv5" ? textLines(result, image) : paddleBlocks(result, LABEL);
      }
    } catch (error) {
      signal.throwIfAborted();
      if (timeout.aborted) throw new OcrError("等待飞桨星河社区识别结果超时。");
      if (error instanceof OcrError) throw error;
      // Never expose the submitted token or the signed result URL in an error.
      throw new OcrError("无法连接飞桨星河社区，请检查网络后重试。");
    }
  }
}
