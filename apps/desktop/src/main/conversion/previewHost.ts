import { BrowserWindow } from "electron";
import type { PageMeasure } from "../../shared/document/pageMeasure";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { assertPdfPageCount, validatedPdfPage, validatedPrintScale } from "../workspace/pdfExport";
import type { ImportRenderAudit } from "../../shared/conversion/renderAudit";
import type { PreviewHtml } from "../../shared/conversion/previewHtml";
import type { ChalkLeeLayoutReport } from "../../shared/document/layoutReport";
import type { DocumentOutputOptions } from "../../shared/document/output";
import { chalkLeeOutputBuffer } from "../../shared/document/outputBuffer";
import { DOCUMENT_RANGE_BYTES } from "../../shared/document/ranges";

/** A paper as it shows, laid out and checked. */
export interface LaidOutPaper { pageCount: number; audit: ImportRenderAudit; layout?: ChalkLeeLayoutReport | null; unmatchedCss?: string[]; rendered?: PreviewHtml }
export interface AutonomousPreview extends LaidOutPaper { pdf: Buffer }
/** Printed pages of a paper: those listed, in that order, or all `count` of them. */
export interface PrintedPages { pdf: Buffer; count: number; pages?: number[] }
/** What the paper shows, as the answer and analysis toggles do before exporting. */
export type PreviewView = DocumentOutputOptions;
/** `region`, for a page read in parts: where this part lies on the page, as fractions [x, y, width, height]. */
export interface SourcePages { count: number; images: { page: number; dataUrl: string; text?: string; region?: [number, number, number, number]; measure?: PageMeasure }[] }
/**
 * Runs a script in the preview window. executeJavaScript alone never settles once the window is
 * destroyed or its renderer dies, so a stop, a timeout or a crash would leave the caller waiting.
 */
function evaluate<T>(window: BrowserWindow, script: string, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  const contents = window.webContents;
  return new Promise<T>((resolve, reject) => {
    const settle = (finish: () => void) => {
      signal.removeEventListener("abort", aborted); contents.off("render-process-gone", gone); contents.off("destroyed", closed);
      finish();
    };
    const aborted = () => settle(() => reject(signal.reason));
    const gone = (_event: Electron.Event, details: Electron.RenderProcessGoneDetails) =>
      settle(() => reject(new Error(details.reason === "oom" ? "文件太大，预览时内存不足。" : "预览窗口意外退出，请重试。")));
    const closed = () => settle(() => reject(signal.aborted ? signal.reason : new Error("预览窗口已关闭。")));
    signal.addEventListener("abort", aborted, { once: true });
    contents.on("render-process-gone", gone); contents.on("destroyed", closed);
    contents.executeJavaScript(script).then(value => settle(() => resolve(value)), error => settle(() => reject(error)));
  });
}

/** Scope the prepared bytes to this frame and call. Embedding a book in a script creates
 * several extra copies of its pictures and can exceed the IPC message limit. */
let nextInput = 0;
async function evaluateWithInput<T>(window: BrowserWindow, bytes: Uint8Array, method: "load" | "preparePdf" | "wordLayout" | "pages",
  args: unknown[], signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  const ipc = window.webContents.mainFrame.ipc, id = ++nextInput, channel = `chalklee:preview-input:${id}`;
  ipc.handle(channel, (_event, offset: number, length: number) => {
    signal.throwIfAborted();
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length <= 0
      || length > DOCUMENT_RANGE_BYTES || offset + length > bytes.byteLength) throw new Error("预览读取范围无效。");
    return chalkLeeOutputBuffer(bytes.subarray(offset, offset + length));
  });
  try {
    return await evaluate<T>(window, `window.__chalkleeImportPreview.${method}(${id},${bytes.byteLength},...${JSON.stringify(args)})`, signal);
  } finally { ipc.removeHandler(channel); }
}

/** `exported`: a PDF the teacher keeps, with its structure and outline; a preview's is only looked at. */
async function printPdf(window: BrowserWindow, page: Parameters<typeof validatedPdfPage>[0], signal: AbortSignal, pageRanges?: string, exported = true, scale?: number) {
  signal.throwIfAborted();
  const pdf = await window.webContents.printToPDF({
    ...validatedPdfPage(page), preferCSSPageSize: true, displayHeaderFooter: false, scale: validatedPrintScale(scale),
    ...(exported ? { generateTaggedPDF: true, generateDocumentOutline: true } : {}),
    ...(pageRanges ? { pageRanges } : {})
  });
  signal.throwIfAborted();
  return pdf;
}

