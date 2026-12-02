import type { PixelRect } from "./crop";
import { inFormula, readingDifferences, readingTokens, wholeFormulas, type ReadingDifference, type ReadingToken } from "./ocrReadings";
import type { OcrLayout, OcrReference } from "./ocrReference";
import { centredIn, pixelBox, type PageSize } from "./pageInk";

const COMPARED = new Set(["text", "display_formula", "paragraph_title", "doc_title"]);
const MOST_READ = 16, MOST_PLACES = 3;
/** Fewer characters the same are not enough to tell one line from the next, as a choice or an answer is. */
const LEAST_SAME = 5, MOST_OTHER = .3;

const said = (tokens: readonly ReadingToken[], from: number, to: number) => tokens.slice(from, to).map(token => token.value).join("");
/** Signs that are the same in print, and those that say nothing. */
const plain = (text: string) => text.replace(/[−–]/g, "-").replace(/\/\//g, "∥").replace(/[·⋅∵∴]/g, "");

interface Compared { own: ReadingToken[]; other: ReadingToken[]; differences: ReadingDifference[] }
/** Where two readings differ in what they say; undefined where they are not of the same words. */
function compare(one: string, two: string): Compared | undefined {
  const own = readingTokens(one), other = readingTokens(two), found = readingDifferences(own, other);
  return found && { own, other, differences: found.filter(({ from, to, otherFrom, otherTo }) => plain(said(own, from, to)) !== plain(said(other, otherFrom, otherTo))) };
}

const HAN = /\p{Script=Han}/u;
/** How much of a text is set as formulas: a reading can have the same words without them. */
const formulaLength = (text: string) => (text.match(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g) ?? []).reduce((sum, formula) => sum + readingTokens(formula).length, 0);
/** A unit after a blank to be filled in, "____°", which is in no formula. */
const UNIT = /^(?:°|℃|°C|%)$/;
/** The text with a unit after the blank that ends a place in it; undefined where no blank is there. */
function withUnit(text: string, own: readonly ReadingToken[], at: number, unit: string): string | undefined {
  const from = at ? own[at - 1].end : 0, gap = text.slice(from, own[at]?.start ?? text.length), blank = /^[\s$]*(?:\\?_){2,}/.exec(gap)?.[0];
  return blank && !inFormula(text, from + blank.length) ? text.slice(0, from + blank.length) + unit + text.slice(from + blank.length) : undefined;
}

const RUN = 4, LEAST_RUNS = 6;
/**
 * Whether most of what the second reading has more of than a block is in other blocks: two lines read as one block. Where
 * it is put in, it would be there twice. Compared word for word, it can be spread over several places.
 */
function hasAnothers(texts: readonly string[], index: number, other: string): boolean {
  const more = Array.from({ length: Math.max(0, other.length - RUN + 1) }, (_, at) => other.slice(at, at + RUN)).filter(run => !texts[index].includes(run));
  return more.length >= LEAST_RUNS && more.filter(run => texts.some((text, at) => at !== index && text.includes(run))).length >= more.length / 2;
}

/** What is to be filled in, which no comparison of words sees. */
const toFill = (text: string) => text.match(/(?:\\?_){2,}|\\underline|[（(]\s*(?:\\quad|\\ |\s)*[)）]|[□○]|\\square|\\bigcirc/g)?.length ?? 0;
/** The second reading of a block: of its blocks, those in the same place. */
function secondText(layout: OcrLayout, second: OcrReference, size: PageSize, type: number): string {
  const rect = pixelBox(layout.box, size);
  return second.layouts.filter(other => other.text && COMPARED.has(other.type) && !other.pictures?.length && centredIn(pixelBox(other.box, size), rect, type * .4)).map(other => other.text!).join("\n");
}

const ENDS = 4, MOST_SKIPPED = 3;
/**
 * A block's words in all of the second reading, from where its first words are to where its last are: it can have several
 * lines as one block, whose place is another. Each has to be there once, and no more or less between them than it has.
 */
function textBetween(own: readonly ReadingToken[], all: { text: string; tokens: readonly ReadingToken[]; places: Map<string, number[]> }): string | undefined {
  if (own.length < ENDS * 2) return undefined;
  const find = (from: number) => { const found = all.places.get(said(own, from, from + ENDS)); return found?.length === 1 ? found[0] : undefined; };
  const skips = Array.from({ length: MOST_SKIPPED + 1 }, (_, skip) => skip).filter(skip => own.length >= ENDS * 2 + skip);
  const starts = skips.map(skip => { const at = find(skip); return at === undefined ? undefined : at - skip; }), ends = skips.map(skip => { const at = find(own.length - ENDS - skip); return at === undefined ? undefined : at + ENDS + skip; });
  const start = starts.find(at => at !== undefined && at >= 0), end = ends.find(at => at !== undefined && at <= all.tokens.length);
  if (start === undefined || end === undefined || end - start < own.length * .7 || end - start > own.length * 1.4) return undefined;
  // With the blanks and marks before and after, which are no tokens, as far as its line goes.
  const before = all.text.slice(start ? all.tokens[start - 1].end : 0, all.tokens[start].start), after = all.text.slice(all.tokens[end - 1].end, all.tokens[end]?.start ?? all.text.length);
  let from = all.tokens[start].start - (before.length - before.lastIndexOf("\n") - 1), to = all.tokens[end - 1].end + (after.includes("\n") ? after.indexOf("\n") : after.length);
  // Not from the middle of a formula, or to it.
  if (inFormula(all.text, from)) from = all.text.lastIndexOf("$", from - 1) - (all.text[all.text.lastIndexOf("$", from - 1) - 1] === "$" ? 1 : 0);
  if (inFormula(all.text, to)) { to = all.text.indexOf("$", to) + 1; if (all.text[to] === "$") to++; }
  return all.text.slice(Math.max(0, from), to).trim();
}

/** Where a reading of a block is not settled, as "“3”还是“8”". */
export interface UnsettledBlock { layout: OcrLayout; places: string[] }

/**
 * The first reading's blocks, with what was read otherwise in the second settled by a third, of the block alone and
 * enlarged (`read`). Two readings of a clear page differ in a place or two, and one of them is wrong there: a cube root
 * without its 3, "3^0_0 n" for "3^1_0 n", a unit or a condition left out. A digit, letter or sign read as another is
 * settled by two of the three. Chinese characters are not: a closer look reads "望去" where "塑去" is printed, as the
 * second did, and where they differ on a clear scan the first has what is printed. Where something is only in one of the two, as a root's index, it cannot be put into the other's
 * formula: "\sqrt3{x-1}" is whole, and says something else. The second reading is taken as it is where the third is the
 * same. What is not settled is given back, for the teacher to look at.
 */
export async function settleTwoReadings(layouts: readonly OcrLayout[], second: OcrReference | undefined, size: PageSize, type: number,
  read: (rect: PixelRect) => Promise<string | undefined>): Promise<{ layouts: OcrLayout[]; unsettled: UnsettledBlock[] }> {
  if (!second) return { layouts: [...layouts], unsettled: [] };
  const whole = second.layouts.filter(layout => layout.text && COMPARED.has(layout.type) && !layout.pictures?.length).map(layout => layout.text!).join("\n"), tokens = readingTokens(whole), places = new Map<string, number[]>();
  for (let at = 0; at + ENDS <= tokens.length; at++) { const key = said(tokens, at, at + ENDS); places.set(key, [...places.get(key) ?? [], at]); }
  const unsettled = new Map<number, string[]>(), texts = layouts.map(layout => plain(said(readingTokens(layout.text ?? ""), 0, Infinity)));
  const open = layouts.flatMap((layout, index) => {
    if (!COMPARED.has(layout.type) || !layout.text || layout.pictures?.length || /\\begin\{(?:array|tabular)/.test(layout.text)) return [];
    const beside = secondText(layout, second, size, type), found = beside ? compare(layout.text, beside) : undefined;
    const other = found ? beside : textBetween(readingTokens(layout.text), { text: whole, tokens, places }), compared = found ?? (other ? compare(layout.text, other) : undefined);
    if (!other || !compared) return [];
    // Words at the start can be the block before, as a question's number on its own, and so can many at the end be the one after.
    if (hasAnothers(texts, index, plain(said(compared.other, 0, Infinity)))) return [];
    const differences = compared.differences.filter(({ from, to, otherFrom, otherTo }) => {
      const mine = said(compared.own, from, to), theirs = said(compared.other, otherFrom, otherTo);
      // "AI-by-Design": a hyphen inside a word is read or left out as it comes.
      const inWord = /^-?$/.test(plain(mine)) && /^-?$/.test(plain(theirs)) && /^[A-Za-z]{2}$/.test(said(compared.own, Math.max(0, from - 2), from)) && /^[A-Za-z]{2}$/.test(said(compared.own, to, to + 2));
      return !inWord && !(to === 0) && !(from === compared.own.length && otherTo - otherFrom > 3) && !HAN.test(mine + theirs);
    });
    const same = compared.own.length - differences.reduce((sum, { from, to }) => sum + to - from, 0);
    return differences.length && same >= LEAST_SAME && differences.reduce((sum, { from, to, otherFrom, otherTo }) => sum + Math.max(to - from, otherTo - otherFrom), 0) <= same * MOST_OTHER
      ? [{ layout, index, other, compared, differences }] : [];
  }).slice(0, MOST_READ);
  const changed = [...layouts];
  await Promise.all(open.map(async ({ layout, index, other, compared, differences }) => {
    const { own, other: others } = compared, text = layout.text!, third = await read(pixelBox(layout.box, size));
    const leave = (list: readonly { first: string; second: string }[]) => {
      const words = list.slice(0, MOST_PLACES).map(({ first, second: theirs }) => `“${first || "（无）"}”还是“${theirs || "（无）"}”`);
      if (words.length) unsettled.set(index, words);
    };
    const all = differences.map(({ from, to, otherFrom, otherTo }) => ({ first: said(own, from, to), second: said(others, otherFrom, otherTo) }));
    const against = third ? compare(text, third) : undefined;
    if (!third || !against) return leave(all);
    if (!against.differences.length) return;
    const take = (next: string, kind = layout.type) => {
      // The same as another block, it would be that one's words, read in the wrong place.
      const words = plain(said(readingTokens(next), 0, Infinity));
      if (texts.some((item, at) => at !== index && item === words)) return leave(all);
      changed[index] = { ...layout, type: kind, text: next };
    };
    if (differences.length === compared.differences.length && wholeFormulas(other) && toFill(other) === toFill(text) && formulaLength(other) >= formulaLength(text) && compare(other, third)?.differences.length === 0)
      return take(other, layout.type === "display_formula" && !/^\s*\$\$[\s\S]*\$\$\s*$/.test(other) ? "text" : layout.type);
    // What the third reading has in each place: the same as the second's, the same as the first's, or neither.
    const thirdSays = (from: number, to: number) => {
      const near = against.differences.filter(item => item.from <= to && item.to >= from);
      return near.length === 1 && near[0].from === from && near[0].to === to ? said(against.other, near[0].otherFrom, near[0].otherTo) : near.length ? undefined : said(own, from, to);
    };
    let next = text;
    const open: { first: string; second: string }[] = [];
    // From the end, so the places before stay where they are.
    for (const [at, { from, to, otherFrom, otherTo }] of [...differences.entries()].reverse()) {
      const place = all[at], third = thirdSays(from, to);
      if (third === place.first) continue;
      let changedTo: string | undefined;
      if (third === place.second && from === to && UNIT.test(place.second)) changedTo = withUnit(next, own, from, place.second);
      else if (third === place.second && to > from && to - from === otherTo - otherFrom) {
        // One for one, each in its place: what is written between two of them stays.
        changedTo = next;
        for (let step = to - from - 1; step >= 0; step--) {
          const token = own[from + step], written = other.slice(others[otherFrom + step].start, others[otherFrom + step].end);
          changedTo = changedTo.slice(0, token.start) + (inFormula(changedTo, token.start) === inFormula(other, others[otherFrom + step].start) ? written : others[otherFrom + step].value) + changedTo.slice(token.end);
        }
      }
      if (changedTo === undefined || !wholeFormulas(changedTo) && wholeFormulas(next)) open.unshift(place); else next = changedTo;
    }
    if (next !== text) take(next);
    if (!unsettled.has(index)) leave(open);
  }));
  return { layouts: changed, unsettled: [...unsettled].sort(([a], [b]) => a - b).map(([index, words]) => ({ layout: changed[index], places: words })) };
}
