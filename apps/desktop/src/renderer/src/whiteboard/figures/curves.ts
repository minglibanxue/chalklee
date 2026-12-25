import type { WhiteboardCurveMark } from "../../../../shared/whiteboard/types";
import { exactLatex, numberLatex, placeLatex, rounded } from "./exactNumber";
import { namesIn, worked, type Expr, type Meanings, type Worked } from "./expression";
import type { Condition, Piece, Statement } from "./statements";

export type Spot = [x: number, y: number];
/** The part of the plane shown, with how many units of the board one of its units takes. */
export interface View { xMin: number; xMax: number; yMin: number; yMax: number; ux: number; uy: number }

export type Conic =
  | { kind: "line" }
  | { kind: "circle" | "ellipse"; center: Spot; a: number; b: number; along: Spot }
  | { kind: "hyperbola"; center: Spot; a: number; b: number; along: Spot }
  /** `along` points from the vertex to the focus, `p` away. */
  | { kind: "parabola"; vertex: Spot; along: Spot; p: number }
  | { kind: "none" };

export interface Curve {
  lines: Spot[][];
  /** Where a curve given on part of the axis ends: a dot when the end belongs to it, a ring when not. */
  ends: { at: Spot; closed: boolean }[];
  /** 0 on the curve. */
  zero: Worked;
  /** The other coordinate as a function of `of`. */
  as?: { of: "x" | "y"; at: (t: number) => number };
  conic: Conic | null;
}

type Holds = (x: number, y: number) => boolean;
const RELATE = { "<": (a: number, b: number) => a < b, "<=": (a: number, b: number) => a <= b, ">": (a: number, b: number) => a > b, ">=": (a: number, b: number) => a >= b, "!=": (a: number, b: number) => a !== b };

export function holding(conditions: readonly Condition[], meanings: Meanings): Holds {
  const chains = conditions.map(({ parts, relations }) => ({ parts: parts.map(part => worked(part, meanings)), relations }));
  return (x, y) => chains.every(({ parts, relations }) => relations.every((relation, i) => RELATE[relation](parts[i](x, y), parts[i + 1](x, y))));
}

/** The numbers a letter is held between in the conditions, and whether they count. */
function boundsIn(conditions: readonly Condition[], letter: "x" | "y", meanings: Meanings): { at: number; closed: boolean }[] {
  const constant = (expr: Expr) => { const names = namesIn(expr, meanings.functions); return names.has("x") || names.has("y") ? null : worked(expr, meanings)(NaN, NaN); };
  return conditions.flatMap(({ parts, relations }) => relations.flatMap((relation, i) => {
    const [a, b] = [parts[i], parts[i + 1]], at = a.op === "name" && a.name === letter ? constant(b) : b.op === "name" && b.name === letter ? constant(a) : null;
    return at === null || !Number.isFinite(at) ? [] : [{ at, closed: relation === "<=" || relation === ">=" }];
  }));
}

const FINEST = 13, SHORT = 3;

/** A function drawn between two places, parted where it jumps, runs off or is not defined. */
export function sampled(f: (t: number) => number, from: number, to: number, perT: number, low: number, high: number, perV: number): [number, number][][] {
  const steps = Math.min(1600, Math.max(160, Math.ceil((to - from) * perT / 1.5))), room = high - low, floor = low - room, ceiling = high + room;
  const runs: [number, number][][] = [];
  let run: [number, number][] = [];
  const put = (t: number, v: number) => { run.push([t, Math.max(floor, Math.min(ceiling, v))]); };
  const stop = () => { if (run.length > 1) runs.push(run); run = []; };
  /** The last place where it is defined, going from one where it is to one where it is not. */
  const edge = (good: number, bad: number) => {
    for (let i = 0; i < 44; i++) { const middle = (good + bad) / 2; if (Number.isFinite(f(middle))) good = middle; else bad = middle; }
    return good;
  };
  const join = (t0: number, v0: number, t1: number, v1: number, depth: number) => {
    const away = v0 > ceiling && v1 > ceiling || v0 < floor && v1 < floor, long = !away && Math.abs(v1 - v0) * perV > SHORT;
    if (!long || depth >= FINEST) { if (long) stop(); put(t1, v1); return; }
    const middle = (t0 + t1) / 2, value = f(middle);
    if (Number.isFinite(value)) { join(t0, v0, middle, value, depth + 1); join(middle, value, t1, v1, depth + 1); return; }
    const left = edge(t0, middle), right = edge(t1, middle);
    put(left, f(left));
    stop();
    put(right, f(right));
    put(t1, v1);
  };
  let t0 = from, v0 = f(from);
  if (Number.isFinite(v0)) put(t0, v0);
  for (let i = 1; i <= steps; i++) {
    const t1 = from + (to - from) * i / steps, v1 = f(t1), was = Number.isFinite(v0), is = Number.isFinite(v1);
    if (was && is) join(t0, v0, t1, v1, 0);
    else if (was) { const last = edge(t0, t1); put(last, f(last)); stop(); }
    else if (is) { const first = edge(t1, t0); put(first, f(first)); put(t1, v1); }
    t0 = t1;
    v0 = v1;
  }
  stop();
  return runs;
}

