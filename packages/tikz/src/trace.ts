import { add, angleOf, bezier, Bounds, distance, KAPPA, mix, point, sub, times, type Point, type Segment } from "./geometry";

const unit = (from: Point, to: Point): Point => { const length = distance(from, to); return length < 1e-9 ? { x: 0, y: 0 } : times(sub(to, from), 1 / length); };

/** Splits a path into its subpaths. */
export function subpaths(path: readonly Segment[]): Segment[][] {
  const parts: Segment[][] = [];
  for (const segment of path) {
    if (segment.type === "M" || !parts.length) parts.push([]);
    parts[parts.length - 1].push(segment);
  }
  return parts;
}

/** How far a smooth curve's control points reach towards the neighbouring points, measured from TikZ's output. */
const SMOOTH = 0.27751;

/** The curves of a smooth line through every spot, from the first one on and back to it when it is a `cycle`. */
export function smoothCurves(spots: readonly Point[], cycle: boolean, tension = 0.5): Extract<Segment, { type: "C" }>[] {
  const n = spots.length, reach = (i: number): Point => {
    const before = cycle ? spots[(i + n - 1) % n] : spots[i - 1], after = cycle ? spots[(i + 1) % n] : spots[i + 1];
    return before && after ? times(sub(after, before), SMOOTH * tension) : point(0, 0);
  };
  return Array.from({ length: cycle ? n : n - 1 }, (_, i) => {
    const to = spots[(i + 1) % n];
    return { type: "C", c1: add(spots[i], reach(i)), c2: sub(to, reach((i + 1) % n)), to };
  });
}

const CURVE_STEPS = 12;

/** The parts of a path as points, with curves as short straight lines. */
export function flatten(path: readonly Segment[]): Point[][] {
  const out: Point[][] = [];
  for (const segment of path) {
    const last = out[out.length - 1];
    if (segment.type === "M" || !last) { out.push([segment.to]); continue; }
    const from = last[last.length - 1];
    if (segment.type === "C") for (let i = 1; i < CURVE_STEPS; i++) last.push(bezier(from, segment.c1, segment.c2, segment.to, i / CURVE_STEPS));
    last.push(segment.to);
  }
  return out;
}

