import type { PixelRect } from "./crop";
import type { OcrBox, OcrLayout } from "./ocrReference";
import { layoutBox, pixelBox, unionRect, type PageSize } from "./pageInk";

/** A sign of a reaction with its conditions: an arrow, or a long equals sign; and where what is printed over and under it is. */
export interface PrintedSign { kind: "arrow" | "equals"; rect: PixelRect; over?: OcrBox; under?: OcrBox }

/** How light a pixel is, 255 outside the page. */
type Light = (x: number, y: number) => number;
/** A thin line in a scan is paler than type, and so are the small words over it. */
const PALE = 190;

/** The level lines in a place, each joined of its rows' runs of `on`: one that slopes goes on in the next row. */
function levelLines(on: (x: number, y: number) => boolean, { x: left, y: top, width, height }: PixelRect, gap: number, type: number): PixelRect[] {
  const lines: { x: number; right: number; y: number; bottom: number }[] = [], end = left + width;
  const goesOn = (x: number, y: number) => { for (let step = 1; step <= gap + 1; step++) if (x + step < end && on(x + step, y)) return true; return false; };
  for (let y = top; y < top + height; y++) {
    for (let x = left; x < end; x++) {
      if (!on(x, y)) continue;
      let last = x;
      while (goesOn(last, y)) last++;
      if (last - x + 1 >= type * .45) {
        let run = { x, right: last, y, bottom: y };
        for (let at = lines.length - 1; at >= 0; at--) {
          const line = lines[at];
          if (y - line.bottom > 1 || line.x > run.right + 4 || line.right < run.x - 4) continue;
          run = { x: Math.min(line.x, run.x), right: Math.max(line.right, run.right), y: Math.min(line.y, run.y), bottom: y };
          lines.splice(at, 1);
        }
        lines.push(run);
      }
      x = last;
    }
  }
  return lines.map(line => ({ x: line.x, y: line.y, width: line.right - line.x + 1, height: line.bottom - line.y + 1 })).filter(line => line.width >= type * 1.5);
}

/** How many columns from `from` on have print two to `rows` rows over a line, or under it: the next row is the line's own thickness. */
function printBeside(light: Light, line: PixelRect, from: number, columns: number, above: boolean, rows: number): number {
  let found = 0;
  for (let x = Math.round(from); x < from + columns; x++) {
    let base = line.y;
    for (let y = line.y - 1; y <= line.y + line.height; y++) if (light(x, y) < light(x, base)) base = y;
    for (let row = 2; row <= rows; row++) if (light(x, above ? base - row : base + row) < PALE) { found++; break; }
  }
  return found;
}

/**
 * The signs with conditions printed in a place, as "═" with "通电" over it: two level lines of one length close together,
 * or, where `arrows` are looked for, one that ends in an arrowhead; and words close over or under them. Not "⇌", whose
 * lines have a barb each, nor a fraction's bar, a blank or a line under words, which are one line without a head.
 */
