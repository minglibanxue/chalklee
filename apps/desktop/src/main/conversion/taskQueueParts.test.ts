import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { countPages, type PageRange } from "../../shared/conversion/parts";
import { conversionPages, type ConversionTask } from "../../shared/conversion/tasks";
import type { ImportFollowUp, ImportResult, PreparedImport } from "../../shared/conversion/types";
import type { WorkspaceFileNode } from "../../shared/contracts";
import { conversionPartRequest } from "./sources";
import { ConversionTaskQueue } from "./taskQueue";

const HASH = "a".repeat(64);
const node = (filePath: string): WorkspaceFileNode => ({ kind: "file", id: filePath, fileId: filePath, path: filePath, name: path.basename(filePath), extension: path.extname(filePath).slice(1) as "pdf", size: 1, modifiedAt: 1, status: "unparsed" });
const open: { queue: ConversionTaskQueue; directory: string }[] = [];
afterEach(async () => { for (const { queue, directory } of open.splice(0)) { await queue.shutdown(); await rm(directory, { recursive: true, force: true }); } });

/** A book and the document it is converted into. `outcome` decides how each run ends; by default all its pages convert. */
async function book(count: number, outcome: (task: ConversionTask, run: number) => Promise<Partial<{ failed: number[]; followUp: ImportFollowUp; draft: boolean; forgets: boolean }> | void> = async () => {}) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "cm-parts-"))), result = path.join(directory, "书.chalklee");
  const document = createEmptyChalkLeeDocument("书");
  document.provenance = { method: "import", sources: [{ id: "original", type: "pdf", fileName: "书.pdf", sha256: HASH, coverage: "partial" }] };
  const state = { parts: [] as PageRange[], created: false }, runs: (PageRange & { context: number[]; into?: string })[] = [];
  const options = {
    filePath: path.join(directory, "tasks.json"), concurrency: 1, onChange: vi.fn(), proofread: vi.fn(),
    convertedParts: async () => state.created ? { count, parts: state.parts } : null,
    prepare: async (task: ConversionTask) => ({ units: [], pageCount: count, part: task.part && { ...task.part, to: Math.min(task.part.to, count) } }) as unknown as PreparedImport,
    convert: async (task: ConversionTask, input: PreparedImport, signal: AbortSignal): Promise<ImportResult> => {
      const part = input.part!;
      runs.push({ from: part.from, to: part.to, context: part.context, ...(task.into ? { into: task.into } : {}) });
      if (runs.length > 40) throw new Error("同一批页面反复转换");
      const { failed = [], followUp, draft, forgets } = await outcome(task, runs.length) ?? {};
      signal.throwIfAborted();
      if (!state.created) { await writeFile(result, await createChalkLeeArchive(document)); state.created = true; }
      if (!draft && !forgets) state.parts = [...state.parts.filter(item => item.from !== part.from), { from: part.from, to: part.to }];
      return { file: node(result), record: { documentId: document.id, sourceName: "书.pdf", sourcePath: "书.pdf", sourceHash: HASH, model: "m", createdAt: "", warnings: [], questionCount: 1, unitCount: 1,
        pages: { count, parts: structuredClone(state.parts) },
        conversion: { strategy: "autonomous-v1", status: draft ? "draft" : "converted", structureModel: "m", calls: [], cachedUnits: 0, ...(followUp ? { followUp } : {}),
          units: Array.from({ length: part.to - part.from + 1 }, (_, index) => ({ id: `page_${part.from + index}`, label: "", page: part.from + index, status: failed.includes(part.from + index) ? "source-preserved" as const : "converted" as const })) } } };
    }
  };
  const queue = new ConversionTaskQueue(options);
  open.push({ queue, directory }); await queue.ready;
  const source = { workspaceRoot: directory, source: node(path.join(directory, "书.pdf")), snapshot: node(path.join(directory, "书.pdf")), sourceHash: HASH };
  const ended = (status: ConversionTask["status"] = "completed") => vi.waitFor(() => { const [task] = queue.list(); expect(task.status).toBe(status); return task; }, { interval: 5, timeout: 4000 });
  return { queue, source, state, runs, ended, options, directory, result };
}
const ranges = (runs: PageRange[]) => runs.map(({ from, to }) => [from, to]);

