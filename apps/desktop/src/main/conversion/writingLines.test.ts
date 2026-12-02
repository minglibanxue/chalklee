import { describe, expect, it } from "vitest";
import type { OcrLayout } from "./ocrReference";
import { readWritingLines } from "./writingLines";

const size = { width: 1000, height: 1000 }, type = 14;
const picture: OcrLayout = { id: "lines", type: "image", box: [50, 500, 880, 130] };
/** A page with lines `dark` in it: from a column to another, at a row, `slope` rows down at its end. */
function page(...lines: { from?: number; to?: number; at: number; slope?: number; thick?: number; dark?: number }[]) {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  for (const { from = 55, to = 925, at, slope = 0, thick = 1, dark = 170 } of lines) for (let x = from; x < to; x++) for (let y = 0; y < thick; y++) {
    const place = ((Math.round(at + slope * (x - from) / (to - from)) + y) * size.width + x) * 4;
    pixels[place] = pixels[place + 1] = pixels[place + 2] = dark;
  }
  return pixels;
}
const rules = [510, 535, 560, 585].map(at => ({ at }));
const read = (pixels: Uint8Array, layout = picture) => readWritingLines([layout], pixels, size, type)[0];

describe("lines to write on", () => {
  it("are read from a picture of nothing else, pale and a little turned, the last one shorter", () => {
    const four = { ...picture, type: "text", text: Array(4).fill("_".repeat(40)).join("\n") };
    expect(read(page(...rules))).toEqual(four);
    expect(read(page(...rules.map(line => ({ ...line, slope: 6, dark: 120, thick: 2 })), { at: 612, slope: 3, to: 480 })).text!.split("\n")).toHaveLength(5);
  });

  it("are no drawing, table, grid, single rule, text or uneven lines, and nothing but a picture is looked at", () => {
    const same = (pixels: Uint8Array, layout = picture) => expect(read(pixels, layout)).toBe(layout);
    same(page());
    same(page({ at: 560 }));
    same(page(...rules, ...Array.from({ length: 40 }, (_, at) => ({ from: 200, to: 220, at: 560 + at }))));
    // The upright lines of a table or of squares to write in.
    same(page(...rules, ...Array.from({ length: 9 }, (_, column) => Array.from({ length: 76 }, (_, at) => ({ from: 60 + column * 100, to: 62 + column * 100, at: 510 + at }))).flat()));
    same(page(...[510, 535, 610].map(at => ({ at }))));
    same(page(...rules.map(line => ({ ...line, thick: 9 }))));
    same(page({ at: 510 }, { at: 535, to: 400 }, { at: 560 }, { at: 585 }));
    same(page(...rules), { ...picture, type: "text", text: "文字" });
    expect(readWritingLines([picture], new Uint8Array(0), size, type)).toEqual([picture]);
  });
});
