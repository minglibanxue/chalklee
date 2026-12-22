import { describe, expect, it } from "vitest";
import { figureAlignment, figureDifference, type FigurePixels } from "./figureDifference";

/** A picture with filled boxes, each given as left, top, width and height. */
function picture(width: number, height: number, boxes: readonly (readonly number[])[], paper = 255, ink = 0): FigurePixels {
  const data = new Uint8ClampedArray(4 * width * height).fill(paper);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  for (const [left, top, w, h] of boxes) for (let y = top; y < top + h; y++) for (let x = left; x < left + w; x++) data.fill(ink, 4 * (y * width + x), 4 * (y * width + x) + 3);
  return { width, height, data };
}
const FRAME = [[10, 10, 180, 2], [10, 88, 180, 2], [10, 10, 2, 80], [188, 10, 2, 80]];
const at = (result: FigurePixels | null, x: number, y: number) => {
  const [r, g, b] = result!.data.slice(4 * (y * result!.width + x));
  return r === 255 && g === 255 && b === 255 ? "paper" : r > 0xc0 && g < 0x80 ? "original" : b === 255 ? "drawing" : "both";
};

describe("lining up an original with its drawing", () => {
  it("says how to move and stretch the original, in shares of the frame", () => {
    const original = picture(200, 100, FRAME), drawing = picture(400, 200, [[40, 30, 320, 4], [40, 166, 320, 4], [40, 30, 4, 140], [356, 30, 4, 140]]);
    const { x, y, scaleX, scaleY } = figureAlignment(original, drawing)!;
    // The left, right, top and bottom of what is drawn come to lie on each other.
    expect([0.05, 0.95].map(at => x + at * scaleX)).toEqual([expect.closeTo(0.1, 5), expect.closeTo(0.9, 5)]);
    expect([0.1, 0.9].map(at => y + at * scaleY)).toEqual([expect.closeTo(0.15, 5), expect.closeTo(0.85, 5)]);
  });

  it("leaves them as they are when their lines lie on each other already, whatever reaches furthest", () => {
    const lines = [[30, 20, 140, 2], [30, 78, 140, 2], [30, 20, 2, 60], [168, 20, 2, 60]];
    // Letters of another size at both ends would move and stretch all lines.
    expect(figureAlignment(picture(200, 100, [...lines, [10, 45, 12, 10]]), picture(200, 100, [...lines, [18, 48, 6, 5]]))).toBeNull();
    expect(figureAlignment(picture(200, 100, lines), picture(200, 100, lines))).toBeNull();
  });

  it("lays what is in both on each other when something at the edge is missing from one of them", () => {
    // Without the line on the left, all else is larger in the same frame, and further to the left.
    const shapes = [[80, 20, 2, 60], [80, 20, 100, 2], [178, 20, 2, 60], [80, 78, 100, 2], [120, 40, 30, 2]], scale = 1.4;
    const original = picture(200, 100, [[10, 48, 60, 2], ...shapes]), drawing = picture(200, 100, shapes.map(([left, top, w, h]) => [(left - 60) * scale, (top - 14) * scale, w * scale, h * scale].map(Math.round)));
    const found = figureAlignment(original, drawing)!;
    expect(Math.abs(found.scaleX - scale)).toBeLessThan(0.03);
    expect(Math.abs(found.x + found.scaleX * 0.4 - (80 - 60) * scale / 200)).toBeLessThan(0.015);
    expect(Math.abs(found.y + found.scaleY * 0.2 - (20 - 14) * scale / 100)).toBeLessThan(0.02);
  });

  it("leaves them as they are when one reaches much further or is empty", () => {
    const part = picture(200, 100, [[10, 10, 90, 2], [10, 88, 90, 2]]);
    expect([figureAlignment(picture(200, 100, FRAME), part), figureAlignment(part, picture(200, 100, FRAME)), figureAlignment(part, picture(200, 100, []))]).toEqual([null, null, null]);
  });
});

describe("laying a drawing over its original", () => {
  it("shows what only one of them has, and what both have in gray", () => {
    const result = figureDifference(picture(200, 100, [...FRAME, [50, 40, 30, 3]]), picture(200, 100, [...FRAME, [120, 60, 30, 3]]));
    expect([at(result, 100, 11), at(result, 65, 41), at(result, 135, 61), at(result, 100, 50)]).toEqual(["both", "original", "drawing", "paper"]);
    expect([result!.width, result!.height]).toEqual([200, 100]);
  });

  it("lines up drawings of another size, with another margin and stretched", () => {
    // The same picture, three times as wide and twice as high, with no margin.
    const large = [[0, 0, 540, 4], [0, 156, 540, 4], [0, 0, 6, 160], [534, 0, 6, 160], [120, 60, 90, 6]];
    const result = figureDifference(picture(200, 100, [...FRAME, [50, 40, 30, 3]]), picture(540, 160, large));
    expect(new Set(Array.from({ length: 200 * 100 }, (_, i) => at(result, i % 200, Math.floor(i / 200))))).toEqual(new Set(["paper", "both"]));
  });

  it("takes a little off its place as the same, tells ink from gray paper, and is not moved by a speck", () => {
    const moved = figureDifference(picture(200, 100, [...FRAME, [50, 40, 30, 3]]), picture(200, 100, [...FRAME, [51, 42, 30, 3]]));
    expect(at(moved, 65, 41)).toBe("both");
    const gray = figureDifference(picture(200, 100, [...FRAME, [50, 40, 30, 3]], 170, 60), picture(200, 100, FRAME));
    expect([at(gray, 100, 50), at(gray, 65, 41)]).toEqual(["paper", "original"]);
    const speck = figureDifference(picture(200, 100, [...FRAME, [0, 0, 1, 1]]), picture(200, 100, FRAME));
    expect([at(speck, 100, 11), at(speck, 189, 50)]).toEqual(["both", "both"]);
  });

  it("has nothing to show when one of them is empty", () => {
    expect(figureDifference(picture(20, 20, []), picture(20, 20, [[5, 5, 5, 5]]))).toBeNull();
    expect(figureDifference(picture(20, 20, [[5, 5, 5, 5]]), picture(20, 20, []))).toBeNull();
  });
});
