import { describe, expect, it } from "vitest";
import { addsOnlyWords, fitCrop, fitFigure, spareDrawing } from "./cropFit";
import { layoutBox, pageInkShapes, pixelBox } from "./pageInk";

const size = { width: 400, height: 300 }, type = 16;
type Colour = [number, number, number];
/** A page to draw on, in pixels: white paper, and what is drawn in the colour it is given. */
function sheet() {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(250);
  for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255;
  const page = {
    pixels,
    fill: (x: number, y: number, width: number, height: number, colour: Colour = [40, 40, 40]) => {
      for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) colour.forEach((value, at) => { pixels[(row * size.width + column) * 4 + at] = value; });
      return page;
    },
    /** A box drawn with a line two pixels wide. */
    frame: (x: number, y: number, width: number, height: number) => page.fill(x, y, width, 2).fill(x, y + height - 2, width, 2).fill(x, y, 2, height).fill(x + width - 2, y, 2, height)
  };
  return page;
}
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
/** A pale blue, as a dog's body is. */
const PALE: Colour = [235, 222, 208];

describe("a figure's crop put right at its edges", () => {
  it("takes a drawing it cuts whole, with paper around it as far as half of the way to what is beside it", () => {
    const page = sheet().frame(100, 100, 80, 60);
    expect(fitCrop(page.pixels, size, rect(104, 90, 90, 60))).toEqual({ rect: rect(97, 90, 97, 73), erase: [] });
    page.frame(184, 100, 30, 60);
    expect(fitCrop(page.pixels, size, rect(95, 95, 80, 70))).toEqual({ rect: rect(95, 95, 87, 70), erase: [] });
  });

  it("never gets smaller for what is pale, or too thin to be found, and stays as it is where nothing is cut", () => {
    // A head with a dark line around it, and a body without one.
    const dog = sheet().frame(100, 100, 30, 30).fill(100, 132, 60, 40, PALE).fill(140, 110, 1, 1);
    for (const box of [rect(90, 90, 90, 100), rect(98, 98, 64, 76)]) expect(fitCrop(dog.pixels, size, box)).toBeUndefined();
    expect(fitCrop(sheet().frame(100, 100, 80, 60).pixels, size, rect(60, 60, 200, 160))).toBeUndefined();
  });

  it("leaves out part of what is beside it, unless that takes anything else along", () => {
    const beside = () => sheet().frame(100, 100, 60, 60).frame(176, 100, 28, 60);
    expect(fitCrop(beside().pixels, size, rect(95, 95, 90, 70))).toEqual({ rect: rect(95, 95, 78, 70), erase: [] });
    // The palest colour there is something of the figure.
    const pale = beside().fill(166, 110, 30, 40, PALE);
    const found = fitCrop(pale.pixels, size, rect(95, 95, 90, 70));
    expect(found?.rect.width ?? 90).toBe(90);
    // Nothing of the line of a table around a picture is inside it.
    expect(fitCrop(sheet().frame(80, 80, 100, 80).frame(110, 105, 30, 30).pixels, size, rect(84, 84, 90, 70))).toBeUndefined();
  });

  it("makes white what comes in from outside where it cannot be left out, and nothing that is close to the figure or all inside", () => {
    // A picture of two parts, with another's corner between them.
    const page = () => sheet().frame(100, 100, 40, 80).frame(160, 160, 80, 20);
    expect(fitCrop(page().frame(200, 90, 60, 40).pixels, size, rect(95, 110, 150, 75), { places: [], type })?.erase).toEqual([rect(198, 88, 64, 44)]);
    expect(fitCrop(page().frame(200, 115, 60, 40).pixels, size, rect(95, 95, 150, 90), { places: [], type })?.erase ?? []).toEqual([]);
  });

  it("leaves out a line's own letters where they stand apart, and keeps a picture in the line with all that belongs to it", () => {
    const words = { places: [rect(20, 98, 300, 64)], type }, comma = sheet().frame(100, 100, 40, 40).fill(152, 130, 6, 8);
    expect(fitCrop(comma.pixels, size, rect(96, 96, 66, 50), words)).toEqual({ rect: rect(96, 96, 53, 50), erase: [] });
    expect(fitCrop(comma.pixels, size, rect(96, 96, 66, 50))).toBeUndefined();
    // A die's spots, and feet close to the legs.
    const die = sheet().frame(100, 100, 50, 50).fill(112, 112, 6, 6).fill(132, 132, 6, 6).fill(122, 122, 6, 6, [200, 40, 40]);
    const feet = sheet().frame(100, 100, 30, 40).fill(104, 143, 8, 6).fill(118, 143, 8, 6);
    for (const page of [die, feet]) expect(fitCrop(page.pixels, size, rect(96, 96, 58, 58), words)).toBeUndefined();
    // Words that are all in the figure are its own.
    expect(fitCrop(comma.pixels, size, rect(96, 96, 66, 50), { places: [rect(150, 126, 10, 16)], type })).toBeUndefined();
  });

  it("stays as it is where the figure goes on far past it, nothing is drawn, or it is too small", () => {
    expect(fitCrop(sheet().fill(0, 100, 400, 4).pixels, size, rect(50, 60, 300, 80))).toBeUndefined();
    expect(fitCrop(sheet().frame(100, 100, 60, 60).fill(110, 170, 20, 60).fill(110, 226, 200, 4).pixels, size, rect(95, 95, 70, 110))).toBeUndefined();
    expect(fitCrop(sheet().pixels, size, rect(50, 50, 50, 50))).toBeUndefined();
    expect(fitCrop(sheet().frame(100, 100, 80, 60).pixels, size, rect(120, 99, 4, 4))).toBeUndefined();
    expect(fitCrop(new Uint8Array(4), size, rect(50, 50, 50, 50))).toBeUndefined();
  });

  it("gives a figure's box in thousandths of the page, with what was asked to be made white", () => {
    const page = sheet().frame(100, 90, 80, 60);
    expect(fitFigure(page.pixels, size, [260, 290, 200, 220], [[0, 0, 100, 100]], { places: [[0, 900, 1000, 50]], type })).toEqual({ box: [242.5, 290, 217.5, 220], erase: [[0, 0, 100, 100]] });
    expect(fitFigure(page.pixels, size, [240, 280, 230, 240])).toBeUndefined();
  });
});