export class ImportPreviewHost {
  private window?: BrowserWindow;
  /** The paper the window laid out last and has not printed. */
  private laidOut?: Uint8Array;
  /** With `reuseWindow`, one window draws preview after preview instead of starting afresh for each. */
  constructor(private readonly options: { reuseWindow?: boolean; includeHtml?: boolean } = {}) {}
  private async open(signal: AbortSignal): Promise<BrowserWindow> {
    signal.throwIfAborted();
    if (this.options.reuseWindow && this.window && !this.window.isDestroyed()) return this.window;
    this.close();
    const preload = path.join(__dirname, "../preload/pdfExport.cjs");
    const window = new BrowserWindow({ show: false, width: 1200, height: 1800,
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
    this.window = window;
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", event => event.preventDefault());
    if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(`${process.env.ELECTRON_RENDERER_URL}?import-preview=1`);
    else await window.loadFile(path.join(__dirname, "../renderer/index.html"), { query: { "import-preview": "1" } });
    const deadline = Date.now() + 30000;
    while (!(await evaluate<boolean>(window, "!!window.__chalkleeImportPreview", signal))) {
      signal.throwIfAborted(); if (Date.now() > deadline) throw new Error("预览服务启动超时。"); await delay(50, undefined, { signal });
    }
    return window;
  }
  async exportPdf(bytes: Uint8Array, signal: AbortSignal, view: PreviewView): Promise<Buffer> {
    const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const window = await this.open(signal);
      const prepared = await evaluateWithInput<{ page: Parameters<typeof validatedPdfPage>[0]; pageRanges?: string; preparedPages?: number; printScale?: number }>(
        window, bytes, "preparePdf", [view], signal);
      const pdf = await printPdf(window, prepared.page, signal, prepared.pageRanges, true, prepared.printScale);
      if (prepared.preparedPages) await assertPdfPageCount(pdf, prepared.preparedPages);
      return pdf;
    } finally {
      signal.removeEventListener("abort", abort);
      this.close();
    }
  }
  /** What Word is told of a paper laid out as `view` prints it (DocxLaidOut). */
  async wordLayout(bytes: Uint8Array, signal: AbortSignal, view: PreviewView): Promise<Record<string, number>> {
    const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const window = await this.open(signal);
      return await evaluateWithInput(window, bytes, "wordLayout", [view], signal);
    } finally {
      signal.removeEventListener("abort", abort);
      this.close();
    }
  }
  /**
   * What is wrong with a paper as it shows, and on how many pages it is, without printing it: a book's hundred and more
   * pages show in some ten seconds and were not printed in eight minutes.
   */
  async check(bytes: Uint8Array, signal: AbortSignal, view: PreviewView = {}): Promise<LaidOutPaper> {
    const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const window = await this.open(signal);
      this.laidOut = undefined;
      const loaded = await evaluateWithInput<Partial<LaidOutPaper>>(window, bytes, "load", [view, this.options.includeHtml !== false], signal);
      if (!loaded.audit || !Array.isArray(loaded.audit.issues)) throw new Error("预览服务缺少渲染核对结果，请更新应用后重试。");
      this.laidOut = bytes;
      return { pageCount: loaded.layout?.used.length ?? 0, audit: loaded.audit, layout: loaded.layout ?? null, unmatchedCss: loaded.unmatchedCss ?? [], rendered: loaded.rendered };
    } catch (error) { this.close(); throw error; }
    finally { signal.removeEventListener("abort", abort); }
  }
  /** Prints a paper: `asked` pages of it at least, and all of it when that is little to print or none are asked for. */
  async print(bytes: Uint8Array, signal: AbortSignal, asked?: number[], view: PreviewView = {}): Promise<PrintedPages> {
    // A window prints what it laid out once, letting the editor go; a paper laid out before is laid out again.
    if (this.laidOut !== bytes || !this.window || this.window.isDestroyed()) await this.check(bytes, signal, view);
    this.laidOut = undefined;
    const window = this.window!, abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const { page, pages } = await evaluate<{ page: Parameters<typeof validatedPdfPage>[0]; pages?: number[] }>(window, `window.__chalkleeImportPreview.print(${JSON.stringify(asked) ?? ""})`, signal);
      const pdf = await printPdf(window, page, signal, undefined, false);
      if (pages) await assertPdfPageCount(pdf, pages.length);
      return { pdf, ...(pages ? { pages, count: pages.length } : { count: (await this.pages(pdf, [], signal)).count }) };
    } catch (error) { this.close(); throw error; }
    finally { signal.removeEventListener("abort", abort); }
  }
  /** Lays out, checks and prints all of a paper. */
  async render(bytes: Uint8Array, signal: AbortSignal, view: PreviewView = {}): Promise<AutonomousPreview> {
    const paper = await this.check(bytes, signal, view), { pdf, count } = await this.print(bytes, signal, undefined, view);
    return { ...paper, pdf, pageCount: count };
  }
  /** Images of `pages` of a PDF drawn for a preview, each with where everything on it is when asked to `measure`, in the window that drew it or, for one drawn before, a window of its own. */
  async pages(pdf: Buffer, pages: number[], signal: AbortSignal, measure = false): Promise<{ count: number; images: { page: number; dataUrl: string; measure?: PageMeasure }[] }> {
    signal.throwIfAborted();
    const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const window = this.window && !this.window.isDestroyed() ? this.window : await this.open(signal);
      return await evaluateWithInput(window, pdf, "pages", [pages, false, false, measure], signal);
    } finally { signal.removeEventListener("abort", abort); }
  }
  /** Page images and text of an original PDF, outside any conversion; `forOcr` renders them as a conversion sends them to OCR, without text. */
  async source(pdf: Uint8Array, pages: number[], signal: AbortSignal, forOcr = false, measure = false): Promise<SourcePages> {
    const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const window = this.window && !this.window.isDestroyed() ? this.window : await this.open(signal);
      return await evaluateWithInput<SourcePages>(window, pdf, "pages", [pages, !forOcr, forOcr, measure], signal);
    } finally { signal.removeEventListener("abort", abort); }
  }
  close() { this.laidOut = undefined; if (this.window && !this.window.isDestroyed()) this.window.destroy(); this.window = undefined; }
}