const CELL = 4;

/** Where an equation holds, followed through a fine grid. */
export function traced(zero: Worked, view: View, holds: Holds = () => true): Spot[][] {
  const across = Math.max(8, Math.min(260, Math.ceil((view.xMax - view.xMin) * view.ux / CELL))), down = Math.max(8, Math.min(260, Math.ceil((view.yMax - view.yMin) * view.uy / CELL)));
  const dx = (view.xMax - view.xMin) / across, dy = (view.yMax - view.yMin) / down;
  // Off the places teachers draw through, so that curves cross the grid between its corners and not on them.
  const x0 = view.xMin - dx * 0.4131, y0 = view.yMin - dy * 0.3719, columns = across + 2, rows = down + 2;
  const values = new Float64Array(columns * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) values[j * columns + i] = zero(x0 + i * dx, y0 + j * dy);
  const places = new Map<number, Spot | null>();
  /** Where the curve crosses a side of a cell: `side` 0 goes right from corner (i, j), 1 goes up. */
  const crossing = (i: number, j: number, side: 0 | 1): number | null => {
    const key = (j * columns + i) * 2 + side;
    if (!places.has(key)) {
      const a = values[j * columns + i], b = side ? values[(j + 1) * columns + i] : values[j * columns + i + 1];
      let spot: Spot | null = null;
      if (Number.isFinite(a) && Number.isFinite(b) && a < 0 !== b < 0) {
        const at = (t: number): Spot => side ? [x0 + i * dx, y0 + (j + t) * dy] : [x0 + (i + t) * dx, y0 + j * dy];
        let low = 0, high = 1, value = Infinity;
        for (let n = 0; n < 14; n++) { const middle = (low + high) / 2, [x, y] = at(middle); value = zero(x, y); if (!Number.isFinite(value)) break; if (value < 0 === a < 0) low = middle; else high = middle; }
        // Where it goes to infinity and changes sign there is no curve.
        if (Math.abs(value) <= Math.min(Math.abs(a), Math.abs(b)) + 1e-9) spot = at((low + high) / 2);
      }
      places.set(key, spot);
    }
    return places.get(key) ? key : null;
  };
  const beside = new Map<number, number[]>(), tie = (a: number | null, b: number | null) => {
    if (a === null || b === null || a === b) return;
    const [ax, ay] = places.get(a)!, [bx, by] = places.get(b)!;
    if (!holds((ax + bx) / 2, (ay + by) / 2)) return;
    beside.set(a, [...beside.get(a) ?? [], b]);
    beside.set(b, [...beside.get(b) ?? [], a]);
  };
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < columns - 1; i++) {
    const found = [crossing(i, j, 0), crossing(i + 1, j, 1), crossing(i, j + 1, 0), crossing(i, j, 1)], met = found.filter(key => key !== null);
    if (met.length === 2) tie(met[0], met[1]);
    else if (met.length === 4) {
      const middle = zero(x0 + (i + 0.5) * dx, y0 + (j + 0.5) * dy) < 0, corner = values[j * columns + i] < 0;
      if (middle === corner) { tie(found[0], found[1]); tie(found[2], found[3]); } else { tie(found[0], found[3]); tie(found[1], found[2]); }
    }
  }
  const lines: Spot[][] = [], used = new Set<number>();
  const follow = (start: number) => {
    const line: Spot[] = [];
    let at: number | undefined = start, before = -1;
    while (at !== undefined && !used.has(at)) {
      used.add(at);
      line.push(places.get(at)!);
      const next: number | undefined = beside.get(at)!.find(key => key !== before && (!used.has(key) || key === start && line.length > 2));
      before = at;
      at = next;
    }
    if (at === start && line.length > 2) line.push(line[0]);
    if (line.length > 1) lines.push(line);
  };
  for (const [key, others] of beside) if (others.length === 1 && !used.has(key)) follow(key);
  for (const key of beside.keys()) if (!used.has(key)) follow(key);
  return lines;
}

