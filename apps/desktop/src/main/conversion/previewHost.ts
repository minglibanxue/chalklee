import { BrowserWindow } from "electron";
import type { PageMeasure } from "../../shared/document/pageMeasure";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { assertPdfPageCount, validatedPdfPage, validatedPrintScale } from "../workspace/pdfExport";
import type { ImportRenderAudit } from "../../shared/conversion/renderAudit";
import type { ChalkLeeLayoutReport } from "../../shared/document/layoutReport";
import type { DocumentOutputOptions } from "../../shared/document/output";
import { chalkLeeOutputBuffer } from "../../shared/document/outputBuffer";

export interface AutonomousPreview { pdf: Buffer; pageCount: number; audit: ImportRenderAudit; layout?: ChalkLeeLayoutReport | null; unmatchedCss?: string[]; renderedHtml?: string; htmlTruncated?: boolean }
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
  private preloaded = false;
  /** With `reuseWindow`, one window draws preview after preview instead of starting afresh for each. */
  constructor(private readonly options: { reuseWindow?: boolean } = {}) {}
  private async open(signal: AbortSignal, preload?: string): Promise<BrowserWindow> {
    signal.throwIfAborted();
    if (this.options.reuseWindow && !preload && !this.preloaded && this.window && !this.window.isDestroyed()) return this.window;
    this.close();
    this.preloaded = !!preload;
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
      const window = await this.open(signal, path.join(__dirname, "../preload/pdfExport.cjs"));
      window.webContents.mainFrame.ipc.handleOnce("chalklee:pdf-export-archive", () => chalkLeeOutputBuffer(bytes));
      const prepared = await evaluate<{ page: Parameters<typeof validatedPdfPage>[0]; pageRanges?: string; preparedPages?: number; printScale?: number }>(
        window, `(async () => window.__chalkleeImportPreview.preparePdf(await window.readChalkLeePdfArchive(), ${JSON.stringify(view)}))()`, signal);
      const pdf = await printPdf(window, prepared.page, signal, prepared.pageRanges, true, prepared.printScale);
      if (prepared.preparedPages) await assertPdfPageCount(pdf, prepared.preparedPages);
      return pdf;
    } finally {
      signal.removeEventListener("abort", abort);
      this.close();
    }
  }
  /** The page of each heading a paper's contents lists, by the heading's id, laid out as `view` prints it. */
  async contentsPages(bytes: Uint8Array, signal: AbortSignal, view: PreviewView): Promise<Record<string, number>> {
    const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const window = await this.open(signal, path.join(__dirname, "../preload/pdfExport.cjs"));
      window.webContents.mainFrame.ipc.handleOnce("chalklee:pdf-export-archive", () => chalkLeeOutputBuffer(bytes));
      return await evaluate(window, `(async () => window.__chalkleeImportPreview.contentsPages(await window.readChalkLeePdfArchive(), ${JSON.stringify(view)}))()`, signal);
    } finally {
      signal.removeEventListener("abort", abort);
      this.close();
    }
  }
  private load(window: BrowserWindow, bytes: Uint8Array, signal: AbortSignal, view: PreviewView) {
    return evaluate<{ page: Parameters<typeof validatedPdfPage>[0]; audit?: ImportRenderAudit; layout?: ChalkLeeLayoutReport | null; unmatchedCss?: string[]; renderedHtml?: string; htmlTruncated?: boolean }>(
      window, `window.__chalkleeImportPreview.load(${JSON.stringify(Buffer.from(bytes).toString("base64"))},${JSON.stringify(view)})`, signal);
  }
  /**
   * What is wrong with a paper as it shows, and on how many pages it is, without printing it: a book's hundred and more
   * pages show in some ten seconds and were not printed in two minutes.
   */
  async check(bytes: Uint8Array, signal: AbortSignal): Promise<Pick<AutonomousPreview, "audit" | "pageCount">> {
    const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const loaded = await this.load(await this.open(signal), bytes, signal, {});
      if (!loaded.audit || !Array.isArray(loaded.audit.issues)) throw new Error("预览服务缺少渲染核对结果，请更新应用后重试。");
      return { audit: loaded.audit, pageCount: loaded.layout?.used.length ?? 0 };
    } catch (error) { this.close(); throw error; }
    finally { signal.removeEventListener("abort", abort); }
  }
  async render(bytes: Uint8Array, signal: AbortSignal, view: PreviewView = {}): Promise<AutonomousPreview> {
    const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const window = await this.open(signal);
      const loaded = await this.load(window, bytes, signal, view);
      const pdf = await printPdf(window, loaded.page, signal, undefined, false);
      const rendered = await this.pages(pdf, [], signal);
      if (!loaded.audit || !Array.isArray(loaded.audit.issues)) throw new Error("预览服务缺少渲染核对结果，请更新应用后重试。");
      return { pdf, pageCount: rendered.count, audit: loaded.audit, layout: loaded.layout ?? null, unmatchedCss: loaded.unmatchedCss ?? [], renderedHtml: loaded.renderedHtml, htmlTruncated: loaded.htmlTruncated };
    } catch (error) { this.close(); throw error; }
    finally { signal.removeEventListener("abort", abort); }
  }
  /** Images of `pages` of a PDF drawn for a preview, each with where everything on it is when asked to `measure`, in the window that drew it or, for one drawn before, a window of its own. */
  async pages(pdf: Buffer, pages: number[], signal: AbortSignal, measure = false): Promise<{ count: number; images: { page: number; dataUrl: string; measure?: PageMeasure }[] }> {
    signal.throwIfAborted();
    const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const window = this.window && !this.window.isDestroyed() ? this.window : await this.open(signal);
      return await evaluate(window, `window.__chalkleeImportPreview.pages(${JSON.stringify(pdf.toString("base64"))},${JSON.stringify(pages)},false,false,${measure})`, signal);
    } finally { signal.removeEventListener("abort", abort); }
  }
  /** Page images and text of an original PDF, outside any conversion; `forOcr` renders them as a conversion sends them to OCR, without text. */
  async source(pdf: Uint8Array, pages: number[], signal: AbortSignal, forOcr = false, measure = false): Promise<SourcePages> {
    const abort = () => this.close(); signal.addEventListener("abort", abort, { once: true });
    try {
      const window = this.window && !this.window.isDestroyed() ? this.window : await this.open(signal);
      return await evaluate<SourcePages>(window, `window.__chalkleeImportPreview.pages(${JSON.stringify(Buffer.from(pdf).toString("base64"))},${JSON.stringify(pages)},${!forOcr},${forOcr},${measure})`, signal);
    } finally { signal.removeEventListener("abort", abort); }
  }
  close() { if (this.window && !this.window.isDestroyed()) this.window.destroy(); this.window = undefined; }
}