export function printedSigns(pixels: Uint8Array, size: PageSize, type: number, place: PixelRect, arrows: boolean): PrintedSign[] {
  if (pixels.length < size.width * size.height * 4) return [];
  const light: Light = (x, y) => {
    if (x < 0 || y < 0 || x >= size.width || y >= size.height) return 255;
    const at = (y * size.width + x) * 4;
    return pixels[at + 3] > 200 ? Math.max(pixels[at], pixels[at + 1], pixels[at + 2]) : 255;
  };
  const left = Math.max(0, Math.round(place.x)), top = Math.max(0, Math.round(place.y)), tip = Math.max(4, Math.round(type * .45)), rows = Math.max(3, Math.round(type * .25));
  const area = { x: left, y: top, width: Math.min(size.width, Math.round(place.x + place.width)) - left, height: Math.min(size.height, Math.round(place.y + place.height)) - top };
  const signs: PrintedSign[] = [];

  /** Where the words next to a sign are: from the first row with print on, until there is none. */
  const words = (rect: PixelRect, above: boolean, columns: number): OcrBox | undefined => {
    const inked = (distance: number) => {
      const y = above ? rect.y - distance : rect.y + rect.height - 1 + distance;
      let found = 0;
      for (let x = rect.x + 1; x < rect.x + columns - 1; x++) if (light(x, y) < PALE) found++;
      return found;
    };
    let first = 3;
    while (first <= type * .8 && !inked(first)) first++;
    let last = first, all = 0;
    while (last <= type * 2 && (inked(last) || inked(last + 1))) all += inked(last++);
    if (first > type * .8 || last - first < type * .35 || all < type * 1.5) return undefined;
    const from = above ? rect.y - last - 1 : rect.y + rect.height - 1 + first - 2;
    return layoutBox({ x: rect.x - type * .35, y: from, width: columns + type * (columns < rect.width ? .35 : .7), height: last - first + 4 }, size);
  };
  const add = (kind: PrintedSign["kind"], rect: PixelRect) => {
    // An arrow's head is close to it too.
    const columns = kind === "arrow" ? rect.width - tip * 1.5 : rect.width, over = words(rect, true, columns), under = words(rect, false, columns);
    if (over || under) signs.push({ kind, rect, ...(over ? { over } : {}), ...(under ? { under } : {}) });
  };

  // What is between two lines close together can be as dark as a pale line: of each column, only rows as dark as those over and under them.
  const ridges = levelLines((x, y) => light(x, y) < PALE && light(x, y) <= light(x, y - 1) && light(x, y) <= light(x, y + 1), area, 2, type)
    .filter(line => line.height <= 2 + line.width * .03).sort((a, b) => a.y - b.y);
  const used = new Set<PixelRect>(), doubles: PixelRect[] = [];
  for (const line of ridges) {
    const middle = line.y + line.height / 2, second = used.has(line) ? undefined : ridges.find(other => {
      const apart = other.y + other.height / 2 - middle, shared = Math.min(line.x + line.width, other.x + other.width) - Math.max(line.x, other.x);
      return other !== line && !used.has(other) && apart >= 2 && apart <= type * .6 && shared >= Math.max(line.width, other.width) * .8;
    });
    if (!second) continue;
    used.add(line); used.add(second);
    const rect = unionRect([line, second]);
    doubles.push(rect);
    // A barb is at the right end of the upper line and the left end of the lower one, where the middle has nothing.
    const barb = (of: PixelRect, right: boolean, above: boolean) => printBeside(light, of, right ? of.x + of.width - tip : of.x, tip, above, rows)
      - printBeside(light, of, of.x + (of.width - tip) / 2, tip, above, rows) >= Math.max(2, tip * .35);
    if (!barb(line, true, true) && !barb(second, false, false)) add("equals", rect);
  }
  if (arrows) for (const line of levelLines((x, y) => light(x, y) < PALE, area, 1, type)) {
    if (line.height > Math.max(4, type * .25) + line.width * .02 || doubles.some(rect => line.y < rect.y + rect.height + 2 && line.y + line.height > rect.y - 2 && line.x < rect.x + rect.width && line.x + line.width > rect.x)) continue;
    const end = line.x + line.width - tip, beside = (from: number) => [true, false].map(above => printBeside(light, line, from, tip, above, rows));
    if (beside(end).every(columns => columns >= 2) && beside(line.x).every(columns => columns < 2)) add("arrow", line);
  }
  return signs;
}

/** A sign in a block's words with its conditions, such as "\xrightarrow[under]{over}", or one that has none. */
interface WrittenSign { start: number; end: number; command: string; over: string; under: string; labelled: boolean }

