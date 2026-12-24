import type { TikzPlace, TikzSegment } from "@chalklee/tikz";

/** Places are on the drawing, in pt, with y pointing down. */
export type Place = TikzPlace;
export type Path = TikzSegment[];

export const at = (x: number, y: number): Place => ({ x, y });
export const plus = (a: Place, b: Place) => at(a.x + b.x, a.y + b.y);
export const minus = (a: Place, b: Place) => at(a.x - b.x, a.y - b.y);
export const times = (a: Place, k: number) => at(a.x * k, a.y * k);
export const mix = (a: Place, b: Place, t: number) => at(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
export const away = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y);
export const dot = (a: Place, b: Place) => a.x * b.x + a.y * b.y;
export const cross = (a: Place, b: Place) => a.x * b.y - a.y * b.x;
export const unit = (from: Place, to: Place) => { const length = away(from, to); return length < 1e-9 ? at(0, 0) : times(minus(to, from), 1 / length); };
export const left = (v: Place) => at(v.y, -v.x);
export const line = (a: Place, b: Place): Path => [{ type: "M", to: a }, { type: "L", to: b }];
export const polygon = (spots: readonly Place[]): Path => [...spots.map((to, i): TikzSegment => ({ type: i ? "L" : "M", to })), { type: "Z", to: spots[0] }];

const KAPPA = 0.5522847498;
export function circle({ x, y }: Place, r: number): Path {
  const k = r * KAPPA, start = at(x + r, y);
  return [
    { type: "M", to: start }, { type: "C", c1: at(x + r, y - k), c2: at(x + k, y - r), to: at(x, y - r) }, { type: "C", c1: at(x - k, y - r), c2: at(x - r, y - k), to: at(x - r, y) },
    { type: "C", c1: at(x - r, y + k), c2: at(x - k, y + r), to: at(x, y + r) }, { type: "C", c1: at(x + k, y + r), c2: at(x + r, y + k), to: start }, { type: "Z", to: start }
  ];
}
/** The arc around `center` from one direction to another, the shorter way. */
export function arc(center: Place, r: number, from: number, to: number): Path {
  const turn = Math.atan2(Math.sin(to - from), Math.cos(to - from)), count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9)), step = turn / count, reach = 4 / 3 * Math.tan(step / 4) * r;
  const on = (angle: number) => at(center.x + r * Math.cos(angle), center.y + r * Math.sin(angle)), along = (angle: number) => at(-Math.sin(angle) * reach, Math.cos(angle) * reach);
  return [{ type: "M", to: on(from) }, ...Array.from({ length: count }, (_, i): TikzSegment => { const a = from + i * step, b = a + step; return { type: "C", c1: plus(on(a), along(a)), c2: minus(on(b), along(b)), to: on(b) }; })];
}

/** One stretch of a path: a straight line, or a curve with its two control points. */
export interface Stretch { from: Place; to: Place; c1?: Place; c2?: Place }
export const stretches = (path: Path): Stretch[] => path.flatMap((segment, i) => segment.type === "M" || segment.type !== "C" && away(path[i - 1].to, segment.to) < 1e-6 ? [] : [{ from: path[i - 1].to, ...(segment.type === "C" ? { c1: segment.c1, c2: segment.c2 } : {}), to: segment.to }]);
export const parts = (path: Path): Path[] => path.reduce<Path[]>((all, segment) => { if (segment.type === "M" || !all.length) all.push([]); all[all.length - 1].push(segment); return all; }, []);
export const isLine = (path: Path) => path.length === 2 && path[1].type === "L";
export const isClosed = (path: Path) => path[path.length - 1]?.type === "Z" || path.length > 2 && away(path[0].to, path[path.length - 1].to) < 0.05;
export const ends = (path: Path): [Place, Place] => [path[0].to, path[path.length - 1].to];