/** What kind of conic, if any, a formula is 0 on, read from its values. */
export function conicOf(zero: Worked): Conic | null {
  const f = zero(0, 0), right = zero(1, 0), left = zero(-1, 0), up = zero(0, 1), under = zero(0, -1);
  const a = (right + left) / 2 - f, d = (right - left) / 2, c = (up + under) / 2 - f, e = (up - under) / 2, b = zero(1, 1) - a - c - d - e - f;
  const size = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d), Math.abs(e)), none = 1e-9 * size;
  if (!Number.isFinite(size + f) || !size) return null;
  for (const [x, y] of [[2, 3], [-3, 2], [0.5, -1.7], [4, -5], [-2.3, -3.1], [7, 1.3], [-11, 6.7]]) {
    const terms = [a * x * x, b * x * y, c * y * y, d * x, e * y, f];
    if (!(Math.abs(zero(x, y) - terms.reduce((sum, term) => sum + term, 0)) <= 1e-8 * terms.reduce((sum, term) => sum + Math.abs(term), 0))) return null;
  }
  if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) <= none) return { kind: "line" };
  const turn = 4 * a * c - b * b;
  if (Math.abs(turn) <= 1e-9 * size * size) {
    if (Math.abs(b) > none) return null;
    if (Math.abs(a) > none) {
      if (Math.abs(e) <= none) return null;
      const h = -d / (2 * a), k = (d * d / (4 * a) - f) / e, p = -e / (4 * a);
      return { kind: "parabola", vertex: [h, k], along: [0, Math.sign(p)], p: Math.abs(p) };
    }
    if (Math.abs(d) <= none) return null;
    const k = -e / (2 * c), h = (e * e / (4 * c) - f) / d, p = -d / (4 * c);
    return { kind: "parabola", vertex: [h, k], along: [Math.sign(p), 0], p: Math.abs(p) };
  }
  const x = (b * e - 2 * c * d) / turn, y = (b * d - 2 * a * e) / turn, rest = f + (d * x + e * y) / 2, angle = Math.abs(b) <= none ? 0 : Math.atan2(b, a - c) / 2, cos = Math.cos(angle), sin = Math.sin(angle);
  if (Math.abs(rest) <= 1e-9 * Math.max(size, Math.abs(f))) return null;
  const one = -rest / (a * cos * cos + b * cos * sin + c * sin * sin), two = -rest / (a * sin * sin - b * cos * sin + c * cos * cos), first: Spot = [cos, sin], second: Spot = [-sin, cos], center: Spot = [x, y];
  if (one <= 0 && two <= 0) return { kind: "none" };
  if (one > 0 && two > 0) {
    if (Math.abs(one - two) <= 1e-9 * one) return { kind: "circle", center, a: Math.sqrt(one), b: Math.sqrt(one), along: [1, 0] };
    return one > two ? { kind: "ellipse", center, a: Math.sqrt(one), b: Math.sqrt(two), along: first } : { kind: "ellipse", center, a: Math.sqrt(two), b: Math.sqrt(one), along: second };
  }
  return one > 0 ? { kind: "hyperbola", center, a: Math.sqrt(one), b: Math.sqrt(-two), along: first } : { kind: "hyperbola", center, a: Math.sqrt(two), b: Math.sqrt(-one), along: second };
}

function conicLines(conic: Conic, view: View, holds: Holds): Spot[][] | null {
  if (conic.kind === "none") return [];
  if (conic.kind !== "circle" && conic.kind !== "ellipse" && conic.kind !== "hyperbola") return null;
  const { center: [x, y], a, b, along: [cos, sin] } = conic, at = (u: number, v: number): Spot => [x + u * cos - v * sin, y + u * sin + v * cos];
  const all: Spot[][] = [];
  if (conic.kind === "hyperbola") {
    const reach = Math.max(...[[view.xMin, view.yMin], [view.xMax, view.yMin], [view.xMin, view.yMax], [view.xMax, view.yMax]].map(([cx, cy]) => Math.hypot(cx - x, cy - y))), most = Math.asinh(reach / Math.min(a, b)) + 0.2;
    for (const side of [1, -1]) all.push(Array.from({ length: 401 }, (_, i) => { const t = (i / 200 - 1) * most; return at(side * a * Math.cosh(t), b * Math.sinh(t)); }));
  } else all.push(Array.from({ length: 361 }, (_, i) => { const t = i / 180 * Math.PI; return i === 360 ? at(a, 0) : at(a * Math.cos(t), b * Math.sin(t)); }));
  return all.flatMap(line => partsHeld(line, holds));
}

