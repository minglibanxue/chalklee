import { describe, expect, it, vi } from "vitest";
import { withoutRunningLines } from "./pictureCrops";

vi.mock("electron", () => ({ nativeImage: {} }));

const size = { width: 400, height: 300 };
/** A white page with black rectangles on it. */
const page = (...rects: [number, number, number, number][]) => {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  for (const [x, y, width, height] of rects) for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) pixels.fill(0, (row * size.width + column) * 4, (row * size.width + column) * 4 + 3);
  return pixels;
};
const figure: [number, number, number, number] = [40, 50, 100, 100], crop = { x: 30, y: 40, width: 120, height: 150 };

const spans = (rect: { x: number; y: number; width: number; height: number }) => [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height];
/** A line of words: letters 10 px wide and high, 4 px apart. */
const line = (x: number, y: number, letters: number) => Array.from({ length: letters }, (_, index): [number, number, number, number] => [x + index * 14, y, 10, 10]);

describe("a figure's crop that took in lines of words", () => {
  it("leaves out the options below it, which go on beside the crop, and what is under them", () => {
    const [left, top, right, bottom] = spans(withoutRunningLines(page(figure, ...line(45, 160, 3), ...line(220, 160, 3), ...line(45, 178, 3)), size, crop));
    expect([left <= 40, top <= 50, right >= 140, bottom >= 150 && bottom <= 160]).toEqual([true, true, true, true]);
  });
  it("leaves out the end of the question's words above it, which is not centred over it", () => {
    const [, top, , bottom] = spans(withoutRunningLines(page([40, 70, 60, 100], ...line(34, 44, 8)), size, crop));
    expect([top >= 54 && top <= 70, bottom >= 170]).toEqual([true, true]);
  });
  it("leaves out a table right under it that goes on beside the crop", () => {
    const [, , , bottom] = spans(withoutRunningLines(page(figure, [35, 154, 300, 2], [35, 170, 300, 2], [80, 154, 2, 18]), size, crop));
    expect(bottom >= 150 && bottom <= 154).toBe(true);
  });
  it("leaves out a table hardly wider than the crop", () => {
    const [, , , bottom] = spans(withoutRunningLines(page(figure, [24, 156, 132, 2], [24, 174, 132, 2], [80, 156, 2, 18]), size, crop));
    expect(bottom >= 150 && bottom <= 156).toBe(true);
  });
  it("keeps a title centred over it, its letters, and a caption of its own", () => {
    expect(withoutRunningLines(page([40, 70, 100, 100], ...line(50, 50, 6)), size, crop)).toEqual(crop);
    expect(withoutRunningLines(page(figure, [40, 156, 8, 10], [80, 156, 8, 10], [132, 156, 8, 10]), size, crop)).toEqual(crop);
    expect(withoutRunningLines(page(figure, ...line(76, 165, 2)), size, crop)).toEqual(crop);
  });
  it("keeps captions side by side, and a figure that stands beside the words", () => {
    expect(withoutRunningLines(page(figure, ...line(76, 165, 2), [220, 50, 100, 100], ...line(256, 165, 2)), size, crop)).toEqual(crop);
    expect(withoutRunningLines(page(figure, ...line(76, 165, 2), [200, 45, 150, 140]), size, crop)).toEqual(crop);
  });
});
