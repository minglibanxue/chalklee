import type { FigureLine } from "../../../../shared/redraw/figureFindings";
import { away, circle, crossings, ends, isClosed, isLine, lengthOf, line, nearest, nearestOnSide, plus, slice, times, unit, dot, type Path, type Place } from "./geometry";
import { curveAlong, spread } from "./curves";
import { endMoved } from "./reshaping";
import { snapped, type Guides } from "./snapping";

const polyline = (points: readonly Place[], closed: boolean): Path => [...points.map((to, i) => ({ type: i ? "L" as const : "M" as const, to })), ...(closed ? [{ type: "Z" as const, to: points[0] }] : [])];

/** The clean line for one of the original: straight, round or smooth, with its ends on what is there already. */
export function traceOf({ points, straight, closed, dashed }: FigureLine, guides: Guides, size: number, without?: ReadonlySet<string>): Path {
  const loose = 0.006 * size;
  let path: Path;
  if (straight) path = dashed ? reaching(line(points[0], points[points.length - 1]), guides, 0.06 * size, without) : line(points[0], points[points.length - 1]);
  else if (closed) {
    const center = times(points.reduce(plus), 1 / points.length), r = points.reduce((sum, point) => sum + away(point, center), 0) / points.length;
    path = points.every(point => Math.abs(away(point, center) - r) < 0.06 * r + 0.5 * loose) ? circle(center, r) : curveAlong(spread([...points, points[0]], loose).slice(0, -1), loose, true);
  } else path = curveAlong(spread(points, loose), loose, false);
  return isClosed(path) ? path : settled(path, guides, 0.02 * size, without);
}

/** A dashed line may have begun or ended with a gap: it goes on to what it was drawn from and to. */
function reaching(path: Path, guides: Guides, reach: number, without?: ReadonlySet<string>): Path {
  const [a, b] = ends(path), along = unit(a, b), onward = (from: Place, by: number): Place => {
    const far = plus(from, times(along, by * reach)), hits = crossings(line(from, far), [...guides.paths].flatMap(([key, other]) => without?.has(key) ? [] : [other]));
    return hits.length ? plus(from, times(along, by * reach * Math.min(...hits))) : from;
  };
  return line(onward(a, -1), onward(b, 1));
}

/** Brings the ends of a line to what is near them, and a nearly level or upright one straight. */
export function settled(path: Path, guides: Guides, reach: number, without?: ReadonlySet<string>): Path {
  const start = snapped(guides, ends(path)[0], reach, { without });
  let out = start ? endMoved(path, "start", start) : path;
  const end = snapped(guides, ends(out)[1], reach, { without, ...(isLine(out) ? { from: ends(out)[0], directions: true } : {}) });
  if (end) out = endMoved(out, "end", end);
  // The start was put before it was known where the line goes.
  if (!start && end && isLine(out)) { const again = snapped(guides, ends(out)[0], reach, { without, from: ends(out)[1], directions: true }); if (again) out = endMoved(out, "start", again); }
  return lengthOf(out) > 0.5 ? out : path;
}

/** The line of the original that a stroke was drawn along, as far as it went, or nothing when it is not along one. */
export function followed(stroke: readonly Place[], lines: readonly FigureLine[], reach: number): FigureLine | null {
  let best: { line: FigureLine; off: number; path: Path } | null = null;
  for (const one of lines) {
    const path = polyline(one.points, one.closed);
    let sum = 0, near = 0;
    for (const spot of stroke) { const found = nearest(path, spot); const off = found?.away ?? Infinity; if (off < reach) { near++; sum += off; } }
    if (near < 0.85 * stroke.length) continue;
    const off = sum / near;
    if (!best || off < best.off) best = { line: one, off, path };
  }
  if (!best) return null;
  const { line: found, path } = best, first = nearest(path, stroke[0])!, last = nearest(path, stroke[stroke.length - 1])!, whole = path.length - 1;
  if (found.closed) return away(stroke[0], stroke[stroke.length - 1]) < 3 * reach ? found : null;
  // Nearly all of it means all of it.
  const from = away(path[0].to, first.place) < 2 * reach || away(path[0].to, last.place) < 2 * reach ? 0 : Math.min(first.along, last.along), to = [first, last].some(({ place }) => away(path[whole].to, place) < 2 * reach) ? whole : Math.max(first.along, last.along);
  const some = slice(path, from, to).map(segment => segment.to);
  return some.length > 1 ? { ...found, points: some } : null;
}

/** The line of the original that a drawn one was meant to be: beside it, going the same way and about as long. */
export function besides(path: Path, lines: readonly FigureLine[], reach: number): FigureLine | null {
  if (!isLine(path)) return null;
  const [a, b] = ends(path), along = unit(a, b), length = away(a, b);
  let best: { line: FigureLine; off: number } | null = null;
  for (const one of lines) {
    if (!one.straight || one.points.length < 2) continue;
    const p = one.points[0], q = one.points[one.points.length - 1], other = away(p, q);
    if (Math.abs(dot(along, unit(p, q))) < 0.97 || other > 1.6 * length || length > 1.6 * other) continue;
    const off = Math.max(Math.min(away(a, p) + away(b, q), away(a, q) + away(b, p)) / 2, nearestOnSide(a, p, q).away);
    if (off < reach && (!best || off < best.off)) best = { line: one, off };
  }
  return best?.line ?? null;
}
