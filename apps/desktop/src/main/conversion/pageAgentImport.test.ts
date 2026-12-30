import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportModelCall, ImportUnit, PreparedImport } from "../../shared/conversion/types";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";

const picture: any = { getSize: () => ({ width: 840, height: 1190 }), resize: () => picture, crop: () => picture, toDataURL: () => "data:image/png;base64,iVBORw0KGgo=", toBitmap: () => Buffer.alloc(840 * 1190 * 4, 255) };
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => picture, createFromBitmap: () => picture } }));
vi.mock("./previewHost", () => ({ ImportPreviewHost: class { close() {} } }));
vi.mock("./model", () => ({ runImportAgent: vi.fn() }));
vi.mock("./pageAgent", async original => ({ ...await original<typeof import("./pageAgent")>(), runPageAgent: vi.fn() }));
const { runImportAgent } = await import("./model");
const { runPageAgent } = await import("./pageAgent");
vi.mock("./pageFigures", () => ({ preparePage: vi.fn() }));
const { preparePage } = await import("./pageFigures");
const { OcrError } = await import("./ocrReference");
const { illustratedScan, importIllustratedPages, pagePreviewTemplate } = await import("./pageAgentImport");

const page = (index: number, text = ""): ImportUnit => ({ id: `page_${index}`, label: `第 ${index} 页`, page: index, text, blocks: [],
  images: [{ id: `page_${index}`, dataUrl: "data:image/png;base64,page", widthPt: 420, heightPt: 595 }] });
