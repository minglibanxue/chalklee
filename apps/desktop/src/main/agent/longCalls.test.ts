import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { LongCalls, writtenState, type LongCall } from "./longCalls";

const reply = (text: string): CallToolResult => ({ content: [{ type: "text", text }] });
const said = (result: CallToolResult) => (result.content[0] as { text: string }).text;
/** Work that ends when the test says so. */
function slow() {
  const ends: ((text: string) => void)[] = [], fails: ((error: Error) => void)[] = [];
  const start = vi.fn(() => new Promise<CallToolResult>((resolve, reject) => { ends.push(text => resolve(reply(text))); fails.push(reject); }));
  return { start, end: (text: string, at = ends.length - 1) => ends[at](text), fail: (error: Error) => fails.at(-1)!(error) };
}
const call = (start: LongCall["start"], more: Partial<LongCall> = {}): LongCall =>
  ({ name: "conversion_open", key: "same", state: async () => "1", signal: new AbortController().signal, start, ...more });

describe("tool calls that take longer than an app waits", () => {
  it("answers a quick call with its result alone", async () => {
    expect(said(await new LongCalls(1000).answer(call(async () => reply("读好了"))))).toBe("读好了");
  });

  it("says in time that it is still going, and gives the same work's result to the same call", async () => {
    const calls = new LongCalls(5), work = slow(), one = call(work.start, { doing: () => "正在识别扫描页" });
    expect(JSON.parse(said(await calls.answer(one)))).toMatchObject({ working: true, doing: "正在识别扫描页", next: expect.stringContaining("conversion_open") });
    expect(JSON.parse(said(await calls.answer(one)))).toMatchObject({ working: true });
    work.end("读好了");
    expect(said(await calls.answer(one))).toBe("读好了");
    expect(work.start).toHaveBeenCalledTimes(1);
    // Taken, it is not kept: the next call asks anew.
    void calls.answer(one).catch(() => {});
    await vi.waitFor(() => expect(work.start).toHaveBeenCalledTimes(2));
  });

  it("keeps the result of a call its app gave up on for the next one", async () => {
    const calls = new LongCalls(1000), work = slow(), app = new AbortController(), given = calls.answer(call(work.start, { signal: app.signal }));
    await vi.waitFor(() => expect(work.start).toHaveBeenCalled());
    app.abort();
    await expect(given).rejects.toThrow();
    work.end("读好了");
    expect(said(await calls.answer(call(work.start)))).toBe("读好了");
    expect(work.start).toHaveBeenCalledTimes(1);
  });

  it("hands on what went wrong, once", async () => {
    const calls = new LongCalls(5), work = slow();
    await calls.answer(call(work.start));
    work.fail(new Error("原稿打不开"));
    await expect(calls.answer(call(work.start))).rejects.toThrow("原稿打不开");
    void calls.answer(call(work.start)).catch(() => {});
    await vi.waitFor(() => expect(work.start).toHaveBeenCalledTimes(2));
  });

  it("begins again once the caller's own file has changed", async () => {
    const calls = new LongCalls(5), work = slow(); let written = "1";
    const deliver = () => calls.answer(call(work.start, { state: async () => written, callerFile: true }));
    await deliver(); written = "2"; await deliver();
    expect(work.start).toHaveBeenCalledTimes(2);
    work.end("旧的", 0); work.end("新的", 1);
    expect(said(await deliver())).toBe("新的");
  });

  it("takes a result though the work itself wrote the document, and not once it was edited since", async () => {
    const calls = new LongCalls(5), work = slow(); let written = "1";
    const read = () => calls.answer(call(work.start, { state: async () => written }));
    await read(); written = "2"; work.end("第一次"); await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(said(await read())).toBe("第一次");
    await read(); work.end("第二次"); await new Promise(resolve => setTimeout(resolve, 5)); written = "3";
    expect(JSON.parse(said(await read()))).toMatchObject({ working: true });
    expect(work.start).toHaveBeenCalledTimes(3);
  });

  it("does not answer with what was read before the workspace changed", async () => {
    const calls = new LongCalls(5), work = slow(), read = () => calls.answer(call(work.start, { reading: true }));
    await read(); work.end("改之前"); calls.forgetReadings(); await read();
    expect(work.start).toHaveBeenCalledTimes(2);
  });

  it("tells a file or folder written again from the one before", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "chalklee-long-calls-")), file = path.join(root, "start", "document.json");
    try {
      await mkdir(path.dirname(file)); await writeFile(file, "{}");
      const before = await writtenState(root), alone = await writtenState(file);
      expect(await writtenState(root)).toBe(before);
      await utimes(file, new Date(), new Date(Date.now() + 5000));
      expect(await writtenState(root)).not.toBe(before);
      expect(await writtenState(file)).not.toBe(alone);
      expect(await writtenState(path.join(root, "没有"))).toBe("");
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
