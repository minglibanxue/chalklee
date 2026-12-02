import type { PixelRect } from "./crop";
import type { InkShape } from "./pageInk";

/** A rule printed among the words: a blank to fill in, or a line under words. */
export interface PrintedRule extends PixelRect { kind: "blank" | "underline" }

/**
 * The rules printed among a page's words, outside its pictures, in reading order. A blank has nothing over or under it;
 * an underline has words standing on it. A fraction's bar has something right under it too, and "=", "≡" and "二" are
 * strokes one over another.
 */
export function printedRules(shapes: readonly InkShape[], type: number, pictures: readonly PixelRect[]): PrintedRule[] {
  const strokes = shapes.filter(shape => shape.width >= type * .5 && shape.width >= shape.height * 2 && (shape.thickest ?? shape.height) <= Math.max(4, type * .22) && shape.height <= Math.max(6, type * .5));
  const flat = strokes.filter(shape => shape.width >= type);
  const sized = shapes.filter(shape => shape.height > type * .3 && shape.width < type * 3);
  const rules = flat.flatMap((rule): PrintedRule[] => {
    const middle = { x: rule.x + rule.width / 2, y: rule.y + rule.height / 2 }, foot = rule.y + rule.height;
    if (pictures.some(box => middle.x > box.x && middle.x < box.x + box.width && middle.y > box.y - 2 && middle.y < box.y + box.height + 2)) return [];
    // The upper stroke of "二" is further off; what is as far below a short rule belongs to the next line.
    if (strokes.some(other => other !== rule && (Math.abs(other.y - rule.y) < type * .6 || rule.width < type * 2 && other.y < rule.y && rule.y - other.y < type * .95)
      && Math.min(other.x + other.width, rule.x + rule.width) - Math.max(other.x, rule.x) > Math.min(other.width, rule.width) * .6)) return [];
    const over = sized.filter(shape => shape !== rule && shape.x + shape.width / 2 > rule.x && shape.x + shape.width / 2 < rule.x + rule.width);
    if (over.some(shape => shape.y >= foot - 1 && shape.y < foot + type * .45)) return [];
    const at: PixelRect = { x: rule.x, y: rule.y, width: rule.width, height: rule.height };
    const standing = over.filter(shape => shape.y + shape.height <= rule.y + type * .15 && shape.y + shape.height > rule.y - type * .7);
    if (standing.length) {
      // The lowest stroke of "二" or "立" has a stroke over it as well, but is no longer than a character.
      const covered = Math.max(...standing.map(shape => shape.x + shape.width)) - Math.min(...standing.map(shape => shape.x));
      return rule.width >= type * 1.5 && standing.length >= 2 && covered >= rule.width * .5 ? [{ ...at, kind: "underline" }] : [];
    }
    if (over.some(shape => shape.y + shape.height / 2 > rule.y - type * 1.2 && shape.y + shape.height / 2 < rule.y)) return [];
    if (rule.width >= type * 2) return [{ ...at, kind: "blank" }];
    // A short one is a blank only at the foot of its line: a minus sign and "一" stand in the middle of theirs.
    const feet = shapes.filter(shape => shape !== rule && shape.height > type * .5 && shape.height < type * 1.6 && shape.width < type * 2
      && shape.x < rule.x + rule.width + type * 3 && shape.x + shape.width > rule.x - type * 3 && shape.y < rule.y + type * .3 && shape.y + shape.height > rule.y - type * 1.1)
      .map(shape => shape.y + shape.height).sort((a, b) => a - b);
    return rule.width >= type * 1.15 && feet.length && rule.y >= feet[Math.floor(feet.length / 2)] - type * .12 ? [{ ...at, kind: "blank" }] : [];
  });
  return rules.sort((a, b) => Math.abs(a.y - b.y) > type * .6 ? a.y - b.y : a.x - b.x);
}

/** How many blanks to fill in a text has. */
export const blanksIn = (text: string) => text.replace(/\\_/g, "_").match(/_{2,}/g)?.length ?? 0;

/** The text with the words underlined, each after the one before; undefined where they are not all there outside its formulas. */
export function underlineWords(text: string, words: readonly string[]): string | undefined {
  const formulas = [...text.matchAll(/(?<!\\)(\${1,2})[\s\S]*?(?<!\\)\1/g)].map(match => [match.index!, match.index! + match[0].length]);
  const plain = (value: string) => [...value].flatMap((char, at) => /\s/.test(char) ? [] : [...char.normalize("NFKC")].map(part => ({ part, at })));
  const chars = plain(text), places: [number, number][] = [];
  let from = 0;
  for (const word of words) {
    const wanted = plain(word).map(item => item.part);
    if (!wanted.some(part => /[\p{L}\p{N}]/u.test(part))) return undefined;
    let found = -1;
    for (let at = from; found < 0 && at + wanted.length <= chars.length; at++) {
      if (!wanted.every((part, index) => chars[at + index].part === part)) continue;
      const start = chars[at].at, end = chars[at + wanted.length - 1].at + 1;
      if (!formulas.some(([open, close]) => start < close && end > open)) { found = at; places.push([start, end]); }
    }
    if (found < 0) return undefined;
    from = found + wanted.length;
  }
  return places.reduceRight((result, [start, end]) => `${result.slice(0, start)}<u>${result.slice(start, end)}</u>${result.slice(end)}`, text);
}
