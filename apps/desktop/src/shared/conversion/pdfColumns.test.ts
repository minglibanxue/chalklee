import { describe, expect, it } from "vitest";
import { measurePdfColumns, pdfDocumentColumnCount } from "./pdfColumns";

const WIDTH = 600, HEIGHT = 840;

/** A white page with dark marks wherever `draw` says. */
function page(draw: (x: number, y: number) => boolean) {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      if (!draw(x, y)) continue;
      const i = (y * WIDTH + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 30;
    }
  }
  return data;
}

/** Lines of text down a column, left-aligned at `from`, each line a different length. */
function lines(from: number, to: number, top = 60, bottom = 780) {
  return (x: number, y: number) => {
    if (y < top || y > bottom || x < from || x > to) return false;
    const line = Math.floor((y - top) / 16);
    if ((y - top) % 16 >= 9) return false;
    const length = (to - from) * (0.45 + ((line * 37) % 11) / 20);
    return x - from <= length && (x - from) % 7 < 5;
  };
}

describe("PDF column measurement", () => {
  it("reads two columns across a rule down the gutter and a heading over both", () => {
    const left = lines(40, 285), right = lines(315, 560);
    const pixels = page((x, y) => left(x, y) || right(x, y) || x === 300 && y > 100 && y < 760 || y >= 66 && y < 75 && x > 150 && x < 450);
    expect(measurePdfColumns(pixels, WIDTH, HEIGHT)?.count).toBe(2);
  });

  it("reads one column when lines of different lengths run on past the middle", () => {
    expect(measurePdfColumns(page(lines(40, 560)), WIDTH, HEIGHT)?.count).toBe(1);
  });

  it("reads three columns when the last one holds only a few lines", () => {
    const first = lines(30, 190), second = lines(220, 380), third = lines(410, 570, 60, 140);
    const pixels = page((x, y) => first(x, y) || second(x, y) || third(x, y));
    expect(measurePdfColumns(pixels, WIDTH, HEIGHT)?.count).toBe(3);
  });

  it("does not take a slogan bar beside the page for a column", () => {
    const body = lines(40, 470);
    const pixels = page((x, y) => body(x, y) || x >= 520 && x <= 550 && y >= 80 && y <= 760 && y % 12 < 9);
    expect(measurePdfColumns(pixels, WIDTH, HEIGHT)?.count).toBe(1);
  });

  it("measures one half of a spread on its own", () => {
    const pixels = new Uint8ClampedArray(WIDTH * 2 * HEIGHT * 4).fill(255);
    const left = lines(40, 285), right = lines(315, 560), single = lines(640, 1160);
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH * 2; x++) {
        if (!(left(x, y) || right(x, y) || single(x, y))) continue;
        const i = (y * WIDTH * 2 + x) * 4;
        pixels[i] = pixels[i + 1] = pixels[i + 2] = 30;
      }
    }
    expect(measurePdfColumns(pixels, WIDTH * 2, HEIGHT, { toX: WIDTH })?.count).toBe(2);
    expect(measurePdfColumns(pixels, WIDTH * 2, HEIGHT, { fromX: WIDTH })?.count).toBe(1);
  });
});

describe("PDF document column count", () => {
  const two = { count: 2, left: 0.06, right: 0.94 }, one = { count: 1, left: 0.06, right: 0.94 };

  it("takes the count most pages are printed in", () => {
    expect(pdfDocumentColumnCount([two, two, one, two, undefined])).toBe(2);
    expect(pdfDocumentColumnCount([two, one, one])).toBe(1);
    expect(pdfDocumentColumnCount([two, one])).toBe(1);
    expect(pdfDocumentColumnCount([])).toBe(1);
  });

  it("counts the empty last columns of an exam's final sheet", () => {
    expect(pdfDocumentColumnCount([{ count: 3, left: 0.05, right: 0.95 }, { count: 2, left: 0.05, right: 0.65 }])).toBe(3);
  });

  it("lets a page printed down one narrow column tell nothing", () => {
    expect(pdfDocumentColumnCount([two, two, { count: 1, left: 0.06, right: 0.48 }])).toBe(2);
  });
});
