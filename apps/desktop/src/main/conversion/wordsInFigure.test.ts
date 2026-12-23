import { describe, expect, it } from "vitest";
import { holdsWords } from "./wordsInFigure";

const size = { width: 400, height: 300 }, type = 20;
/** A page with these marks on it, each in one shade. */
const page = (marks: { x: number; y: number; width: number; height: number; shade: number }[]) => {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  for (const mark of marks) for (let y = mark.y; y < mark.y + mark.height; y++) for (let x = mark.x; x < mark.x + mark.width; x++) pixels.fill(mark.shade, (y * size.width + x) * 4, (y * size.width + x) * 4 + 3);
  return pixels;
};
const rect = { x: 0, y: 0, width: 400, height: 300 };

describe("words printed in a picture", () => {
  it("finds four characters in a row, also where they are too pale to be strokes", () => {
    const words = [0, 1, 2, 3].map(at => ({ x: 280 + at * 21, y: 140, width: 18, height: 18 }));
    expect(holdsWords(rect, words.map(word => ({ ...word, ink: 120 })), type, page([]), size)).toBe(true);
    expect(holdsWords(rect, [], type, page(words.map(word => ({ ...word, shade: 190 }))), size)).toBe(true);
  });

  it("leaves a figure's own rules, shading and letters", () => {
    const figure = [{ x: 40, y: 200, width: 300, height: 3, shade: 60 }, { x: 60, y: 40, width: 120, height: 90, shade: 180 }, { x: 30, y: 215, width: 14, height: 16, shade: 40 }, { x: 330, y: 215, width: 14, height: 16, shade: 40 }];
    expect(holdsWords(rect, figure.filter(mark => mark.shade < 100).map(({ shade, ...mark }) => ({ ...mark, ink: 100 })), type, page(figure), size)).toBe(false);
  });
});