/** The center and radius of a part that is one whole circle. */
export function circleOf(part: readonly Segment[]): { center: Point; radius: number } | null {
  if (!part.some(segment => segment.type === "C")) return null;
  const [spots] = flatten(part), box = new Bounds();
  for (const spot of spots) box.add(spot);
  const center = point((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2), radius = (box.maxX - box.minX) / 2, off = radius * 0.02;
  return distance(spots[0], spots[spots.length - 1]) <= off && spots.every(spot => Math.abs(distance(spot, center) - radius) <= off) ? { center, radius } : null;
}

/** Replaces corners that were asked to be round with curves. */
export function roundCorners(path: readonly Segment[]): Segment[] {
  if (!path.some(segment => (segment.type === "L" || segment.type === "Z") && segment.round)) return [...path];
  return subpaths(path).flatMap(part => {
    const closed = part[part.length - 1].type === "Z";
    const spots = part.map(segment => segment.to);
    // A line that is closed right after coming back to its start has no side of its own to close with.
    const closing = closed && distance(spots[spots.length - 2], spots[0]) < 1e-6 ? part.length - 1 : -1;
    const sides = part.map((segment, i) => ({ segment, i })).filter(({ i }) => i > 0 && i !== closing);
    const out: Segment[] = [];
    let start = spots[0];
    const corner = (at: Point, before: Point, after: Point, radius: number) => {
      const r = Math.min(radius, distance(before, at) / 2, distance(at, after) / 2);
      const into = unit(at, before), away = unit(at, after);
      return { enter: add(at, times(into, r)), c1: add(at, times(into, r * (1 - KAPPA))), c2: add(at, times(away, r * (1 - KAPPA))), leave: add(at, times(away, r)) };
    };
    const straight = (segment?: Segment) => segment?.type === "L" || segment?.type === "Z";
    const last = sides[sides.length - 1]?.segment, first = sides[0]?.segment;
    const wrap = closed && straight(last) && straight(first) && (last as { round?: number }).round;
    const closure = wrap ? corner(spots[0], spots[sides[sides.length - 1].i - 1], first!.to, wrap) : undefined;
    if (closure) start = closure.leave;
    out.push({ type: "M", to: start });
    sides.forEach(({ segment, i }, n) => {
      const next = sides[n + 1]?.segment;
      if (segment.type === "L" && segment.round && straight(next)) {
        const turn = corner(segment.to, spots[i - 1], next.to, segment.round);
        out.push({ type: "L", to: turn.enter }, { type: "C", c1: turn.c1, c2: turn.c2, to: turn.leave });
      } else if (n === sides.length - 1 && closure) out.push({ type: "L", to: closure.enter }, { type: "C", c1: closure.c1, c2: closure.c2, to: closure.leave });
      else if (segment.type !== "Z") out.push(segment);
    });
    if (closed) out.push({ type: "Z", to: start });
    return out;
  });
}

/** Shortens the end of an open path by `amount`, following its last segment. */
export function shortenEnd(path: Segment[], amount: number): Segment[] {
  const last = path[path.length - 1], from = path[path.length - 2]?.to;
  if (!amount || !from || last.type === "M" || last.type === "Z") return path;
  if (last.type === "L") {
    const length = distance(from, last.to);
    return length < 1e-6 ? path : [...path.slice(0, -1), { ...last, to: mix(last.to, from, Math.min(1, amount / length)) }];
  }
  // The part of the curve up to where it comes within `amount` of its end.
  let low = 0, high = 1;
  for (let i = 0; i < 30; i++) { const t = (low + high) / 2; if (distance(bezier(from, last.c1, last.c2, last.to, t), last.to) > amount) low = t; else high = t; }
  const a = mix(from, last.c1, low), b = mix(last.c1, last.c2, low), c = mix(last.c2, last.to, low), d = mix(a, b, low), e = mix(b, c, low);
  return [...path.slice(0, -1), { type: "C", c1: a, c2: d, to: mix(d, e, low) }];
}

/** The same open path drawn from its end to its start. */
export function reversed(path: readonly Segment[]): Segment[] {
  const out: Segment[] = [{ type: "M", to: path[path.length - 1].to }];
  for (let i = path.length - 1; i > 0; i--) {
    const segment = path[i], to = path[i - 1].to;
    out.push(segment.type === "C" ? { type: "C", c1: segment.c2, c2: segment.c1, to } : { type: "L", to });
  }
  return out;
}

/** The direction an open path arrives in at its end, in degrees. */
export function endAngle(path: readonly Segment[]): number {
  const last = path[path.length - 1], from = path[path.length - 2].to;
  const before = last.type === "C" ? [last.c2, last.c1, from].find(spot => distance(spot, last.to) > 1e-6) ?? from : from;
  return angleOf(sub(last.to, before));
}

export interface Brace { amplitude: number; raise: number; mirror: boolean; aspect: number }

/** Draws every straight side as a curly brace. Its shape was measured from TikZ's output. */
export function braces(path: readonly Segment[], { amplitude, raise, mirror, aspect }: Brace): Segment[] {
  const out: Segment[] = [];
  path.forEach((segment, i) => {
    if (segment.type === "M") return;
    const from = path[i - 1].to, length = distance(from, segment.to), along = unit(from, segment.to);
    if (length < 1e-6) return;
    const up = mirror ? { x: along.y, y: -along.x } : { x: -along.y, y: along.x };
    const tip = length * aspect, a = Math.min(amplitude, tip / 2, (length - tip) / 2), b = amplitude;
    const at = (x: number, y: number): Point => ({ x: from.x + along.x * x + up.x * (y + raise), y: from.y + along.y * x + up.y * (y + raise) });
    out.push(
      { type: "M", to: at(0, 0) },
      { type: "C", c1: at(0.15 * a, 0.3 * b), c2: at(0.5 * a, 0.5 * b), to: at(a, 0.5 * b) },
      { type: "L", to: at(tip - a, 0.5 * b) },
      { type: "C", c1: at(tip - 0.5 * a, 0.5 * b), c2: at(tip - 0.15 * a, 0.7 * b), to: at(tip, b) },
      { type: "C", c1: at(tip + 0.15 * a, 0.7 * b), c2: at(tip + 0.5 * a, 0.5 * b), to: at(tip + a, 0.5 * b) },
      { type: "L", to: at(length - a, 0.5 * b) },
      { type: "C", c1: at(length - 0.5 * a, 0.5 * b), c2: at(length - 0.15 * a, 0.3 * b), to: at(length, 0) }
    );
  });
  return out;
}