describe("words in a figure's crop", () => {
  const box = (x: number, y: number, width: number, height: number) => layoutBox(rect(x, y, width, height), size);
  const places = (boxes: ReturnType<typeof box>[]) => boxes.map(item => { const { x, y, width, height } = pixelBox(item, size); return [x, y, width, height].map(Math.round); });
  /** A line of eight letters with a drawing after them. */
  const page = sheet();
  for (let at = 0; at < 8; at++) page.fill(20 + at * 20, 60, 14, 14);
  page.frame(190, 40, 60, 40);
  const shapes = pageInkShapes(page.pixels, size);

  it("are what is made white, and nothing of the drawing, where the place asked for goes through the drawing", () => {
    const crop = box(95, 30, 170, 150), spare = (area: ReturnType<typeof box>) => places(spareDrawing(page.pixels, shapes, size, crop, area, type));
    expect(spare(box(95, 50, 85, 30))).toEqual([[95, 50, 85, 30]]);
    expect(spare(box(150, 50, 60, 40))).toEqual([[150, 50, 38, 32]]);
    expect(spare(box(180, 30, 30, 30))).toEqual([]);
    // A number on a ruler is the ruler's.
    const ruler = sheet().frame(100, 100, 120, 30).fill(150, 108, 14, 14).fill(150, 140, 14, 14), under = spareDrawing(ruler.pixels, pageInkShapes(ruler.pixels, size), size, box(95, 95, 130, 65), box(90, 104, 140, 56), type);
    expect(places(under)).toEqual([[90, 132, 140, 28]]);
    // What is mostly outside the crop is another figure's: it can be cut.
    expect(places(spareDrawing(page.pixels, shapes, size, box(95, 30, 110, 60), box(185, 30, 25, 60), type))).toEqual([[185, 30, 25, 60]]);
  });

  it("are not a reason to crop a whole figure again, as what a crop cut or left out is", () => {
    const under = sheet().frame(100, 100, 120, 30).frame(240, 100, 30, 30);
    for (let at = 0; at < 6; at++) under.fill(100 + at * 20, 140, 14, 14);
    const all = pageInkShapes(under.pixels, size), words = { type, places: [box(98, 136, 120, 22)] }, only = (before: ReturnType<typeof box>, after: ReturnType<typeof box>) => addsOnlyWords(all, size, before, after, words);
    expect(only(box(96, 96, 128, 38), box(90, 90, 136, 70))).toBe(true);
    expect(only(box(96, 96, 128, 38), box(90, 90, 186, 70))).toBe(false);
    expect(only(box(96, 96, 100, 38), box(90, 90, 136, 44))).toBe(false);
    expect(only(box(96, 96, 128, 38), box(120, 90, 100, 44))).toBe(false);
  });
});
