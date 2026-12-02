import { describe, expect, it } from "vitest";
import type { OcrLayout } from "./ocrReference";
import { sparseTypeHeight, typeHeight, type InkShape } from "./pageInk";

const size = { width: 1000, height: 1000 };
/** Lines of words 27 pixels tall, as type of 16 is boxed. */
const lines = (count: number, height = 27, text = "【1题答案】"): OcrLayout[] => Array.from({ length: count }, (_, at) => ({ id: `line_${at}`, type: "text", box: [100, 50 + at * 60, 600, height], text }));
/** So many shapes of a size in each line. */
const shapes = (count: number, width: number, height: number, each = 3): InkShape[] => Array.from({ length: count }, (_, at) => ({ x: 110 + at % each * 40, y: 55 + Math.floor(at / each) * 60, width, height, ink: 60 }));

describe("the height of type on a page with little on it", () => {
  it("is that of its characters where there are enough, as on any page", () => {
    expect(sparseTypeHeight(shapes(24, 15, 17), lines(8), size)).toBe(17);
    // Lines can be boxed closely, so a little taller than they say is as it should be.
    expect(sparseTypeHeight(shapes(24, 15, 17), lines(8, 24), size)).toBe(17);
  });

  it("goes by the boxes of its lines where it has few characters, or mostly brackets taller than any", () => {
    expect(typeHeight(shapes(12, 15, 17), lines(8), size)).toBeUndefined();
    expect(sparseTypeHeight(shapes(12, 15, 17), lines(8), size)).toBe(16);
    expect(typeHeight(shapes(24, 9, 22), lines(8), size)).toBe(22);
    expect(sparseTypeHeight(shapes(24, 9, 22), lines(8), size)).toBe(16);
  });

  it("goes by the few characters there are where there are no lines to go by, and is unknown without either", () => {
    const paragraph = lines(1, 170, "第一行\n第二行\n第三行");
    expect(sparseTypeHeight(shapes(9, 15, 17, 9), paragraph, size)).toBe(17);
    expect(sparseTypeHeight(shapes(3, 15, 17), paragraph, size)).toBeUndefined();
    // Two lines in a box, a fraction, and a title are no lines of type.
    for (const other of [lines(8, 60), lines(8, 27, "$\\frac{1}{2}$"), lines(8).map(line => ({ ...line, type: "paragraph_title" }))]) expect(sparseTypeHeight([], other, size)).toBeUndefined();
  });
});