const paper = (units: ImportUnit[]): PreparedImport => ({ sourcePath: "workbook.pdf", sourceHash: "abc", page: createEmptyChalkLeeDocument("test").appearance.page, units, warnings: [] });
const credentials = { model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" };

describe("which originals are laid out page by page", () => {
  let cache = "";
  beforeEach(async () => { cache = await mkdtemp(path.join(tmpdir(), "page-route-")); vi.mocked(runImportAgent).mockReset(); });
  afterEach(() => rm(cache, { recursive: true, force: true }));

  it("never asks about pages with a text layer", async () => {
    const units = [1, 2, 3].map(index => page(index, "1. 计算下面各题，并写出简便运算的过程和结果。\n".repeat(5)));
    expect(await illustratedScan(paper(units), credentials, cache, new AbortController().signal, [])).toBe(false);
    expect(runImportAgent).not.toHaveBeenCalled();
  });

  it("stops at the layout check when Doubao is disconnected", async () => {
    vi.mocked(runImportAgent).mockRejectedValue(new Error("豆包 CLI 连接已断开"));
    await expect(illustratedScan(paper([page(1)]), credentials, cache, new AbortController().signal, [])).rejects.toThrow("连接已断开");
  });

  it("asks about a scan that carries only a tracking code in its text layer", async () => {
    vi.mocked(runImportAgent).mockResolvedValue('{"layout":"exam","reason":"文字公式为主"}');
    const units = [1, 2].map(index => page(index, "{#{QQABZw4kggQoQBAAAgRCAQWQCkAQkAEACKgGgEAAMAAAyQNABAA=}#}"));
    expect(await illustratedScan(paper(units), credentials, cache, new AbortController().signal, [])).toBe(false);
    expect(runImportAgent).toHaveBeenCalled();
  });

  it("asks about a scan whose text layer is the hidden one a scanner adds", async () => {
    vi.mocked(runImportAgent).mockResolvedValue('{"layout":"illustrated","reason":"插图和方框作答很多"}');
    const units = [1, 2].map(index => ({ ...page(index, "1. 计算下面各题，并写出简便运算的过程和结果。\n".repeat(5)), scanned: true }));
    expect(await illustratedScan(paper(units), credentials, cache, new AbortController().signal, [])).toBe(true);
  });

  it("asks about a scan from at most three sample pages, goes by the answer most replies give, and keeps it", async () => {
    vi.mocked(runImportAgent).mockResolvedValueOnce('{"layout":"exam","reason":"题号为主"}')
      .mockResolvedValue('{"layout":"illustrated","reason":"插图和方框作答很多"}');
    const units = Array.from({ length: 8 }, (_, index) => page(index + 1));
    expect(await illustratedScan(paper(units), credentials, cache, new AbortController().signal, [])).toBe(true);
    expect(vi.mocked(runImportAgent).mock.calls[0][2]).toHaveLength(3);
    const asked = vi.mocked(runImportAgent).mock.calls.length;
    expect(await illustratedScan(paper(units), credentials, cache, new AbortController().signal, [])).toBe(true);
    expect(runImportAgent).toHaveBeenCalledTimes(asked);
  });

  it("keeps the usual conversion for a paper of text and formulas, or when the model cannot say", async () => {
    vi.mocked(runImportAgent).mockResolvedValueOnce('{"layout":"exam","reason":"文字公式为主"}');
    expect(await illustratedScan(paper([page(1), page(2)]), credentials, cache, new AbortController().signal, [])).toBe(false);
    const other = await mkdtemp(path.join(tmpdir(), "page-route-"));
    vi.mocked(runImportAgent).mockRejectedValueOnce(new Error("timeout"));
    expect(await illustratedScan(paper([page(1)]), credentials, other, new AbortController().signal, [])).toBe(false);
    await rm(other, { recursive: true, force: true });
  });
});

describe("an illustrated scan converted page by page", () => {
  let cache = "";
  let calls: ImportModelCall[] = [];
  const progress = vi.fn();
  beforeEach(() => { progress.mockClear(); });
  beforeEach(async () => { cache = await mkdtemp(path.join(tmpdir(), "page-agent-")); vi.mocked(runPageAgent).mockReset(); vi.mocked(preparePage).mockReset(); calls = []; });
  afterEach(() => rm(cache, { recursive: true, force: true }));
  const run = (units: ImportUnit[], options: { deliverUnfinished?: boolean; ocr?: boolean } = {}, save = vi.fn(async () => ({ saved: true }) as any), using: typeof credentials = credentials) => importIllustratedPages({
    session: {} as any, input: { ...paper(units), ...options }, template: { ...createEmptyChalkLeeDocument("小学报"), provenance: { method: "import", sources: [{ id: "original", type: "pdf", fileName: "workbook.pdf" }], anchors: [] } },
    credentials: using, cacheDirectory: cache, signal: new AbortController().signal, progress, calls, save,
    ...(options.ocr ? { ocr: { provider: "deepseek" as const, connection: { apiKey: "test-only" } } } : {}) }).then(result => ({ result, save }));
  const pages = (count: number) => Array.from({ length: count }, (_, index) => page(index + 1));
  const saved = (save: ReturnType<typeof vi.fn>) => { const [, document, , notices, record] = save.mock.calls[0] as any[]; return { content: document.content.content, notices, record }; };
  const laidOut = (number: string) => ({ finished: true, turns: 2, figures: [], blocks: [{ question: { number, stem: ["数一数。"] } }] });

  it("keeps a page the model could not finish as its image in a draft the conversion continues, doing only that page again", async () => {
    vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => {
      if (unit.id === "page_1") return { finished: true, turns: 3, figures: [], blocks: [{ heading: "一、算一算。", level: 2 }, { group: { number: "1", material: ["看图填一填。"], questions: [{ number: "(1)", stem: ["[□]+[□]=[□]"] }] } }] };
      if (unit.id === "page_2") return { finished: true, turns: 2, figures: [], blocks: [{ continued: { questions: [{ number: "(2)", stem: ["[□]−[□]=[□]"] }] } }, { question: { number: "2", stem: ["7+2 [○] 9−1"] } }] };
      if (unit.id === "page_3") throw new Error("连不上模型服务");
      return laidOut("3");
    });
    const first = saved((await run(pages(4))).save);
    expect(first.content.map((block: any) => block.type)).toEqual(["heading", "questionGroup", "question", "heading", "paragraph", "image", "question"]);
    expect(first.content[1].content[1].content.map((sub: any) => sub.attrs.number.label)).toEqual(["(1)", "(2)"]);
    expect(first.record.status).toBe("draft");
    expect(first.record.followUp).toBeUndefined();
    expect(first.record.units.map((unit: any) => unit.status)).toEqual(["converted", "converted", "source-preserved", "converted"]);
    expect(first.notices.map((notice: any) => notice.message)).toContainEqual(expect.stringContaining("第 3 页没有整理完"));
    vi.mocked(runPageAgent).mockClear();
    vi.mocked(runPageAgent).mockResolvedValue(laidOut("2.5"));
    const second = saved((await run(pages(4))).save);
    expect(vi.mocked(runPageAgent).mock.calls.map(([options]) => options.unit.id)).toEqual(["page_3"]);
    expect(second.record).toMatchObject({ status: "converted", cachedUnits: 3 });
    expect(second.record.followUp).toBeUndefined();
  });

  it("pauses unstarted pages on a shared disconnect and resumes only the missing pages", async () => {
    const agent = vi.mocked(runPageAgent).mockResolvedValueOnce(laidOut("1")).mockRejectedValue(new Error("豆包 CLI 连接已断开"));
    const first = saved((await run(pages(15))).save);
    expect(first.record.followUp).toMatchObject({ service: "豆包 CLI 连接已断开", pages: Array.from({ length: 14 }, (_, i) => i + 2) });
    expect(agent.mock.calls.length).toBeLessThan(15);
    agent.mockClear().mockImplementation(async ({ unit }) => laidOut(String(unit.page)));
    const second = saved((await run(pages(15))).save);
    expect(agent.mock.calls.map(([{ unit }]) => unit.page)).toEqual(first.record.followUp.pages);
    expect(second.record.cachedUnits).toBe(1);
    expect(second.record.followUp).toBeUndefined();
  });

  it("reads each page before it is laid out, and lays one that cannot be read out from its picture alone", async () => {
    const prepared = { figures: [], text: "1. 数一数。", marked: "data:image/png;base64,bWFya2Vk" };
    vi.mocked(preparePage).mockImplementation(async (_recognizer, unit) => {
      if (unit.id === "page_2") throw new OcrError("识别超时");
      return unit.id === "page_3" ? undefined : prepared;
    });
    vi.mocked(runPageAgent).mockImplementation(async ({ unit, observe }) => { observe?.({ stage: "page-agent" } as ImportModelCall); return laidOut(unit.id); });
    const { record } = saved((await run(pages(4), { ocr: true })).save);
    expect(record.status).toBe("converted");
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ message: "正在用 DeepSeek OCR 识别第 1 页" }));
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ message: "正在用转换模型识别第 2 页" }));
    expect(vi.mocked(runPageAgent).mock.calls.map(([options]) => [options.unit.id, options.prepared]).sort()).toEqual([["page_1", prepared], ["page_2", undefined], ["page_3", undefined], ["page_4", prepared]]);
    // The record names the service on the pages it read.
    expect(record.units.map((unit: { ocr?: string }) => unit.ocr ?? null)).toEqual(["DeepSeek OCR", null, null, "DeepSeek OCR"]);
    expect(record.units.filter((unit: { ocrFallback?: true }) => unit.ocrFallback).map((unit: ImportUnit) => unit.page)).toEqual([2, 3]);
    // Each call is kept with its page.
    expect(calls.map(call => call.unit).sort()).toEqual(["page_1", "page_2", "page_3", "page_4"]);
  });

  it("asks no more of OCR that refuses the account, and nothing of it without one", async () => {
    vi.mocked(preparePage).mockRejectedValue(new OcrError("余额不足", true));
    vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => laidOut(unit.id));
    expect(saved((await run(pages(4), { ocr: true })).save).record.status).toBe("converted");
    expect(preparePage).toHaveBeenCalledTimes(1);
    await rm(cache, { recursive: true, force: true }); cache = await mkdtemp(path.join(tmpdir(), "page-agent-"));
    vi.mocked(preparePage).mockReset();
    const { record } = saved((await run(pages(2))).save);
    expect(record.status).toBe("converted");
    expect(record.units.some((unit: { ocrFallback?: true }) => unit.ocrFallback)).toBe(false);
    expect(preparePage).not.toHaveBeenCalled();
  });

  it("delivers the pages left over on the last run, when continuing moved nothing, or when the Key stopped it", async () => {
    const page2Fails = (failure: () => Promise<never> | { finished: false; turns: number; figures: []; blocks: [] }) =>
      vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => unit.id === "page_2" ? failure() : laidOut(unit.id));
    page2Fails(() => ({ finished: false, turns: 12, figures: [], blocks: [] }));
    expect(saved((await run(pages(3), { deliverUnfinished: true })).save).record).toMatchObject({ status: "converted", followUp: { pages: [2] } });
    await rm(cache, { recursive: true, force: true }); cache = await mkdtemp(path.join(tmpdir(), "page-agent-"));
    expect(saved((await run(pages(3))).save).record.status).toBe("draft");
    // Continuing gets no further with the page: it is delivered instead of tried a third time.
    expect(saved((await run(pages(3))).save).record).toMatchObject({ status: "converted", followUp: { pages: [2] } });
    await rm(cache, { recursive: true, force: true }); cache = await mkdtemp(path.join(tmpdir(), "page-agent-"));
    page2Fails(() => Promise.reject(new Error("401 invalid api key")));
    expect(saved((await run(pages(3))).save).record).toMatchObject({ status: "converted", followUp: { pages: [2], service: "模型的 Key 无法使用" } });
  });

  it("lays out again a page whose content the document refused, rather than reading it back", async () => {
    vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => unit.id === "page_2" ? { finished: true, turns: 2, figures: [], blocks: [{ question: { number: "2", stem: [{ table: [] }] } }] } : laidOut(unit.id));
    expect(saved((await run(pages(3))).save).record).toMatchObject({ status: "draft", units: [{ status: "converted" }, { status: "source-preserved" }, { status: "converted" }] });
    vi.mocked(runPageAgent).mockClear();
    await run(pages(3));
    expect(vi.mocked(runPageAgent).mock.calls.map(([options]) => options.unit.id)).toEqual(["page_2"]);
  });

  it("lays out again a page kept with the source whose content does not pass the check a page now passes", async () => {
    const broken = `\n[{"question": {"number": "2", "stem": ["数一数。"]}]\n`;
    const cropped = { id: "fig_1", box: [100, 100, 200, 100] as [number, number, number, number], erase: [], widthPt: 120, heightPt: 60 };
    vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => unit.id === "page_2" ? { finished: true, turns: 12, figures: [], blocks: [broken] }
      : unit.id === "page_3" ? { finished: true, turns: 7, figures: [cropped], blocks: [], note: "没有可识别的内容" } : laidOut(unit.id));
    await run(pages(4));
    vi.mocked(runPageAgent).mockClear();
    await run(pages(4));
    expect(vi.mocked(runPageAgent).mock.calls.map(([options]) => options.unit.id)).toEqual(["page_2", "page_3"]);
  });

  it("points the teacher at what the model was unsure of, a question that says 如图 without a figure, and a skipped number", async () => {
    vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => {
      if (unit.id === "page_1") return { finished: true, turns: 3, figures: [], doubts: [{ number: "2", reason: "数字看不清，请核对" }], blocks: [
        { question: { number: "1", stem: ["如图，数一数有几个。"] } }, { question: { number: "2", stem: ["如图，再画几个就同样多？"] } }] };
      return { finished: true, turns: 2, figures: [{ id: "fig_1", box: [100, 100, 200, 100], erase: [], widthPt: 120, heightPt: 60 }], blocks: [
        { continued: { stem: ["{fig_1}"] } }, { question: { number: "4", stem: ["算一算。"] } }] };
    });
    const { record } = saved((await run(pages(2))).save);
    expect(record.status).toBe("converted");
    // Question 2's figure is at the top of the next page, so only question 1 lacks one.
    expect(record.followUp.items).toEqual([
      { question: "2", page: 1, reason: "数字看不清，请核对" },
      { question: "1", page: 1, reason: "题目提到图，这里没有图" },
      { question: "4", page: 2, reason: "第 3 题可能漏了，请核对" }
    ]);
    expect(record.followUp.questions).toEqual(["2", "1", "4"]);
  });

  it("leaves the original to the usual conversion when the model cannot lay out its first page, and does not try it again", async () => {
    vi.mocked(runPageAgent).mockResolvedValue({ finished: false, turns: 12, figures: [], blocks: [] });
    const { result, save } = await run(pages(3));
    expect(result).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
    expect(runPageAgent).toHaveBeenCalledTimes(1);
    expect((await run(pages(3))).result).toBeUndefined();
    expect(runPageAgent).toHaveBeenCalledTimes(1);
  });

  it("starts the other pages once the first page is written, while it is still being checked", async () => {
    const order: string[] = [];
    let checked!: () => void;
    vi.mocked(runPageAgent).mockImplementation(async ({ unit, written }) => {
      order.push(`start ${unit.id}`);
      // The first page is checked only after the second has started, so it would never end if the others waited for it.
      if (unit.id === "page_1") { written?.(); await new Promise<void>(resolve => { checked = resolve; }); }
      else checked();
      return laidOut(unit.id);
    });
    const { record } = saved((await run(pages(3))).save);
    expect(order).toEqual(["start page_1", "start page_2", "start page_3"]);
    expect(record.status).toBe("converted");
  });

  it("tries a first page the service refused partway once more before judging the model by it", async () => {
    let tries = 0;
    vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => {
      if (unit.id === "page_1" && !tries++) throw new Error("400 invalid_parameter_error: repetitive tool calls");
      return laidOut(unit.id);
    });
    const { record } = saved((await run(pages(2))).save);
    expect(record.status).toBe("converted");
    expect(vi.mocked(runPageAgent).mock.calls.map(([options]) => options.unit.id)).toEqual(["page_1", "page_1", "page_2"]);
  });

  describe("with DeepSeek", () => {
    const deepSeek = { ...credentials, baseUrl: "https://api.deepseek.com" };
    const unused = () => vi.fn(async () => ({ saved: true }) as any);

    it("tries three pages first and gives the rest to the model once it has written any of them, up to 24 at a time", async () => {
      const started: string[] = [], waiting: (() => void)[] = [];
      let active = 0, most = 0, write!: () => void;
      vi.mocked(runPageAgent).mockImplementation(async ({ unit, written }) => {
        started.push(unit.id); most = Math.max(most, ++active);
        if (unit.id === "page_2") write = () => written?.();
        await new Promise<void>(resolve => waiting.push(resolve));
        active--;
        return laidOut(unit.id);
      });
      const done = run(pages(40), {}, unused(), deepSeek);
      await vi.waitFor(() => expect(started).toHaveLength(3));
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(started).toEqual(["page_1", "page_2", "page_3"]);
      // None of the three has ended; the second has only written its page.
      write();
      await vi.waitFor(() => expect(started).toHaveLength(24));
      const ending = setInterval(() => waiting.splice(0).forEach(end => end()), 1);
      expect(saved((await done).save).record.status).toBe("converted");
      clearInterval(ending);
      expect(started).toHaveLength(40);
      expect(most).toBe(24);
    });

    it("gives no more than the three pages to a model that can lay out none of them, and not again", async () => {
      vi.mocked(runPageAgent).mockResolvedValue({ finished: false, turns: 12, figures: [], blocks: [] });
      expect((await run(pages(9), {}, unused(), deepSeek)).result).toBeUndefined();
      expect(runPageAgent).toHaveBeenCalledTimes(3);
      expect((await run(pages(9), {}, unused(), deepSeek)).result).toBeUndefined();
      expect(runPageAgent).toHaveBeenCalledTimes(3);
    });

    it("stops to be tried again where one of the three pages was lost to the connection and none was laid out", async () => {
      vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => {
        if (unit.id === "page_3") throw new Error("fetch failed");
        return { finished: false, turns: 12, figures: [], blocks: [] };
      });
      await expect(run(pages(9), {}, unused(), deepSeek)).rejects.toThrow("fetch failed");
      vi.mocked(runPageAgent).mockReset();
      vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => laidOut(unit.id));
      expect(saved((await run(pages(9), {}, unused(), deepSeek)).save).record.status).toBe("converted");
    });
  });

  it("stops the run when the first page is lost to the connection, and tries the page again next time", async () => {
    vi.mocked(runPageAgent).mockRejectedValue(new Error("fetch failed"));
    await expect(run(pages(2))).rejects.toThrow("fetch failed");
    vi.mocked(runPageAgent).mockReset();
    vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => laidOut(unit.id));
    expect(saved((await run(pages(2))).save).record.status).toBe("converted");
    expect(runPageAgent).toHaveBeenCalledTimes(2);
  });
});

describe("the paper a page's preview is drawn on", () => {
  const template = createEmptyChalkLeeDocument("小学报");
  template.appearance.page = { ...template.appearance.page, size: "A4", orientation: "landscape", columnCount: 4 };
  it("draws half of a spread on half the sheet, in half its columns of the same width", () => {
    const page = pagePreviewTemplate(template, { sourceRegion: [0, 0, 0.5, 1] }).appearance.page;
    const { left, right } = template.appearance.page.marginsPt, gap = 24, column = (841.89 - left - right - 3 * gap) / 4;
    expect(page).toMatchObject({ size: "custom", orientation: "portrait", columnCount: 2, heightPt: 595.28 });
    expect(page.widthPt).toBeCloseTo(2 * column + gap + left + right, 1);
  });
  it("draws a whole page on the document's own paper", () => {
    expect(pagePreviewTemplate(template, {})).toBe(template);
  });
});
