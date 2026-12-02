import { describe, expect, it } from "vitest";
import { unreadBesideCrop } from "./cropBeside";

describe("something printed beside a crop", () => {
  const size = { width: 1400, height: 2000 }, crop = { x: 300, y: 500, width: 600, height: 400 };
  const shape = (x: number, y: number, width = 30, height = 30, ink = 200) => ({ x, y, width, height, ink });
  const beside = (shapes: ReturnType<typeof shape>[], others: { x: number; y: number; width: number; height: number }[] = []) => unreadBesideCrop(shapes, crop, others, size);

  it("is seen on every side, as the name of an axis cut off in the blank beside it", () => {
    for (const part of [shape(250, 600), shape(910, 600), shape(400, 460), shape(400, 910)]) expect(beside([part])).toBe(true);
  });

  it("is not what is in the crop, farther away, or in words or another figure", () => {
    expect(beside([shape(400, 600), shape(310, 510)])).toBe(false);
    expect(beside([shape(200, 600), shape(1000, 600), shape(400, 400), shape(400, 1000)])).toBe(false);
    expect(beside([shape(400, 910)], [{ x: 300, y: 905, width: 500, height: 40 }])).toBe(false);
    // Words a little off from where OCR says they are, as on a page scanned askew.
    expect(beside([shape(400, 915)], [{ x: 300, y: 940, width: 500, height: 40 }])).toBe(false);
  });

  it("is no speck and no rule", () => {
    expect(beside([shape(400, 910, 4, 4, 14), shape(440, 910, 30, 30, 8)])).toBe(false);
    expect(beside([shape(300, 910, 600, 3, 1800), shape(905, 500, 3, 400, 1200)])).toBe(false);
  });
});
