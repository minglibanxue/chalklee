import type { WhiteboardAxesItem, WhiteboardFigureGuides, WhiteboardItem } from "../../../shared/whiteboard/types";
import { at, away, cross, meeting, minus, nearestOnSide, unit, type Place } from "../editor/figureEditor/geometry";
import { SNAP_NAMES, snapped, type Guides, type SnapKind } from "../editor/figureEditor/snapping";
import { axesScene, axesView, onAxes, onBoard, ticksOf } from "./figures/axes";
import { rounded } from "./figures/exactNumber";
import { sectorArc, shapeCenter, shapeCorners, shapeSides } from "./figures/flatShapes";
import { solidParts } from "./figures/solids";
import { snapLineEndpoint, type RecognizedShape } from "./geometry";
import type { BoardPicture } from "./pictureInk";

type Spot = [number, number];
export interface BoardFigure extends BoardPicture {
  guides?: WhiteboardFigureGuides | null;
}
/** Where a line was lined up, to show it while drawing; `name` where that is not plain to see. */
export interface LineMark { at: Spot; name?: string }
/** What there is on the board to line up with. */
export interface BoardGuides extends Guides { axes: readonly WhiteboardAxesItem[] }

/** Units at least this far apart on the board have a place to line up with each. */
const UNIT = 24;

/** Everything on the board that a line can be lined up with: redrawn figures, shapes, solids and coordinate systems. */
export function guidesOnBoard(figures: readonly BoardFigure[], items: readonly WhiteboardItem[] = []): BoardGuides {
  const spots: Guides["spots"] = [], sides: Guides["sides"] = [], keys = new Set(["figure"]), axes: WhiteboardAxesItem[] = [];
  const spot = (x: number, y: number, kind: "end" | "center" = "end") => { spots.push({ x, y, kind, keys }); };
  const side = (a: Place, b: Place, straight = true) => { if (away(a, b) > 0.5) sides.push({ a, b, key: "figure", straight }); };
  const curve = (line: readonly Spot[]) => line.forEach((place, i) => { if (i) side(at(...line[i - 1]), at(...place), false); });
  for (const { x, y, width, height, guides } of figures) {
    const placed = (across: number, down: number) => at(x + across * width, y + down * height);
    for (const [across, down, center] of guides?.points ?? []) { const { x, y } = placed(across, down); spot(x, y, center ? "center" : "end"); }
    for (const [x1, y1, x2, y2, curve] of guides?.lines ?? []) side(placed(x1, y1), placed(x2, y2), !curve);
  }
  for (const item of items) {
    if (item.kind === "shape") {
      const center = shapeCenter(item);
      if (center) {
        const [[ax, ay], [bx, by]] = item.points, rx = Math.abs(bx - ax) / 2, ry = Math.abs(by - ay) / 2;
        spot(...center, "center");
        curve(Array.from({ length: 65 }, (_, i): Spot => [center[0] + rx * Math.cos(i / 32 * Math.PI), center[1] + ry * Math.sin(i / 32 * Math.PI)]));
      } else {
        for (const corner of shapeCorners(item)) spot(...corner);
        for (const [a, b] of shapeSides(item)) side(at(...a), at(...b));
        if (item.shapeType === "sector") curve(sectorArc(item.points));
      }
    } else if (item.kind === "solid") {
      const { front, back, corners, centers } = solidParts(item);
      for (const corner of corners) spot(...corner);
      for (const center of centers) spot(...center, "center");
      for (const line of [...front, ...back]) if (line.length === 2) side(at(...line[0]), at(...line[1])); else curve(line);
    } else if (item.kind === "axes") {
      axes.push(item);
      const { ux, uy } = axesView(item), place = (x: number, y: number) => onBoard(item, [x, y]);
      const every = (low: number, high: number, unit: number) => { const { step } = ticksOf(low, high, unit, 26, item.pi && unit === ux), by = unit >= UNIT && step > 1 && !item.pi ? 1 : step; return Array.from({ length: Math.max(0, Math.min(80, Math.floor(high / by) - Math.ceil(low / by) + 1)) }, (_, i) => (Math.ceil(low / by) + i) * by); };
      const across = every(item.xMin, item.xMax, ux), up = item.line ? [0] : every(item.yMin, item.yMax, uy);
      for (const x of across) for (const y of up) spot(...place(x, y));
      if (item.line || item.yMin <= 0 && item.yMax >= 0) side(at(...place(item.xMin, 0)), at(...place(item.xMax, 0)));
      if (!item.line && item.xMin <= 0 && item.xMax >= 0) side(at(...place(0, item.yMin)), at(...place(0, item.yMax)));
      const inside = ([x, y]: Spot) => x >= item.x && x <= item.x + item.width && y >= item.y && y <= item.y + item.height;
      for (const { lines, dashes, dots } of axesScene(item).rows) {
        for (const { at: dot } of dots) if (inside(onBoard(item, dot))) spot(...onBoard(item, dot));
        for (const { a, b } of dashes) side(at(...onBoard(item, a)), at(...onBoard(item, b)));
        for (const line of lines) {
          // Close enough together for the eye, and not more than there is use for.
          let last: Spot | null = null;
          for (const spot of line) { const next = onBoard(item, spot); if (last && Math.hypot(next[0] - last[0], next[1] - last[1]) < 5) continue; if (last && (inside(last) || inside(next))) side(at(...last), at(...next), false); last = next; }
        }
      }
    }
  }
  return { spots, sides, paths: new Map(), axes };
}

