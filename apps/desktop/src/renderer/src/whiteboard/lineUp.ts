import type { WhiteboardFigureGuides, WhiteboardItem } from "../../../shared/whiteboard/types";
import { at, away, cross, meeting, minus, nearestOnSide, unit, type Place } from "../editor/figureEditor/geometry";
import { SNAP_NAMES, snapped, type Guides, type SnapKind } from "../editor/figureEditor/snapping";
import { snapLineEndpoint, type RecognizedShape } from "./geometry";
import { inkOnPicture, type BoardPicture } from "./pictureInk";

type Spot = [number, number];
export interface BoardFigure extends BoardPicture {
  guides?: WhiteboardFigureGuides | null;
  /** What may be drawn on it. */
  ink: readonly WhiteboardItem[];
}
/** Where a line was lined up, to show it while drawing; `name` where that is not plain to see. */
export interface LineMark { at: Spot; name?: string }

/** Everything on the board's figures that a line can be lined up with, the lines drawn on them included. */
export function guidesOnBoard(figures: readonly BoardFigure[]): Guides {
  const spots: Guides["spots"] = [], sides: Guides["sides"] = [], keys = new Set(["figure"]);
  const spot = (x: number, y: number, kind: "end" | "center" = "end") => { spots.push({ x, y, kind, keys }); };
  const side = (a: Place, b: Place, straight = true) => { if (away(a, b) > 0.5) sides.push({ a, b, key: "figure", straight }); };
  for (const { x, y, width, height, guides, ink } of figures) {
    const placed = (across: number, down: number) => at(x + across * width, y + down * height);
    for (const [across, down, center] of guides?.points ?? []) { const { x, y } = placed(across, down); spot(x, y, center ? "center" : "end"); }
    for (const [x1, y1, x2, y2, curve] of guides?.lines ?? []) side(placed(x1, y1), placed(x2, y2), !curve);
    const on = inkOnPicture({ x, y, width, height }, ink);
    for (const item of ink) {
      if (item.kind !== "shape" || !on.has(item.id)) continue;
      const [[ax, ay], [bx, by]] = item.points;
      if (item.shapeType === "circle" || item.shapeType === "ellipse") { spot((ax + bx) / 2, (ay + by) / 2, "center"); continue; }
      const corners = (item.shapeType === "rect" ? [[ax, ay], [bx, ay], [bx, by], [ax, by]] : item.points).map(([x, y]) => at(x, y));
      for (const corner of corners) spot(corner.x, corner.y);
      corners.forEach((corner, i) => { if (i || corners.length > 2) side(corners[(i || corners.length) - 1], corner); });
    }
  }
  return { spots, sides, paths: new Map() };
}

const PLAIN: ReadonlySet<SnapKind> = new Set(["end", "crossing", "center", "line"]);
const DIRECTIONS: ReadonlySet<SnapKind> = new Set(["level", "upright", "parallel"]);
const mark = (x: number, y: number, kind: SnapKind, name = SNAP_NAMES[kind]): LineMark => ({ at: [x, y], ...(PLAIN.has(kind) ? {} : { name }) });

/** Where a line begun at a place starts, when that is by a point or a line of a figure. */
export function lineStart(guides: Guides, [x, y]: Spot, reach: number): LineMark | null {
  const found = guides.sides.length || guides.spots.length ? snapped(guides, at(x, y), reach) : null;
  return found && mark(found.x, found.y, found.kind);
}

/**
 * Where a line from `from` goes when drawn to a place. Points of a figure come first. A line that starts on the figure
 * can also be parallel or square to its lines, or go on from one of them. `steps` keeps to steps of 15° otherwise.
 */
export function lineEnd(guides: Guides, from: Spot, to: Spot, reach: number, { onFigure, steps }: { onFigure: boolean; steps: boolean }): { end: Spot; mark: LineMark | null } {
  const start = at(...from), free = steps ? snapLineEndpoint(from, to, 15) : to;
  if (!guides.sides.length && !guides.spots.length) return { end: free, mark: null };
  let found = snapped(guides, at(...to), reach, { from: start, directions: onFigure });
  if (found && !onFigure && DIRECTIONS.has(found.kind)) found = snapped(guides, at(...to), reach);
  if (found && !(steps && found.kind === "line")) {
    const goesOn = found.kind === "parallel" && guides.sides.some(({ a, b, straight }) => straight && nearestOnSide(start, a, b).away < 0.5 && Math.abs(cross(unit(a, b), unit(start, found!))) < 1e-3);
    return { end: [found.x, found.y], mark: mark(found.x, found.y, found.kind, goesOn ? "延长线" : undefined) };
  }
  if (found) {
    // In its own direction, up to the line that is there.
    const end = at(...free);
    for (const { a, b } of guides.sides) {
      if (nearestOnSide(end, a, b).away > reach || Math.abs(cross(unit(a, b), unit(start, end))) < 0.05) continue;
      const met = meeting(start, end, a, b);
      if (met && nearestOnSide(met, a, b).away < 0.05 && away(met, end) <= 2 * reach && away(met, start) > reach) return { end: [met.x, met.y], mark: mark(met.x, met.y, "line") };
    }
  }
  return { end: free, mark: null };
}

/** A shape recognized from a pen stroke, with its ends or corners on the points of a figure they are close to. */
export function lineUpShape(guides: Guides, shape: RecognizedShape, reach: number): { shape: RecognizedShape; onFigure: boolean; marks: LineMark[] } {
  if (shape.shapeType === "circle" || shape.shapeType === "ellipse") return { shape, onFigure: false, marks: [] };
  if (shape.shapeType === "line") {
    const [a, b] = shape.points, first = lineStart(guides, a, reach), from = first?.at ?? a;
    // What was made level or upright stays so.
    const to: Spot = a[1] === b[1] ? [b[0], from[1]] : a[0] === b[0] ? [from[0], b[1]] : b;
    const last = lineEnd(guides, from, to, reach, { onFigure: Boolean(first), steps: false });
    return { shape: { ...shape, points: [from, last.end] }, onFigure: Boolean(first), marks: [first, last.mark].flatMap(found => found ?? []) };
  }
  const marks: LineMark[] = [];
  const points = shape.points.map(([x, y]): Spot => {
    const found = guides.spots.length ? snapped(guides, at(x, y), reach) : null;
    if (!found || found.kind === "line") return [x, y];
    marks.push(mark(found.x, found.y, found.kind));
    return [found.x, found.y];
  });
  const [a, b, c] = points.map(([x, y]) => at(x, y)), flat = c ? Math.abs(cross(minus(b, a), minus(c, a))) < 1 : Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1;
  return flat ? { shape, onFigure: false, marks: [] } : { shape: { ...shape, points }, onFigure: marks.length > 0, marks };
}
