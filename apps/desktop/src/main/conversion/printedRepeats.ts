import { PRINT_SPACING, textWidth, type InkShape } from "./pageInk";

/** One character four times over or more, "海海海海海海": readings and models alike lose count of it. */
const REPEATED = /([㐀-鿿])(?:[^\S\n]*\1){3,}/g;

export interface RepeatedCharacter { char: string; start: number; end: number; count: number }

/** The only such run in a text; undefined where there is none, or more than one to tell apart. */
export function repeatedCharacter(text: string): RepeatedCharacter | undefined {
  const [found, another] = [...text.matchAll(REPEATED)];
  if (!found || another) return undefined;
  return { char: found[1], start: found.index!, end: found.index! + found[0].length, count: found[0].replace(/\s/g, "").length };
}

/**
 * How many times a character is printed in a row on one line: a part of it, such as its radical, is one shape again and
 * again, evenly spaced. The longest such row is the count; a part that touches its neighbour somewhere makes a shorter
 * one. It is sure where nothing as tall as a character stands in the place before the row or after it.
 */
export function printedRepeats(line: readonly InkShape[], type: number): { count: number; sure: boolean } | undefined {
  let best: { count: number; from: number; to: number; step: number } | undefined;
  for (const first of line) {
    const alike = line.filter(shape => shape.x >= first.x && Math.abs(shape.width - first.width) <= Math.max(2, first.width * .18)
      && Math.abs(shape.height - first.height) <= Math.max(2, first.height * .12) && Math.abs(shape.y - first.y) <= type * .15);
    for (const second of alike) {
      const step = second.x - first.x;
      if (step < type * .9 || step > type * 1.9) continue;
      let count = 2, at = second.x;
      for (let next = alike.find(shape => Math.abs(shape.x - at - step) <= step * .12); next; next = alike.find(shape => Math.abs(shape.x - at - step) <= step * .12)) { count++; at = next.x; }
      if (count > (best?.count ?? 3)) best = { count, from: first.x, to: at, step };
    }
  }
  if (!best) return undefined;
  const { count, from, to, step } = best, tall = (start: number, end: number) => line.some(shape => shape.height >= type * .6 && shape.x + shape.width / 2 > start && shape.x + shape.width / 2 < end);
  return { count, sure: !tall(from - step, from - step * .15) && !tall(to + step, to + step * 1.85) };
}

/**
 * A line with its repeated character as often as it is printed: as it was read where that is the count, changed where
 * the count is sure or the line's width bears it out, and undefined where the print does not settle it. `printed` is how wide the
 * line's words are printed, in characters.
 */
export function withPrintedRepeats(text: string, run: RepeatedCharacter, { count, sure }: { count: number; sure: boolean }, printed: number): string | undefined {
  if (count === run.count) return text;
  if (Math.abs(count - run.count) > 2) return undefined;
  const changed = text.slice(0, run.start) + run.char.repeat(count) + text.slice(run.end);
  const away = (value: string) => Math.abs(textWidth(value) * PRINT_SPACING - printed);
  return sure || away(changed) < away(text) ? changed : undefined;
}
