import type { ParagraphStyle, WordTabStop } from "../model";
import type { Binary } from "./binary";

export const paperScale = 96 / 10160;
export const defaultTextSize = 10.5 * 96 / 72;

/** Indents are a sparse dictionary. Only accept a complete ordered sequence
 * accounting for every index used by the paragraph styles. The first entry
 * is the empty default. Bound the search even on malformed style streams. */
export function indentStyles(data: Binary, end: number, references: Set<number>) {
  const empty = { table: new Map<number, number[]>(), end: 0 };
  if (data.byte(8) < 0x2d || !references.size) return empty;
  let budget = 16384;
  for (let start = end - 7; start >= Math.max(20, end - 65536) && budget > 0; start--) {
    if (data.word(start + 4) || data.byte(start + 6)) continue;
    const count = data.word(start), last = data.word(start + 2);
    if (count < 2 || count < references.size || count > last + 1 || last > 4096 || start + 4 + count * 3 > end) continue;
    let pos = start + 4, previous = -1;
    const table = new Map<number, number[]>();
    while (pos + 3 <= end && table.size < count && --budget > 0) {
      const key = data.word(pos), mask = data.byte(pos + 2);
      if (key <= previous || key > last || mask > 63) break;
      pos += 3;
      const fields = [];
      for (let bit = 1; bit <= 32; bit *= 2) {
        if (!(mask & bit)) fields.push(0);
        else {
          if (pos + 2 > end) break;
          fields.push(data.signedWord(pos));
          pos += 2;
        }
      }
      if (fields.length < 6) break;
      table.set(key, fields); previous = key;
    }
    if (previous === last && table.size === count && [...references].every(key => table.has(key))) return { table, end: pos };
  }
  return empty;
}

/** Leading and minimum pitch accept negative absolute distances. */
export function paragraphLength(size: number, value: number) {
  return value < 0 ? -value * paperScale : size * value / 100;
}

/** Extra leading is split above and below the text. Indents use
 * tenths of a millimetre or hundredths of an em. */
export function paragraphMetrics(size: number, pitch: number, indents?: number[], leading?: number): ParagraphStyle {
  const length = (value: number) => paragraphLength(size, value);
  const linePixels = Math.max(length(pitch), leading === undefined ? 0 : size + length(leading));
  const line = linePixels >= 4 && linePixels <= 600 ? linePixels : size * 1.5;
  if (!indents) return { linePixels: line };
  const [indent, left, right, before, after] = indents.map(v => v < 0 ? -v * size / 100 : v * 40 * paperScale);
  return { linePixels: line, left, right, indent, before, after };
}

/** EE aligns faces by their baselines, taking the largest ascent and
 * descent separately after truncating each to a 64-unit grid. The symbol
 * face for leaders and inline math uses a 1005:216 ascent/descent ratio. */
export function mixedLineHeight(size: number, pitch: number, ascent: number, descent: number, leading = pitch - size) {
  if (!(ascent > 0 && descent > 0 && pitch >= size && Number.isFinite(ascent + descent))) return pitch;
  const em = Math.floor(size / paperScale), pad = Math.floor(Math.min(pitch - size, leading) / paperScale / 2);
  const snap = (fraction: number) => Math.floor((fraction * em + pad) / 64) * 64;
  const text = ascent / (ascent + descent), symbol = 1005 / (1005 + 216);
  const above = Math.max(snap(text), snap(symbol)), below = Math.max(snap(1 - text), snap(1 - symbol));
  return Math.max(pitch, (above + below) * paperScale);
}

/** A numbered frame already includes its own leading. Match the
 * ascent and descent independently, using the same baseline for the
 * number and the title. Only the uncovered text strut needs padding. */
export function framePadding(height: number, baseline: number, size: number, pitch: number, ascent: number) {
  const above = size * ascent + (pitch - size) / 2;
  return { top: Math.max(0, above - baseline), bottom: Math.max(0, pitch - above - (height - baseline)) };
}

