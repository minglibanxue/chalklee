import { distance, foot, meet, mix, point, toLine, type Point } from "./geometry";
import type { Element, Picture } from "./picture";
import { MARGIN } from "./svg";
import { circleOf, flatten, subpaths } from "./trace";

/** What a place drawn by hand is brought to. */
export type TikzSnapKind = "point" | "crossing" | "center" | "middle" | "foot" | "line" | "level" | "upright";
/** A place in the units of the drawing's `viewBox`; `name` is what the source calls the point that is there. */
export interface TikzSpot { x: number; y: number; name?: string }
export interface TikzSnap extends TikzSpot { kind: TikzSnapKind }

/** What a drawing has to line up with, in the units of its `viewBox`. */
export interface TikzGuides {
  points: (TikzSpot & { kind: "point" | "center" })[];
  /** Straight sides, and the short pieces curves are made of, which have no middle or foot of their own. */
  sides: { a: Point; b: Point; straight: boolean }[];
}

/** Signs smaller than this, in pt, such as dots and hatching, have no corners to line up with. */
const SMALL = 3;
const MOST_SIDES = 4_000;
/** The sine of how far off level or upright a line may be to be drawn as such. */
const NEARLY = 0.05;

/** Between places on the picture and in the `viewBox` of its SVG. */
export const pageOf = ({ bounds }: Picture) => ({
  out: ({ x, y }: Point): Point => point(x + MARGIN - bounds.minX, MARGIN + bounds.maxY - y),
  into: ({ x, y }: Point): Point => point(x - MARGIN + bounds.minX, MARGIN + bounds.maxY - y)
});

const seen = (element: Element) => element.type === "path" && !element.tip
  && ((element.stroke?.opacity ?? 0) > 0 && element.stroke!.width > 0 || (element.fill?.opacity ?? 0) > 0);

export function guidesOf(picture: Picture): TikzGuides {
  const { out } = pageOf(picture), points: TikzGuides["points"] = [], sides: TikzGuides["sides"] = [];
  const put = (at: Point, kind: "point" | "center", name?: string) => {
    const spot = out(at), known = points.find(other => distance(other, spot) < 0.05);
    if (!known) points.push({ ...spot, kind, ...(name ? { name } : {}) });
    else if (name && !known.name) known.name = name;
  };
  for (const { name, at } of picture.namedPoints()) if (/^[\w\s']+$/.test(name)) put(at, "point", name);
  for (const element of picture.elements) {
    if (element.type !== "path" || !seen(element)) continue;
    for (const part of subpaths(element.path)) {
      const circle = circleOf(part);
      if (circle) put(circle.center, "center");
      const [spots] = flatten(part);
      if (!spots || spots.length < 2 || circle && circle.radius < SMALL) continue;
      if (sides.length + spots.length > MOST_SIDES) return { points, sides };
      const curved = part.some(segment => segment.type === "C");
      for (let i = 1; i < spots.length; i++) if (distance(spots[i - 1], spots[i]) > 1e-3) sides.push({ a: out(spots[i - 1]), b: out(spots[i]), straight: !curved });
      if (circle) continue;
      // Where a curve starts and ends counts, not the places it is made of.
      for (const spot of curved ? part.map(segment => segment.to) : spots) if (!curved || part.length <= 6 || spot === part[0].to || spot === part[part.length - 1].to) put(spot, "point");
    }
  }
  return { points, sides };
}

/**
 * Where something drawn by hand at a place should go: to a point, a crossing, the middle of a side or the foot of the
 * perpendicular from `from` when one is within `reach`, or else onto a line or level with `from`.
 */
export function snapped({ points, sides }: TikzGuides, at: Point, reach: number, from?: Point): TikzSnap | null {
  const near = sides.filter(({ a, b }) => toLine(at, a, b) <= reach);
  let best: { snap: TikzSnap; away: number } | null = null;
  /** A larger `cost` lets others at nearly the same place go first. */
  const offer = (spot: TikzSpot, kind: TikzSnapKind, cost = 1) => {
    const away = distance(spot, at);
    if (away <= reach && (!best || away * cost < best.away) && !(from && distance(spot, from) < 0.5)) best = { snap: { ...spot, kind }, away: away * cost };
  };
  for (const { kind, ...spot } of points) offer(spot, kind, 0.8);
  near.forEach((one, i) => near.slice(i + 1).forEach(other => {
    const cross = (one.b.x - one.a.x) * (other.b.y - other.a.y) - (one.b.y - one.a.y) * (other.b.x - other.a.x);
    if (Math.abs(cross) < 0.05 * distance(one.a, one.b) * distance(other.a, other.b)) return;
    const spot = meet(one.a, one.b, other.a, other.b);
    if (toLine(spot, one.a, one.b) < 0.05 && toLine(spot, other.a, other.b) < 0.05) offer(spot, "crossing");
  }));
  for (const { a, b, straight } of near) {
    if (!straight || distance(a, b) < 4 * SMALL) continue;
    offer(mix(a, b, 0.5), "middle", 1.2);
    if (from && toLine(from, a, b) > SMALL) { const spot = foot(from, a, b); if (toLine(spot, a, b) < 0.05) offer(spot, "foot", 1.2); }
  }
  if (best) return (best as { snap: TikzSnap }).snap;

  const on = near.map(({ a, b }) => {
    const x = b.x - a.x, y = b.y - a.y, t = Math.max(0, Math.min(1, ((at.x - a.x) * x + (at.y - a.y) * y) / (x * x + y * y)));
    return { a, b, spot: point(a.x + t * x, a.y + t * y) };
  }).sort((one, other) => distance(one.spot, at) - distance(other.spot, at))[0];
  const length = from ? distance(from, at) : 0;
  const level = from && length > 2 * reach && (Math.abs(at.y - from.y) < NEARLY * length ? "level" : Math.abs(at.x - from.x) < NEARLY * length ? "upright" : null);
  if (from && level) {
    // Level and up to the line that is there.
    const end = level === "level" ? point(at.x, from.y) : point(from.x, at.y);
    if (on && Math.abs((on.b.x - on.a.x) * (end.y - from.y) - (on.b.y - on.a.y) * (end.x - from.x)) > 0.05 * distance(on.a, on.b) * distance(from, end)) {
      const spot = meet(from, end, on.a, on.b);
      if (toLine(spot, on.a, on.b) < 0.05 && distance(spot, at) <= 2 * reach) return { ...spot, kind: level };
    }
    if (!on) return { ...end, kind: level };
  }
  return on ? { ...on.spot, kind: "line" } : null;
}
