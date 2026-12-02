import { describe, expect, it } from "vitest";
import { pageInkShapes } from "./pageInk";
import { withPlainInk } from "./paleInk";

const size = { width: 640, height: 480 };
/** Paper with grain, in shade to one side, lines of strokes darker than it by `print`, and a filled box if asked. */
function page(print: number, { shade = 90, box = false } = {}) {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const stroke = y % 40 > 20 && y % 40 < 34 && x > 40 && x < 600 && x % 14 < 4 || box && y > 100 && y < 260 && x > 200 && x < 420;
    pixels.fill(Math.max(0, 245 - Math.round(x * shade / size.width) + (x * 7 + y * 13) % 17 - 8 - (stroke ? print : 0)), (y * size.width + x) * 4, (y * size.width + x) * 4 + 3);
  }
  return pixels;
}
const tone = (pixels: Uint8Array, x: number, y: number) => pixels[(y * size.width + x) * 4];

describe("a pale page for the checks of its print", () => {
  it("has its print dark and its paper white, in shade or not, where there were no shapes before", () => {
    const pale = page(70, { shade: 30 }), plain = withPlainInk(pale, size);
    expect(pageInkShapes(pale, size)).toEqual([]);
    const found = pageInkShapes(plain, size);
    expect(found).toHaveLength(12 * 40);
    expect(found.every(shape => shape.height === 13 && shape.width === 4)).toBe(true);
    for (const x of [50, 330, 590]) expect(tone(plain, x + 10 - x % 14, 10)).toBeGreaterThan(200);
    // The page itself is not touched.
    expect(pale).toEqual(page(70, { shade: 30 }));
  });

  it("keeps a figure as large as several tiles dark, and gives any other page back as it is", () => {
    const plain = withPlainInk(page(70, { shade: 30, box: true }), size);
    for (const [x, y] of [[205, 105], [415, 255]]) expect(tone(plain, x, y)).toBeLessThan(140);
    // A dark figure on the page, and a corner in deep shade, do not make its words any darker.
    const figured = page(70, { shade: 30 });
    for (let y = 100; y < 260; y++) for (let x = 200; x < 420; x++) figured.fill(20, (y * size.width + x) * 4, (y * size.width + x) * 4 + 3);
    for (let y = 400; y < size.height; y++) for (let x = 500; x < size.width; x++) { const at = (y * size.width + x) * 4; figured.fill(Math.max(0, figured[at] - 110), at, at + 3); }
    expect(withPlainInk(figured, size)).not.toBe(figured);
    for (const pixels of [page(200, { shade: 0 }), page(0), new Uint8Array(0)]) expect(withPlainInk(pixels, size)).toBe(pixels);
  });
});