describe("converting a PDF part by part", () => {
  it("converts the pages asked for, then those next to them, into the same document", async () => {
    const { queue, source, runs, ended, result } = await book(195);
    await queue.convertPart(source, { from: 1, to: 10 }, true);
    expect(conversionPages(await ended())).toMatchObject({ count: 195, parts: [{ from: 1, to: 10 }], left: [{ from: 11, to: 195 }] });
    await queue.convertPart(source, { from: 60, to: 67 }); await ended();
    await queue.convertPart(source, "next"); await ended();
    expect(queue.list()).toHaveLength(1);
    expect(runs).toEqual([{ from: 1, to: 10, context: [] }, { from: 60, to: 67, context: [], into: result }, { from: 11, to: 30, context: [10], into: result }]);
    expect(queue.list()[0].rest).toBeUndefined();
  });

  it("converts all of a book that one conversion takes at once", async () => {
    const { queue, source, runs, ended } = await book(195);
    await queue.convertPart(source, "rest", true);
    expect(conversionPages(await ended())!.left).toEqual([]);
    expect(ranges(runs)).toEqual([[1, 195]]);
  });

  it("goes on by itself until every page is converted once, around those already done", async () => {
    const { queue, source, runs, ended, state } = await book(450);
    await queue.convertPart(source, { from: 60, to: 67 }); await ended();
    await queue.convertPart(source, "rest", true);
    await vi.waitFor(() => expect(countPages(state.parts)).toBe(450), { timeout: 4000 });
    const task = await ended();
    expect(conversionPages(task)!.left).toEqual([]);
    expect(task).toMatchObject({ attempt: runs.length }); expect(task.rest).toBeUndefined(); expect(task.paused).toBeUndefined();
    expect(ranges(runs)).toEqual([[60, 67], [1, 59], [68, 267], [268, 450]]);
    expect(runs.map(run => run.context)).toEqual([[], [60], [67], [267]]);
    await expect(queue.convertPart(source, "next")).rejects.toThrow("都已转换");
  });

  it("starts with the first pages before it knows how many there are", async () => {
    const { queue, source, runs, ended } = await book(13);
    await queue.convertPart(source, "rest");
    expect(conversionPages(await ended())!.left).toEqual([]);
    expect(ranges(runs)).toEqual([[1, 13]]);
  });

  it("waits for the teacher when many pages of a part fail or the model can't be used", async () => {
    const pages = await book(450, async (_task, run) => run === 2 ? { failed: Array.from({ length: 41 }, (_, index) => 201 + index) } : {});
    await pages.queue.convertPart(pages.source, "rest");
    await vi.waitFor(() => expect(pages.queue.list()[0].paused).toBe("第 201–400 页中有 41 页没转好，已暂停，看过后可以继续"), { timeout: 4000 });
    expect(ranges(pages.runs)).toEqual([[1, 200], [201, 400]]);
    await pages.queue.convertPart(pages.source, "next"); const task = await pages.ended();
    expect(task.paused).toBeUndefined(); expect(ranges(pages.runs)[2]).toEqual([401, 420]);

    const service = await book(450, async (_task, run) => run === 1 ? { followUp: { questions: [], pages: [], service: "模型余额或额度不足" } } : {});
    await service.queue.convertPart(service.source, "rest");
    await vi.waitFor(() => expect(service.queue.list()[0].paused).toBe("模型余额或额度不足，已暂停，前面的内容已保存"), { timeout: 4000 });
    expect(service.runs).toHaveLength(1);

    const fine = await book(45, async (_task, run) => run === 1 ? { failed: [1, 2, 3, 4] } : {});
    await fine.queue.convertPart(fine.source, "rest");
    await vi.waitFor(() => expect(countPages(fine.state.parts)).toBe(45), { timeout: 4000 });
  });

  it("never converts the same pages again when their progress isn't there", async () => {
    const { queue, source, runs } = await book(450, async (_task, run) => run === 2 ? { forgets: true } : {});
    await queue.convertPart(source, "rest");
    await vi.waitFor(() => expect(queue.list()[0].paused).toContain("转换进度没有保存"), { timeout: 4000 });
    expect(ranges(runs)).toEqual([[1, 200], [201, 400]]);
  });

  it("continues the part that fell short before going on, with nothing converted twice", async () => {
    const { queue, source, runs, state } = await book(450, async (_task, run) => ({ draft: run === 2 }));
    await queue.convertPart(source, "rest");
    await vi.waitFor(() => expect(countPages(state.parts)).toBe(450), { timeout: 4000 });
    expect(ranges(runs)).toEqual([[1, 200], [201, 400], [201, 400], [401, 450]]);
  });

  it("can be stopped, and continued after the app is opened again, with the rest", async () => {
    let stop!: () => void;
    const reached = new Promise<void>(resolve => { stop = resolve; });
    const first = await book(450, async (task, run) => { if (run === 2) { stop(); await new Promise((_, reject) => setTimeout(() => reject(new Error("等得太久")), 1500)); } void task; });
    const task = await first.queue.convertPart(first.source, "rest");
    await reached;
    await first.queue.shutdown();
    expect(first.queue.list()[0]).toMatchObject({ status: "interrupted", rest: true, part: { from: 201, to: 400 } });
    const queue = new ConversionTaskQueue(first.options);
    open.push({ queue, directory: first.directory }); await queue.ready;
    await queue.resume(task.id);
    await vi.waitFor(() => expect(countPages(first.state.parts)).toBe(450), { timeout: 4000 });
    expect(ranges(first.runs)).toEqual([[1, 200], [201, 400], [201, 400], [401, 450]]);
  });

  it("takes the pages that are left from the document, not from earlier runs", async () => {
    const { queue, source, runs, ended, state } = await book(60);
    await queue.convertPart(source, { from: 1, to: 10 }); await ended();
    await queue.convertPart(source, "next"); await ended();
    state.parts = [{ from: 1, to: 10 }];
    await queue.convertPart(source, "next"); await ended();
    expect(ranges(runs)).toEqual([[1, 10], [11, 30], [11, 30]]);
  });

  it("keeps what was checked in earlier parts, and goes back to the part with pages to organize again", async () => {
    const followUp = { questions: [], pages: [5], items: [{ page: 5, reason: "保留原图" }, { page: 7, reason: "看不清" }] };
    const { queue, source, runs, ended } = await book(60, async () => ({ followUp }));
    const task = await queue.convertPart(source, { from: 1, to: 10 }); await ended();
    const { followUpItemKey } = await import("../../shared/conversion/tasks");
    await queue.reviewFollowUp(task.id, followUpItemKey(followUp.items[1]));
    await queue.convertPart(source, "next"); await ended();
    expect(queue.list()[0].reviewed).toEqual([followUpItemKey(followUp.items[1])]);
    await queue.resume(task.id); await ended();
    expect(ranges(runs)).toEqual([[1, 10], [11, 30], [1, 10]]);
    expect(runs[2].context).toEqual([11]);
  });

  it("checks off one place at a time where numbers repeat, and keeps the notice while pages are left", async () => {
    const items = [{ question: "1", page: 2, nodeId: "page_2_a", reason: "甲" }, { question: "1", page: 9, nodeId: "page_9_a", reason: "乙" }];
    const { queue, source, ended } = await book(60, async () => ({ followUp: { questions: ["1"], pages: [], items } }));
    const task = await queue.convertPart(source, { from: 1, to: 10 }); await ended();
    const { followUpItemKey, followUpPlacesLeft } = await import("../../shared/conversion/tasks");
    const left = () => followUpPlacesLeft(queue.list()[0]);
    expect(left()).toBe(2);
    await queue.reviewFollowUp(task.id, followUpItemKey(items[0]));
    expect(left()).toBe(1);
    await queue.reviewFollowUp(task.id, followUpItemKey(items[1]));
    expect(left()).toBe(0); expect(queue.list()[0].dismissed).toBe(false);
    await queue.reviewFollowUp(task.id, followUpItemKey(items[0]), false);
    expect(left()).toBe(1);
  });

  it("refuses pages that aren't there, and anything that isn't a range of pages", async () => {
    const { queue, source, ended, runs } = await book(60);
    await queue.convertPart(source, { from: 1, to: 10 }); await ended();
    await expect(queue.convertPart(source, { from: 55, to: 61 })).rejects.toThrow("共 60 页");
    expect(runs).toHaveLength(1);
    expect(conversionPartRequest("rest")).toBe("rest");
    expect(conversionPartRequest({ from: 2, to: 5, context: [1] })).toEqual({ from: 2, to: 5 });
    for (const value of [null, "all", 3, {}, { from: 0, to: 4 }, { from: 5, to: 4 }, { from: 1, to: 500 }, { from: "1", to: 2 }]) expect(() => conversionPartRequest(value)).toThrow();
  });
});

