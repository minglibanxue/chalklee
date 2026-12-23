import { afterEach, describe, expect, it, vi } from "vitest";
import { loadWord } from "./load";
import { defaultPage, paragraph, type WordDocument } from "./model";
import { sendPreview, type PreviewReply } from "./previewTransfer";

class WorkerMock {
  static instances: WorkerMock[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  received?: ArrayBuffer;
  constructor() { WorkerMock.instances.push(this); }
  postMessage(data: ArrayBuffer | { wsd: ArrayBuffer }) {
    const bytes = "wsd" in data ? data.wsd : data;
    this.received = structuredClone(bytes, { transfer: [bytes] });
  }
}
afterEach(() => { WorkerMock.instances = []; vi.unstubAllGlobals(); });
describe("independent Word parse lifecycle", () => {
  it("transfers a copy, keeps the tab's original bytes usable and releases the completed worker", async () => {
    vi.stubGlobal("Worker", WorkerMock);
    const source = new Uint8Array([1, 2, 3]).buffer;
    const pending = loadWord(source, new AbortController().signal), worker = WorkerMock.instances[0]!;
    expect(Array.from(new Uint8Array(source))).toEqual([1, 2, 3]);
    expect(Array.from(new Uint8Array(worker.received!))).toEqual([1, 2, 3]);
    const model = { format: "docx", sections: [], assets: [], warnings: [] };
    worker.onmessage?.({ data: { ok: true, document: model } });
    expect(await pending).toBe(model);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it("reassembles long EE sections including empty sections, formulas and shared pictures", async () => {
    vi.stubGlobal("Worker", WorkerMock);
    const source = new Uint8Array([1, 2, 3]).buffer;
    const pending = loadWord(source, new AbortController().signal, "wsd");
    const worker = WorkerMock.instances[0]!;
    const pixels = new Uint8Array([7, 8, 9]);
    const document: WordDocument = {
      format: "wsd", warnings: [], assets: [pixels.subarray(0, 2), pixels.subarray(2)].map(bytes => ({ bytes, mime: "image/png" })),
      sections: [700, 0, 701].map((length, i) => ({
        header: [paragraph("header" + i)], footer: [], page: defaultPage(),
        blocks: Array.from({ length }, (_, j) => {
          const p = paragraph(`${i}-${j}`);
          p.inlines.push({ kind: "math", mathml: "<math><mi>x</mi></math>", latex: "x" }, { kind: "image", asset: j % 2, alt: "题图" });
          return p;
        })
      }))
    };
    const expected = structuredClone(document), replies: PreviewReply[] = [];
    sendPreview(document, (reply, transfer) => replies.push(structuredClone(reply, { transfer })));
    expect(pixels.byteLength).toBe(0);
    expect(replies.length).toBeGreaterThan(1);
    const last = replies.pop()!;
    for (const data of replies) worker.onmessage?.({ data });
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.onmessage?.({ data: last });
    expect(await pending).toEqual(expected);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(source.byteLength).toBe(3);
  });

  it("rejects missing or reordered body blocks and discards batches after cancellation", async () => {
    vi.stubGlobal("Worker", WorkerMock);
    const source = new ArrayBuffer(1);
    const controller = new AbortController();
    const document = { format: "wsd", sections: [{ blocks: [] }], assets: [], warnings: [] };
    const done = { ok: true, document, counts: [2] };
    const part = { offset: 0, blocks: [paragraph("a")] };
    for (const data of [done, { ...part, offset: 2 }, part]) {
      const pending = loadWord(source, controller.signal, "wsd"), worker = WorkerMock.instances.at(-1)!;
      worker.onmessage?.({ data: part });
      worker.onmessage?.({ data });
      await expect(pending).rejects.toThrow("不完整");
    }
    const pending = loadWord(source, controller.signal, "wsd"), worker = WorkerMock.instances.at(-1)!;
    worker.onmessage?.({ data: part });
    controller.abort();
    worker.onmessage?.({ data: { ...done, counts: [1] } });
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(document.sections[0].blocks).toHaveLength(0);
    expect(source.byteLength).toBe(1);
  });

  it("stops parsing on close and preserves source bytes after a worker crash", async () => {
    vi.stubGlobal("Worker", WorkerMock);
    const controller = new AbortController(), source = new Uint8Array([1, 2, 3]).buffer;
    const pending = loadWord(source, controller.signal); controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(WorkerMock.instances[0]!.terminate).toHaveBeenCalledTimes(1);
    const retry = loadWord(source, new AbortController().signal); WorkerMock.instances[1]!.onerror?.();
    await expect(retry).rejects.toThrow("解析进程");
    expect(source.byteLength).toBe(3);
  });
});
