import { describe, expect, it } from "vitest";
import { clipPdfPageBounds, detectPdfSpread, detectPdfSpreadSplit } from "./pdfSpread";

function makeSpreadPixels(width: number, height: number, draw: (x: number, y: number) => boolean) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const ink = draw(x, y);
      data[i] = data[i + 1] = data[i + 2] = ink ? 30 : 255;
      data[i + 3] = 255;
    }
  }
  return data;
}

describe("PDF spread detection", () => {
  it("detects the center gutter of a landscape two-page spread", () => {
    const width = 400, height = 280;
    const pixels = makeSpreadPixels(width, height, (x, y) =>
      y >= 30 && y <= 250 && ((x >= 30 && x <= 175) || (x >= 225 && x <= 370))
    );
    const split = detectPdfSpreadSplit(pixels, width, height, { widthPt: 841.92, heightPt: 595.32 });
    expect(split).toBeDefined();
    expect(split!).toBeGreaterThan(0.47);
    expect(split!).toBeLessThan(0.53);
  });

  it("ignores portrait pages, one-sided pages, and landscape pages with text crossing the center", () => {
    const portrait = makeSpreadPixels(280, 400, (x, y) => x >= 20 && x <= 260 && y >= 20 && y <= 380);
    expect(detectPdfSpreadSplit(portrait, 280, 400)).toBeUndefined();

    const width = 400, height = 280;
    const oneSided = makeSpreadPixels(width, height, (x, y) => y >= 30 && y <= 250 && x >= 30 && x <= 175);
    expect(detectPdfSpreadSplit(oneSided, width, height, { widthPt: 841.92, heightPt: 595.32 })).toBeUndefined();

    const spread = makeSpreadPixels(width, height, (x, y) =>
      y >= 30 && y <= 250 && ((x >= 30 && x <= 175) || (x >= 225 && x <= 370))
    );
    expect(detectPdfSpreadSplit(spread, width, height, {
      widthPt: 841.92,
      heightPt: 595.32,
      textRuns: [
        { left: 100, right: 300, text: "这是一行横跨中缝的宽表格标题" },
        { left: 120, right: 280, text: "第二行横跨中缝的正文内容" }
      ]
    })).toBeUndefined();
  });

  it("keeps only the printed half of a sheet whose other half is blank", () => {
    const width = 400, height = 280;
    const leftOnly = makeSpreadPixels(width, height, (x, y) => y >= 30 && y <= 250 && x >= 30 && x <= 175);
    const spread = detectPdfSpread(leftOnly, width, height, { widthPt: 841.92, heightPt: 595.32 });
    expect(spread?.halves).toEqual(["left"]);
    expect(spread!.split).toBeGreaterThan(0.43);
    expect(spread!.split).toBeLessThan(0.57);
    const both = makeSpreadPixels(width, height, (x, y) => y >= 30 && y <= 250 && ((x >= 30 && x <= 175) || (x >= 225 && x <= 370)));
    expect(detectPdfSpread(both, width, height, { widthPt: 841.92, heightPt: 595.32 })?.halves).toEqual(["left", "right"]);
  });

  it("projects embedded figure bounds into the left or right split half", () => {
    expect(clipPdfPageBounds([100, 200, 150, 100], [0, 0, 0.5, 1])).toEqual([200, 200, 300, 100]);
    expect(clipPdfPageBounds([600, 200, 150, 100], [0, 0, 0.5, 1])).toBeUndefined();
    expect(clipPdfPageBounds([600, 200, 150, 100], [0.5, 0, 0.5, 1])).toEqual([200, 200, 300, 100]);
  });
});
