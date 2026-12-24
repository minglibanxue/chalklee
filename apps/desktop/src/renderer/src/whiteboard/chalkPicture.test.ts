import { describe, expect, it } from "vitest";
import { isLineDrawing, toChalk } from "./chalkPicture";

type Rgb = [number, number, number];
/** Pixels of these colors, each the given number of times. */
const pixels = (...parts: [Rgb, number][]) => new Uint8ClampedArray(parts.flatMap(([color, count]) => Array.from({ length: count }, () => [...color, 255]).flat()));

describe("pictures in chalk", () => {
  it("tells line drawings, gray scans of them included, from photographs and illustrations", () => {
    expect(isLineDrawing(pixels([[255, 255, 255], 90], [[0, 0, 0], 10]))).toBe(true);
    expect(isLineDrawing(pixels([[222, 220, 214], 90], [[60, 60, 60], 10]))).toBe(true);
    expect(isLineDrawing(pixels([[255, 255, 255], 30], [[120, 120, 120], 50], [[10, 10, 10], 20]))).toBe(false);
    expect(isLineDrawing(pixels([[90, 90, 90], 90], [[0, 0, 0], 10]))).toBe(false);
    expect(isLineDrawing(pixels([[255, 247, 214], 80], [[180, 40, 30], 20]))).toBe(false);
  });

  it("leaves paper out and turns black into white, keeping hues", () => {
    const data = pixels([[255, 255, 255], 97], [[0, 0, 0], 1], [[255, 0, 0], 1], [[128, 128, 128], 1]);
    toChalk(data);
    const [paper, black, red, gray] = [0, 97, 98, 99].map(i => [...data.subarray(i * 4, i * 4 + 4)]);
    expect(paper[3]).toBe(0);
    expect(Math.min(...black.slice(0, 3))).toBeGreaterThan(230);
    expect(black[3]).toBe(255);
    expect(red[0]).toBe(255);
    expect(red[1]).toBeLessThan(160);
    expect(gray[3]).toBeGreaterThan(90);
    expect(gray[3]).toBeLessThan(150);
  });
});
