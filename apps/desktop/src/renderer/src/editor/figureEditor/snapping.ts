import type { TikzPart } from "@chalklee/tikz";
import { away, cross, ends, isClosed, isLine, meeting, minus, mix, nearestOnSide, plus, roundOf, sidesOf, stretches, times, unit, at as place, type Path, type Place } from "./geometry";

export type SnapKind = "end" | "crossing" | "center" | "middle" | "foot" | "parallel" | "line" | "level" | "upright";
export interface Snap extends Place {
  kind: SnapKind;
  /** What it lines up with, to light it up. */
  with: Path[];
}
interface Spot extends Place { kind: "end" | "center"; keys: Set<string> }
interface Side { a: Place; b: Place; key: string; straight: boolean }
/** What there is on a drawing to line up with. */
export interface Guides { spots: Spot[]; sides: Side[]; paths: ReadonlyMap<string, Path> }

/** Circles smaller than this, in pt, mark a point. */
export const DOT = 3;
const SAME = 0.05, MOST_SIDES = 6_000;
/** The sine of how far off level, upright, parallel or square a line may be to be made so. */
const NEARLY = 0.045;

export function guidesOf(all: readonly TikzPart[], points: readonly Place[]): Guides {
  const spots: Spot[] = [], sides: Side[] = [], paths = new Map<string, Path>();
  const put = ({ x, y }: Place, kind: Spot["kind"], key?: string) => {
    let spot = spots.find(other => away(other, { x, y }) < SAME);
    if (!spot) spots.push(spot = { x, y, kind, keys: new Set() });
    if (key) spot.keys.add(key); else spot.keys.add("");
  };
  for (const point of points) put(point, "end");
  for (const { key, kind, path } of all) {
    if (kind !== "path" || !path.length || sides.length > MOST_SIDES) continue;
    paths.set(key, path);
    const round = roundOf(path);
    if (round) put(round.center, "center", key);
    if (round && round.r < DOT) continue;
    const runs = stretches(path);
    for (const { a, b } of sidesOf(path, 12)) if (away(a, b) > 1e-3) sides.push({ a, b, key, straight: !runs.some(({ c1 }) => c1) });
    if (round) continue;
    // Where a curve starts and ends counts, not the places it is made of.
    if (runs.length <= 8 || runs.every(({ c1 }) => !c1)) for (const run of runs) { put(run.from, "end", key); put(run.to, "end", key); }
    else for (const end of ends(path)) put(end, "end", key);
  }
  return { spots, sides, paths };
}

export interface SnapFrom {
  /** The other end of what is drawn. */
  from?: Place;
  /** What is being changed cannot line up with itself. */
  without?: ReadonlySet<string>;
  /** Lets what is drawn from `from` be parallel or square to other lines as well. */
  directions?: boolean;
}

/**
 * Where something drawn by hand at a place goes: to the end of a line, a crossing, a middle or the foot of the
 * perpendicular from `from` within `reach`, or else onto a line, or level, upright, parallel or square seen from `from`.
 */
