import { between, distance, mix, sub, toLine, type Point, type Segment } from "./geometry";
import type { Element } from "./picture";
import { flatten } from "./trace";

/** How wide main lines should be where a picture is shown, in points, as they are in clear printed figures. */
export const MAIN_LINE_PT = 0.9;

/** How much of everything drawn the main lines make up at least, together with any wider ones. */
const SHARE = 0.1;
/** Lines beside each other keep a gap of at least this share of their width. */
const GAP = 0.6;
/** In points: lines with less than a hair between them touch, and only those this long beside each other count. */
const HAIR = 0.2, BESIDE = 2;
/** The cosine of the largest angle between lines that run beside each other. */
const ALIKE = 0.95;
/** How many pairs may be compared, so a huge picture cannot hold the app up. */
const BUDGET = 2_000_000;

/** Every line to be seen. White ones are there to cover what is behind them. */
const linesOf = (elements: readonly Element[]): { width: number; path: Segment[] }[] => elements.flatMap(element => {
  const stroke = element.type === "path" ? element.stroke : undefined;
  return element.type === "path" && stroke && stroke.width > 0 && stroke.opacity > 0 && stroke.color.some(part => part < 1) ? [{ width: stroke.width, path: element.path }] : [];
});

/**
 * How wide the main lines are, 0 when there are none. They are neither the commonest width, as hatching and grids are
 * often longer than the shape they are in, nor always the widest, which may be a short mark only.
 */
export function mainLineWidth(elements: readonly Element[]): number {
  const lengths = new Map<number, number>();
  let total = 0, drawn = 0;
  for (const { width, path } of linesOf(elements)) {
    const length = flatten(path).reduce((sum, spots) => spots.reduce((whole, spot, i) => whole + (i ? distance(spots[i - 1], spot) : 0), sum), 0);
    lengths.set(width, (lengths.get(width) ?? 0) + length);
    total += length;
  }
  for (const [width, length] of [...lengths].sort((a, b) => b[0] - a[0])) {
    drawn += length;
    if (total && drawn >= total * SHARE) return width;
  }
  return 0;
}

/** A straight piece of a line; `line` tells which one. */
interface Piece { a: Point; b: Point; width: number; line: number; left: number; right: number }

/**
 * The most times as wide lines can be drawn, up to `wanted`, for those that run beside each other to stay apart: two
 * short marks on a side must not become one. Lines that meet somewhere come close there anyway, so they do not count.
 * Below 1 only when that is wanted.
 */
export function fitLineScale(elements: readonly Element[], wanted: number): number {
  if (wanted <= 1) return wanted;
  const pieces: Piece[] = [];
  let lines = 0, widest = 0, pairs = 0;
  for (const { width, path } of linesOf(elements)) {
    widest = Math.max(widest, width);
    for (const spots of flatten(path)) {
      for (const [i, b] of spots.entries()) {
        const a = spots[i - 1];
        if (a && distance(a, b) > 1e-6) pieces.push({ a, b, width, line: lines, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x) });
      }
      lines++;
    }
  }
  pieces.sort((one, other) => one.left - other.left);

  const reach = wanted * widest * (1 + GAP), found = new Map<number, { meet: boolean; length: number; scale: number }>();
  for (const [i, one] of pieces.entries()) {
    const way = sub(one.b, one.a), length = distance(one.a, one.b);
    for (let j = i + 1; j < pieces.length && pieces[j].left <= one.right + reach; j++) {
      const other = pieces[j];
      if (one.line === other.line) continue;
      if (++pairs > BUDGET) return 1;
      const apart = between(one.a, one.b, other.a, other.b);
      if (apart > reach) continue;
      const key = Math.min(one.line, other.line) * lines + Math.max(one.line, other.line);
      const pair = found.get(key) ?? { meet: false, length: 0, scale: wanted }, width = (one.width + other.width) / 2;
      found.set(key, pair);
      if (apart < width + HAIR) pair.meet = true;
      const [start, end] = [other.a, other.b].map(spot => ((spot.x - one.a.x) * way.x + (spot.y - one.a.y) * way.y) / length);
      const first = Math.max(0, Math.min(start, end)), last = Math.min(length, Math.max(start, end));
      if (last <= first || Math.abs(end - start) < ALIKE * distance(other.a, other.b)) continue;
      const scale = toLine(mix(one.a, one.b, (first + last) / 2 / length), other.a, other.b) / (width * (1 + GAP));
      if (scale >= wanted) continue;
      pair.length += last - first;
      pair.scale = Math.min(pair.scale, scale);
    }
  }
  return Math.max(1, Math.min(wanted, ...[...found.values()].filter(({ meet, length }) => !meet && length >= BESIDE).map(({ scale }) => scale)));
}
