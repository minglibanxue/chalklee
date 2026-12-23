import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importAppearance, importText } from "../../shared/conversion/importDocument";
import type { ImportUnit } from "../../shared/conversion/types";
vi.mock("./pdfNativeText", () => ({ checkPdfNativeText: async () => ({ useNative: false, reason: "需要识别" }) }));
vi.mock("./pdfTextFidelity", async importOriginal => ({ ...await importOriginal<typeof import("./pdfTextFidelity")>(), checkPdfTranscriptText: vi.fn(async (_credentials: unknown, transcript: unknown) => transcript) }));
vi.mock("./pdfFigureCandidates", () => ({ pdfFigureRepairCandidates: (unit: unknown) => unit }));
const unread = vi.hoisted(() => ({ ink: vi.fn((_page: string, _boxes: number[][]): number => 0) }));
vi.mock("./crop", async importOriginal => ({ ...await importOriginal<typeof import("./crop")>(), uncoveredPageInk: unread.ink }));
vi.mock("./model", () => ({ runImportAgent: vi.fn(async () => "") }));
const ocr = vi.hoisted(() => ({ recognize: vi.fn() }));
vi.mock("./deepseekOcr", async importOriginal => ({ ...await importOriginal<typeof import("./deepseekOcr")>(), DeepSeekPageRecognizer: class { recognize = ocr.recognize; } }));
const book = vi.hoisted(() => ({ chaptered: vi.fn(), page: vi.fn(), read: vi.fn(), file: vi.fn() }));
vi.mock("./bookReadings", async importOriginal => ({ ...await importOriginal<typeof import("./bookReadings")>(),
  readPageFile: book.file,
  readBook: (...values: unknown[]) => { book.read(...values); return { chaptered: book.chaptered, page: book.page, part: async () => undefined, usualType: async () => 20 }; } }));
vi.mock("./ocrPageCheck", async importOriginal => ({ ...await importOriginal<typeof import("./ocrPageCheck")>(),
  checkOcrPage: vi.fn(async (recognition: unknown) => ({ recognition, doubts: [] })) }));
vi.mock("electron", () => {
  const image: any = { toBitmap: () => Buffer.alloc(16, 255), getSize: () => ({ width: 2, height: 2 }), crop: () => image, resize: () => image,
    toDataURL: () => "data:image/png;base64,aW1hZ2U=", toPNG: () => Buffer.from("image") };
  return { nativeImage: { createFromDataURL: () => image, createFromBuffer: () => image, createFromBitmap: () => image } };
});
const { BOOK_PAGES } = await import("./bookStructure");
const { OcrError } = await import("./ocrReference");
const { checkOcrPage } = await import("./ocrPageCheck");
const { checkPdfTranscriptText } = await import("./pdfTextFidelity");
const { preparePdfReferences } = await import("./pdfReferences");
const { runImportAgent } = await import("./model");

const scan = (page: number): ImportUnit => ({ id: `page_${page}`, label: `第${page}页`, page, scanned: true, blocks: [], images: [{ id: `page_${page}`, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] });
const reading = (text: string) => ({ unitId: "page", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]",
  layouts: [{ id: "t", type: "text", box: [100, 100, 600, 20], text }], tables: [], imageCandidates: [] });