/** The parts of a line where the conditions hold, up to where they stop. */
function partsHeld(line: readonly Spot[], holds: Holds): Spot[][] {
  const parts: Spot[][] = [];
  let part: Spot[] = [];
  const edge = (good: Spot, bad: Spot): Spot => { for (let i = 0; i < 30; i++) { const middle: Spot = [(good[0] + bad[0]) / 2, (good[1] + bad[1]) / 2]; if (holds(...middle)) good = middle; else bad = middle; } return good; };
  line.forEach((spot, i) => {
    const held = holds(...spot), before = line[i - 1];
    if (held) { if (!part.length && before) part.push(edge(spot, before)); part.push(spot); }
    else if (part.length) { part.push(edge(before, spot)); if (part.length > 1) parts.push(part); part = []; }
  });
  if (part.length > 1) parts.push(part);
  return parts;
}

/** For an equation in which y, or else x, stands only by itself or multiplied: that letter worked out. */
function solvedFor(zero: Worked): { of: "x" | "y"; at: (t: number) => number } | null {
  const tries = [-3.7, -1.3, 0.6, 2.9, 5.2];
  for (const of of ["x", "y"] as const) {
    const value = (t: number, v: number) => of === "x" ? zero(t, v) : zero(v, t);
    if (tries.every(t => {
      const none = value(t, 0), one = value(t, 1), step = one - none;
      return Number.isFinite(step) && step !== 0 && [2.5, -4, 11].every(v => Math.abs(value(t, v) - (none + step * v)) <= 1e-9 * (Math.abs(none) + Math.abs(step * v) + 1));
    })) return { of, at: t => { const none = value(t, 0); return -none / (value(t, 1) - none); } };
  }
  return null;
}

export function curveOf(statement: Extract<Statement, { kind: "function" | "equation" }>, meanings: Meanings, view: View): Curve {
  const asFunction = (of: "x" | "y", pieces: { at: (t: number) => number; conditions: Condition[] }[], conic: (zero: Worked) => Conic | null): Curve => {
    const held = pieces.map(({ at, conditions }) => ({ at, conditions, holds: holding(conditions, meanings) }));
    const inside = (holds: Holds, t: number, v: number) => of === "x" ? holds(t, v) : holds(v, t);
    const at = (t: number) => { for (const piece of held) { const v = piece.at(t); if (inside(piece.holds, t, v)) return v; } return NaN; };
    const [from, to, low, high, perT, perV] = of === "x" ? [view.xMin, view.xMax, view.yMin, view.yMax, view.ux, view.uy] : [view.yMin, view.yMax, view.xMin, view.xMax, view.uy, view.ux];
    const place = (t: number, v: number): Spot => of === "x" ? [t, v] : [v, t];
    const ends = held.flatMap(({ at: value, conditions, holds }) => boundsIn(conditions, of, meanings).flatMap(({ at: t, closed }) => {
      const near = 1e-6 * Math.max(1, Math.abs(t)), beside = [value(t - near), value(t + near)];
      if (![t - near, t + near].some((s, i) => Number.isFinite(beside[i]) && inside(holds, s, beside[i]))) return [];
      const v = Number.isFinite(value(t)) ? value(t) : Math.abs(beside[0] - beside[1]) < 1e-3 ? (beside[0] + beside[1]) / 2 : NaN;
      return Number.isFinite(v) ? [{ at: place(t, v), closed: closed && Number.isFinite(value(t)) && inside(holds, t, value(t)) }] : [];
    }));
    const together = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-5;
    const zero: Worked = of === "x" ? (x, y) => y - at(x) : (x, y) => x - at(y);
    return {
      lines: sampled(at, from, to, perT, low, high, perV).map(run => run.map(([t, v]) => place(t, v))),
      // Where one piece goes on from another there is no end.
      ends: ends.filter((end, i) => {
        const same = ends.filter(other => together(other.at, end.at));
        return same.length === 1 || same.every(({ closed }) => !closed) && ends.findIndex(other => together(other.at, end.at)) === i;
      }),
      zero, as: { of, at }, conic: conic(zero)
    };
  };
  if (statement.kind === "function") {
    const { of } = statement, pieces = statement.pieces.map(({ body, conditions }: Piece) => { const value = worked(body, meanings); return { at: of === "x" ? (t: number) => value(t, NaN) : (t: number) => value(NaN, t), conditions }; });
    const whole = pieces.length === 1 ? (of === "x" ? (x: number, y: number) => y - pieces[0].at(x) : (x: number, y: number) => x - pieces[0].at(y)) : null;
    return asFunction(of, pieces, () => whole && conicOf(whole));
  }
  const left = worked(statement.left, meanings), right = worked(statement.right, meanings), zero: Worked = (x, y) => left(x, y) - right(x, y), holds = holding(statement.conditions, meanings), conic = conicOf(zero);
  const lines = conic && conicLines(conic, view, holds);
  if (lines) return { lines, ends: [], zero, conic };
  const solved = solvedFor(zero);
  if (solved) return { ...asFunction(solved.of, [{ at: solved.at, conditions: statement.conditions }], () => conic) };
  return { lines: traced(zero, view, holds), ends: [], zero, conic };
}

