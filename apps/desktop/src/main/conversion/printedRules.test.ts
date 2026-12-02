import { describe, expect, it } from "vitest";
import { pageInkShapes } from "./pageInk";
import { blanksIn, printedRules, underlineWords } from "./printedRules";

const size = { width: 900, height: 240 }, type = 24;

/** Black boxes on a white page. */
function rules(boxes: [number, number, number, number][], pictures: { x: number; y: number; width: number; height: number }[] = []) {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  for (const [x, y, width, height] of boxes) for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) pixels.fill(0, (row * size.width + column) * 4, (row * size.width + column) * 4 + 3);
  return printedRules(pageInkShapes(pixels, size), type, pictures).map(rule => `${rule.kind} ${rule.x}`);
}
/** Characters standing on a line, 30 pixels apart. */
const words = (x: number, foot: number, count: number) => Array.from({ length: count }, (_, at): [number, number, number, number] => [x + at * 30, foot - 22, 20, 22]);

describe("rules printed among the words", () => {
  it("finds blanks, also a short one at the foot of its line, in reading order", () => {
    expect(rules([...words(20, 60, 3), [120, 60, 90, 3], ...words(220, 60, 2), ...words(20, 130, 3), [120, 131, 34, 3], ...words(170, 130, 3)])).toEqual(["blank 120", "blank 120"]);
    expect(rules([...words(20, 60, 2), [400, 61, 90, 3], [100, 60, 90, 3]])).toEqual(["blank 100", "blank 400"]);
    // An "≡" on the next line, right under the blank.
    expect(rules([...words(20, 60, 3), [120, 61, 34, 3], ...words(170, 60, 3), [122, 83, 28, 3], [122, 91, 28, 3], [122, 99, 28, 3]])).toEqual(["blank 120"]);
  });

  it("does not take a minus sign, an equals sign, a fraction's bar or a drawing's line for a blank", () => {
    expect(rules([...words(20, 60, 3), [120, 48, 34, 3], ...words(170, 60, 3)])).toEqual([]);
    expect(rules([...words(20, 60, 3), [120, 44, 34, 3], [120, 54, 34, 3], ...words(170, 60, 3)])).toEqual([]);
    expect(rules([...words(100, 60, 3), [95, 64, 95, 3], ...words(130, 92, 1)])).toEqual([]);
    expect(rules([[120, 60, 90, 3]], [{ x: 100, y: 40, width: 200, height: 60 }])).toEqual([]);
  });

  it("finds a line under words, but not the lowest stroke of a character", () => {
    expect(rules([...words(100, 60, 3), [98, 64, 84, 3], ...words(100, 112, 3)])).toEqual(["underline 98"]);
    expect(rules([[100, 44, 24, 3], [98, 60, 30, 3], ...words(150, 60, 3)])).toEqual([]);
  });
});

describe("the words of a text under which a line is printed", () => {
  it("marks each after the one before, whatever its spaces and punctuation's width", () => {
    expect(underlineWords("因为 $4 \\equiv 2$，定义\n所以成立。性质 2\n又，定义", ["定义", "性质2", "定义"])).toBe("因为 $4 \\equiv 2$，<u>定义</u>\n所以成立。<u>性质 2</u>\n又，<u>定义</u>");
    expect(underlineWords("性质4、定义", ["性质 4、定义"])).toBe("<u>性质4、定义</u>");
    expect(underlineWords("他说（对）。", ["(对)"])).toBe("他说<u>（对）</u>。");
  });

  it("marks nothing where one is missing, out of order, inside a formula or not a word", () => {
    expect(underlineWords("先定义，后性质", ["性质", "定义"])).toBeUndefined();
    expect(underlineWords("得 $a = 2$", ["a"])).toBeUndefined();
    expect(underlineWords("得到定义", ["定律"])).toBeUndefined();
    expect(underlineWords("得到定义____", ["____"])).toBeUndefined();
  });

  it("counts its blanks however they are written", () => {
    expect(blanksIn("1 + 1 = ____，2 + 2 = \\_\\_\\_。_")).toBe(2);
  });
});
