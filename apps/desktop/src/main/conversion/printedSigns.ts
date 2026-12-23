import type { PixelRect } from "./crop";
import { centredIn, joinRects, type InkShape, type PageSize } from "./pageInk";

export type Sign = "+" | "-" | "×" | "÷" | "=";
export interface PrintedSign { sign: Sign; rect: PixelRect }

const bottom = (rect: PixelRect) => rect.y + rect.height, right = (rect: PixelRect) => rect.x + rect.width;
const middle = (rect: PixelRect) => rect.x + rect.width / 2, level = (rect: PixelRect) => rect.y + rect.height / 2;

/** Whether one shape is a plus, a cross of one stroke across and one down, or a times, a cross of two slanted ones. */
function crossOf(shape: InkShape, type: number, pixels: Uint8Array, size: PageSize): Sign | undefined {
  const { x, y, width, height } = shape;
  if (Math.min(width, height) < type * .3 || Math.max(width, height) > type * 1.15 || width / height < .65 || width / height > 1.5) return undefined;
  const rows = new Array<number>(height).fill(0), columns = new Array<number>(width).fill(0);
  let corners = 0, inCorners = 0, ink = 0, slanted = 0;
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const at = ((y + row) * size.width + x + column) * 4;
    if (pixels[at + 3] <= 32 || Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) >= 140) continue;
    rows[row]++; columns[column]++; ink++;
    const across = (column + .5) / width, down = (row + .5) / height;
    if (Math.min(Math.abs(across - down), Math.abs(across + down - 1)) <= .2) slanted++;
  }
  if (!ink || ink > width * height * .55) return undefined;
  for (const [left, top] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    let found = 0;
    for (let row = 0; row < Math.ceil(height * .3); row++) for (let column = 0; column < Math.ceil(width * .3); column++) {
      const at = ((y + (top ? height - 1 - row : row)) * size.width + x + (left ? width - 1 - column : column)) * 4;
      if (pixels[at + 3] > 32 && Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) < 140) found++;
    }
    inCorners += found;
    if (found) corners++;
  }
  const row = rows.indexOf(Math.max(...rows)), column = columns.indexOf(Math.max(...columns));
  const centred = (at: number, length: number) => at >= length * .3 && at <= length * .7;
  if (rows[row] >= width * .8 && columns[column] >= height * .8 && centred(row, height) && centred(column, width) && inCorners <= ink * .1) return "+";
  // The letters s, x and A and many characters have ink in all four corners too, but not only from corner to corner.
  const square = Math.min(width, height) >= type * .55 && width / height >= .8 && width / height <= 1.25;
  return square && corners === 4 && rows[row] < width * .7 && columns[column] < height * .7 && inCorners >= ink * .25 && slanted >= ink * .95 ? "×" : undefined;
}

/**
 * A plus whose lower or upper stroke is broken off: its bar still has one stroke on it, and the other goes on from
 * there after a small gap. The dots of a division sign both stand clear of its bar and are shorter than a stroke.
 */
function brokenPlus(shape: InkShape, inside: readonly InkShape[], type: number, pixels: Uint8Array, size: PageSize): PixelRect | undefined {
  const { x, y, width, height } = shape;
  if (width < type * .6 || width > type * 1.15 || height < type * .3 || height > type * .8) return undefined;
  const rows = new Array<number>(height).fill(0), columns = new Array<number>(width).fill(0);
  let ink = 0;
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const at = ((y + row) * size.width + x + column) * 4;
    if (pixels[at + 3] > 32 && Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) < 140) { rows[row]++; columns[column]++; ink++; }
  }
  const bar = rows.indexOf(Math.max(...rows)), stroke = columns.indexOf(Math.max(...columns));
  if (rows[bar] < width * .8 || columns[stroke] < height * .75 || stroke < width * .3 || stroke > width * .7 || ink > width * height * .6) return undefined;
  const down = bar > height * .6, up = bar < height * .4;
  if (!down && !up) return undefined;
  // Away from the bar only the stroke is printed: a letter or a character has more.
  if (rows.some((count, row) => Math.abs(row - bar) > Math.max(2, type * .1) && count > width * .4)) return undefined;
  const rest = inside.find(other => other !== shape && other.width <= type * .36 && other.height >= type * .2 && other.height <= type * .6 && Math.abs(middle(other) - x - stroke) <= type * .15
    && (down ? other.y - bottom(shape) : y - bottom(other)) >= 0 && (down ? other.y - bottom(shape) : y - bottom(other)) <= type * .2);
  if (!rest) return undefined;
  const top = Math.min(y, rest.y), end = Math.max(bottom(shape), bottom(rest));
  return end - top >= width * .65 && end - top <= width * 1.4 ? { x, y: top, width, height: end - top } : undefined;
}