export function on({ from, to, c1, c2 }: Stretch, t: number): Place {
  if (!c1 || !c2) return mix(from, to, t);
  const s = 1 - t, a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t;
  return at(a * from.x + b * c1.x + c * c2.x + d * to.x, a * from.y + b * c1.y + c * c2.y + d * to.y);
}
/** The stretch between two places along it. */
function between({ from, to, c1, c2 }: Stretch, t0: number, t1: number): Stretch {
  if (!c1 || !c2) return { from: mix(from, to, t0), to: mix(from, to, t1) };
  const cut = (one: Required<Stretch>, t: number, first: boolean): Required<Stretch> => {
    const a = mix(one.from, one.c1, t), b = mix(one.c1, one.c2, t), c = mix(one.c2, one.to, t), d = mix(a, b, t), e = mix(b, c, t), m = mix(d, e, t);
    return first ? { from: one.from, c1: a, c2: d, to: m } : { from: m, c1: e, c2: c, to: one.to };
  };
  const rest = cut({ from, to, c1, c2 }, t0, false);
  return cut(rest, t0 < 1 ? (t1 - t0) / (1 - t0) : 0, true);
}
export const pathOf = (all: readonly Stretch[]): Path => all.flatMap(({ from, to, c1, c2 }, i): Path => [...(i && away(all[i - 1].to, from) < 1e-6 ? [] : [{ type: "M" as const, to: from }]), c1 && c2 ? { type: "C", c1, c2, to } : { type: "L", to }]);

/** The part of a path between two places along it, each a number of stretches and a share of the next. On a closed one it may go on past the end. */
export function slice(path: Path, from: number, to: number): Path {
  const all = stretches(path), n = all.length, out: Stretch[] = [];
  for (let k = Math.floor(from); k < to - 1e-9; k++) {
    const t0 = Math.max(0, from - k), t1 = Math.min(1, to - k);
    if (t1 - t0 > 1e-9) out.push(between(all[k % n], t0, t1));
  }
  return pathOf(out);
}

const STEPS = 16;
/** A path as places close to each other, each with where along the path it is. */
export function traced(path: Path, steps = STEPS): { place: Place; along: number; joined: boolean }[] {
  return stretches(path).flatMap((stretch, k, all) => {
    const n = stretch.c1 ? steps : 1, joined = k > 0 && away(all[k - 1].to, stretch.from) < 1e-6;
    return Array.from({ length: joined ? n : n + 1 }, (_, i) => { const t = (joined ? i + 1 : i) / n; return { place: on(stretch, t), along: k + t, joined: joined || i > 0 }; });
  });
}
interface SideOfPath { a: Place; b: Place; from: number; to: number }
const kept = new WeakMap<Path, SideOfPath[]>();
/** A path as short straight sides. */
export function sidesOf(path: Path, steps = STEPS): SideOfPath[] {
  const known = steps === STEPS && kept.get(path);
  if (known) return known;
  const sides = traced(path, steps).flatMap((spot, i, all) => spot.joined && i ? [{ a: all[i - 1].place, b: spot.place, from: all[i - 1].along, to: spot.along }] : []);
  if (steps === STEPS) kept.set(path, sides);
  return sides;
}
export const lengthOf = (path: Path) => sidesOf(path).reduce((sum, { a, b }) => sum + away(a, b), 0);