/** The smallest or, with `sign` -1, largest value between two places. */
function lowest(f: (t: number) => number, from: number, to: number, sign = 1): number {
  const golden = (Math.sqrt(5) - 1) / 2;
  let a = from, b = to, c = b - golden * (b - a), d = a + golden * (b - a), atC = sign * f(c), atD = sign * f(d);
  for (let i = 0; i < 70 && b - a > 1e-13 * Math.max(1, Math.abs(a)); i++) {
    if (atC < atD) { b = d; d = c; atD = atC; c = b - golden * (b - a); atC = sign * f(c); } else { a = c; c = d; atC = atD; d = a + golden * (b - a); atD = sign * f(d); }
  }
  return (a + b) / 2;
}

/** A whole or short number close by, when it fits at least as well. */
function tidy(t: number, fits: (t: number) => boolean): number {
  for (const by of [1, 2, 10, 100, 1000, 1e5]) { const round = Math.round(t * by) / by; if (Math.abs(round - t) < 2e-7 * Math.max(1, Math.abs(t)) && fits(round)) return round; }
  return t;
}

/** Where a function is 0, the places where it only touches 0 included. */
export function rootsOf(g: (t: number) => number, from: number, to: number, count = 1500): number[] {
  const found: number[] = [], step = (to - from) / count, values = Array.from({ length: count + 1 }, (_, i) => g(from + i * step));
  const add = (t: number) => { if (!found.some(other => Math.abs(other - t) < step * 0.02)) found.push(t); };
  for (let i = 0; i <= count; i++) {
    const t = from + i * step, value = values[i], before = values[i - 1], after = values[i + 1];
    if (value === 0) { if (before !== 0 && after !== 0) add(tidy(t, s => g(s) === 0)); continue; }
    if (i < count && Number.isFinite(value) && Number.isFinite(after) && after !== 0 && value < 0 !== after < 0) {
      let low = t, high = t + step;
      for (let n = 0; n < 60; n++) { const middle = (low + high) / 2; if (g(middle) < 0 === value < 0) low = middle; else high = middle; }
      const root = (low + high) / 2;
      if (Math.abs(g(root)) <= 1e-5 * Math.max(Math.abs(value), Math.abs(after))) add(tidy(root, s => Math.abs(g(s)) <= Math.max(1e-12, Math.abs(g(root)) * 4)));
      continue;
    }
    if (i && i < count && Number.isFinite(before) && Number.isFinite(after) && before < 0 === value < 0 && after < 0 === value < 0 && Math.abs(value) <= Math.abs(before) && Math.abs(value) <= Math.abs(after)) {
      const least = lowest(s => Math.abs(g(s)), t - step, t + step);
      if (Math.abs(g(least)) <= 1e-7 * Math.max(Math.abs(before), Math.abs(after))) add(tidy(least, s => Math.abs(g(s)) <= Math.abs(g(least)) + 1e-12));
    }
  }
  return found.sort((a, b) => a - b);
}

/** Tops and bottoms of a function. */
export function turnsOf(f: (t: number) => number, from: number, to: number, count = 1500): Spot[] {
  const step = (to - from) / count, values = Array.from({ length: count + 1 }, (_, i) => f(from + i * step)), found: Spot[] = [];
  for (let i = 1; i < count; i++) {
    const [before, value, after] = [values[i - 1], values[i], values[i + 1]], t = from + i * step;
    if (![before, value, after].every(Number.isFinite)) continue;
    const top = value >= before && value >= after, bottom = value <= before && value <= after;
    if (top === bottom || value === before && value === after || value === before) continue;
    const at = tidy(lowest(f, t - step, t + step, top ? -1 : 1), s => (top ? f(s) - f(t) : f(t) - f(s)) >= -1e-12 * Math.max(1, Math.abs(value))), turn = f(at);
    if (Number.isFinite(turn) && Math.abs(turn - value) <= 4 * Math.max(Math.abs(value - before), Math.abs(value - after)) + 1e-9) found.push([at, tidy(turn, () => true)]);
  }
  return found;
}

