import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OcrReference } from "./ocrReference";

const uncovered = vi.hoisted(() => ({ of: new Map<string, number>() }));
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => ({ toBitmap: () => Buffer.alloc(16, 255), getSize: () => ({ width: 2, height: 2 }) }) } }));
vi.mock("./crop", () => ({ uncoveredPageInk: (_page: string, boxes: number[][]) => uncovered.of.get(String(boxes[0]?.[0])) ?? 0 }));
vi.mock("./ocrPageCheck", () => ({ readOcrPageInk: (url: string) => ({ pixels: Buffer.alloc(0), size: { width: 2, height: 2 }, shapes: [], type: Number(url.split("#")[1]) }) }));
const { readBook } = await import("./bookReadings");
const { OcrError } = await import("./ocrReference");

/** A reading known by the left edge of its only block. */
const reading = (mark: number) => ({ layouts: [{ id: "block", type: "text", box: [mark, 0, 10, 10], text: "文字" }] }) as unknown as OcrReference;
const markOf = (found: OcrReference) => found.layouts[0].box[0];
const pages = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `page_${index + 1}`, dataUrl: `data:image/png;base64,${index + 1}#${20 + index}`, widthPt: 1, heightPt: 1 }));
const read = (recognizer: object, count: number) => readBook(recognizer as never, pages(count), 80, new AbortController().signal);

