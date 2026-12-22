import type { TikzLook, TikzPart } from "@chalklee/tikz";
import { arc, away, cross, dot, ends, isClosed, left, lengthOf, line, meeting, minus, mix, nearest, nearestOnSide, crossings, plus, roundOf, slice, stretches, times, unit, type Path, type Place } from "./geometry";
import { DOT } from "./snapping";

export type MarkKind = "right" | "angle" | "ticks" | "parallel" | "brace" | "measure";
/** A sign ready to be put down: what it is made of, what it belongs to and where a text for it goes. */
export interface Mark { paths: { path: Path; look?: TikzLook }[]; with: Path[]; /** `out` leads away from the sign: the text begins there, however wide it is. */ label?: { at: Place; out: Place } }

interface Ray { along: Place; length: number; key: string }
const lined = ({ kind, path }: TikzPart) => kind === "path" && path.length > 1 && (roundOf(path)?.r ?? DOT) >= DOT;

/** Where lines meet near a place, and which ways they go from there. */
function meetings(all: readonly TikzPart[], spot: Place, reach: number): { at: Place; rays: Ray[] }[] {
  const sides = all.filter(lined).flatMap(({ key, path }) => stretches(path).flatMap(({ from, to, c1 }) => c1 || away(from, to) < 3 ? [] : [{ a: from, b: to, key }]));
  const near = sides.filter(({ a, b }) => nearestOnSide(spot, a, b).away < reach), spots: Place[] = [];
  const put = (place: Place | null) => { if (place && away(place, spot) < reach && !spots.some(other => away(other, place) < 0.5)) spots.push(place); };
  near.forEach((one, i) => near.slice(i + 1).forEach(other => {
    const met = meeting(one.a, one.b, other.a, other.b);
    if (met && nearestOnSide(met, one.a, one.b).away < 1 && nearestOnSide(met, other.a, other.b).away < 1) put(met);
  }));
  return spots.map(at => ({
    at, rays: near.flatMap(({ a, b, key }) => nearestOnSide(at, a, b).away < 1 ? [a, b].filter(end => away(end, at) > 2.5).map(end => ({ along: unit(at, end), length: away(at, end), key })) : [])
      .filter((ray, i, rays) => rays.findIndex(other => dot(other.along, ray.along) > 0.9998) === i)
  })).filter(({ rays }) => rays.length > 1).sort((a, b) => away(a.at, spot) - away(b.at, spot));
}

/** How long the sides of the sign of a right angle are: two short ones at a right angle, drawn as one. */
function squareSize(path: Path): number | null {
  if (path.length !== 3 || path.some(({ type }, i) => type !== (i ? "L" : "M"))) return null;
  const [a, b, c] = path.map(({ to }) => to), one = away(a, b), other = away(b, c);
  return one > 2 && one < 20 && Math.abs(one - other) < 0.2 * one && Math.abs(dot(unit(a, b), unit(b, c))) < 0.1 ? (one + other) / 2 : null;
}

/** Whether a line is itself a sign, such as a stroke across a side, the arc in an angle or the square in a right one: sides do not end at those. */
const isSign = (part: TikzPart, text: number) => { if (squareSize(part.path)) return true; const long = lengthOf(part.path); return !isClosed(part.path) && long < (stretches(part.path).some(({ c1 }) => c1) ? 4 : 1.6) * text; };

/** The part of a line around a place up to the points beside it, such as one half of a side with a point on it. */
function sideAt(all: readonly TikzPart[], points: readonly Place[], spot: Place, reach: number, text: number): { a: Place; b: Place; path: Path } | null {
  const signs = all.filter(part => lined(part) && isSign(part, text)), real = all.filter(part => lined(part) && !signs.includes(part));
  let best: { part: TikzPart; along: number; away: number } | null = null;
  for (const part of real.length ? real : signs) {
    if (part.fill !== "none" && !part.width) continue;
    const found = nearest(part.path, spot);
    if (found && found.away < reach && (!best || found.away < best.away)) best = { part, along: found.along, away: found.away };
  }
  if (!best) return null;
  const { part, along } = best, run = stretches(part.path)[Math.min(Math.floor(along), stretches(part.path).length - 1)], first = Math.floor(along);
  if (!run || run.c1) return null;
  const dots = all.flatMap(({ path, kind }) => { const round = kind === "path" ? roundOf(path) : null; return round && round.r < DOT ? [round.center] : []; });
  const touches = (some: readonly TikzPart[], point: Place) => some.some(({ path }) => (nearest(path, point)?.away ?? Infinity) < 0.4);
  const on = [...points.filter(point => !touches(signs, point) || touches(real.filter(other => other.key !== part.key), point)), ...dots].flatMap(point => { const near = nearest(part.path, point); return near && near.away < 0.4 ? [near.along] : []; });
  const stops = [...crossings(part.path, real.filter(other => other.key !== part.key).map(({ path }) => path)), ...on, first, first + 1].filter(one => one >= first - 1e-6 && one <= first + 1 + 1e-6);
  const before = Math.max(...stops.filter(one => one <= along)), after = Math.min(...stops.filter(one => one > along)), path = slice(part.path, before, after);
  return path.length > 1 ? { a: ends(path)[0], b: ends(path)[1], path } : null;
}

/** How large the signs of right angles are that are there already. */
function squareOf(all: readonly TikzPart[]): number | null {
  for (const { path, kind } of all) { const size = kind === "path" ? squareSize(path) : null; if (size) return size; }
  return null;
}

