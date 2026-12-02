import { expect, it } from "vitest";
import { pageInkShapes } from "./pageInk";
import { wholeSum, wholeSums } from "./printedSums";

const size = { width: 900, height: 500 }, type = 24;

/** A sum drawn as printed: "#" is a digit, "*" a small star, "×" and "-" are signs and "_" a rule under four places. */
function page(rows: string[], more: [number, number, number, number][] = [], top = 100) {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  const paint = (x: number, y: number, width: number, height: number) => { for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) pixels.fill(0, (row * size.width + column) * 4, (row * size.width + column) * 4 + 3); };
  let y = top;
  for (const row of rows) {
    if (row === "_") { paint(296, y, 205, 3); y += 16; continue; }
    [...row].forEach((mark, index) => {
      const x = 300 + index * 46;
      if (mark === "#") paint(x, y, 18, 24);
      if (mark === "*") paint(x + 4, y + 6, 10, 10);
      if (mark === "-") paint(x, y + 11, 21, 3);
      if (mark === "×") for (let step = 0; step < 21; step++) { paint(x + step, y + step, 3, 2); paint(x + 20 - step, y + step, 3, 2); }
    });
    y += 50;
  }
  for (const box of more) paint(...box);
  return { shapes: pageInkShapes(pixels, size), pixels };
}
const crop = (y: number, height: number) => ({ x: 294, y, width: 210, height });

it("takes in the first rows of a sum cropped from its rule, also over a row of stars", () => {
  const sum = page([" ####", "×####", "_", " ****"]);
  const whole = wholeSum(crop(196, 90), sum.shapes, type, sum.pixels, size);
  expect(whole.y).toBeLessThanOrEqual(100);
  expect(whole.y + whole.height).toBe(286);
});

it("takes in the first row of a sum cropped from its sign", () => {
  const sum = page(["####", "×  #", "_", "####"]);
  expect(wholeSum(crop(147, 110), sum.shapes, type, sum.pixels, size).y).toBeLessThanOrEqual(100);
  const minus = page(["####", "- ##", "_", "####"]);
  expect(wholeSum(crop(147, 110), minus.shapes, type, minus.pixels, size).y).toBeLessThanOrEqual(100);
});

it("joins a sum that goes on from the end of another", () => {
  const sum = page(["####", "-###", "_", "####", "×  #", "_", "####"]);
  const first = crop(96, 144), second = crop(264, 120), other = { x: 700, y: 264, width: 60, height: 60 };
  const found = wholeSums([first, second, other], sum.shapes, type, sum.pixels, size);
  expect(found).toHaveLength(2);
  expect(found).toContain(other);
  expect(found[0].y).toBeLessThanOrEqual(100);
  expect(found[0].y + found[0].height).toBeGreaterThanOrEqual(380);
});

it("leaves alone a whole sum, a line of words over it, a number that ends elsewhere, and drawings", () => {
  const sum = page(["####", "×  #", "_", "####"]), whole = crop(96, 160);
  expect(wholeSum(whole, sum.shapes, type, sum.pixels, size)).toBe(whole);
  const cut = crop(147, 110);
  const words = page(["####", "×  #", "_", "####"], [[270, 100, 20, 24], [490, 100, 20, 24]]);
  expect(wholeSum(cut, words.shapes, type, words.pixels, size)).toBe(cut);
  const elsewhere = page(["##", "×  #", "_", "####"]);
  expect(wholeSum(cut, elsewhere.shapes, type, elsewhere.pixels, size)).toBe(cut);
  // A line with numbers over it and nothing to add up, and a box with words over it.
  const line = page(["####", "_"]), box = page(["####"], [[296, 150, 205, 3], [296, 250, 205, 3], [296, 150, 3, 103], [498, 150, 3, 103]]);
  expect(wholeSum(crop(148, 20), line.shapes, type, line.pixels, size)).toMatchObject({ y: 148 });
  expect(wholeSum(crop(148, 110), box.shapes, type, box.pixels, size)).toMatchObject({ y: 148 });
});