describe("reading a book twice", () => {
  beforeEach(() => uncovered.of.clear());

  it("gives each page its own image's reading first and its place in the right file second", async () => {
    const files: number[] = [];
    const book = read({
      recognize: async (png: string) => reading(Number(png.split("#")[0])),
      // The shorter last file is ready first: a page is known by its file's name, not by when that was read.
      recognizePages: async (_pdf: Buffer, sizes: object[], name: string) => { const first = Number(name.match(/\d+/)![0]); files.push(sizes.length); return sizes.map((_, index) => reading(1000 + first + index)); }
    }, 45);
    expect((await book.page("page_1")).readings.map(markOf)).toEqual([1, 1001]);
    expect((await book.page("page_21")).readings.map(markOf)).toEqual([21, 1021]);
    expect((await book.page("page_43")).readings.map(markOf)).toEqual([43, 1043]);
    expect(files.sort((a, b) => b - a)).toEqual([20, 20, 5]);
    expect((await book.page("page_1")).ink).not.toHaveProperty("pixels");
  });

  it("keeps the reading there is when the other fails, and none when both do", async () => {
    const book = read({
      recognize: async (png: string) => { if (["2", "3"].includes(png.split("#")[0])) throw new OcrError("识别失败"); return reading(1); },
      recognizePages: async () => [undefined, reading(1002), undefined]
    }, 3);
    expect((await book.page("page_1")).readings.map(markOf)).toEqual([1]);
    expect((await book.page("page_2")).readings.map(markOf)).toEqual([1002]);
    expect(await book.page("page_3")).toEqual({ readings: [] });
  });

  it("reads a page that neither way could read whole once more in a file of its own, twice at most", async () => {
    const asked: string[] = [];
    const book = (answers: (OcrReference | undefined)[]) => read({
      recognize: async (png: string) => { if (png.split("#")[0] === "2") throw new OcrError("识别结果不完整"); return reading(1); },
      recognizePages: async (_pdf: Buffer, sizes: object[], name: string) => {
        if (name.startsWith("page-")) { asked.push(name); return [answers.shift()]; }
        return sizes.map((_, index) => index === 1 ? undefined : reading(1001 + index));
      }
    }, 3);
    expect((await book([undefined, reading(2002)]).page("page_2")).readings.map(markOf)).toEqual([2002]);
    expect(asked).toEqual(["page-2.pdf", "page-2.pdf"]);
    asked.length = 0;
    expect(await book([undefined, undefined]).page("page_2")).toEqual({ readings: [] });
    expect(asked).toHaveLength(2);
    asked.length = 0;
    // One that stopped partway gives way to a whole one.
    uncovered.of.set("1", 500);
    const stopped = read({ recognize: async () => reading(1), recognizePages: async (_pdf: Buffer, sizes: object[], name: string) => name.startsWith("page-") ? [reading(2001)] : sizes.map(() => undefined) }, 1);
    expect((await stopped.page("page_1")).readings.map(markOf)).toEqual([2001, 1]);
  });

  it("puts the fuller reading first where the image's stopped partway down the page", async () => {
    uncovered.of.set("1", 500);
    const book = (alone: OcrReference | undefined) => read({ recognize: async () => reading(1), recognizePages: async (_pdf: Buffer, _sizes: object[], name: string) => [name.startsWith("page-") ? alone : reading(1001)] }, 1);
    expect((await book(undefined).page("page_1")).readings.map(markOf)).toEqual([1001, 1]);
    // A whole one in a file of its own is a better second.
    expect((await book(reading(2001)).page("page_1")).readings.map(markOf)).toEqual([1001, 2001]);
  });

  it("reads a page once more, once only, where a single way read it whole, so that its reading has another to be checked by", async () => {
    const asked: string[] = [];
    const book = (image: OcrReference | undefined, file: OcrReference | undefined, alone: OcrReference | undefined) => read({
      recognize: async () => { if (!image) throw new OcrError("识别失败"); return image; },
      recognizePages: async (_pdf: Buffer, _sizes: object[], name: string) => { if (name.startsWith("page-")) { asked.push(name); return [alone]; } return [file]; }
    }, 1);
    const marks = async (...readings: Parameters<typeof book>) => { asked.length = 0; return { marks: (await book(...readings).page("page_1")).readings.map(markOf), asked: asked.length }; };
    expect(await marks(reading(1), undefined, reading(2001))).toEqual({ marks: [1, 2001], asked: 1 });
    expect(await marks(undefined, reading(1001), reading(2001))).toEqual({ marks: [1001, 2001], asked: 1 });
    expect(await marks(reading(1), undefined, undefined)).toEqual({ marks: [1], asked: 1 });
    expect(await marks(reading(1), reading(1001), reading(2001))).toEqual({ marks: [1, 1001], asked: 0 });
    // One that stopped partway still has something to say where there is no other.
    uncovered.of.set("1001", 500);
    expect(await marks(reading(1), reading(1001), undefined)).toEqual({ marks: [1, 1001], asked: 1 });
  });

  it("stops asking once the account turns it away, and says so to every page", async () => {
    let asked = 0;
    const refuse = async () => { asked++; throw new OcrError("DeepSeek API Key 无效，请检查后重新填写。", true); };
    const book = read({ recognize: refuse, recognizePages: refuse }, 60);
    await expect(book.page("page_60")).rejects.toThrow("API Key 无效");
    await expect(book.page("page_1")).rejects.toThrow("API Key 无效");
    expect(asked).toBeLessThanOrEqual(14);
  });

  it("never reads more than 14 at once", async () => {
    let running = 0, most = 0;
    const work = async <T>(value: T) => { most = Math.max(most, ++running); await new Promise(resolve => setTimeout(resolve, 1)); running--; return value; };
    const book = read({ recognize: () => work(reading(1)), recognizePages: (_pdf: Buffer, sizes: object[]) => work(sizes.map(() => reading(2))) }, 70);
    // Parts of pages are asked for while the pages are still being read.
    await Promise.all([...pages(70).map(page => book.page(page.id)), ...Array.from({ length: 60 }, async (_, index) => {
      await new Promise(resolve => setTimeout(resolve, index % 12));
      return book.part("data:image/png;base64,1");
    })]);
    expect(most).toBe(14);
  });

  it("settles whether it is a book from whichever reading of a page there is", async () => {
    const lesson = (number: string) => ({ layouts: [{ id: "block", type: "text", box: [0, 0, 10, 10], text: `第${number}讲 认识数\n练习题\n1. 一加一等于几？` }] }) as unknown as OcrReference;
    const lessons = ["一", "二", "三"];
    const book = (missing: number) => read({
      recognize: async (png: string) => { const page = Number(png.split("#")[0]); return lessons[page - 1] ? lesson(lessons[page - 1]) : reading(page); },
      recognizePages: async (_pdf: Buffer, sizes: object[], name: string) => sizes.map((_, index) => {
        const page = Number(name.match(/\d+/)![0]) + index;
        return page === missing || !lessons[page - 1] ? undefined : lesson(lessons[page - 1]);
      })
    }, 25);
    expect(await book(0).chaptered()).toBe(true);
    expect(await book(2).chaptered()).toBe(true);
    expect(await read({ recognize: async () => reading(1), recognizePages: async (_pdf: Buffer, sizes: object[]) => sizes.map(() => reading(2)) }, 25).chaptered()).toBe(false);
  });

  it("does not wait for the rest of a book once its first chapters are read", async () => {
    const lesson = (number: string) => ({ layouts: [{ id: "block", type: "text", box: [0, 0, 10, 10], text: `第${number}讲 认识数\n练习题\n1. 一加一等于几？` }] }) as unknown as OcrReference;
    const book = read({
      recognize: (png: string) => { const page = Number(png.split("#")[0]); return page <= 20 ? Promise.resolve(lesson(["一", "二", "三"][page - 1] ?? "三")) : new Promise(() => {}); },
      recognizePages: () => new Promise(() => {})
    }, 45);
    expect(await book.chaptered()).toBe(true);
  });

  it("says so when the account turns the readings away", async () => {
    const refuse = async () => { throw new OcrError("DeepSeek 账户余额不足。", true); };
    await expect(read({ recognize: refuse, recognizePages: refuse }, 25).chaptered()).rejects.toThrow("余额不足");
  });

  it("takes the height of type from the pages around a page", async () => {
    const book = read({ recognize: async () => reading(1), recognizePages: async (_pdf: Buffer, sizes: object[]) => sizes.map(() => undefined) }, 20);
    expect(await book.usualType("page_1")).toBe(21);
    expect(await book.usualType("page_10")).toBe(27);
  });
});