export interface Straight { a: Spot; b: Spot; latex: string }
export interface Special { points: { at: Spot; latex: string }[]; lines: Straight[] }

/** mx + n as teachers write it. */
function linear(m: number, n: number): string {
  const slope = Math.abs(m - 1) < 1e-9 ? "" : Math.abs(m + 1) < 1e-9 ? "-" : exactLatex(m) ?? rounded(m), rest = exactLatex(Math.abs(n)) ?? rounded(Math.abs(n));
  if (Math.abs(m) < 1e-9) return `${n < 0 ? "-" : ""}${rest}`;
  return `${/[+-]/.test(slope.slice(1)) && !slope.startsWith("\\frac") ? `(${slope})` : slope}x${Math.abs(n) < 1e-9 ? "" : `${n < 0 ? "-" : "+"}${rest}`}`;
}

/** The whole line through a place, across the view. */
function across([x, y]: Spot, [dx, dy]: Spot, view: View): Straight {
  if (Math.abs(dx) < 1e-9 * Math.abs(dy)) return { a: [x, view.yMin], b: [x, view.yMax], latex: `x=${exactLatex(x) ?? rounded(x)}` };
  const m = dy / dx, n = y - m * x;
  return { a: [view.xMin, m * view.xMin + n], b: [view.xMax, m * view.xMax + n], latex: `y=${linear(m, n)}` };
}

const isIn = ([x, y]: Spot, view: View) => { const dx = (view.xMax - view.xMin) * 1e-9, dy = (view.yMax - view.yMin) * 1e-9; return x >= view.xMin - dx && x <= view.xMax + dx && y >= view.yMin - dy && y <= view.yMax + dy; };

/** Lines a function comes ever closer to. */
export function asymptotesOf(curve: Curve, view: View): Straight[] {
  if (curve.conic?.kind === "hyperbola") {
    const { center, a, b, along: [cos, sin] } = curve.conic;
    return [1, -1].map(side => across(center, [a * cos - side * b * sin, a * sin + side * b * cos], view));
  }
  if (!curve.as || curve.as.of !== "x" || curve.conic) return [];
  const { at } = curve.as, lines: Straight[] = [], put = (line: Straight) => { if (!lines.some(({ latex }) => latex === line.latex)) lines.push(line); };
  const width = view.xMax - view.xMin, count = 1500, value = (t: number) => { const v = at(t); return Number.isFinite(v) ? 1 / v : 0; };
  // Where it runs off in between, and where it stops being defined, as ln x does at 0.
  const places = [...rootsOf(value, view.xMin - width * 1e-4, view.xMax + width * 1.3e-4, count), ...curve.lines.flatMap(line => [line[0][0], line[line.length - 1][0]]).filter(t => t > view.xMin && t < view.xMax).map(t => tidy(t, () => true))];
  for (const t of places) {
    const beside = [1e-4, 1e-6, 1e-8].map(near => Math.max(...[t - near, t + near].map(s => Math.abs(at(s))).filter(Number.isFinite)));
    if (beside[0] < beside[1] * 0.999 && beside[1] < beside[2] * 0.999 && beside[2] - beside[1] > 0.5) put(across([t, 0], [0, 1], view));
  }
  for (const side of [1, -1]) {
    const far = [1e4, 1e5, 1e6].map(t => at(side * t));
    if (!far.every(Number.isFinite)) continue;
    const m = (far[2] - far[1]) / (side * 9e5), slope = Math.abs(m) < 1e-7 ? 0 : tidy(m, () => true), rest = far[2] - slope * side * 1e6, before = far[1] - slope * side * 1e5, first = far[0] - slope * side * 1e4;
    if (Math.abs(rest - before) > 1e-3 * Math.max(1, Math.abs(rest)) || Math.abs(before - first) > 1e-2 * Math.max(1, Math.abs(rest))) continue;
    const n = [1, 2, 10].map(by => Math.round(rest * by) / by).find(round => Math.abs(round - rest) < 2e-3) ?? rest;
    // A line, or a piece of a function that is one, is not its own asymptote.
    if ([0.4, 1.7, 7.3].every(t => Math.abs(at(side * t) - (slope * side * t + n)) < 1e-9)) continue;
    put(across([0, n], [1, slope], view));
  }
  return lines;
}

/** Where it is looked for whether a function turns or comes near a line at all. */
const AROUND: View = { xMin: -12, xMax: 12, yMin: -12, yMax: 12, ux: 25, uy: 25 };

