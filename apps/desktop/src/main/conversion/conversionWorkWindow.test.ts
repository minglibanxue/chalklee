import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkReply, WorkRequest } from "./workTransport";

const state = vi.hoisted(() => ({ windows: [] as any[], opens: true, work: undefined as ((request: any) => unknown) | undefined }));
const ipc = vi.hoisted(() => ({ on: new Map<string, (event: unknown, value?: unknown) => void>() }));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  class BrowserWindow extends EventEmitter {
    gone = false;
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: () => {}, send: (_channel: string, request: unknown) => { void Promise.resolve().then(() => state.work?.({ request, window: this })); } });
    constructor() { super(); state.windows.push(this); }
    isDestroyed() { return this.gone; }
    destroy() { if (!this.gone) { this.gone = true; this.emit("closed"); } }
    async loadURL() { if (state.opens) ipc.on.get("conversion-work:ready")!({ sender: this.webContents }); else throw new Error("no window"); }
  }
  return { BrowserWindow, nativeImage: {}, ipcMain: { on: (channel: string, listener: (event: unknown, value?: unknown) => void) => ipc.on.set(channel, listener) } };
});
import { ConversionWorkWindow } from "./conversionWorkWindow";
import { withoutSent, withSent } from "./workTransport";

const reply = (window: any, value: WorkReply) => ipc.on.get("conversion-work:reply")!({ sender: window.webContents }, value);
const page = `data:image/png;base64,${"A".repeat(5000)}`;

beforeEach(() => { state.windows = []; state.opens = true; state.work = undefined; });

describe("work done outside the main process", () => {
  it("names the pictures that came with the request instead of sending them back", () => {
    const args = [{ id: "p1", images: [{ id: "p1", dataUrl: page }] }], made = `${page}B`;
    const result = { images: [{ id: "p1", dataUrl: page, widthPt: undefined }, { id: "cut", dataUrl: made }], at: new Map([["p1", { page }]]), bytes: new Uint8Array([1, 2]) };
    const sent = withoutSent(result, args) as any;
    expect(sent.images[0].dataUrl.length).toBeLessThan(20);
    expect(sent.images[1].dataUrl).toBe(made);
    expect(result.images[0].dataUrl).toBe(page);
    expect(result.at.get("p1")?.page).toBe(page);
    expect(withSent(structuredClone(sent), args)).toEqual(result);
  });

  it("preserves literal text that looks like a reference to a picture", () => {
    const args = [{ page }];
    const content = [{ text: "\u0000sent:0" }, { text: "\u0000sent:\u0000sent:1" }, { image: page }];
    expect(withSent(structuredClone(withoutSent(content, args)), args)).toEqual(content);
  });

  it("releases a large submission before preview and leaves overlapping work intact", async () => {
    vi.useFakeTimers();
    const host = new ConversionWorkWindow();
    try {
      const paper = { bytes: new Uint8Array(20 * 1024 * 1024) };
      const hashes = ["a".repeat(64)];
      let finish: () => void;
      state.work = ({ request, window }: { request: WorkRequest; window: any }) => {
        if (request.name === "compactPictures") reply(window, { id: request.id, value: request.keptPngs, keptPngs: hashes });
        else if (request.name === "submittedPaper") reply(window, { id: request.id, value: paper });
        else finish = () => reply(window, { id: request.id, value: ["done"] });
      };
      await host.run("compactPictures", [[]]);
      await host.run("submittedPaper", []);
      const pending = host.run("visionImages", [[]]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(state.windows[0].isDestroyed()).toBe(false);
      finish!();
      await expect(pending).resolves.toEqual(["done"]);
      await host.run("submittedPaper", []);
      await vi.advanceTimersByTimeAsync(2000);
      expect(state.windows[0].isDestroyed()).toBe(true);
      await expect(host.run("compactPictures", [[]])).resolves.toEqual(hashes);
      expect(state.windows).toHaveLength(2);
    } finally {
      host.close();
      vi.useRealTimers();
    }
  });

  it("does work again in a new window when the one it was in is lost, once", async () => {
    const host = new ConversionWorkWindow();
    state.work = ({ request, window }: { request: WorkRequest; window: any }) => state.windows.length === 1 ? window.destroy() : reply(window, { id: request.id, value: ["done"] });
    expect(await host.run("visionImages", [[]])).toEqual(["done"]);
    expect(state.windows).toHaveLength(2);
    state.work = ({ window }: { window: any }) => window.destroy();
    await expect(host.run("visionImages", [[]])).rejects.toThrow("原稿处理服务已中断");
    expect(state.windows).toHaveLength(3);
    host.close();
  });

  it("passes on what went wrong in the work itself, without doing it again", async () => {
    const host = new ConversionWorkWindow();
    state.work = ({ request, window }: { request: WorkRequest; window: any }) => reply(window, { id: request.id, error: { name: "TypeError", message: "题图编号无效" } });
    await expect(host.run("visionImages", [[]])).rejects.toMatchObject({ name: "TypeError", message: "题图编号无效" });
    expect(state.windows).toHaveLength(1);
    host.close();
  });

  it("works in the main process where the window cannot be opened", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    state.opens = false;
    const host = new ConversionWorkWindow();
    const there = () => host.run("visionImages", [[page]]);
    for (let time = 0; time < 3; time++) expect(await there()).toEqual([expect.objectContaining({ type: "image" })]);
    // Each try may wait long for a window: after two, none is made.
    expect(state.windows).toHaveLength(2);
    host.close();
  });

  it("stops waiting as soon as the conversion is stopped, leaving the next one a free window", async () => {
    const host = new ConversionWorkWindow(), stop = new AbortController();
    state.work = () => stop.abort(new Error("已停止转换。"));
    await expect(host.run("visionImages", [[]], stop.signal)).rejects.toThrow("已停止转换。");
    expect(state.windows[0].isDestroyed()).toBe(true);
    state.work = ({ request, window }: { request: WorkRequest; window: any }) => reply(window, { id: request.id, value: ["next"] });
    expect(await host.run("visionImages", [[]])).toEqual(["next"]);
    host.close();
  });
});