const degrees = (a: Place, b: Place) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180 / Math.PI;

/**
 * The sign that belongs where the pointer is: in the angle it is in, or on the side it is at. `text` is the size of the
 * letters, which signs are measured by, and `count` how many strokes or arcs it has.
 */
export function markAt(kind: MarkKind, count: number, all: readonly TikzPart[], points: readonly Place[], spot: Place, reach: number, text: number): Mark | null {
  if (kind === "right" || kind === "angle") {
    for (const { at, rays } of meetings(all, spot, Math.max(reach, 4 * text))) {
      const heading = unit(at, spot), pairs = rays.flatMap((one, i) => rays.slice(i + 1).map(other => ({ one, other, angle: degrees(one.along, other.along) })))
        .filter(({ one, other, angle }) => angle > 4 && angle < 176 && Math.abs(degrees(one.along, heading) + degrees(heading, other.along) - angle) < 0.5).sort((a, b) => kind === "right" ? Math.abs(a.angle - 90) - Math.abs(b.angle - 90) : a.angle - b.angle);
      const best = pairs[0];
      if (!best || kind === "right" && Math.abs(best.angle - 90) > 12) continue;
      const { one, other, angle } = best, lit = [line(at, plus(at, times(one.along, one.length))), line(at, plus(at, times(other.along, other.length)))];
      if (kind === "right") {
        const size = Math.min(squareOf(all) ?? 0.65 * text, one.length / 2, other.length / 2), a = plus(at, times(one.along, size)), b = plus(at, times(other.along, size));
        return { paths: [{ path: [{ type: "M", to: a }, { type: "L", to: plus(a, times(other.along, size)) }, { type: "L", to: b }] }], with: lit };
      }
      const r = Math.min(Math.max(1.1 * text, 0.75 * text / Math.max(0.2, Math.tan(angle * Math.PI / 360))), 0.7 * one.length, 0.7 * other.length), turn = (v: Place) => Math.atan2(v.y, v.x);
      return { paths: Array.from({ length: count }, (_, i) => ({ path: arc(at, r + 0.22 * text * i, turn(one.along), turn(other.along)) })), with: lit };
    }
    return null;
  }
  const side = sideAt(all, points, spot, kind === "ticks" || kind === "parallel" ? reach : Math.max(reach, 2.5 * text), text);
  return side && signOn(kind, count, side.a, side.b, spot, text, [side.path]);
}

/** A sign on the side between two places, on the side of it the pointer is at. */
export function signOn(kind: MarkKind, count: number, a: Place, b: Place, spot: Place, text: number, lit: Path[] = []): Mark | null {
  const length = away(a, b), along = unit(a, b), middle = mix(a, b, 0.5);
  if (length < 4) return null;
  if (kind === "ticks" || kind === "parallel") {
    const gap = 0.26 * text, half = 0.3 * text;
    return { with: lit, paths: Array.from({ length: count }, (_, i) => {
      const center = plus(middle, times(along, gap * (i - (count - 1) / 2))), up = times(left(along), half);
      if (kind === "ticks") return { path: line(plus(center, up), minus(center, up)) };
      const back = times(along, -0.42 * text), tip = plus(center, times(along, 0.21 * text)), out = times(left(along), 0.26 * text);
      return { path: [{ type: "M", to: plus(plus(tip, back), out) }, { type: "L", to: tip }, { type: "L", to: minus(plus(tip, back), out) }] };
    }) };
  }
  const up = cross(along, minus(spot, a)) < 0 ? left(along) : times(left(along), -1), on = (x: number, y: number) => plus(plus(a, times(along, x)), times(up, y));
  if (kind === "brace") {
    const raise = 0.3 * text, high = 0.55 * text, tip = length / 2, bend = Math.min(high, tip / 2), y = (share: number) => raise + share * high;
    return { with: lit, label: { at: on(tip, raise + high + 0.2 * text), out: up }, paths: [{ path: [
      { type: "M", to: on(0, y(0)) }, { type: "C", c1: on(0.15 * bend, y(0.3)), c2: on(0.5 * bend, y(0.5)), to: on(bend, y(0.5)) }, { type: "L", to: on(tip - bend, y(0.5)) },
      { type: "C", c1: on(tip - 0.5 * bend, y(0.5)), c2: on(tip - 0.15 * bend, y(0.7)), to: on(tip, y(1)) }, { type: "C", c1: on(tip + 0.15 * bend, y(0.7)), c2: on(tip + 0.5 * bend, y(0.5)), to: on(tip + bend, y(0.5)) },
      { type: "L", to: on(length - bend, y(0.5)) }, { type: "C", c1: on(length - 0.5 * bend, y(0.5)), c2: on(length - 0.15 * bend, y(0.3)), to: on(length, y(0)) }
    ] }] };
  }
  const high = 1.1 * text, foot = 0.2 * text, over = 0.25 * text;
  return { with: lit, label: { at: on(length / 2, high + 0.25 * text), out: up }, paths: [
    { path: line(on(0, high), on(length, high)), look: { arrows: { start: true, end: true } } }, { path: line(on(0, foot), on(0, high + over)) }, { path: line(on(length, foot), on(length, high + over)) }
  ] };
}

export const countable = (kind: MarkKind) => kind === "angle" || kind === "ticks" || kind === "parallel";
