import type { WhiteboardPolygonForm, WhiteboardShapeItem } from "../../../../shared/whiteboard/types";
import { freshNames, lettersOf, type Letter } from "./names";

type Spot = [number, number];
const plus = (a: Spot, b: Spot, k = 1): Spot => [a[0] + b[0] * k, a[1] + b[1] * k];
const minus = (a: Spot, b: Spot): Spot => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Spot, b: Spot) => a[0] * b[0] + a[1] * b[1];
const away = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mean = (spots: readonly Spot[]): Spot => [spots.reduce((sum, [x]) => sum + x, 0) / spots.length, spots.reduce((sum, [, y]) => sum + y, 0) / spots.length];
const scaled = ([x, y]: Spot, k: number): Spot => [x * k, y * k];

/** What can be picked. */
export type ShapeChoice = "dot" | "line" | "arrow" | "circle" | "ellipse" | "sector" | "triangle" | "right" | "isosceles" | "equilateral" | "rect" | "parallelogram" | "rhombus" | "trapezoid" | "pentagon" | "hexagon";
/** Those that keep their proportions when dragged out. */
export const isEvenShape = (choice: ShapeChoice) => ["circle", "sector", "equilateral", "pentagon", "hexagon"].includes(choice);
/** Those drawn from one end to the other. */
export const isLineShape = (choice: string): choice is "line" | "arrow" => choice === "line" || choice === "arrow";
export const shapeSize = (choice: ShapeChoice): Spot => {
  switch (choice) {
    case "circle": case "pentagon": case "hexagon": case "sector": return [140, 140];
    case "ellipse": return [190, 120];
    case "equilateral": return [170, 170 * Math.sqrt(3) / 2];
    case "triangle": case "isosceles": return [180, 140];
    case "right": return [180, 130];
    case "line": case "arrow": return [160, 0];
    case "dot": return [0, 0];
    default: return [190, 120];
  }
};

/** Corners named the way they usually are: from the upper left down and around. */
export function shapeIn(choice: ShapeChoice, { x, y, width: w, height: h }: { x: number; y: number; width: number; height: number }): Pick<WhiteboardShapeItem, "shapeType" | "form" | "points"> {
  const right = x + w, floor = y + h, center: Spot = [x + w / 2, y + h / 2];
  const polygon = (form: WhiteboardPolygonForm, points: Spot[]) => ({ shapeType: "polygon" as const, form, points });
  /** From the top to the left and around, or with a level top side. */
  const regular = (count: number, flat: boolean) => {
    const turn = 2 * Math.PI / count, from = -Math.PI / 2 - (flat ? turn / 2 : 0), unit = Array.from({ length: count }, (_, i): Spot => [Math.cos(from - i * turn), Math.sin(from - i * turn)]);
    const xs = unit.map(([x]) => x), ys = unit.map(([, y]) => y), left = Math.min(...xs), top = Math.min(...ys), r = Math.min(w / (Math.max(...xs) - left), h / (Math.max(...ys) - top));
    return polygon("regular", unit.map(([u, v]): Spot => [x + (u - left) * r, y + (v - top) * r]));
  };
  switch (choice) {
    case "dot": return { shapeType: "dot", points: [[x, y]] };
    case "line": case "arrow": return { shapeType: choice, points: [[x, y], [right, floor]] };
    case "circle": case "ellipse": case "rect": return { shapeType: choice, points: [[x, y], [right, floor]] };
    case "sector": { const r = Math.min(w, h), at: Spot = [x, y + r]; return { shapeType: "sector", points: [at, [x + r, y + r], [x + r / 2, y + r - r * Math.sqrt(3) / 2]] }; }
    case "triangle": return { shapeType: "triangle", points: [[x + w * 0.36, y], [x, floor], [right, floor]] };
    case "right": return polygon("right", [[x, y], [right, floor], [x, floor]]);
    case "isosceles": return polygon("isosceles", [[center[0], y], [x, floor], [right, floor]]);
    case "equilateral": return regular(3, false);
    case "parallelogram": { const lean = Math.min(w * 0.25, h * 0.6); return polygon("parallelogram", [[x + lean, y], [x, floor], [right - lean, floor], [right, y]]); }
    case "rhombus": return polygon("rhombus", [[center[0], y], [x, center[1]], [center[0], floor], [right, center[1]]]);
    case "trapezoid": return polygon("trapezoid", [[x + w * 0.24, y], [x, floor], [right, floor], [right - w * 0.24, y]]);
    case "pentagon": return regular(5, false);
    case "hexagon": return regular(6, true);
  }
}