/** Fixed-size question records give the height of an answer area in
 * hundredths of a line. The question IDs in paragraph trailers can have
 * gaps. Only accept the complete, ordered form with known record flags. */
export function answerSpaces(data: Binary, end: number) {
  const empty = new Map<number, number>();
  if (data.byte(8) < 0x35) return empty;
  let budget = 16384;
  for (let p = Math.max(20, end - 262144); p + 29 <= end && budget > 0; p++) {
    if (data.word(p + 6) !== 7 || data.int(p + 8)) continue;
    const count = data.word(p), last = data.word(p + 2);
    if (!count || count > 8192 || count > last + 1 || p + 4 + count * 25 > end) continue;
    let previous = -1;
    const result = new Map<number, number>();
    for (let i = 0; i < count && --budget > 0; i++) {
      const at = p + 4 + i * 25;
      const key = data.word(at), lines = data.word(at + 21);
      if (key <= previous || key > last || data.word(at + 2) !== 7 || data.word(at + 19) !== 1
          || data.word(at + 23) !== 100 || lines > 10000) break;
      result.set(key, lines / 100);
      previous = key;
    }
    if (result.size === count && previous === last) return result;
  }
  return empty;
}

interface Frame {
  fill?: number; ink?: number; width: number; dash: number; rounded: boolean; withIndent: boolean;
}

/** The dictionaries between the indents and bullet styles contain tab
 * stops, drop caps and paragraph boxes, in that order. Check both ends
 * so a damaged optional field cannot shift the rest of the style sheet. */
export function paragraphDetails(data: Binary, start: number, end: number) {
  if (!start || start >= end) return;
  let p = start;
  function read<T>(entry: () => T) {
    if (p + 4 > end) throw new RangeError();
    const count = data.word(p), last = data.word(p + 2), table = new Map<number, T>();
    p += 4;
    if (!count || count > 4096 || count > last + 1) throw new RangeError();
    let previous = -1;
    for (let i = 0; i < count; i++) {
      if (p + 2 > end) throw new RangeError();
      const key = data.word(p);
      if (key <= previous || key > last) throw new RangeError();
      previous = key;
      p += 2;
      table.set(key, entry());
    }
    if (previous !== last || p > end) throw new RangeError();
    return table;
  }
  try {
    const tabs = read(() => {
      const count = data.byte(p++), stops: WordTabStop[] = [];
      if (p + count * 4 > end) throw new RangeError();
      for (let i = 0; i < count; i++, p += 4) {
        const position = (data.int(p) & 0xffffff) * paperScale, flags = data.byte(p + 3);
        const align = flags & 3;
        if (align > 2 || position > 5000) continue;
        stops.push({ position, align: align === 2 ? "center" : align ? "right" : "left",
          leader: (flags & 0xe0) === 0x20 ? "dot" : undefined });
      }
      return stops;
    });
    read(() => { p += 6; }); // drop-cap settings
    const frames = read((): Frame | undefined => {
      const mask = data.word(p);
      p += 2;
      if (mask & 0xc000) throw new RangeError();
      const sizes = [4, 4, 1, 4, 1, 2, 2, 2, 4, 2, 2, 1, 2, 2];
      const values = sizes.map((size, index) => {
        if (!(mask & (1 << index))) return;
        p += size;
        if (p > end) throw new RangeError();
        return size === 4 ? data.int(p - size) : size === 2 ? data.word(p - size) : data.byte(p - 1);
      });
      const [background, secondary, , , flags = 0, pen = 0, corner = 0, weight = 0, ink, , , mode] = values;
      const fill = background ?? (mode === 2 ? secondary : undefined);
      if (!(flags & 3)) return { fill, width: 0, dash: 0, rounded: false, withIndent: false };
      if ((flags & 3) !== 1 || ink === undefined || weight > 5000) return;
      return { fill, ink, width: weight * paperScale, dash: pen & 15, rounded: !!corner, withIndent: !!(flags & 64) };
    });
    if (p === end) return { tabs, frames };
  } catch { return; }
}
