import { describe, expect, it } from "vitest";
import { previewPagesToPrint } from "./previewPages";

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe("the pages printed for a preview", () => {
  it("are all of them where that takes a few seconds", () => {
    expect(previewPagesToPrint([3], 96, 2_500)).toEqual(range(1, 96));
  });

  it("go on from those asked for in a longer paper, so the next ones are there", () => {
    expect(previewPagesToPrint([1, 2, 3], 392, 5_000)).toEqual(range(1, 50));
    expect(previewPagesToPrint([200, 201], 392, 5_000)).toEqual(range(200, 249));
  });

  it("end with the pages before where the paper ends", () => {
    expect(previewPagesToPrint([380], 392, 5_000)).toEqual(range(343, 392));
  });

  it("always have those asked for, however large", () => {
    expect(previewPagesToPrint([7, 90, 8], 96, 400_000)).toEqual([7, 8, 90]);
    expect(previewPagesToPrint([2, 60], 100, 25_000)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 60].sort((a, b) => a - b));
  });

  it("bounds speculative printing of image-heavy books without dropping requested pages", () => {
    const bytes = 120 * 1024 * 1024;
    const pages = previewPagesToPrint([1, 3, 6], 150, 50, bytes);
    expect(pages.length).toBeLessThan(30);
    expect(pages).toEqual(expect.arrayContaining([1, 2, 3, 6, 150]));
    expect(previewPagesToPrint([5, 2, 2, 19], 20, 50, bytes)).toEqual([2, 5, 19]);
  });
});