/** The marks that make sense for a curve, in the order they are offered. */
export function marksFor(curve: Curve, others: number): WhiteboardCurveMark[] {
  const kind = curve.conic?.kind, axes: WhiteboardCurveMark[] = ["xAxis", "yAxis"], met: WhiteboardCurveMark[] = others ? ["crossing"] : [];
  switch (kind) {
    case "none": return [];
    case "line": return [...axes, ...met];
    case "circle": return ["center", ...axes, ...met];
    case "ellipse": return ["vertex", "focus", ...met];
    case "hyperbola": return ["vertex", "focus", "asymptote", ...met];
    case "parabola": return curve.as?.of === "x" ? ["vertex", "symmetry", ...axes, ...met] : ["vertex", "focus", "directrix", ...met];
    default: {
      if (curve.as?.of !== "x") return [...axes, ...met];
      const has = (mark: "vertex" | "asymptote") => { const { points, lines } = specialOf(curve, mark, [], AROUND); return points.length || lines.length ? [mark] : []; };
      return [...has("vertex"), ...axes, ...has("asymptote"), ...met];
    }
  }
}

export function markLabel(mark: WhiteboardCurveMark, curve: Curve): string {
  switch (mark) {
    case "vertex": return curve.conic ? "顶点" : "最高点和最低点";
    case "symmetry": return "对称轴";
    case "xAxis": return "与 x 轴交点";
    case "yAxis": return "与 y 轴交点";
    case "crossing": return "图像交点";
    case "center": return "圆心";
    case "focus": return "焦点";
    case "directrix": return "准线";
    case "asymptote": return "渐近线";
  }
}

/** Newton's steps to where both are 0. */
function meetingNear(f: Worked, g: Worked, [x, y]: Spot): Spot | null {
  for (let i = 0; i < 30; i++) {
    const h = 1e-6, a = f(x, y), b = g(x, y), ax = (f(x + h, y) - f(x - h, y)) / (2 * h), ay = (f(x, y + h) - f(x, y - h)) / (2 * h), bx = (g(x + h, y) - g(x - h, y)) / (2 * h), by = (g(x, y + h) - g(x, y - h)) / (2 * h), turn = ax * by - ay * bx;
    if (!Number.isFinite(turn) || Math.abs(turn) < 1e-14) return Math.abs(a) + Math.abs(b) < 1e-9 ? [x, y] : null;
    const dx = (a * by - ay * b) / turn, dy = (ax * b - a * bx) / turn;
    x -= dx;
    y -= dy;
    if (Math.hypot(dx, dy) < 1e-12) break;
  }
  return Math.abs(f(x, y)) + Math.abs(g(x, y)) < 1e-7 ? [tidy(x, () => true), tidy(y, () => true)] : null;
}

/** Where two curves meet or touch in the view. */
export function meetings(one: Curve, other: Curve, view: View): Spot[] {
  const [first, second] = one.as ? [one, other] : [other, one], found: Spot[] = [];
  const add = (spot: Spot) => { if (isIn(spot, view) && !found.some(([x, y]) => Math.abs(x - spot[0]) * view.ux < 0.5 && Math.abs(y - spot[1]) * view.uy < 0.5)) found.push(spot); };
  if (first.as) {
    const { of, at } = first.as, [from, to] = of === "x" ? [view.xMin, view.xMax] : [view.yMin, view.yMax], near = (to - from) * 1.7e-5;
    for (const t of rootsOf(t => { const v = at(t); return of === "x" ? second.zero(t, v) : second.zero(v, t); }, from - near, to + near)) { const v = tidy(at(t), () => true); add(of === "x" ? [t, v] : [v, t]); }
    return found;
  }
  for (const a of first.lines) for (let i = 1; i < a.length; i++) for (const b of second.lines) for (let j = 1; j < b.length; j++) {
    const [[x1, y1], [x2, y2], [x3, y3], [x4, y4]] = [a[i - 1], a[i], b[j - 1], b[j]];
    if (Math.max(x1, x2) < Math.min(x3, x4) || Math.max(x3, x4) < Math.min(x1, x2) || Math.max(y1, y2) < Math.min(y3, y4) || Math.max(y3, y4) < Math.min(y1, y2)) continue;
    const turn = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3), t = turn ? ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / turn : 0.5, spot = meetingNear(first.zero, second.zero, [x1 + t * (x2 - x1), y1 + t * (y2 - y1)]);
    if (spot && Math.abs(spot[0] - x1) * view.ux < 12 && Math.abs(spot[1] - y1) * view.uy < 12) add(spot);
  }
  return found;
}

