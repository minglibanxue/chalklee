import type { TikzPart } from "@chalklee/tikz";
import { away, circle, cross, crossings, dot, ends, isClosed, isLine, lengthOf, line, meeting, minus, nearest, nearestOnSide, on, pathOf, plus, roundOf, slice, stretches, times, unit, type Path, type Place } from "./geometry";
import { curveAlong, steadied } from "./curves";
import { DOT } from "./snapping";

const drawnLines = (all: readonly TikzPart[], but?: string) => all.filter(({ key, kind, path }) => kind === "path" && key !== but && path.length > 1 && (roundOf(path)?.r ?? DOT) >= DOT).map(({ path }) => path);

/** A line without the stretch at a place, up to where others meet it on both sides; `rest` is empty when nothing is left. */
export function trimmed(part: TikzPart, all: readonly TikzPart[], spot: Place): { cut: Path; rest: Path } | null {
  const { path } = part, found = nearest(path, spot), n = stretches(path).length;
  if (!found || !n) return null;
  const meets = crossings(path, drawnLines(all, part.key));
  if (isClosed(path)) {
    if (meets.length < 2) return { cut: path, rest: [] };
    const next = meets.find(one => one > found.along) ?? meets[0] + n, before = [...meets].reverse().find(one => one <= found.along) ?? meets[meets.length - 1] - n;
    const from = (before + n) % n, length = next - before;
    return { cut: slice(path, from, from + length), rest: slice(path, next % n, next % n + n - length) };
  }
  const inner = meets.filter(one => one > 1e-3 && one < n - 1e-3), next = inner.find(one => one > found.along), before = [...inner].reverse().find(one => one <= found.along);
  const start = before === undefined ? [] : slice(path, 0, before), end = next === undefined ? [] : slice(path, next, n);
  // Arrow heads go with the ends of the last part.
  return { cut: slice(path, before ?? 0, next ?? n), rest: part.arrows?.start && !part.arrows.end ? [...end, ...start] : [...start, ...end] };
}

/** Moves one end of a line or curve; a curve bends along with it, less and less towards the other end. */
export function endMoved(path: Path, end: "start" | "end", to: Place): Path {
  const by = minus(to, ends(path)[end === "start" ? 0 : 1]);
  if (isLine(path)) return end === "start" ? [{ type: "M", to }, path[1]] : [path[0], { type: "L", to }];
  const last = path.length - 1;
  // Of straight sides only the last one follows.
  if (path.every(({ type }) => type !== "C")) return path.map((segment, i) => i === (end === "start" ? 0 : last) ? { ...segment, to } : segment);
  return path.map((segment, i) => {
    const share = (k: number) => times(by, end === "end" ? Math.max(0, k) / last : 1 - Math.max(0, k) / last);
    return segment.type === "C" ? { type: "C", c1: plus(segment.c1, share(i - 2 / 3)), c2: plus(segment.c2, share(i - 1 / 3)), to: plus(segment.to, share(i)) } : { ...segment, to: plus(segment.to, share(i)) };
  });
}

/** The places to hold a curve by, as numbers of stretches from its start: where it was drawn through, or some of them. */
export function holds(path: Path): number[] {
  const n = stretches(path).length;
  // One that is a single arc is bent by its middle.
  if (n === 1 && stretches(path)[0].c1) return [0, 0.5, 1];
  if (n <= 6) return Array.from({ length: n + 1 }, (_, i) => i);
  return Array.from({ length: 6 }, (_, i) => Math.round(i * n / 5));
}
/** Pulls a curve at one of its holds; it gives way up to the holds beside it and stays smooth. */
export function pulled(path: Path, hold: number, to: Place): Path {
  const all = stretches(path);
  if (hold % 1) {
    // Both control points move the middle by three quarters of what they move.
    const k = Math.floor(hold), by = times(minus(to, on(all[k], hold % 1)), 4 / 3);
    return pathOf(all.map((stretch, i) => i === k && stretch.c1 && stretch.c2 ? { ...stretch, c1: plus(stretch.c1, by), c2: plus(stretch.c2, by) } : stretch));
  }
  const by = minus(to, hold < all.length ? all[hold].from : all[hold - 1].to), spots = holds(path), i = spots.indexOf(hold), n = all.length, closed = isClosed(path);
  const before = i > 0 ? spots[i - 1] : hold, after = i < spots.length - 1 ? spots[i + 1] : hold;
  const share = (along: number) => {
    const inside = (x: number) => x === hold ? 1 : x < hold ? before < hold && x > before ? (1 + Math.cos(Math.PI * (hold - x) / (hold - before))) / 2 : 0 : after > hold && x < after ? (1 + Math.cos(Math.PI * (x - hold) / (after - hold))) / 2 : 0;
    // The start of a closed curve is its end as well.
    return closed && (hold === 0 || hold === n) ? Math.max(ringed(along, spots[1]), ringed(n - along, n - spots[spots.length - 2])) : inside(along);
  };
  const ringed = (x: number, width: number) => x < width ? (1 + Math.cos(Math.PI * x / width)) / 2 : 0;
  const shift = (spot: Place, along: number) => plus(spot, times(by, share(along)));
  let k = -1;
  return path.map(segment => {
    if (segment.type === "M") { k = Math.max(0, k); return { type: "M", to: shift(segment.to, k) }; }
    if (segment.type === "Z") return { type: "Z", to: shift(segment.to, 0) };
    const from = k++;
    return segment.type === "C" ? { type: "C", c1: plus(segment.c1, times(by, share(from))), c2: plus(segment.c2, times(by, share(from + 1))), to: shift(segment.to, from + 1) } : { type: "L", to: shift(segment.to, from + 1) };
  });
}

