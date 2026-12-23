import { beforeEach, describe, expect, it, vi } from "vitest";

/** A white page whose pixels a test can look at after it is painted. */
const size = { width: 1000, height: 1400 };
let painted: Buffer | undefined;
/** What is printed on it, as [x, y, width, height] in pixels. */
let printed: number[][] = [];
const bitmap = () => {
  const pixels = Buffer.alloc(size.width * size.height * 4, 255);
  for (const [x, y, width, height] of printed) for (let row = y; row < y + height; row++) pixels.fill(Buffer.from([0, 0, 0, 255]), (row * size.width + x) * 4, (row * size.width + x + width) * 4);
  return pixels;
};
const picture: any = { getSize: () => size, toBitmap: () => bitmap(), toDataURL: () => "data:image/png;base64,cGFnZQ==" };
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => picture, createFromBitmap: (bitmap: Buffer) => { painted = bitmap; return picture; } } }));
vi.mock("./crop", async original => ({ ...await original<typeof import("./crop")>(),
  importCropRect: (_url: string, box: number[]) => ({ image: picture, size, rect: { x: box[0], y: box[1] * 1.4, width: box[2], height: box[3] * 1.4 } }) }));
const file = vi.hoisted(() => vi.fn());
vi.mock("./bookReadings", () => ({ readPageFile: file }));
const { DeepSeekPageRecognizer } = await import("./deepseekOcr");
const { OcrError } = await import("./ocrReference");
const { numberedPage, preparePage } = await import("./pageFigures");
const { placedOnPrint } = await import("./inlineDrawings");
import type { OcrReference, PageRecognizer } from "./ocrReference";

const unit = { id: "page_1", label: "第 1 页", page: 1, blocks: [], images: [{ id: "page_1", dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 420, heightPt: 588 }] };
const text = (words: string, box: number[]) => ({ id: words, type: "text", box, text: words });
const image = (box: number[]) => ({ id: "picture", type: "image", box });
const reading = (...layouts: object[]) => ({ unitId: "page_1", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]", layouts, tables: [], imageCandidates: [] }) as unknown as OcrReference;
const signal = new AbortController().signal;
const prepare = (recognizer: PageRecognizer) => preparePage(recognizer, unit, signal);

describe("a page prepared for the model that lays it out", () => {
  beforeEach(() => { file.mockReset(); painted = undefined; printed = []; });

  it("has its pictures cropped and numbered, where they are in its words", async () => {
    const found = (await prepare({ recognize: async () => reading(text("1. 数一数。", [100, 100, 300, 20]), image([100, 200, 200, 100]), text("2. 比一比。", [100, 400, 300, 20]), image([500, 500, 100, 100])) }))!;
    expect(found.text).toBe("1. 数一数。\n\n{fig_1}\n\n2. 比一比。\n\n{fig_2}");
    expect(found.figures).toEqual([expect.objectContaining({ id: "fig_1", box: [96, 196, 208, 108], erase: [], widthPt: 420 * .208 }), expect.objectContaining({ id: "fig_2", box: [496, 496, 108, 108] })]);
    expect(found.marked).toMatch(/^data:image/);
  });

  it("leaves no more room around a picture than half of the way to the words beside it", async () => {
    const found = (await prepare({ recognize: async () => reading(text("左边", [40, 230, 58, 20]), image([100, 200, 200, 100]), text("右边", [306, 230, 50, 20]), text("下面一行", [100, 301, 200, 20])) }))!;
    expect(found.figures[0].box).toEqual([99, 196, 204, 104.5]);
  });

  it("is read from a file where its image cannot be, and is not prepared where neither can", async () => {
    const recognizer = Object.assign(Object.create(DeepSeekPageRecognizer.prototype), { recognize: vi.fn().mockRejectedValue(new OcrError("识别结果不完整")) }) as PageRecognizer;
    file.mockResolvedValueOnce(reading(text("1. 数一数。", [100, 100, 300, 20])));
    expect(await prepare(recognizer)).toMatchObject({ text: "1. 数一数。", figures: [] });
    file.mockResolvedValueOnce(undefined);
    expect(await prepare(recognizer)).toBeUndefined();
    file.mockRejectedValueOnce(new Error("连接中断"));
    expect(await prepare(recognizer)).toBeUndefined();
    // Others have no such reading, and an account that is refused is for the caller.
    file.mockReset();
    expect(await prepare({ recognize: async () => { throw new OcrError("识别超时"); } })).toBeUndefined();
    await expect(prepare({ recognize: async () => { throw new OcrError("余额不足", true); } })).rejects.toThrow("余额不足");
    expect(file).not.toHaveBeenCalled();
    expect(await prepare({ recognize: async () => reading() })).toBeUndefined();
  });

  it("is read once more where the words were not put on their print, and the better of the two is used", async () => {
    // Six lines of words, each a row of characters, and a drawing.
    printed = [0, 1, 2, 3, 4, 5].flatMap(line => Array.from({ length: 10 }, (_, at) => [100 + at * 24, 140 + line * 140, 18, 20])).concat([[510, 710, 80, 120]]);
    const lines = (left: number, width: number, height: number) => [0, 1, 2, 3, 4, 5].map(line => text(`第${line}行的文字内容`, [left, 100 + line * 100 - (height - 14) / 2, width, height]));
    const guessed = reading(...lines(60, 440, 60)), placed = reading(...lines(98, 240, 16), image([500, 500, 100, 100]));
    const recognizer = (first: OcrReference) => Object.assign(Object.create(DeepSeekPageRecognizer.prototype), { recognize: vi.fn().mockResolvedValue(first) }) as PageRecognizer;
    file.mockResolvedValue(placed);
    expect((await prepare(recognizer(guessed)))!.figures).toHaveLength(1);
    expect(file).toHaveBeenCalledTimes(1);
    expect((await prepare(recognizer(placed)))!.figures).toHaveLength(1);
    expect(file).toHaveBeenCalledTimes(1);
    file.mockResolvedValue(undefined);
    expect((await prepare(recognizer(guessed)))!.text).toContain("第0行");
    expect(placedOnPrint([], [], size)).toBe(1);
  });

  it("frames each picture in red, with its number over the frame, or in it at the top of the page", () => {
    numberedPage(unit.images[0].dataUrl, [[100, 200, 200, 100], [500, 0, 100, 50]]);
    const at = (x: number, y: number) => [...painted!.subarray((y * size.width + x) * 4, (y * size.width + x) * 4 + 3)];
    const red = [40, 0, 220], white = [255, 255, 255];
    for (const [x, y] of [[100, 350], [299, 350], [200, 280], [200, 419], [100, 270], [501, 1]]) expect(at(x, y)).toEqual(red);
    // What is in the frame stays as it was, as does the rest of the page.
    for (const [x, y] of [[200, 350], [50, 350], [550, 40]]) expect(at(x, y)).toEqual(white);
    // "1" in white on its red tag.
    const tag = Array.from({ length: 14 }, (_, y) => Array.from({ length: 10 }, (_item, x) => at(100 + x, 266 + y)).some(color => color.every(value => value === 255)));
    expect(tag.some(Boolean)).toBe(true);
  });
});
