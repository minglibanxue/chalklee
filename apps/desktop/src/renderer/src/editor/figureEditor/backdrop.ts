import type { TikzPart } from "@chalklee/tikz";
import { away, dot, minus, stretches, unit, type Place } from "./geometry";

/** A straight stretch of a part. */
export interface Side { a: Place; b: Place; key: string; look: string }
export const sidesOfPart = ({ key, path, dash, width, color }: TikzPart): Side[] =>
  stretches(path).flatMap(({ from, to, c1 }) => c1 || away(from, to) < 1e-3 ? [] : [{ a: from, b: to, key, look: `${dash} ${width} ${color}` }]);

/** Sides that lie one beside the other like the lines of squared paper: alike in length, evenly apart. */
interface Rows { along: Place; across: Place; from: number; length: number; rows: { off: number; sides: Side[] }[] }

const FEWEST = 3, TOGETHER = 7;

/** Whether places follow each other evenly. One line in between may be missing or look different, as where an axis is. */
function evenly(offs: readonly number[]): boolean {
  const gaps = offs.slice(1).map((off, i) => off - offs[i]), least = Math.min(...gaps);
  return least > 2 && gaps.every(gap => [1, 2].some(times => Math.abs(gap - times * least) < 0.08 * least + 0.3));
}

function rowsOf(sides: readonly Side[]): Rows[] {
  const all: Rows[] = [];
  for (const side of sides) {
    const way = unit(side.a, side.b), along = way.x < -1e-6 || Math.abs(way.x) <= 1e-6 && way.y < 0 ? { x: -way.x, y: -way.y } : way, across = { x: -along.y, y: along.x };
    const from = Math.min(dot(side.a, along), dot(side.b, along)), length = away(side.a, side.b), off = dot(side.a, across);
    let rows = all.find(one => dot(one.along, along) > 0.9999 && Math.abs(one.from - from) < 1 && Math.abs(one.length - length) < 1);
    if (!rows) all.push(rows = { along, across, from, length, rows: [] });
    const row = rows.rows.find(one => Math.abs(one.off - off) < 0.5);
    if (row) row.sides.push(side); else rows.rows.push({ off, sides: [side] });
  }
  return all.filter(({ rows }) => rows.length >= FEWEST).map(one => ({ ...one, rows: one.rows.sort((a, b) => a.off - b.off) })).filter(({ rows }) => evenly(rows.map(({ off }) => off)));
}

/** The lines of squared paper a figure is drawn on. A line of the figure that lies on one of them is not among them. */
export function backdropOf(sides: readonly Side[]): Set<Side> {
  const found = new Set<Side>(), all = rowsOf(sides);
  const spans = (one: Rows, other: Rows) => {
    const offs = other.rows.map(({ off }) => off * dot(other.across, one.along)), low = Math.min(...offs), high = Math.max(...offs);
    return low > one.from - 1 && high < one.from + one.length + 1 && high - low > 0.6 * one.length;
  };
  for (const one of all) {
    if (!all.some(other => Math.abs(dot(one.along, other.along)) < 0.01 && one.rows.length + other.rows.length >= TOGETHER && spans(one, other) && spans(other, one))) continue;
    const looks = new Map<string, number>();
    for (const { sides: here } of one.rows) for (const look of new Set(here.map(side => side.look))) looks.set(look, (looks.get(look) ?? 0) + 1);
    for (const { sides: here } of one.rows) {
      const most = Math.max(...here.map(({ look }) => looks.get(look)!));
      for (const side of here) if (looks.get(side.look) === most) found.add(side);
    }
  }
  return found;
}

/** Whether a side is a short stroke across the middle of another, as equal sides are marked with. */
export function isStroke({ a, b, key }: Side, sides: readonly Side[], text: number): boolean {
  const long = away(a, b), middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (long > 1.2 * text) return false;
  return sides.some(other => {
    const whole = away(other.a, other.b), along = unit(other.a, other.b), to = minus(middle, other.a), at = dot(to, along);
    return other.key !== key && whole > 2 * long && at > 0.1 * whole && at < 0.9 * whole && Math.abs(to.x * along.y - to.y * along.x) < 0.15 * long && Math.abs(dot(along, unit(a, b))) < 0.5;
  });
}