/** Both lines up to where they meet, each moving the end that is nearer to it. */
export function joined(one: Path, other: Path): { at: Place; paths: [Path, Path] } | null {
  if (!isLine(one) || !isLine(other)) return null;
  const spot = meeting(...ends(one), ...ends(other));
  if (!spot || away(spot, ends(one)[0]) > 4 * lengthOf(one) + 4 * lengthOf(other)) return null;
  const reached = (path: Path) => { const [a, b] = ends(path); return endMoved(path, away(a, spot) < away(b, spot) ? "start" : "end", spot); };
  const paths: [Path, Path] = [reached(one), reached(other)];
  return paths.every(path => lengthOf(path) > 1) ? { at: spot, paths } : null;
}

/** An end that stops just short of what it belongs to, or runs just past it. */
export interface Loose { key: string; end: "start" | "end"; from: Place; to: Place; kind: "gap" | "past" }
export function looseEnds(all: readonly TikzPart[], key: string, reach: number): Loose[] {
  const lines = all.filter(one => one.key === key && one.kind === "path" && one.fill === "none" && !isClosed(one.path) && !roundOf(one.path) && one.path.length > 1), others = all.filter(({ kind, path }) => kind === "path" && path.length > 1);
  const found: Loose[] = [];
  for (const { key, path, arrows } of lines) ends(path).forEach((spot, i) => {
    const end = i ? "end" as const : "start" as const, all = stretches(path), own = all[i ? all.length - 1 : 0], back = i ? own.from : own.to, along = unit(back, spot), far = Math.min(reach, away(back, spot) / 2);
    if (arrows?.[end] || own.c1) return;
    let best = null as { to: Place; kind: Loose["kind"]; cost: number } | null, held = false;
    for (const other of others) {
      if (other.key === key || held) continue;
      const near = nearest(other.path, spot), round = roundOf(other.path);
      if (!near) continue;
      // A dot or an open circle at the end is where it belongs, and so is a line that is met already.
      if (round && away(round.center, spot) < round.r + 0.6 || near.away < 0.35) { held = true; break; }
      if (round && round.r < DOT) continue;
      const tip = !isClosed(other.path) ? ends(other.path).find(one => away(one, spot) < far) : undefined;
      if (tip) { const cost = away(tip, spot) * 0.6; if (!best || cost < best.cost) best = { to: tip, kind: dot(minus(tip, spot), along) >= 0 ? "gap" : "past", cost }; continue; }
      for (const stretch of stretches(other.path)) {
        if (stretch.c1) { if (near.away < far && (!best || near.away < best.cost)) best = { to: near.place, kind: "gap", cost: near.away }; break; }
        const met = Math.abs(cross(along, unit(stretch.from, stretch.to))) > 0.25 ? meeting(back, spot, stretch.from, stretch.to) : null;
        if (!met || nearestOnSide(met, stretch.from, stretch.to).away > 0.05 || away(met, spot) > far) continue;
        const cost = away(met, spot);
        if (!best || cost < best.cost) best = { to: met, kind: dot(minus(met, spot), along) >= 0 ? "gap" : "past", cost };
      }
    }
    if (!held && best && away(best.to, spot) > 0.35) found.push({ key, end, from: spot, to: best.to, kind: best.kind });
  });
  return found;
}

/** Turns a drawn stroke into the plainest line that runs along it, within `loose`. */
export function smoothed(stroke: readonly Place[], loose: number): Path | null {
  const spots = stroke.filter((spot, i) => !i || away(spot, stroke[i - 1]) > 0.2), first = spots[0], last = spots[spots.length - 1];
  const length = spots.reduce((sum, spot, i) => sum + (i ? away(spots[i - 1], spot) : 0), 0), direct = spots.length > 1 ? away(first, last) : 0;
  if (length < 1) return null;
  if (direct > 0.9 * length && spots.every(spot => nearestOnSide(spot, first, last).away < Math.max(loose, 0.035 * length))) return line(first, last);
  const closed = direct < 0.12 * length;
  if (closed) {
    const center = times(spots.reduce(plus), 1 / spots.length), radii = spots.map(spot => away(spot, center)), r = radii.reduce((a, b) => a + b) / radii.length;
    if (radii.every(one => Math.abs(one - r) < Math.max(loose, 0.13 * r))) return circle(center, r);
  }
  return curveAlong(steadied(closed ? spots.slice(0, -1) : spots, loose, closed), loose, closed);
}