export function snapped({ spots, sides, paths }: Guides, spot: Place, reach: number, { from, without = new Set(), directions = false }: SnapFrom = {}): Snap | null {
  const usable = sides.filter(({ key }) => !without.has(key)), near = usable.filter(({ a, b }) => nearestOnSide(spot, a, b).away <= reach);
  const lit = (...keys: string[]) => [...new Set(keys)].flatMap(key => paths.get(key) ?? []).length ? [...new Set(keys)].flatMap(key => { const path = paths.get(key); return path ? [path] : []; }) : [];
  let best = null as { snap: Snap; cost: number } | null;
  /** A larger `weight` lets others at nearly the same place go first. */
  const offer = (found: Place, kind: SnapKind, weight: number, keys: string[]) => {
    const cost = away(found, spot);
    if (cost <= reach && (!best || cost * weight < best.cost) && !(from && away(found, from) < 0.5)) best = { snap: { x: found.x, y: found.y, kind, with: lit(...keys) }, cost: cost * weight };
  };
  for (const { x, y, kind, keys } of spots) { const others = [...keys].filter(key => !without.has(key)); if (others.length) offer({ x, y }, kind, kind === "end" ? 0.7 : 1, others); }
  near.forEach((one, i) => near.slice(i + 1).forEach(other => {
    if (Math.abs(cross(minus(one.b, one.a), minus(other.b, other.a))) < 0.05 * away(one.a, one.b) * away(other.a, other.b)) return;
    const met = meeting(one.a, one.b, other.a, other.b);
    if (met && nearestOnSide(met, one.a, one.b).away < SAME && nearestOnSide(met, other.a, other.b).away < SAME) offer(met, "crossing", 0.9, [one.key, other.key]);
  }));
  for (const { a, b, key, straight } of near) {
    if (!straight || away(a, b) < 12) continue;
    offer(mix(a, b, 0.5), "middle", 1.2, [key]);
    if (from && nearestOnSide(from, a, b).away > DOT) {
      const along = unit(a, b), foot = plus(a, times(along, (from.x - a.x) * along.x + (from.y - a.y) * along.y));
      if (nearestOnSide(foot, a, b).away < SAME) offer(foot, "foot", 1.1, [key]);
    }
  }
  if (best) return best.snap;

  const nearestSide = near.map(side => ({ side, ...nearestOnSide(spot, side.a, side.b) })).sort((one, other) => one.away - other.away)[0];
  const length = from ? away(from, spot) : 0;
  if (from && length > 2 * reach) {
    const heading = unit(from, spot);
    let way: { along: Place; kind: SnapKind; key?: string; off: number } | null = null;
    const turn = (along: Place, kind: SnapKind, key?: string) => { const off = Math.abs(cross(heading, along)); if (off < NEARLY && (!way || off < way.off - 1e-3)) way = { along, kind, key, off }; };
    turn(place(1, 0), "level"); turn(place(0, 1), "upright");
    if (directions) for (const { a, b, key, straight } of usable) if (straight && away(a, b) > 20) { const along = unit(a, b); turn(along, "parallel", key); turn(place(-along.y, along.x), "foot", key); }
    const found = way as { along: Place; kind: SnapKind; key?: string } | null;
    if (found) {
      const sign = Math.sign(heading.x * found.along.x + heading.y * found.along.y) || 1, end = plus(from, times(found.along, sign * length)), keys = found.key ? [found.key] : [];
      // Straight and up to the line that is there.
      if (nearestSide && Math.abs(cross(minus(nearestSide.side.b, nearestSide.side.a), found.along)) > 0.05 * away(nearestSide.side.a, nearestSide.side.b)) {
        const met = meeting(from, end, nearestSide.side.a, nearestSide.side.b);
        if (met && nearestOnSide(met, nearestSide.side.a, nearestSide.side.b).away < SAME && away(met, spot) <= 2 * reach) return { ...met, kind: found.kind, with: lit(nearestSide.side.key, ...keys) };
      }
      if (!nearestSide) return { ...end, kind: found.kind, with: lit(...keys) };
    }
  }
  return nearestSide ? { ...nearestSide.place, kind: "line", with: lit(nearestSide.side.key) } : null;
}

/** What to call it beside the pointer. */
export const SNAP_NAMES: Record<SnapKind, string> = { end: "端点", crossing: "交点", center: "圆心", middle: "中点", foot: "垂直", parallel: "平行", line: "线上", level: "水平", upright: "竖直" };

/** The ends of straight lines and curves that come together at a place, and how each is held. */
export interface Corner { at: Place; held: { key: string; end: "start" | "end" }[] }
export function cornersOf(all: readonly TikzPart[]): Corner[] {
  const corners: Corner[] = [];
  for (const { key, kind, path } of all) {
    if (kind !== "path" || path.length < 2 || isClosed(path) || !isLine(path) && stretches(path).length > 40) continue;
    ends(path).forEach((spot, i) => {
      const known = corners.find(corner => away(corner.at, spot) < 0.4), held = { key, end: i ? "end" as const : "start" as const };
      if (known) known.held.push(held); else corners.push({ at: spot, held: [held] });
    });
  }
  return corners;
}