/** Crossings with an axis in the view. */
function onAxis(curve: Curve, axis: "x" | "y", view: View): Spot[] {
  const [from, to] = axis === "x" ? [view.xMin, view.xMax] : [view.yMin, view.yMax], near = (to - from) * 1.7e-5;
  if (curve.as && curve.as.of !== axis) { const v = curve.as.at(0), spot: Spot = axis === "y" ? [0, v] : [v, 0]; return Number.isFinite(v) ? [[tidy(spot[0], () => true), tidy(spot[1], () => true)]] : []; }
  return rootsOf(t => axis === "x" ? curve.zero(t, 0) : curve.zero(0, t), from - near, to + near).map((t): Spot => axis === "x" ? [t, 0] : [0, t]);
}

/** What a mark shows on a curve. `all` finds points outside the view too. */
export function specialOf(curve: Curve, mark: WhiteboardCurveMark, others: readonly Curve[], view: View, { pi = false, all = false } = {}): Special {
  const { conic } = curve, places = (spots: Spot[]): Special => ({ points: spots.filter(spot => all || isIn(spot, view)).map(at => ({ at, latex: placeLatex(at, pi) })), lines: [] });
  const along = (from: Spot, [dx, dy]: Spot, by: number): Spot => [tidy(from[0] + dx * by, () => true), tidy(from[1] + dy * by, () => true)];
  switch (mark) {
    case "vertex": {
      if (conic?.kind === "parabola") return places([along(conic.vertex, [0, 0], 0)]);
      if (conic?.kind === "ellipse" || conic?.kind === "hyperbola") {
        const { center, a, b, along: way } = conic, ends = [along(center, way, a), along(center, way, -a)];
        return places(conic.kind === "ellipse" ? [...ends, along(center, [-way[1], way[0]], b), along(center, [-way[1], way[0]], -b)] : ends);
      }
      return curve.as?.of === "x" && !conic ? places(turnsOf(curve.as.at, view.xMin, view.xMax)) : { points: [], lines: [] };
    }
    case "symmetry": return conic?.kind === "parabola" ? { points: [], lines: [across(conic.vertex, conic.along, view)] } : { points: [], lines: [] };
    case "xAxis": return places(onAxis(curve, "x", view));
    case "yAxis": return places(onAxis(curve, "y", view));
    case "crossing": return places(others.flatMap(other => meetings(curve, other, view)));
    case "center": return conic?.kind === "circle" ? places([along(conic.center, [0, 0], 0)]) : { points: [], lines: [] };
    case "focus": {
      if (conic?.kind === "parabola") { const at = along(conic.vertex, conic.along, conic.p); return { points: [{ at, latex: `F${placeLatex(at)}` }], lines: [] }; }
      if (conic?.kind !== "ellipse" && conic?.kind !== "hyperbola") return { points: [], lines: [] };
      const c = Math.sqrt(conic.kind === "ellipse" ? conic.a ** 2 - conic.b ** 2 : conic.a ** 2 + conic.b ** 2), two = [along(conic.center, conic.along, -c), along(conic.center, conic.along, c)].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      return { points: two.map((at, i) => ({ at, latex: `F_${i + 1}${placeLatex(at)}` })), lines: [] };
    }
    case "directrix": return conic?.kind === "parabola" ? { points: [], lines: [across(along(conic.vertex, conic.along, -conic.p), [conic.along[1], conic.along[0]], view)] } : { points: [], lines: [] };
    case "asymptote": return { points: [], lines: asymptotesOf(curve, view) };
  }
}

/** The place on a curve closest to one beside it, for a mark kept where it was put as the curve changes. */
export function heldOn(curve: Curve, [x, y]: Spot): Spot | null {
  if (curve.as) { const { of, at } = curve.as, v = at(of === "x" ? x : y); return Number.isFinite(v) ? of === "x" ? [x, v] : [v, y] : null; }
  let at: Spot = [x, y];
  for (let i = 0; i < 40; i++) {
    const h = 1e-6, value = curve.zero(...at), dx = (curve.zero(at[0] + h, at[1]) - curve.zero(at[0] - h, at[1])) / (2 * h), dy = (curve.zero(at[0], at[1] + h) - curve.zero(at[0], at[1] - h)) / (2 * h), steep = dx * dx + dy * dy;
    if (!Number.isFinite(value + steep) || steep < 1e-18) return null;
    at = [at[0] - value * dx / steep, at[1] - value * dy / steep];
    if (Math.abs(value) / Math.sqrt(steep) < 1e-11) return at;
  }
  return Math.abs(curve.zero(...at)) < 1e-6 ? at : null;
}

export { numberLatex };