/**
 * The signs printed in a part of a page, line by line, told by their strokes: a plus is one shape, a division sign is
 * a bar between two dots. A minus is the least sure, as a division sign whose dots are lost looks the same.
 */
export function printedSigns(shapes: readonly InkShape[], rect: PixelRect, type: number, pixels: Uint8Array, size: PageSize): PrintedSign[] {
  const inside = shapes.filter(shape => centredIn(shape, rect, 2));
  const bars = inside.filter(shape => shape.width >= type * .35 && shape.width <= type * 1.3 && shape.height <= Math.max(3, type * .24) && shape.width >= shape.height * 2.5);
  const used = new Set<InkShape>(), found: PrintedSign[] = [];
  for (const bar of bars) {
    if (used.has(bar)) continue;
    const dot = (above: boolean) => inside.find(shape => shape !== bar && Math.max(shape.width, shape.height) <= type * .42 && Math.abs(middle(shape) - middle(bar)) <= type * .22
      && (above ? bar.y - bottom(shape) : shape.y - bottom(bar)) >= 0 && (above ? bar.y - bottom(shape) : shape.y - bottom(bar)) <= type * .5);
    const over = dot(true), under = dot(false);
    if (over && under) { for (const shape of [bar, over, under]) used.add(shape); found.push({ sign: "÷", rect: bar }); continue; }
    const pair = bars.find(other => other !== bar && !used.has(other) && Math.abs(middle(other) - middle(bar)) <= type * .25 && Math.abs(other.width - bar.width) <= type * .3
      && Math.abs(level(other) - level(bar)) >= type * .1 && Math.abs(level(other) - level(bar)) <= type * .5);
    if (pair) { used.add(bar); used.add(pair); found.push({ sign: "=", rect: bar.y < pair.y ? bar : pair }); continue; }
    used.add(bar);
    found.push({ sign: "-", rect: bar });
  }
  for (const shape of inside) {
    if (used.has(shape)) continue;
    const sign = crossOf(shape, type, pixels, size), broken = sign ? undefined : brokenPlus(shape, inside, type, pixels, size);
    if (sign) found.push({ sign, rect: shape });
    else if (broken) found.push({ sign: "+", rect: broken });
  }
  // Line by line: a line is what the shapes of its height overlap in, and the signs of each go from left to right.
  const lines = joinRects(inside.filter(shape => shape.height >= type * .5 && shape.height <= type * 1.7), 1e6, -type * .2).map(line => line.rect).sort((a, b) => a.y - b.y);
  const lineOf = (sign: PrintedSign) => {
    let best = 0, far = Infinity;
    lines.forEach((line, index) => { const away = Math.max(0, line.y - level(sign.rect), level(sign.rect) - bottom(line)); if (away < far) { far = away; best = index; } });
    return best;
  };
  return found.map(sign => ({ sign, line: lineOf(sign) })).sort((a, b) => a.line - b.line || a.sign.rect.x - b.sign.rect.x).map(item => item.sign);
}