/** From the first radius to the second, against the clock as it is seen. */
export function sectorAngles([center, start, end]: readonly Spot[]): { r: number; from: number; turn: number } {
  const from = Math.atan2(center[1] - start[1], start[0] - center[0]), to = Math.atan2(center[1] - end[1], end[0] - center[0]), turn = ((to - from) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  return { r: away(center, start), from, turn: turn < 1e-6 ? 2 * Math.PI : turn };
}

/** The lines a flat shape is made of; a circle or ellipse is given by its middle and radii instead. */
export function shapeSides(shape: Pick<WhiteboardShapeItem, "shapeType" | "points">): [Spot, Spot][] {
  const { shapeType, points } = shape;
  if (shapeType === "circle" || shapeType === "ellipse" || shapeType === "dot" || points.length < 2) return [];
  if (shapeType === "line" || shapeType === "arrow") return [[points[0], points[1]]];
  if (shapeType === "sector") return [[points[0], points[1]], [points[0], points[2]]];
  const corners = shapeCorners(shape);
  return corners.map((corner, i) => [corners[(i || corners.length) - 1], corner]);
}

export function sectorArc(points: readonly Spot[]): Spot[] {
  const [center] = points, { r, from, turn } = sectorAngles(points), count = Math.max(4, Math.ceil(turn / (Math.PI / 32)));
  return Array.from({ length: count + 1 }, (_, i): Spot => { const angle = from + turn * i / count; return [center[0] + r * Math.cos(angle), center[1] - r * Math.sin(angle)]; });
}

export function shapeCorners({ shapeType, points }: Pick<WhiteboardShapeItem, "shapeType" | "points">): Spot[] {
  if (shapeType === "circle" || shapeType === "ellipse") return [];
  if (shapeType !== "rect") return points;
  const [[ax, ay], [bx, by]] = points, left = Math.min(ax, bx), right = Math.max(ax, bx), top = Math.min(ay, by), floor = Math.max(ay, by);
  return [[left, top], [left, floor], [right, floor], [right, top]];
}
export const shapeCenter = ({ shapeType, points }: Pick<WhiteboardShapeItem, "shapeType" | "points">): Spot | null => shapeType === "circle" || shapeType === "ellipse" ? mean(points.slice(0, 2)) : null;

const USUAL: Record<string, string> = { dot: "P", line: "AB", arrow: "AB", circle: "O", ellipse: "O", sector: "OAB", rect: "ABCD", triangle: "ABC" };
export const shapeNames = ({ shapeType, points }: Pick<WhiteboardShapeItem, "shapeType" | "points">, taken: readonly string[]) => freshNames(USUAL[shapeType] ?? "ABCDEFGH".slice(0, points.length), taken);

export function shapeLetters(shape: WhiteboardShapeItem): { letter: Letter; at: Spot; out: Spot }[] {
  if (!shape.names) return [];
  const center = shapeCenter(shape), corners = shapeCorners(shape), spots = center ? [center] : corners, middle = mean(shape.shapeType === "sector" ? sectorArc(corners) : corners.length ? corners : spots);
  return lettersOf(shape.names).slice(0, spots.length).map((letter, i) => {
    const at = spots[i];
    if (center || corners.length === 1) return { letter, at, out: [0.75, center ? 0.66 : -0.66] };
    if (corners.length === 2) {
      const along = minus(corners[1], corners[0]), length = Math.max(1, Math.hypot(...along)), side = i ? 1 : -1, square: Spot = [along[1] / length, -along[0] / length], up = square[1] > 0 ? scaled(square, -1) : square;
      // Beyond the end and a little above the line.
      const way = plus(scaled(along, side * 0.7 / length), up, 0.7);
      return { letter, at, out: scaled(way, 1 / Math.max(0.01, Math.hypot(...way))) };
    }
    const way = minus(at, middle), length = Math.max(1e-6, Math.hypot(...way));
    return { letter, at, out: scaled(way, 1 / length) };
  });
}

/** Where a shape is taken hold of to change it. */
export function shapeHandles(shape: WhiteboardShapeItem): Spot[] {
  const center = shapeCenter(shape);
  if (!center) return shape.shapeType === "dot" ? [] : shapeCorners(shape);
  const [[ax, ay], [bx, by]] = shape.points, rx = Math.abs(bx - ax) / 2, ry = Math.abs(by - ay) / 2;
  return [[center[0] + rx, center[1]], [center[0], center[1] - ry], [center[0] - rx, center[1]], [center[0], center[1] + ry]];
}

const LEAST = 4;

/**
 * The shape with one of its handles at a place. A right angle stays right, equal sides equal and parallel sides parallel.
 * `even` makes a rectangle a square and an ellipse a circle.
 */
export function reshaped(shape: WhiteboardShapeItem, handle: number, to: Spot, even = false): WhiteboardShapeItem {
  const center = shapeCenter(shape), p = shape.points.map((spot): Spot => [spot[0], spot[1]]);
  if (center) {
    // A circle goes through the place it is dragged to.
    const [[ax, ay], [bx, by]] = shape.points, reach = Math.max(LEAST, shape.shapeType === "circle" ? away(to, center) : handle % 2 ? Math.abs(to[1] - center[1]) : Math.abs(to[0] - center[0]));
    const rx = shape.shapeType === "circle" || even || !(handle % 2) ? reach : Math.abs(bx - ax) / 2, ry = shape.shapeType === "circle" || even || handle % 2 ? reach : Math.abs(by - ay) / 2;
    return { ...shape, points: [[center[0] - rx, center[1] - ry], [center[0] + rx, center[1] + ry]] };
  }
  if (shape.shapeType === "rect") {
    const across = shapeCorners(shape)[(handle + 2) % 4], [dx, dy] = minus(to, across), side = Math.max(Math.abs(dx), Math.abs(dy));
    const corner: Spot = even ? plus(across, [side * (Math.sign(dx) || 1), side * (Math.sign(dy) || 1)]) : to;
    return Math.abs(corner[0] - across[0]) < LEAST || Math.abs(corner[1] - across[1]) < LEAST ? shape : { ...shape, points: [[Math.min(across[0], corner[0]), Math.min(across[1], corner[1])], [Math.max(across[0], corner[0]), Math.max(across[1], corner[1])]] };
  }
  if (shape.shapeType === "sector") {
    if (!handle) { const by = minus(to, p[0]); return { ...shape, points: p.map(spot => plus(spot, by)) }; }
    const way = minus(to, p[0]), r = Math.hypot(...way), other = handle === 1 ? 2 : 1, along = minus(p[other], p[0]);
    if (r < 2 * LEAST) return shape;
    p[handle] = to;
    p[other] = plus(p[0], along, r / Math.max(1e-6, Math.hypot(...along)));
    return { ...shape, points: p };
  }
  const next = shape.shapeType === "polygon" ? heldTo(shape.form, p, handle, to) : p.map((spot, i): Spot => i === handle ? to : spot);
  return next ? { ...shape, points: next } : shape;
}

function heldTo(form: WhiteboardPolygonForm | undefined, p: Spot[], i: number, to: Spot): Spot[] | null {
  const n = p.length;
  switch (form) {
    case "right": {
      // The right angle is at the last corner. Dragged itself, it stays on the circle over the long side.
      if (i === 2) { const middle = mean([p[0], p[1]]), way = minus(to, middle), length = Math.hypot(...way); return length < 1 ? null : [p[0], p[1], plus(middle, way, away(p[0], p[1]) / 2 / length)]; }
      const other = 1 - i, way = minus(to, p[2]), length = Math.hypot(...way), arm = minus(p[other], p[2]), side = Math.sign(way[0] * arm[1] - way[1] * arm[0]) || 1, was = minus(p[i], p[2]), turned = Math.sign(was[0] * arm[1] - was[1] * arm[0]) || side;
      if (length < LEAST) return null;
      const square: Spot = scaled([-way[1], way[0]], turned * Math.hypot(...arm) / length), next = [...p];
      next[i] = to;
      next[other] = plus(p[2], square);
      return next;
    }
    case "isosceles": {
      const middle = mean([p[1], p[2]]);
      if (!i) { const side = minus(p[2], p[1]), length = Math.hypot(...side), up: Spot = [-side[1] / length, side[0] / length]; return [plus(middle, up, dot(minus(to, middle), up)), p[1], p[2]]; }
      // Mirrored over the line through the top.
      const down = minus(middle, p[0]), length = Math.hypot(...down);
      if (length < LEAST) return null;
      const axis = scaled(down, 1 / length), way = minus(to, p[0]), mirrored = plus(p[0], minus(scaled(axis, 2 * dot(way, axis)), way));
      return i === 1 ? [p[0], to, mirrored] : [p[0], mirrored, to];
    }
    case "parallelogram": {
      // The top slides along; a corner of the base changes its length.
      const follows = [3, 0, 3, 0][i], next = [...p];
      next[i] = to;
      next[follows] = plus(next[(follows + 1) % 4], minus(next[(follows + 3) % 4], next[(follows + 2) % 4]));
      return next;
    }
    case "rhombus": {
      const center = mean(p), way = minus(to, center), length = Math.hypot(...way), side = (i + 1) % 4, half = away(p[side], center), was = minus(p[i], center), beside = minus(p[side], center), turned = Math.sign(was[0] * beside[1] - was[1] * beside[0]) || 1;
      if (length < LEAST) return null;
      const square: Spot = scaled([-way[1], way[0]], turned * half / length), next = [...p];
      next[i] = to; next[(i + 2) % 4] = plus(center, way, -1); next[side] = plus(center, square); next[(i + 3) % 4] = plus(center, square, -1);
      return next;
    }
    case "trapezoid": {
      // Corners 0 and 3 make one of the parallel sides, 1 and 2 the other.
      const base = minus(p[2], p[1]), length = Math.hypot(...base), up: Spot = [-base[1] / length, base[0] / length], with_ = 3 - i, next = [...p];
      next[i] = to;
      next[with_] = plus(p[with_], up, dot(minus(to, p[i]), up));
      return next;
    }
    case "regular": {
      const center = mean(p), way = minus(to, center), length = Math.hypot(...way);
      if (length < LEAST) return null;
      const was = minus(p[i], center), grow = length / Math.hypot(...was);
      let turn = Math.atan2(way[1], way[0]) - Math.atan2(was[1], was[0]);
      // A side stays level when it nearly is.
      const first = minus(p[1], p[0]), angle = Math.atan2(first[1], first[0]) + turn, step = Math.PI / n, off = angle - Math.round(angle / step) * step;
      if (Math.abs(off) < 0.05) turn -= off;
      const [cos, sin] = [Math.cos(turn) * grow, Math.sin(turn) * grow];
      return p.map(spot => { const [x, y] = minus(spot, center); return plus(center, [x * cos - y * sin, x * sin + y * cos]); });
    }
    default: { const next = [...p]; next[i] = to; return next; }
  }
}
