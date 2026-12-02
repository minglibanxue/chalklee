import { describe, expect, it } from "vitest";
import type { OcrLayout } from "./ocrReference";
import { drawnPlaces, pageInkShapes } from "./pageInk";

const size = { width: 1000, height: 1000 }, type = 24;
const words: OcrLayout = { id: "w", type: "text", box: [100, 700, 600, 30], text: "已经识别的一行文字" };

/** The unread places of a page with these black boxes on it, left to right. */
function unread(boxes: [number, number, number, number][]) {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  for (const [x, y, width, height] of boxes) for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) pixels.fill(0, (row * size.width + column) * 4, (row * size.width + column) * 4 + 3);
  return drawnPlaces(pageInkShapes(pixels, size), [words], size, type, pixels).filter(place => place.kind === "unread")
    .map(({ rect }) => [rect.x, rect.x + rect.width, rect.height]).sort((a, b) => a[0] - b[0]);
}
const character = (x: number, y = 200): [number, number, number, number] => [x, y, 22, 22];

describe("print that no block covers", () => {
  it("is one place for a line, with its flat characters and the number it opens with", () => {
    // "2", a gap, two characters, "一", a character, "三", a character.
    const line: [number, number, number, number][] = [[200, 202, 10, 18], character(233), character(260), [290, 210, 20, 4], character(320),
      [350, 203, 16, 3], [351, 210, 14, 3], [348, 217, 20, 3], character(378)];
    expect(unread(line)).toEqual([[200, 400, 22]]);
  });

  it("is one for each of two lines, and for words far apart on one", () => {
    expect(unread([character(200), character(227), character(200, 260), character(227, 260)])).toHaveLength(2);
    expect(unread([character(200), character(227), character(400), character(427)])).toHaveLength(2);
  });

  it("is one for a line with a blank to fill in, and two where the blank is on another line or only on one side", () => {
    // The blank is under the foot of the line, with a character's gap on both sides; the place has the blank in it.
    expect(unread([character(200), character(227), [275, 226, 34, 3], character(335), character(362)])).toEqual([[200, 384, 29]]);
    expect(unread([character(200), character(227), [275, 262, 34, 3], character(335), character(362)])).toHaveLength(2);
    expect(unread([character(200), character(227), [275, 226, 34, 3], character(400), character(427)])).toHaveLength(2);
    // One after the words is left as it was, and so is a line too long to be a blank.
    expect(unread([character(200), character(227), [275, 226, 34, 3]])).toEqual([[200, 249, 22]]);
    expect(unread([character(200), character(227), [275, 226, 400, 3], character(701), character(728)])).toHaveLength(2);
  });

  it("has the taller characters of the page's last line, and not the dark edge of a scan", () => {
    // Type of 24: "(" and "5" reach across the limit at 985, and the characters after them do not.
    const last = [[200, 960, 8, 28], [215, 963, 14, 24], [240, 962, 22, 20], [267, 962, 22, 20]] as [number, number, number, number][];
    expect(unread(last)).toEqual([[200, 289, 28]]);
    // An edge touches the foot of the page; a speck is too small, and a shadow too tall for type.
    expect(unread([...last.slice(2), [200, 975, 30, 25], [228, 984, 6, 4], [296, 945, 12, 46]])).toEqual([[240, 289, 20]]);
    expect(unread([[200, 972, 22, 22], [227, 972, 22, 22]])).toEqual([]);
  });

  it("leaves out a flat stroke with no character beside it, and what is read already", () => {
    expect(unread([character(200), character(227), [500, 210, 20, 4]])).toEqual([[200, 249, 22]]);
    expect(unread([character(200, 704), character(227, 704), [254, 713, 20, 4]])).toEqual([]);
  });
});
