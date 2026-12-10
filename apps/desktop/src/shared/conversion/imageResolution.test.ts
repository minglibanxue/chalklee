import { describe, expect, it } from "vitest";
import { imagePointsPerPixel, imageResolution } from "./imageResolution";

const be32 = (value: number) => [value >>> 24 & 255, value >>> 16 & 255, value >>> 8 & 255, value & 255];
const chunk = (type: string, data: number[]) => [...be32(data.length), ...Array.from(type, c => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
const png = (...chunks: number[][]) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk("IHDR", Array(13).fill(0)), ...chunks.flat(), ...chunk("IEND", [])]);
const jfif = (unit: number, density: number) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, unit, density >> 8, density & 255, density >> 8, density & 255, 0, 0, 0xff, 0xda, 0, 2]);

describe("the resolution a picture file records", () => {
  it("reads PNG pHYs and JPEG JFIF densities", () => {
    // A Mac screenshot: 5669 pixels a metre, 144 an inch.
    expect(imageResolution(png(chunk("pHYs", [...be32(5669), ...be32(5669), 1]), chunk("IDAT", [0])))).toBeCloseTo(144, 0);
    expect(imageResolution(png(chunk("pHYs", [...be32(5669), ...be32(5669), 0])))).toBeUndefined();
    expect(imageResolution(png(chunk("IDAT", [0]), chunk("pHYs", [...be32(5669), ...be32(5669), 1])))).toBeUndefined();
    expect(imageResolution(jfif(1, 300))).toBe(300);
    expect(imageResolution(jfif(2, 118))).toBeCloseTo(299.7, 1);
    expect(imageResolution(jfif(0, 1))).toBeUndefined();
    expect(imageResolution(Uint8Array.from([1, 2, 3]))).toBeUndefined();
  });

  it("sizes a pixel by it when finer than a screen's", () => {
    expect(imagePointsPerPixel(png(chunk("pHYs", [...be32(5669), ...be32(5669), 1])))).toBeCloseTo(.5, 3);
    expect(imagePointsPerPixel(jfif(1, 72))).toBe(.75);
    expect(imagePointsPerPixel(png())).toBe(.75);
  });
});