let cacheDirectory: string;
beforeEach(async () => {
  cacheDirectory = await mkdtemp(path.join(tmpdir(), "chalklee-book-route-"));
  vi.clearAllMocks();
  book.chaptered.mockResolvedValue(true);
  book.file.mockResolvedValue(undefined);
  book.page.mockImplementation(async (id: string) => ({ readings: [reading(`${id}的文字`)], ink: { size: { width: 2, height: 2 }, shapes: [], type: 20 } }));
});
afterEach(async () => { await rm(cacheDirectory, { recursive: true, force: true }); });
const prepare = (count: number, cachedOnly = false) => preparePdfReferences({
  input: { sourcePath: "book.pdf", sourceHash: "hash", page: importAppearance().page, units: Array.from({ length: count }, (_, index) => scan(index + 1)), warnings: [] },
  cacheDirectory, credentials: { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal, progress: () => {}, cachedOnly,
  ocr: { provider: "deepseek", connection: { baseUrl: "https://example.invalid", apiKey: "test-only" } } as never
});

it("reads a chaptered book its own way", async () => {
  const result = (await prepare(BOOK_PAGES + 1))!;
  expect(result.failure).toBe("");
  expect(checkOcrPage).toHaveBeenCalledTimes(BOOK_PAGES + 1);
  expect(checkPdfTranscriptText).not.toHaveBeenCalled();
  expect(ocr.recognize).not.toHaveBeenCalled();
});

it("gives any other long scan all the usual checks, from the reading already made and the usual number of pages at once", async () => {
  book.chaptered.mockResolvedValue(false);
  let running = 0, most = 0;
  vi.mocked(checkPdfTranscriptText).mockImplementation(async (_credentials, transcript) => {
    most = Math.max(most, ++running);
    await new Promise(resolve => setTimeout(resolve, 3));
    running--;
    return transcript;
  });
  const result = (await prepare(40))!;
  expect(result.failure).toBe("");
  expect(checkOcrPage).not.toHaveBeenCalled();
  expect(checkPdfTranscriptText).toHaveBeenCalledTimes(40);
  expect(ocr.recognize).not.toHaveBeenCalled();
  expect(most).toBeLessThanOrEqual(10);
  expect(importText({ content: result.input.units[39].blocks })).toContain("page_40的文字");
});

it("reads a long scan without OCR as many pages at once as a book on DeepSeek, and the usual number on other models", async () => {
  let running = 0, most = 0;
  vi.mocked(runImportAgent).mockImplementation(async (...values: unknown[]) => {
    if (values[6] !== "transcribe") return "";
    most = Math.max(most, ++running);
    await new Promise(resolve => setTimeout(resolve, 20));
    running--;
    return "本讲介绍竖式谜题的解法：先看最高位和个位，再根据进位和数字的奇偶性逐步推出每个汉字代表的数字，最后把结果代回原式检验是否成立。".repeat(2);
  });
  const read = async (credentials: object, folder: string) => {
    await mkdir(path.join(cacheDirectory, folder));
    most = 0;
    const result = await preparePdfReferences({ input: { sourcePath: "book.pdf", sourceHash: "hash", page: importAppearance().page, units: Array.from({ length: 40 }, (_, index) => scan(index + 1)), warnings: [] },
      cacheDirectory: path.join(cacheDirectory, folder), credentials: { apiKey: "test-only", ...credentials } as never, signal: new AbortController().signal, progress: () => {} });
    expect(result!.failure).toBe("");
    return most;
  };
  expect(await read({ provider: "deepseek", model: "deepseek-flash", baseUrl: "https://api.deepseek.com/v1" }, "deepseek")).toBe(24);
  expect(await read({ model: "test", baseUrl: "https://example.invalid" }, "other")).toBe(10);
});

it("gives a page whose choices are drawings the usual checks, and the rest of the book its own", async () => {
  book.page.mockImplementation(async (id: string) => {
    const found = reading(id === "page_3" ? "A. B. C. D." : `${id}的文字`);
    return { readings: [id === "page_3" ? { ...found, layouts: [...found.layouts, { id: "i", type: "image", box: [100, 140, 200, 100] }] } : found], ink: { size: { width: 2, height: 2 }, shapes: [], type: 20 } };
  });
  await prepare(BOOK_PAGES + 1);
  expect(checkOcrPage).toHaveBeenCalledTimes(BOOK_PAGES);
  expect(checkPdfTranscriptText).toHaveBeenCalled();
});

it("goes on without OCR when the account turns the first reading away", async () => {
  const refused = new OcrError("DeepSeek API Key 无效，请检查后重新填写。", true);
  book.chaptered.mockRejectedValue(refused);
  book.page.mockRejectedValue(refused);
  vi.mocked((await import("./model")).runImportAgent).mockResolvedValue(JSON.stringify({ markdown: "由转换模型识别", figures: [], uncertainties: [], warnings: [] }));
  const result = (await prepare(BOOK_PAGES + 1))!;
  expect(result.failure).toBe("");
  expect(checkOcrPage).not.toHaveBeenCalled();
  expect(importText({ content: result.input.units[20].blocks })).toContain("由转换模型识别");
  expect(result.input.warnings.filter(warning => warning.startsWith("OCR 模型不可用"))).toHaveLength(1);
});

it("reads nothing for a short scan ahead of time, or for a book whose pages are all kept", async () => {
  ocr.recognize.mockImplementation(async () => reading("短卷的文字"));
  await prepare(BOOK_PAGES);
  expect(book.read).not.toHaveBeenCalled();
  await rm(cacheDirectory, { recursive: true, force: true });
  cacheDirectory = await mkdtemp(path.join(tmpdir(), "chalklee-book-route-"));
  await prepare(BOOK_PAGES + 1);
  expect(book.read).toHaveBeenCalledOnce();
  expect((await prepare(BOOK_PAGES + 1))!.cachedUnits).toBe(BOOK_PAGES + 1);
  expect(book.read).toHaveBeenCalledOnce();
});

describe("a scan of a few pages", () => {
  const print = "小河从山脚流过，河上有一坐旧桥。每天清晨，孩子们走过桥去学校，老人坐在桥头晒太阳。夏天下过大雨，河水涨得很高，大家就绕远路走；秋天水退了，桥边又热闹起来。";
  const right = print.replace("一坐旧桥", "一座旧桥"), textOf = (result: Awaited<ReturnType<typeof prepare>>) => importText({ content: result!.input.units[0].blocks });
  /** The check of a scan's text writes what is expected. */
  const expecting = () => vi.mocked(checkPdfTranscriptText).mockImplementation(async (_credentials, transcript) => ({ ...transcript, markdown: transcript.markdown.replace("一坐旧桥", "一座旧桥") }));
  beforeEach(() => { book.file.mockReset(); ocr.recognize.mockReset(); });
  afterEach(() => { vi.mocked(checkPdfTranscriptText).mockReset().mockImplementation(async (_credentials, transcript) => transcript); });

  it("is read as its image and as a file, and what both say is kept through the checks", async () => {
    expecting();
    ocr.recognize.mockImplementation(async () => reading(print));
    book.file.mockImplementation(async () => reading(print));
    expect(textOf(await prepare(1))).toBe(print);
    expect([ocr.recognize.mock.calls.length, book.file.mock.calls.length]).toEqual([1, 1]);
  });

  it("is left to the checks where the two readings differ, or there is only one", async () => {
    expecting();
    ocr.recognize.mockImplementation(async () => reading(print));
    for (const second of [async () => reading(right), async () => undefined, async () => { throw new Error("连接中断"); }]) {
      await rm(cacheDirectory, { recursive: true, force: true });
      await mkdir(cacheDirectory);
      book.file.mockReset().mockImplementation(second as never);
      expect(textOf(await prepare(1))).toBe(right);
    }
  });

  it("is read from the file when its image cannot be read, and there is then nothing to compare", async () => {
    expecting();
    ocr.recognize.mockRejectedValue(new Error("连接中断"));
    book.file.mockImplementation(async () => reading(print));
    const result = await prepare(1);
    expect(textOf(result)).toBe(right);
    expect(result!.input.warnings.join("")).not.toContain("OCR 识别未完成");
    expect(book.file).toHaveBeenCalledTimes(1);
  });

  it("is read as a file once more when there was nothing in it, and the model is not asked", async () => {
    expecting();
    ocr.recognize.mockRejectedValue(new OcrError("OCR 没有识别出这一页的内容。"));
    for (const first of [async () => undefined, async () => { throw new Error("连接中断"); }]) {
      await rm(cacheDirectory, { recursive: true, force: true });
      await mkdir(cacheDirectory);
      book.file.mockReset().mockImplementationOnce(first as never).mockImplementation(async () => reading(print));
      expect(textOf(await prepare(1))).toBe(right);
      expect(book.file).toHaveBeenCalledTimes(2);
    }
    expect(runImportAgent).not.toHaveBeenCalled();
  });

  it("is read from the file when its image is read only in part, which is nothing to compare with", async () => {
    expecting();
    unread.ink.mockReturnValueOnce(300);
    ocr.recognize.mockImplementation(async () => reading(print.slice(0, 60)));
    book.file.mockImplementation(async () => reading(print));
    expect(textOf(await prepare(1))).toBe(right);
    expect([ocr.recognize.mock.calls.length, book.file.mock.calls.length]).toEqual([1, 1]);
  });

  it("stops at once when the account is refused", async () => {
    ocr.recognize.mockRejectedValue(new OcrError("余额不足", true));
    book.file.mockImplementation(async () => reading(print));
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify({ markdown: "由转换模型识别", figures: [], uncertainties: [], warnings: [] }));
    const result = await prepare(1);
    expect(textOf(result)).toBe("由转换模型识别");
    expect(result!.input.warnings.join("")).toContain("OCR 模型不可用（余额不足）");
  });
});
