import { BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import { conversionWork, type ConversionWorkName } from "./conversionWork";
import { rememberCropPlaces } from "./sharpFigures";
import { WORK_READY, WORK_REPLY, WORK_RUN, withSent, type WorkReply } from "./workTransport";

const START_MS = 20_000, IDLE_MS = 60_000, MOST_STARTS = 2;
const INTERRUPTED = "原稿处理服务已中断，可以重新转换。";
interface Job { args: unknown[]; resolve(value: unknown): void; reject(error: Error): void; lost(): void }
/** The window cannot be opened here: the work is done in the main process instead. */
class Unavailable extends Error {}

/**
 * The hidden window `conversionWork` runs in. Its preload has Node and pictures, as the main process does, and a thread of
 * its own. Nothing is loaded in it, and it closes once there has been nothing to do for a while, giving back its memory.
 */
export class ConversionWorkWindow {
  private window: BrowserWindow | null = null;
  private opening: Promise<BrowserWindow> | null = null;
  private ready: (() => void) | null = null;
  private jobs = new Map<number, Job>();
  private next = 0;
  private keptPngs?: string[];
  private restorePictures = false;
  private idle: NodeJS.Timeout | undefined;
  private closed = false;
  /** Times in a row it did not open: after `MOST_STARTS`, no work waits for it again. */
  private failedStarts = 0;
  constructor() {
    ipcMain.on(WORK_READY, event => { if (event.sender === this.window?.webContents) this.ready?.(); });
    ipcMain.on(WORK_REPLY, (event, reply: WorkReply) => {
      if (event.sender !== this.window?.webContents) return;
      if (reply.crops) rememberCropPlaces(reply.crops);
      if (reply.keptPngs) this.keptPngs = reply.keptPngs;
      const job = this.jobs.get(reply.id);
      if (!job) return;
      if (reply.error) job.reject(Object.assign(new Error(reply.error.message), { name: reply.error.name }));
      else job.resolve(withSent(reply.value, job.args));
    });
  }
  private open(): Promise<BrowserWindow> {
    return this.opening ??= new Promise<BrowserWindow>((resolve, reject) => {
      const window = new BrowserWindow({ show: false, width: 100, height: 100, webPreferences: { preload: path.join(__dirname, "conversion-worker.mjs"), contextIsolation: true, sandbox: false, nodeIntegration: false, backgroundThrottling: false } });
      this.window = window;
      this.restorePictures = true;
      let started = false;
      const gone = () => {
        if (this.window !== window) return;
        clearTimeout(timer); this.window = null; this.opening = null; this.ready = null;
        if (!started) this.failedStarts++;
        reject(new Unavailable("原稿处理服务没有启动。"));
        for (const job of [...this.jobs.values()]) job.lost();
      };
      const timer = setTimeout(() => { if (!window.isDestroyed()) window.destroy(); gone(); }, START_MS);
      this.ready = () => { started = true; clearTimeout(timer); resolve(window); };
      window.on("closed", gone);
      window.webContents.on("render-process-gone", () => { gone(); if (!window.isDestroyed()) window.destroy(); });
      // It only ever holds its preload.
      window.webContents.on("will-navigate", event => event.preventDefault());
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      void window.loadURL("about:blank").catch(() => { if (!window.isDestroyed()) window.destroy(); });
    });
  }
  /** Work under way when the window is lost is done again once in a new one. */
  async run(name: ConversionWorkName, args: unknown[], signal?: AbortSignal, again = true): Promise<unknown> {
    if (this.closed) throw new Error(INTERRUPTED);
    clearTimeout(this.idle);
    let window: BrowserWindow;
    try {
      if (this.failedStarts >= MOST_STARTS) throw new Unavailable("原稿处理服务没有启动。");
      window = await this.open();
      this.failedStarts = 0;
    } catch (error) {
      if (!(error instanceof Unavailable) || this.closed) throw error;
      console.warn("[conversion] 转换的后台处理没有启动，改在主进程处理");
      return (conversionWork[name] as (...args: unknown[]) => unknown)(...args);
    }
    const id = ++this.next;
    let idleMs = IDLE_MS;
    let lost = false, stop: (() => void) | undefined;
    try {
      signal?.throwIfAborted();
      const result = await new Promise<unknown>((resolve, reject) => {
        this.jobs.set(id, { args, resolve, reject, lost: () => { lost = true; reject(new Error(INTERRUPTED)); } });
        stop = () => {
          this.jobs.delete(id);
          reject(signal!.reason);
          // Work cannot be stopped partway: with nothing else waiting for it, its window goes, so the next starts at once.
          if (!this.jobs.size && !window.isDestroyed()) window.destroy();
        };
        signal?.addEventListener("abort", stop, { once: true });
        // Restore once per window, even when delivery starts in a new worker.
        const restore = name === "compactPictures" && this.restorePictures;
        window.webContents.send(WORK_RUN, { id, name, args, keptPngs: restore ? this.keptPngs : undefined });
        if (restore) this.restorePictures = false;
      });
      // A separate renderer lays out the book next. Give back the worker's
      // copies of a large submission before the preview reaches its peak.
      if (name === "submittedPaper") {
        const paper = result as Awaited<ReturnType<typeof conversionWork.submittedPaper>>;
        if (paper.bytes.byteLength >= 16 * 1024 * 1024) idleMs = 1000;
      }
      return result;
    } catch (error) {
      if (lost && again && !this.closed && !signal?.aborted) return await this.run(name, args, signal, false);
      throw error;
    } finally {
      if (stop) signal?.removeEventListener("abort", stop);
      this.jobs.delete(id);
      clearTimeout(this.idle);
      if (!this.jobs.size) {
        this.idle = setTimeout(() => { if (!this.jobs.size) this.window?.destroy(); }, idleMs);
        this.idle.unref?.();
      }
    }
  }
  close() { this.closed = true; clearTimeout(this.idle); this.window?.destroy(); }
}
