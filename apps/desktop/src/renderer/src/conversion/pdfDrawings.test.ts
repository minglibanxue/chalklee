import { OPS, type PDFPageProxy } from "pdfjs-dist";
import { afterEach, describe, expect, it, vi } from "vitest";
import { extractPdfDrawings, missingInk, pdfDrawnObjects, pdfStepPaints } from "./pdfDrawings";

vi.mock("pdfjs-dist", async () => {
  const names = ["save", "restore", "transform", "constructPath", "paintFormXObjectBegin", "paintFormXObjectEnd", "stroke", "closeStroke", "fill", "eoFill", "fillStroke", "eoFillStroke",
    "closeFillStroke", "closeEOFillStroke", "endPath", "showText", "showSpacedText", "nextLineShowText", "nextLineSetSpacingShowText", "shadingFill", "rawFillPath", "paintImageXObject",
    "paintInlineImageXObject", "paintInlineImageXObjectGroup", "paintImageXObjectRepeat", "paintImageMaskXObject", "paintImageMaskXObjectGroup", "paintImageMaskXObjectRepeat",
    "paintSolidColorImageMask", "setFont"];
  return { OPS: Object.fromEntries(names.map((name, index) => [name, index + 1])) };
});
afterEach(() => { vi.unstubAllGlobals(); });

const page = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
const list = (...steps: [number, unknown?][]) => ({ fnArray: steps.map(([step]) => step), argsArray: steps.map(([, args]) => args ?? null) });
const line: [number, unknown] = [OPS.constructPath, [OPS.stroke, [], null]];
const object = (x: number, y: number, width: number, height: number, lines = 4): [number, unknown?][] =>
  [[OPS.paintFormXObjectBegin, [[1, 0, 0, 1, x, y], [0, 0, width, height]]], ...Array.from({ length: lines }, () => line), [OPS.paintFormXObjectEnd]];

describe("objects a PDF draws", () => {
  it("are found where they are on the page, by their first and last step", () => {
    const steps = list([OPS.save], [OPS.transform, [2, 0, 0, 2, 10, 20]], ...object(30, 40, 50, 60), [OPS.restore], ...object(300, 500, 80, 90));
    expect(pdfDrawnObjects(steps, page)).toEqual([{ from: 2, to: 7, box: [70, 580, 100, 120] }, { from: 9, to: 14, box: [300, 210, 80, 90] }]);
  });

  it("are left out where they are too small, have too few lines, fill the page or leave it", () => {
    for (const steps of [object(100, 100, 120, 30), object(100, 100, 120, 80, 2), object(0, 0, 600, 600), object(560, 100, 120, 80)]) expect(pdfDrawnObjects(list(...steps), page)).toEqual([]);
  });

  it("count as one with the objects in them", () => {
    const steps = list([OPS.paintFormXObjectBegin, [null, [100, 100, 200, 220]]], line, ...object(0, 0, 50, 50, 2), [OPS.paintFormXObjectEnd]);
    expect(pdfDrawnObjects(steps, page)).toEqual([{ from: 0, to: 6, box: [100, 580, 100, 120] }]);
  });

  it("are drawn by the steps that paint; a path that only clips is none of them", () => {
    const steps = list(line, [OPS.constructPath, [OPS.endPath, [], null]], [OPS.showText, []], [OPS.setFont, []], [OPS.save], [OPS.paintImageXObject, []]);
    expect(steps.fnArray.map((_, index) => pdfStepPaints(steps, index))).toEqual([true, false, true, false, false, true]);
  });
});

describe("what an object lacks of the page", () => {
  const size = 20;
  const picture = (...boxes: [number, number, number, number][]) => {
    const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
    for (const [x, y, width, height] of boxes) for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) pixels.fill(0, (row * size + column) * 4, (row * size + column) * 4 + 3);
    return pixels;
  };
  const rect = { x: 0, y: 0, width: size, height: size };

  it("is nothing where the objects there have it all, also one reaching in, and their strokes' soft edges", () => {
    const one = { rect, pixels: picture([2, 2, 10, 2]) }, other = { rect, pixels: picture([8, 1, 2, 12]) };
    expect(missingInk(picture([2, 2, 10, 2], [8, 1, 2, 12]), size, rect, [one, other])).toBe(0);
    expect(missingInk(picture([2, 2, 10, 3]), size, rect, [one])).toBe(0);
  });

  it("is a letter set beside it as text, and the neighbour that is no object", () => {
    const one = { rect, pixels: picture([2, 2, 10, 2]) };
    expect(missingInk(picture([2, 2, 10, 2], [14, 14, 3, 4]), size, rect, [one])).toBe(12);
    expect(missingInk(picture([2, 2, 10, 2], [14, 14, 3, 4]), size, { x: 0, y: 0, width: 13, height: 13 }, [one])).toBe(0);
  });
});

describe("figures taken from a page", () => {
  /** A page whose object draws `strokes`, shown with `shown` as well; every canvas is as large as it is asked to be. */
  async function take(steps: number, shown: [number, number, number, number][] = []) {
    const strokes: [number, number, number, number][] = [[110, 110, 100, 3], [110, 110, 3, 80]], operations = list(...object(100, 600, 120, 100));
    const paint = (width: number, height: number, boxes: [number, number, number, number][], left = 0, top = 0) => {
      const data = new Uint8ClampedArray(width * height * 4).fill(255);
      for (const [x, y, w, h] of boxes) for (let row = Math.max(0, y - top); row < Math.min(height, y + h - top); row++) for (let column = Math.max(0, x - left); column < Math.min(width, x + w - left); column++)
        data.fill(0, (row * width + column) * 4, (row * width + column) * 4 + 3);
      return data;
    };
    const filters: boolean[][] = [];
    vi.stubGlobal("document", { createElement: () => {
      const canvas = { width: 0, height: 0, at: [0, 0], getContext: () => ({ getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: paint(width, height, strokes, canvas.at[0], canvas.at[1]) }) }), toDataURL: () => "data:image/png;base64,eA==" };
      return canvas;
    } });
    const images = await extractPdfDrawings({
      getOperatorList: async () => operations,
      getViewport: ({ offsetX = 0, offsetY = 0 }: { offsetX?: number; offsetY?: number }) => ({ ...page, offsetX, offsetY }),
      render: ({ canvas, viewport, operationsFilter }: any) => {
        canvas.at = [-viewport.offsetX, -viewport.offsetY];
        filters.push(operations.fnArray.map((_, index) => operationsFilter(index)));
        return { promise: Promise.resolve() };
      }
    } as unknown as PDFPageProxy, 3, { pixels: paint(600, 800, [...strokes, ...shown]), width: 600, height: 800, scale: 1, steps });
    return { images, filters, steps: operations.fnArray.length };
  }

  it("are trimmed to their strokes and placed on the page", async () => {
    const { images, filters } = await take(6);
    expect(images).toMatchObject([{ id: "pdf_image_3_drawing_1", widthPt: 108, heightPt: 88 }]);
    expect(images[0].pageBounds!.map(Math.round)).toEqual([177, 133, 180, 110]);
    expect(filters.every(filter => filter.every(Boolean))).toBe(true);
  });

  it("are none on a page drawn in other steps than it lists, or where one lacks something shown in it", async () => {
    expect((await take(7)).images).toEqual([]);
    expect((await take(6, [[150, 150, 8, 12]])).images).toEqual([]);
    // Under the figure, in the object's empty margin, is its caption.
    expect((await take(6, [[140, 194, 30, 5]])).images).toHaveLength(1);
  });
});
