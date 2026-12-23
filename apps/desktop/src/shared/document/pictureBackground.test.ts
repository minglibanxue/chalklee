import { describe, expect, it } from "vitest";
import { clearPictureBackground, pictureBackground, whitenPictureBackground } from "./pictureBackground";

const WIDTH = 60, HEIGHT = 40;
type Colour = [number, number, number, number?];
/** A picture of one colour with rectangles [left, top, width, height] drawn on it. */
const picture = (paper: Colour, ...drawn: [[number, number, number, number], Colour][]) => {
  const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4), put = (at: number, [red, green, blue, alpha = 255]: Colour) => pixels.set([red, green, blue, alpha], at * 4);
  for (let at = 0; at < WIDTH * HEIGHT; at++) put(at, paper);
  for (const [[left, top, width, height], colour] of drawn) for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) put(y * WIDTH + x, colour);
  return pixels;
};
const at = (pixels: ArrayLike<number>, x: number, y: number) => Array.from({ length: 4 }, (_, channel) => pixels[(y * WIDTH + x) * 4 + channel]);
/** A pixel as it looks laid over a colour. */
const over = (pixel: number[], paper: number[]) => paper.map((tone, channel) => pixel[channel] * pixel[3] / 255 + tone * (1 - pixel[3] / 255));

describe("a picture's white background", () => {
  it("goes from around and inside a line drawing, and leaves the ink", () => {
    const cleared = clearPictureBackground(picture([255, 255, 255], [[10, 10, 40, 1], [0, 0, 0]], [[10, 30, 40, 1], [0, 0, 0]], [[10, 10, 1, 21], [0, 0, 0]], [[49, 10, 1, 21], [0, 0, 0]]), WIDTH, HEIGHT)!;
    expect([at(cleared, 0, 0)[3], at(cleared, 30, 20)[3]]).toEqual([0, 0]);
    expect(at(cleared, 30, 10)).toEqual([0, 0, 0, 255]);
    expect(pictureBackground(cleared, WIDTH, HEIGHT)).toBe("clear");
  });

  it("fades soft edges and tints instead of leaving a pale fringe, and looks the same on white", () => {
    const cleared = clearPictureBackground(picture([255, 255, 255], [[20, 10, 10, 10], [128, 128, 128]], [[35, 10, 10, 10], [180, 220, 250]]), WIDTH, HEIGHT)!;
    const soft = at(cleared, 25, 15), tint = at(cleared, 40, 15);
    expect(soft.slice(0, 3)).toEqual([0, 0, 0]);
    for (const [pixel, was] of [[soft, [128, 128, 128]], [tint, [180, 220, 250]]] as const) {
      expect(pixel[3]).toBeLessThan(200);
      over(pixel, [255, 255, 255]).forEach((tone, channel) => expect(Math.abs(tone - was[channel])).toBeLessThanOrEqual(3));
    }
  });

  it("goes from a scan whose paper is grey and uneven", () => {
    const scan = picture([240, 239, 236], [[20, 10, 10, 10], [40, 42, 45]]);
    for (let index = 0; index < WIDTH * HEIGHT; index += 7) if (scan[index * 4] === 240) scan.set([236, 236, 233], index * 4);
    const cleared = clearPictureBackground(scan, WIDTH, HEIGHT)!;
    expect([at(cleared, 0, 0)[3], at(cleared, 7, 0)[3], at(cleared, 50, 35)[3]]).toEqual([0, 0, 0]);
    expect(at(cleared, 25, 15)[3]).toBeGreaterThan(200);
  });

  it("only goes from around a photo, which keeps its own whites and stays solid", () => {
    const cleared = clearPictureBackground(picture([255, 255, 255], [[4, 4, 52, 32], [120, 140, 90]], [[25, 15, 8, 8], [255, 255, 255]]), WIDTH, HEIGHT)!;
    expect(at(cleared, 1, 1)[3]).toBe(0);
    expect([at(cleared, 10, 10), at(cleared, 28, 18)]).toEqual([[120, 140, 90, 255], [255, 255, 255, 255]]);
  });

  it("is not there in a photo to the edges, a coloured picture or one already clear", () => {
    const photo = picture([90, 120, 160], [[10, 10, 10, 10], [255, 255, 255]]), tinted = picture([255, 240, 190]), clear = picture([0, 0, 0, 0], [[20, 10, 10, 10], [0, 0, 0]]);
    expect([photo, tinted, clear].map(pixels => pictureBackground(pixels, WIDTH, HEIGHT))).toEqual([null, null, "clear"]);
    expect([photo, tinted, clear].map(pixels => clearPictureBackground(pixels, WIDTH, HEIGHT))).toEqual([null, null, null]);
  });

  it("can be put back, once", () => {
    const drawn = picture([255, 255, 255], [[20, 10, 10, 10], [0, 0, 0]], [[35, 10, 10, 10], [200, 60, 60]]);
    const back = whitenPictureBackground(clearPictureBackground(drawn, WIDTH, HEIGHT)!, WIDTH, HEIGHT)!;
    expect(back.every((tone, index) => Math.abs(tone - drawn[index]) <= 3)).toBe(true);
    expect(pictureBackground(back, WIDTH, HEIGHT)).toBe("white");
    expect(whitenPictureBackground(back, WIDTH, HEIGHT)).toBeNull();
  });
});
