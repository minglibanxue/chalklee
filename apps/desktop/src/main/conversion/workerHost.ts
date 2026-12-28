import { BrowserWindow, ipcMain } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { readConversionSource } from "./originals";
import { readLatexCompanions } from "./latexCompanions";
import { readMarkdownImages } from "../workspace/markdownImages";
import { compileMarkerRules } from "../../shared/conversion/markerRules";
import { readMarkerRules } from "../workspace/conversionRules";
import type { PreparedImport } from "../../shared/conversion/types";
import type { SplitRules } from "../../shared/conversion/splitRules";
import type { ConversionPreparationReply, ConversionTask, PdfFigureRegion } from "../../shared/conversion/tasks";

const IDLE_MS = 60_000;

/** A dedicated renderer supplies DOM/canvas preprocessing without mounting the editor. */
export class ConversionWorkerHost {
  private window: BrowserWindow | null = null;
  private idle?: NodeJS.Timeout;
  private users = 0;
  private loading: Promise<BrowserWindow> | null = null;
  private readyResolve: (() => void) | null = null;
  private pending = new Map<string, { resolve(input: PreparedImport): void; reject(error: Error): void; progress(message: string): void }>();
  private figureRequests = new Map<string, { resolve(figures: (string | null)[]): void; reject(error: Error): void }>();
  private pageRequests = new Map<string, { resolve(counts: number[]): void; reject(error: Error): void }>();
  constructor() {
    ipcMain.on("conversion-worker:ready", event => { if (event.sender === this.window?.webContents) this.readyResolve?.(); });
    ipcMain.on("conversion-worker:reply", (event, reply: ConversionPreparationReply) => {
      if (event.sender !== this.window?.webContents) return;
      const figures = this.figureRequests.get(reply.requestId);
      if (figures) {
        if (reply.error) figures.reject(new Error(reply.error));
        else if (reply.figures) figures.resolve(reply.figures);
        return;
      }
      const counted = this.pageRequests.get(reply.requestId);
      if (counted) {
        if (reply.error) counted.reject(new Error(reply.error));
        else if (reply.pageCounts) counted.resolve(reply.pageCounts);
        return;
      }
      const pending = this.pending.get(reply.requestId);
      if (!pending) return;
      if (reply.error) pending.reject(new Error(reply.error));
      else if (reply.input) pending.resolve(reply.input);
      else if (reply.message) pending.progress(reply.message);
    });
  }
  private ensureWindow() {
    if (this.loading) return this.loading;
    this.loading = new Promise<BrowserWindow>((resolve, reject) => {
      const timer = setTimeout(() => { fail(new Error("原稿处理服务启动超时，请重试。")); if (!worker.isDestroyed()) worker.destroy(); }, 30000);
      this.readyResolve = () => { clearTimeout(timer); resolve(worker); };
      const worker = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, "../preload/index.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
      this.window = worker;
      const fail = (error = new Error("原稿处理服务已中断，可以重新转换。")) => {
        if (this.window !== worker) return;
        clearTimeout(this.idle);
        clearTimeout(timer); this.loading = null; this.window = null; this.readyResolve = null;
        reject(error); this.pending.forEach(item => item.reject(error)); this.figureRequests.forEach(item => item.reject(error)); this.pageRequests.forEach(item => item.reject(error));
      };
      worker.on("closed", () => fail());
      worker.webContents.on("render-process-gone", () => { fail(); if (!worker.isDestroyed()) worker.destroy(); });
      const loading = process.env.ELECTRON_RENDERER_URL
        ? worker.loadURL(`${process.env.ELECTRON_RENDERER_URL}?conversion-worker=1`)
        : worker.loadFile(path.join(__dirname, "../renderer/index.html"), { query: { "conversion-worker": "1" } });
      void loading.catch(error => { clearTimeout(timer); reject(error); worker.destroy(); });
    });
    return this.loading;
  }
  // A request also owns the window while waiting for startup and reading the
  // original and its companions, before it appears in any of the IPC maps.
  private async withWorker<T>(signal: AbortSignal | undefined, run: (worker: BrowserWindow) => Promise<T>): Promise<T> {
    signal?.throwIfAborted();
    clearTimeout(this.idle);
    this.users++;
    try {
      const ready = this.ensureWindow();
      const worker = await (signal ? new Promise<BrowserWindow>((resolve, reject) => {
        const aborted = () => reject(signal.reason);
        signal.addEventListener("abort", aborted, { once: true });
        void ready.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
      }) : ready);
      signal?.throwIfAborted();
      if (worker.isDestroyed()) throw new Error("原稿处理服务已中断，请重试。");
      return await run(worker);
    } finally {
      if (--this.users === 0 && this.window) {
        this.idle = setTimeout(() => { if (!this.users) this.window?.destroy(); }, IDLE_MS);
        this.idle.unref?.();
      }
    }
  }
  /** `rules`: the markers to read by, in place of the workspace's saved ones, as when trying them before converting. */
  async prepare(task: Pick<ConversionTask, "id" | "attempt" | "workspaceRoot" | "source" | "snapshot" | "sourceHash" | "retryOf" | "into"> & Partial<Pick<ConversionTask, "part" | "joined" | "method">>, signal: AbortSignal, progress: (message: string) => void, rules?: SplitRules): Promise<PreparedImport> {
    return this.withWorker(signal, async worker => {
      // The original itself, at its path or wherever the same content now is; a changed original stops here.
      const { path: sourceFile, bytes: source } = await readConversionSource(task.workspaceRoot, task.snapshot.path, task.sourceHash);
      signal.throwIfAborted();
      // The files it names beside it: a .tex original's inputs and pictures, a Markdown original's pictures.
      const companions = /\.tex$/i.test(sourceFile) ? await readLatexCompanions(task.workspaceRoot, sourceFile, new Uint8Array(source.data))
        : /\.(md|markdown)$/i.test(sourceFile) ? await readMarkdownImages(task.workspaceRoot, sourceFile, new Uint8Array(source.data)) : undefined;
      // Its answers in a file of their own, read the same way: a changed answer file stops here too.
      const joined: { sourcePath: string; data: ArrayBuffer }[] = [];
      for (const entry of task.joined ?? []) {
        const { path: joinedFile, bytes } = await readConversionSource(task.workspaceRoot, entry.source.path, entry.sourceHash);
        joined.push({ sourcePath: joinedFile, data: bytes.data });
      }
      // Read when the conversion runs, so converting again follows the markers as the teacher last saved them.
      const splitRules = rules ?? (task.method === "rules" ? compileMarkerRules(await readMarkerRules(task.workspaceRoot)) : undefined);
      signal.throwIfAborted();
      const requestId = `${task.id}:${task.attempt}:${randomUUID()}`;
      if (worker.isDestroyed()) throw new Error("原稿处理服务已中断，请重试。");
      return new Promise<PreparedImport>((resolve, reject) => {
        const cleanup = () => { this.pending.delete(requestId); signal.removeEventListener("abort", abort); };
        const abort = () => {
          if (!worker.isDestroyed()) worker.webContents.send("conversion-worker:request", { requestId, cancel: true });
          cleanup(); reject(new Error("已停止转换。"));
        };
        this.pending.set(requestId, {
          resolve: input => {
            cleanup();
            // The answer originals as recorded, each at the place its content was read from.
            const joinedInputs = input.joined?.map((entry, index) => ({ ...entry, sourcePath: task.joined![index].source.path, sourceSnapshotPath: joined[index].sourcePath }));
            resolve({ ...input, ...(splitRules ? { splitRules } : {}), sourcePath: task.source.path, sourceSnapshotPath: sourceFile, ...(task.retryOf ? { retryOf: task.retryOf } : {}), ...(task.into ? { into: task.into } : {}), ...(joinedInputs?.length ? { joined: joinedInputs } : {}) });
          },
          reject: error => { cleanup(); reject(error); }, progress
        });
        signal.addEventListener("abort", abort, { once: true });
        try { worker.webContents.send("conversion-worker:request", { requestId, sourcePath: sourceFile, data: source.data, ...(companions ? { companions } : {}), ...(task.part ? { part: task.part } : {}), ...(joined.length ? { joined } : {}), ...(splitRules ? { splitRules } : {}) }); }
        catch (error) { cleanup(); reject(error); }
      });
    });
  }
  /** Draw figures again from the PDF itself, at the places they were cropped from its page images. */
  async renderPdfFigures(data: Uint8Array, regions: PdfFigureRegion[], signal: AbortSignal): Promise<(string | null)[]> {
    return this.withWorker(signal, worker => {
      const requestId = `figures:${randomUUID()}`;
      return new Promise<(string | null)[]>((resolve, reject) => {
        const cleanup = () => { this.figureRequests.delete(requestId); signal.removeEventListener("abort", abort); };
        const abort = () => {
          if (!worker.isDestroyed()) worker.webContents.send("conversion-worker:request", { requestId, cancel: true });
          cleanup(); reject(signal.reason ?? new Error("已停止。"));
        };
        this.figureRequests.set(requestId, { resolve: figures => { cleanup(); resolve(figures); }, reject: error => { cleanup(); reject(error); } });
        signal.addEventListener("abort", abort, { once: true });
        const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
        try { worker.webContents.send("conversion-worker:request", { requestId, figures: { data: bytes, regions } }); }
        catch (error) { cleanup(); reject(error); }
      });
    });
  }
  /** How many pages each PDF has. */
  async pdfPageCounts(files: ArrayBuffer[]): Promise<number[]> {
    return this.withWorker(undefined, worker => {
      const requestId = `pages:${randomUUID()}`;
      return new Promise<number[]>((resolve, reject) => {
        this.pageRequests.set(requestId, { resolve: counts => { this.pageRequests.delete(requestId); resolve(counts); }, reject: error => { this.pageRequests.delete(requestId); reject(error); } });
        try { worker.webContents.send("conversion-worker:request", { requestId, pages: files }); }
        catch (error) { this.pageRequests.delete(requestId); reject(error); }
      });
    });
  }
  close() { clearTimeout(this.idle); this.window?.destroy(); }
  /** Whether a message comes from this conversion renderer, which may ask the main process for a download. */
  owns(contents: Electron.WebContents | null | undefined): boolean {
    return Boolean(contents && this.window && !this.window.isDestroyed() && contents === this.window.webContents);
  }
}
