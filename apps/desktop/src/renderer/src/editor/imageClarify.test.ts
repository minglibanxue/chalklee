import { describe, expect, it } from "vitest";
import { clarifyPixels, clarifyScale, crc32, isClarified, markClarified } from "./imageClarify";

const W = 120, H = 80;
/** A scanned page: gray paper with noise; `paint` gives the color of what is printed where. */
function scan(paint: (x: number, y: number) => [number, number, number] | null, paper = 205, noise = 12) {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = (y * W + x) * 4, ink = paint(x, y), shade = (random() - 0.5) * noise;
    const [r, g, b] = ink ?? [paper, paper, paper];
    data.set([r + shade, g + shade, b + shade, 255], p);
  }
  return { data, width: W, height: H };
}
const at = (pixels: { data: Uint8ClampedArray }, x: number, y: number) => Array.from(pixels.data.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
const line = (x: number, y: number) => y >= 38 && y < 42 && x >= 10 && x < 110;

describe("clarifying a picture", () => {
  it("whitens the paper and darkens the strokes, without making them thicker", () => {
    const pixels = scan((x, y) => line(x, y) ? [70, 70, 70] : null);
    expect(clarifyPixels(pixels)).toBe("paper");
    expect(at(pixels, 60, 10)).toEqual([255, 255, 255]);
    expect(Math.max(...at(pixels, 60, 40))).toBeLessThan(40);
    let dark = 0;
    for (let i = 0; i < W * H; i++) if (pixels.data[i * 4] < 128) dark++;
    expect(dark).toBe(4 * 100);
  });

  it("does not turn a gray fill black when it is the darkest part, or when thin lines are few", () => {
    const pixels = scan((x, y) => x < 70 ? [120, 120, 120] : x === 100 && y < 20 ? [20, 20, 20] : null);
    clarifyPixels(pixels);
    expect(at(pixels, 30, 40)[0]).toBeGreaterThan(110);
    expect(at(pixels, 100, 10)[0]).toBeLessThan(30);
  });

  it("keeps a large gray fill gray and even, and colors their hue", () => {
    const pixels = scan((x, y) => x < 70 ? [140, 140, 140] : line(x, y) ? [200, 40, 90] : null);
    expect(clarifyPixels(pixels)).toBe("paper");
    const fill = [10, 30, 50, 65].flatMap(x => [5, 40, 75].map(y => at(pixels, x, y)[0]));
    expect(Math.min(...fill)).toBeGreaterThan(140);
    expect(Math.max(...fill)).toBeLessThan(210);
    const [r, g, b] = at(pixels, 90, 40);
    expect(r).toBeGreaterThan(g + 80);
    expect(b).toBeGreaterThan(g);
  });

  it("only spreads the tones of a photo", () => {
    const pixels = scan((x, y) => [60 + (x * 1.2) % 120, 70 + (y * 2) % 110, 90 + ((x + y) % 90)]);
    const before = at(pixels, 60, 40);
    expect(clarifyPixels(pixels)).toBe("photo");
    const after = at(pixels, 60, 40);
    expect(after).not.toEqual([255, 255, 255]);
    expect(Math.sign(after[0] - after[1])).toBe(Math.sign(before[0] - before[1]));
    expect(Math.sign(after[2] - after[1])).toBe(Math.sign(before[2] - before[1]));
  });

  it("shows what is see-through against white paper", () => {
    const pixels = scan((x, y) => line(x, y) ? [0, 0, 0] : null, 255, 0);
    for (let p = 0; p < pixels.data.length; p += 4) if (pixels.data[p] === 255) pixels.data.set([0, 0, 0, 0], p);
    clarifyPixels(pixels);
    expect(Array.from(pixels.data.slice(0, 4))).toEqual([255, 255, 255, 255]);
  });
});

describe("how large a clarified picture is made", () => {
  it("is enough for 300 dpi where it is printed, at most three times as large and 3000 px long", () => {
    expect(clarifyScale(200, 100, 144)).toBeCloseTo(3);
    expect(clarifyScale(400, 100, 144)).toBeCloseTo(1.5);
    expect(clarifyScale(2000, 100, 144)).toBe(1);
    expect(clarifyScale(100, 100, 400)).toBe(3);
    expect(clarifyScale(1500, 1500, 1000)).toBe(2);
  });
});

describe("the note that a picture was clarified", () => {
  it("goes in a valid chunk after the header, so the PNG still opens and is not clarified again", () => {
    expect(crc32(new TextEncoder().encode("IEND"))).toBe(0xae426082);
    const png = new Uint8Array(45);
    png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    expect(isClarified(png)).toBe(false);
    const marked = markClarified(png), view = new DataView(marked.buffer);
    expect(isClarified(marked)).toBe(true);
    expect(Array.from(marked.subarray(0, 33))).toEqual(Array.from(png.subarray(0, 33)));
    expect(new TextDecoder().decode(marked.subarray(37, 41))).toBe("tEXt");
    const length = view.getUint32(33);
    expect(view.getUint32(41 + length)).toBe(crc32(marked.subarray(37, 41 + length)));
    expect(Array.from(marked.subarray(45 + length))).toEqual(Array.from(png.subarray(33)));
  });
});
