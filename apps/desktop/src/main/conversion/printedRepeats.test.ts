import { expect, it } from "vitest";
import { PRINT_SPACING, textWidth, type InkShape } from "./pageInk";
import { printedRepeats, repeatedCharacter, withPrintedRepeats } from "./printedRepeats";

const type = 30;
const shape = (x: number, y: number, width: number, height: number): InkShape => ({ x, y, width, height, ink: width * height });
/** A character of two parts, as often as asked, then one of another kind and the same one again further on. */
const line = (count: number, joined: number[] = []) => [
  ...Array.from({ length: count }, (_, at) => joined.includes(at) ? [shape(100 + at * 35, 100, 30, 28)] : [shape(100 + at * 35 + at % 2, 100, 10, 26), shape(114 + at * 35, 102, 16, 22)]).flat(),
  shape(100 + count * 35 + 10, 110, 20, 3), shape(100 + count * 35 + 60, 100, 10, 26)
];

it("counts a repeated character by its evenly spaced parts, and not the same one further on", () => {
  expect(printedRepeats(line(9), type)).toEqual({ count: 9, sure: true });
  expect(printedRepeats(line(6), type)).toEqual({ count: 6, sure: true });
  // A bracket right before it, or a character right after it that may be one more with its parts run together.
  expect(printedRepeats([shape(80, 98, 8, 30), ...line(6)], type)).toEqual({ count: 6, sure: false });
  expect(printedRepeats(line(6, [5]), type)).toEqual({ count: 5, sure: false });
  expect(printedRepeats(line(3), type)).toBeUndefined();
  expect(printedRepeats([shape(100, 100, 10, 26), shape(140, 100, 22, 26), shape(180, 100, 14, 12), shape(220, 100, 10, 8)], type)).toBeUndefined();
});

it("finds the one run in a line", () => {
  expect(repeatedCharacter("(4) 乐乐乐乐乐 ÷ 9 = 人民乐和平")).toMatchObject({ char: "乐", count: 5 });
  expect(repeatedCharacter("海 海 海 海 = 上海")).toMatchObject({ char: "海", count: 4 });
  expect(repeatedCharacter("海海海 = 上海")).toBeUndefined();
  expect(repeatedCharacter("海海海海 × 乐乐乐乐")).toBeUndefined();
});

it("takes the count that the line's width bears out, and leaves the rest to the teacher", () => {
  const eight = "(4) 乐乐乐乐乐乐乐乐 ÷ 9 = 同学们都乐和平", nine = eight.replace("乐乐乐", "乐乐乐乐"), run = repeatedCharacter(eight)!;
  const width = (text: string) => textWidth(text) * PRINT_SPACING;
  const of = (count: number, sure = false) => ({ count, sure });
  expect(withPrintedRepeats(eight, run, of(9), width(nine))).toBe(nine);
  expect(withPrintedRepeats(nine, repeatedCharacter(nine)!, of(8), width(eight))).toBe(eight);
  expect(withPrintedRepeats(eight, run, of(8), width(nine))).toBe(eight);
  expect(withPrintedRepeats(eight, run, of(9), width(eight))).toBeUndefined();
  expect(withPrintedRepeats(eight, run, of(9, true), width(eight))).toBe(nine);
  expect(withPrintedRepeats(eight, run, of(4, true), width(eight) - 4)).toBeUndefined();
});