/** The coordinates of a place on a coordinate system, to be read while drawing on it. */
function coordinatesAt(guides: Partial<BoardGuides>, [x, y]: Spot): string | undefined {
  const item = [...guides.axes ?? []].reverse().find(one => x >= one.x - 1 && x <= one.x + one.width + 1 && y >= one.y - 1 && y <= one.y + one.height + 1);
  if (!item || item.pi) return undefined;
  const [u, v] = onAxes(item, [x, y]).map(value => rounded(value).replace(/^-0$/, "0").replace("-", "−"));
  return item.line ? u : `(${u}, ${v})`;
}

const PLAIN: ReadonlySet<SnapKind> = new Set(["end", "crossing", "center", "line"]);
const DIRECTIONS: ReadonlySet<SnapKind> = new Set(["level", "upright", "parallel"]);
function mark(guides: Partial<BoardGuides>, x: number, y: number, kind: SnapKind, name = SNAP_NAMES[kind]): LineMark {
  const shown = PLAIN.has(kind) ? kind === "end" || kind === "crossing" ? coordinatesAt(guides, [x, y]) : undefined : name;
  return { at: [x, y], ...(shown ? { name: shown } : {}) };
}

/** Where a line begun at a place starts, when that is by a point or a line of a figure. */
export function lineStart(guides: Partial<BoardGuides> & Guides, [x, y]: Spot, reach: number): LineMark | null {
  const found = guides.sides.length || guides.spots.length ? snapped(guides, at(x, y), reach) : null;
  return found && mark(guides, found.x, found.y, found.kind);
}

/**
 * Where a line from `from` goes when drawn to a place. Points of a figure come first. A line that starts on the figure
 * can also be parallel or square to its lines, or go on from one of them. `steps` keeps to steps of 15° otherwise.
 */
export function lineEnd(guides: Partial<BoardGuides> & Guides, from: Spot, to: Spot, reach: number, { onFigure, steps }: { onFigure: boolean; steps: boolean }): { end: Spot; mark: LineMark | null } {
  const start = at(...from), free = steps ? snapLineEndpoint(from, to, 15) : to;
  if (!guides.sides.length && !guides.spots.length) return { end: free, mark: null };
  let found = snapped(guides, at(...to), reach, { from: start, directions: onFigure });
  if (found && !onFigure && DIRECTIONS.has(found.kind)) found = snapped(guides, at(...to), reach);
  if (found && !(steps && found.kind === "line")) {
    const goesOn = found.kind === "parallel" && guides.sides.some(({ a, b, straight }) => straight && nearestOnSide(start, a, b).away < 0.5 && Math.abs(cross(unit(a, b), unit(start, found!))) < 1e-3);
    return { end: [found.x, found.y], mark: mark(guides, found.x, found.y, found.kind, goesOn ? "延长线" : undefined) };
  }
  if (found) {
    // In its own direction, up to the line that is there.
    const end = at(...free);
    for (const { a, b } of guides.sides) {
      if (nearestOnSide(end, a, b).away > reach || Math.abs(cross(unit(a, b), unit(start, end))) < 0.05) continue;
      const met = meeting(start, end, a, b);
      if (met && nearestOnSide(met, a, b).away < 0.05 && away(met, end) <= 2 * reach && away(met, start) > reach) return { end: [met.x, met.y], mark: mark(guides, met.x, met.y, "line") };
    }
  }
  return { end: free, mark: null };
}

/** A shape recognized from a pen stroke, with its ends or corners on the points of a figure they are close to. */
export function lineUpShape(guides: Partial<BoardGuides> & Guides, shape: RecognizedShape, reach: number): { shape: RecognizedShape; onFigure: boolean; marks: LineMark[] } {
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
    marks.push(mark(guides, found.x, found.y, found.kind));
    return [found.x, found.y];
  });
  const [a, b, c] = points.map(([x, y]) => at(x, y)), flat = c ? Math.abs(cross(minus(b, a), minus(c, a))) < 1 : Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1;
  return flat ? { shape, onFigure: false, marks: [] } : { shape: { ...shape, points }, onFigure: marks.length > 0, marks };
}
