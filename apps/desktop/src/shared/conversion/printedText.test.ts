import { describe, expect, it } from "vitest";
import { figureTextScale, printedBodySize, printedDocumentBodySize, scannedBodySize, textLayerBodySize } from "./printedText";

const item = (str: string, size: number, scale = 1) => ({ str, transform: [size * scale, 0, 0, size * scale, 0, 0] });

/** A white page with lines of type drawn on it: each line a run of glyphs `size` pixels apart. */
function page(width: number, height: number, lines: { top: number; tall: number; kind: "han" | "latin" }[]) {
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  const ink = (x: number, y: number) => { const at = (y * width + x) * 4; pixels[at] = pixels[at + 1] = pixels[at + 2] = 0; };
  for (const { top, tall, kind } of lines) {
    for (let left = 20; left + tall < width - 20; left += Math.round(tall * 1.1)) {
      if (kind === "han") {
        // Strokes spread over the whole height, as Chinese characters have.
        for (let y = top; y < top + tall; y += 3) for (let x = left; x < left + tall; x++) ink(x, y);
        for (let y = top; y < top + tall; y++) ink(left + (tall >> 1), y);
      } else {
        // An x-height band in the middle, with an ascender and a descender.
        const ascent = Math.round(tall * .3), descent = Math.round(tall * .25);
        for (let y = top + ascent; y < top + tall - descent; y += 2) for (let x = left; x < left + tall; x++) ink(x, y);
        for (let y = top; y < top + tall - descent; y++) ink(left + 1, y);
        for (let y = top + ascent; y < top + tall; y++) ink(left + tall - 2, y);
      }
    }
  }
  return pixels;
}

describe("the size body text is printed at", () => {
  it("reads it from a text layer, by the size most letters are set in", () => {
    const items = [item("一、选择题", 16), ...Array.from({ length: 12 }, () => item("下列各数中最大的是哪一个", 10.5)), item("第 1 页", 9), { type: "beginMarkedContent" }];
    expect(textLayerBodySize(items)).toBe(10.5);
    // Type set at one point and scaled by the text matrix is as large as the matrix makes it.
    expect(textLayerBodySize(Array.from({ length: 12 }, () => item("下列各数中最大的是哪一个", 1, 20)))).toBe(20);
    // A page with a few words tells nothing.
    expect(textLayerBodySize([item("第 1 页", 9)])).toBeUndefined();
  });

  it("estimates it from a scanned page, Chinese and Latin lines each by their own ink height", () => {
    const lines = (kind: "han" | "latin", tall: number) => Array.from({ length: 14 }, (_, index) => ({ top: 40 + index * tall * 2, tall, kind }));
    expect(scannedBodySize(page(1200, 1700, lines("han", 40)), 1200, 1700)).toBeCloseTo(40 / .89, 0);
    expect(scannedBodySize(page(1200, 1700, lines("latin", 40)), 1200, 1700)).toBeCloseTo(40 / .72, 0);
    // A blank page, or one filled by a picture, has no lines to measure.
    expect(scannedBodySize(page(1200, 1700, []), 1200, 1700)).toBeUndefined();
    const picture = page(1200, 1700, []);
    for (let at = 0; at < picture.length; at += 4) picture[at] = picture[at + 1] = picture[at + 2] = 40;
    expect(scannedBodySize(picture, 1200, 1700)).toBeUndefined();
  });

  it("takes the middle of its pages' sizes for the whole original", () => {
    expect(printedBodySize([10.5, 10.5, 24, 8, 10.6])).toBe(10.5);
    expect(printedBodySize([10, 12])).toBe(11);
    expect(printedBodySize([])).toBeUndefined();
  });
});

describe("figures drawn with the text", () => {
  it("are drawn larger or smaller by as much as the type, within bounds", () => {
    expect(figureTextScale(11, 20)).toBeCloseTo(.55);
    expect(figureTextScale(11, 9.5)).toBeCloseTo(11 / 9.5);
    // A tenth or less is no change; a scale is held between half and a third larger.
    expect(figureTextScale(11, 10.5)).toBe(1);
    expect(figureTextScale(11, 12)).toBe(1);
    expect(figureTextScale(11, 40)).toBe(.5);
    expect(figureTextScale(11, 6)).toBeCloseTo(4 / 3);
    expect(figureTextScale(11, undefined)).toBe(1);
  });

  it("keep a workbook's large type in a document of its own size", () => {
    expect(printedDocumentBodySize(20, 11)).toBe(16);
    expect(printedDocumentBodySize(14.2, 11)).toBe(14);
    expect(printedDocumentBodySize(11.8, 11)).toBeUndefined();
    expect(printedDocumentBodySize(undefined, 11)).toBeUndefined();
  });
});