const LABELLED = /\\x(?:rightarrow|longequal|rightleftharpoons|leftrightarrow|Rightarrow)(?![a-zA-Z])/g;
const PLAIN = /⇌|→|⟶|\\(?:rightleftharpoons|rightarrow|longrightarrow|to)(?![a-zA-Z])/g;
/** Anything a sign with conditions can have been read as: no other block is looked at. */
const MAYBE = /[=⇌→⟶]|\\x[a-zA-Z]|\\(?:rightleftharpoons|rightarrow|longrightarrow|to)(?![a-zA-Z])/;
/** Written as only chemistry is: a sign with its conditions in it, "⇌", or \\ce. */
const CHEMISTRY = /\\ce\{|\\x(?:longequal|rightarrow|leftarrow|rightleftharpoons)|⇌|\\rightleftharpoons/;
/** A formula of elements, "H_2O", "NaOH", "CO₂". */
const FORMULA = /(?:[A-Z][a-z]?(?:_\{?\d+\}?|[₀-₉]+|\d+)?){2,}/;
/** Written as only mathematics is. */
const MATHEMATICS = /\\(?:d?frac|sum|sqrt|int|lim|log|ln|sin|cos|tan|approx|infty)(?![a-zA-Z])/;
/**
 * Whether a line may hold a reaction, its signs to be found in the print: a sign and chemistry, or a formula of elements
 * with no mathematics. A statistics formula's fraction bars, with what is over and under them, were taken for a long
 * equals sign with its conditions.
 */
const mayBeReaction = (text: string) => MAYBE.test(text) && (CHEMISTRY.test(text) || FORMULA.test(text) && !MATHEMATICS.test(text));

/** What is between a bracket and the one that closes it, and where that is. */
function bracketed(text: string, open: number): { body: string; end: number } | undefined {
  const [from, to] = text[open] === "[" ? ["[", "]"] : ["{", "}"];
  for (let at = open, depth = 0, braces = 0; at < text.length; at++) {
    if (text[at] === "\\") { at++; continue; }
    if (from === "[") { if (text[at] === "{") braces++; else if (text[at] === "}") braces--; }
    if (braces) continue;
    if (text[at] === from) depth++;
    else if (text[at] === to && !--depth) return { body: text.slice(open + 1, at).trim(), end: at + 1 };
  }
  return undefined;
}

function writtenSigns(text: string): WrittenSign[] {
  const found: WrittenSign[] = [];
  for (const match of text.matchAll(LABELLED)) {
    const next = (at: number) => at + /^\s*/.exec(text.slice(at))![0].length;
    let at = next(match.index + match[0].length);
    const under = text[at] === "[" ? bracketed(text, at) : undefined;
    if (under) at = next(under.end);
    const over = text[at] === "{" ? bracketed(text, at) : undefined;
    // One that is not whole cannot be told from what is after it.
    if (!over) return [];
    found.push({ start: match.index, end: over.end, command: match[0], over: over.body, under: under?.body ?? "", labelled: true });
  }
  for (const match of text.matchAll(PLAIN)) if (!found.some(sign => match.index >= sign.start && match.index < sign.end)) {
    found.push({ start: match.index, end: match.index + match[0].length, command: match[0], over: "", under: "", labelled: false });
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Whether a place in the words is in a formula. */
function inFormula(text: string, place: number): boolean {
  let inside = false;
  for (let at = 0; at < place; at++) {
    if (text[at] === "\\") at++;
    else if (text[at] === "$") { inside = !inside; if (text[at + 1] === "$") at++; }
  }
  return inside;
}

/** What a condition says, however it is written: "\text{850℃}" is "$850^{\circ}\mathrm{C}$". */
const says = (label: string) => label.normalize("NFKC").replace(/\^?\s*\{?\s*\\(?:circ|degree)\s*\}?/g, "°").replace(/\\[a-zA-Z]+/g, "").replace(/[\s{}$\\,，、;；~]/g, "");
/** A condition as it was read on its own, for a formula; undefined where it cannot be put in one as plain words. */
function asLabel(words: string | undefined): string | undefined {
  const plain = (words ?? "").replace(/\^\s*\{?\s*\\circ\s*\}?\s*(?:\\(?:text|mathrm)\s*\{\s*C\s*\}|C)/g, "℃").replace(/\\(?:text|mathrm)\s*\{([^{}]*)\}/g, "$1")
    .replace(/°\s*C/g, "℃").replace(/\$/g, "").replace(/\s+/g, " ").replace(/[\s.。,，、;；]+$/, "").trim();
  return plain && plain.length <= 30 && !/[\\{}^_%#&~<>|]/.test(plain) ? `\\text{${plain}}` : undefined;
}

/** A sign as it is printed, or undefined where what was read does not settle what is over and under it. */
function settled(sign: PrintedSign, written: WrittenSign, over: string | undefined, under: string | undefined): string | undefined {
  // "⇌" with conditions is common; its barbs can be too small to see.
  if (/rightleftharpoons|leftrightarrow/.test(written.command) && written.labelled) return undefined;
  if (!written.labelled && sign.kind === "arrow" && !/→|⟶|arrow|\\to/.test(written.command)) return undefined;
  const labels = [written.over, written.under].filter(says), printed = [sign.over, sign.under].filter(Boolean).length;
  let result: [string | undefined, string | undefined] = [written.over, written.under];
  const match = (words: string | undefined) => words && says(words) ? labels.find(label => says(label) === says(words)) : undefined;
  if (printed > labels.length) {
    const read = [over, under].map((words, at) => (at ? sign.under : sign.over) ? match(words) ?? asLabel(words) : "");
    // Every condition that was there already is one of those read.
    if (read.some(label => label === undefined) || labels.some(label => !read.includes(label))) return undefined;
    result = [read[0], read[1]];
  } else if (printed === 1 && labels.length === 1) result = sign.over ? [labels[0], ""] : ["", labels[0]];
  else if (printed === 2 && match(over) === written.under && match(under) === written.over && says(written.over) !== says(written.under)) result = [written.under, written.over];
  return `${sign.kind === "equals" ? "\\xlongequal" : "\\xrightarrow"}${result[1] ? `[${result[1]}]` : ""}{${result[0]}}`;
}

const MOST_READ = 24;

/**
 * The blocks with the signs of their reactions as printed. OCR reads a long equals sign as an arrow or "⇌", leaves out
 * what is over or under one or puts them the wrong way round, and both readings of a page can agree on it. What the sign
 * is can be seen in its lines; its conditions are read on their own (`read`, given their place on the page) where there
 * are more of them than in the words, or two. A block with another number of signs is left as it is, and one where this
 * does not settle its signs too: `unsure` has those with more conditions printed than read.
 */
export async function settleReactionSigns(layouts: readonly OcrLayout[], pixels: Uint8Array, size: PageSize, type: number, read: (box: OcrBox) => Promise<string | undefined>): Promise<{ layouts: OcrLayout[]; unsure: OcrLayout[] }> {
  const unsure: OcrLayout[] = [];
  let left = MOST_READ;
  // A few small words come back as nothing now and then.
  const readTwice = async (box: OcrBox) => await read(box) || read(box);
  const changed = await Promise.all(layouts.map(async (layout): Promise<OcrLayout> => {
    if (!["text", "display_formula"].includes(layout.type) || !layout.text || !mayBeReaction(layout.text)) return layout;
    const all = writtenSigns(layout.text), labelled = all.filter(sign => sign.labelled);
    const signs = printedSigns(pixels, size, type, pixelBox(layout.box, size), labelled.length > 0);
    if (!signs.length) return layout;
    // Those on one line are read from its left.
    signs.sort((a, b) => Math.abs(a.rect.y - b.rect.y) > type ? a.rect.y - b.rect.y : a.rect.x - b.rect.x);
    const written = [labelled, all].find(list => list.length === signs.length);
    const keep = () => { if (signs.length > labelled.length) unsure.push(layout); return layout; };
    if (!written) return keep();
    let text = layout.text;
    const places = signs.map((sign, at) => [sign.over, sign.under].filter(Boolean).length > Math.min(1, [written[at].over, written[at].under].filter(says).length) ? [sign.over, sign.under] : []);
    left -= places.flat().filter(Boolean).length;
    if (left < 0) return keep();
    const words = await Promise.all(places.map(([over, under]) => Promise.all([over && readTwice(over), under && readTwice(under)])));
    let open = false;
    for (let at = signs.length - 1; at >= 0; at--) {
      const sign = written[at], next = settled(signs[at], sign, words[at][0] || undefined, words[at][1] || undefined);
      if (next === undefined) { open = true; continue; }
      if (next === text.slice(sign.start, sign.end)) continue;
      text = text.slice(0, sign.start) + (inFormula(text, sign.start) ? next : `$${next}$`) + text.slice(sign.end);
    }
    const result = text === layout.text ? layout : { ...layout, text };
    if (open) unsure.push(result);
    return result;
  }));
  return { layouts: changed, unsure };
}