export function nearestOnSide(p: Place, a: Place, b: Place): { place: Place; t: number; away: number } {
  const v = minus(b, a), length = dot(v, v), t = length ? Math.max(0, Math.min(1, dot(minus(p, a), v) / length)) : 0, place = mix(a, b, t);
  return { place, t, away: away(p, place) };
}
/** The place of a path that is nearest, and where along it that is. */
export function nearest(path: Path, p: Place): { place: Place; along: number; away: number } | null {
  let best: { place: Place; along: number; away: number } | null = null;
  for (const { a, b, from, to } of sidesOf(path)) { const found = nearestOnSide(p, a, b); if (!best || found.away < best.away) best = { place: found.place, along: from + (to - from) * found.t, away: found.away }; }
  return best;
}
/** Where the endless lines a–b and c–d meet. */
export function meeting(a: Place, b: Place, c: Place, d: Place): Place | null {
  const u = minus(b, a), v = minus(d, c), turn = cross(u, v);
  return Math.abs(turn) < 1e-6 * Math.max(1e-9, Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) ? null : mix(a, b, cross(minus(c, a), v) / turn);
}
/** Where a path meets others, or comes within `reach` of an end of them, as places along it. */
export function crossings(path: Path, others: readonly Path[], reach = 0.3): number[] {
  const own = sidesOf(path), found: number[] = [];
  for (const other of others) {
    for (const { a, b } of sidesOf(other)) for (const side of own) {
      const u = minus(side.b, side.a), v = minus(b, a), turn = cross(u, v);
      if (Math.abs(turn) < 1e-6 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) continue;
      const w = minus(a, side.a), t = cross(w, v) / turn, s = cross(w, u) / turn;
      if (t >= -1e-6 && t <= 1 + 1e-6 && s >= -1e-6 && s <= 1 + 1e-6) found.push(side.from + (side.to - side.from) * t);
    }
    if (!isClosed(other)) for (const end of ends(other)) { const near = nearest(path, end); if (near && near.away < reach) found.push(near.along); }
  }
  return found.sort((a, b) => a - b).filter((one, i, all) => !i || one - all[i - 1] > 1e-3);
}

/** The same open path, from the end that is nearer to a place. */
export const startingAt = (path: Path, spot: Place): Path => isClosed(path) || away(ends(path)[0], spot) <= away(ends(path)[1], spot) ? path : pathOf(stretches(path).reverse().map(({ from, to, c1, c2 }) => ({ from: to, to: from, c1: c2, c2: c1 })));

export interface Box { x0: number; y0: number; x1: number; y1: number }
export function boxOf(places: readonly Place[]): Box {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const { x, y } of places) { box.x0 = Math.min(box.x0, x); box.y0 = Math.min(box.y0, y); box.x1 = Math.max(box.x1, x); box.y1 = Math.max(box.y1, y); }
  return box;
}
export const centerOf = ({ x0, y0, x1, y1 }: Box) => at((x0 + x1) / 2, (y0 + y1) / 2);
export const moved = (path: Path, by: Place): Path => path.map(segment => segment.type === "C" ? { type: "C", c1: plus(segment.c1, by), c2: plus(segment.c2, by), to: plus(segment.to, by) } : { ...segment, to: plus(segment.to, by) });
export function inside({ x, y }: Place, outline: readonly Place[]): boolean {
  let yes = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) { const a = outline[i], b = outline[j]; if (a.y > y !== b.y > y && x < a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)) yes = !yes; }
  return yes;
}
/** The center and radius of a path that is one whole circle. */
export function roundOf(path: Path): { center: Place; r: number } | null {
  if (!isClosed(path) || parts(path).length > 1 || !path.some(({ type }) => type === "C")) return null;
  const spots = traced(path).map(({ place }) => place), box = boxOf(spots), center = centerOf(box), r = (box.x1 - box.x0) / 2;
  return spots.every(spot => Math.abs(away(spot, center) - r) < 0.02 * r + 0.02) ? { center, r } : null;
}
/** The `d` of an SVG path, on a screen that shows the drawing `k` times as large from `origin` on. */
export function drawn(path: Path, { k, x, y }: { k: number; x: number; y: number } = { k: 1, x: 0, y: 0 }): string {
  const put = (p: Place) => `${Math.round((p.x * k + x) * 100) / 100} ${Math.round((p.y * k + y) * 100) / 100}`;
  return path.map(segment => segment.type === "C" ? `C${put(segment.c1)} ${put(segment.c2)} ${put(segment.to)}` : segment.type === "Z" ? "Z" : segment.type + put(segment.to)).join("");
}