/** The signs a reading has, with where each is written. */
export function readSigns(text: string): { sign: Sign; start: number; end: number }[] {
  return [...text.matchAll(/\\(times|div)(?![a-zA-Z])|[+\-−–×÷=]/g)].map(found => ({
    sign: found[1] === "times" ? "×" : found[1] === "div" ? "÷" : found[0] === "−" || found[0] === "–" ? "-" : found[0] as Sign,
    start: found.index, end: found.index + found[0].length
  }));
}

/** The signs of a reading lined up with the printed ones: pairs of places in the two rows, the same or not. */
function lineUp(read: readonly { sign: Sign }[], printed: readonly PrintedSign[]): [number, number][] {
  const n = read.length, m = printed.length;
  if (!n || !m || n * m > 400_000) return [];
  const width = m + 1, cost = new Float32Array((n + 1) * width), other = 1.1, alone = .8;
  for (let i = n; i >= 0; i--) for (let j = m; j >= 0; j--) {
    if (i === n && j === m) continue;
    const pair = i < n && j < m ? cost[(i + 1) * width + j + 1] + (read[i].sign === printed[j].sign ? 0 : other) : Infinity;
    cost[i * width + j] = Math.min(pair, i < n ? cost[(i + 1) * width + j] + alone : Infinity, j < m ? cost[i * width + j + 1] + alone : Infinity);
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    const here = cost[i * width + j];
    if (Math.abs(here - cost[(i + 1) * width + j + 1] - (read[i].sign === printed[j].sign ? 0 : other)) < 1e-3) pairs.push([i++, j++]);
    else if (Math.abs(here - cost[(i + 1) * width + j] - alone) < 1e-3) i++;
    else j++;
  }
  return pairs;
}

export interface CheckedSigns {
  /** Signs printed otherwise than read. */
  otherwise: { start: number; end: number; sign: Sign; printed: Sign }[];
  /** Where the signs are that are printed as read: an equation that does not come out with them is the book's. */
  confirmed: Set<number>;
  /** Where the signs that are the same in both are printed. */
  places: Map<number, PixelRect>;
}

/**
 * Compares the signs of a reading with the printed ones. The two rows are lined up, and a difference counts only
 * between signs that are the same on both sides of it. Only a plus, a times and a division sign look like nothing else.
 */
export function checkSigns(text: string, printed: readonly PrintedSign[]): CheckedSigns {
  const read = readSigns(text), pairs = lineUp(read, printed);
  const same = new Map(pairs.filter(([i, j]) => read[i].sign === printed[j].sign));
  const beside = (i: number, j: number) => ({ before: [1, 2].filter(step => same.get(i - step) === j - step).length, after: [1, 2].filter(step => same.get(i + step) === j + step).length });
  const sure = pairs.filter(([, j]) => "+×÷".includes(printed[j].sign));
  return {
    places: new Map([...same].filter(([i, j]) => same.get(i - 1) === j - 1 || same.get(i + 1) === j + 1).map(([i, j]) => [read[i].start, printed[j].rect])),
    otherwise: sure.filter(([i, j]) => {
      if (read[i].sign === printed[j].sign || read[i].sign === "=") return false;
    // The letter x has the strokes of a times: beside one, "ax^{2}+bx", that is what was seen.
    if (printed[j].sign === "×" && /[xX]/.test(text.slice(Math.max(0, read[i].start - 8), read[i].end + 4).replace(/\\[a-zA-Z]+/g, ""))) return false;
      const { before, after } = beside(i, j);
      return before + after >= 3 || before === 2 && i === read.length - 1 && j === printed.length - 1 || after === 2 && i === 0 && j === 0;
    }).map(([i, j]) => ({ start: read[i].start, end: read[i].end, sign: read[i].sign, printed: printed[j].sign })),
    // Where a printed sign is not seen, one of two alike next to each other may be lined up with the other's print.
    confirmed: new Set(sure.filter(([i, j]) => read[i].sign === printed[j].sign && same.get(i - 1) === j - 1 && same.get(i + 1) === j + 1).map(([i]) => read[i].start))
  };
}
