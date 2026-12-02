import { TikzError } from "./error";
import { cosd, sind } from "./math";

/** Lengths are TeX points, with y pointing up. */
export interface Point { x: number; y: number }
/** x' = a·x + c·y + e, y' = b·x + d·y + f */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
export const point = (x: number, y: number): Point => ({ x, y });
export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
export const times = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
export const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
export const angleOf = (v: Point) => Math.atan2(v.y, v.x) * 180 / Math.PI;
export const polar = (angle: number, rx: number, ry = rx): Point => ({ x: rx * cosd(angle), y: ry * sind(angle) });

export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scale = (x: number, y = x): Matrix => [x, 0, 0, y, 0, 0];
export const rotate = (angle: number): Matrix => [cosd(angle), sind(angle), -sind(angle), cosd(angle), 0, 0];

/** `inner` first, then `outer`. */
export function multiply(outer: Matrix, inner: Matrix): Matrix {
  const [a, b, c, d, e, f] = outer, [g, h, i, j, k, l] = inner;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}
export const apply = ([a, b, c, d, e, f]: Matrix, { x, y }: Point): Point => ({ x: a * x + c * y + e, y: b * x + d * y + f });
export const linear = ([a, b, c, d]: Matrix): Matrix => [a, b, c, d, 0, 0];

export function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) throw new TikzError("缩放成 0 之后无法定位。");
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** Where the lines a–b and c–d, both extended, meet. */
export function meet(a: Point, b: Point, c: Point, d: Point): Point {
  const u = sub(b, a), v = sub(d, c), cross = u.x * v.y - u.y * v.x;
  if (Math.abs(cross) < 1e-9 * Math.max(1e-9, Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y))) throw new TikzError("两条直线平行，没有交点。");
  return mix(a, b, ((c.x - a.x) * v.y - (c.y - a.y) * v.x) / cross);
}

/** The foot of the perpendicular from `p` to the line a–b. */
export function foot(p: Point, a: Point, b: Point): Point {
  const u = sub(b, a), length = u.x * u.x + u.y * u.y;
  if (length < 1e-12) throw new TikzError("两点重合，不能确定一条直线。");
  return mix(a, b, ((p.x - a.x) * u.x + (p.y - a.y) * u.y) / length);
}

/** How far `p` is from the line between a and b. */
export function toLine(p: Point, a: Point, b: Point): number {
  const x = b.x - a.x, y = b.y - a.y, length = x * x + y * y;
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / length)) : 0;
  return Math.hypot(a.x + t * x - p.x, a.y + t * y - p.y);
}

export const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** How far the lines a–b and c–d are from each other. */
export function between(a: Point, b: Point, c: Point, d: Point): number {
  if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0;
  return Math.min(toLine(a, c, d), toLine(b, c, d), toLine(c, a, b), toLine(d, a, b));
}

export type Segment =
  | { type: "M"; to: Point }
  /** `round` rounds the corner where this line ends; `start` marks the point a closed shape comes back to. */
  | { type: "L"; to: Point; round?: number }
  | { type: "C"; c1: Point; c2: Point; to: Point }
  | { type: "Z"; to: Point; round?: number };

/** How far control points reach for a quarter circle of radius 1. */
export const KAPPA = 0.5522847498;

/** An elliptical arc from angle `from` to `to`, as curves of at most a quarter turn each. */
export function arcCurves(center: Point, rx: number, ry: number, from: number, to: number): { c1: Point; c2: Point; to: Point }[] {
  const count = Math.max(1, Math.ceil(Math.abs(to - from) / 90 - 1e-9)), step = (to - from) / count;
  const reach = 4 / 3 * Math.tan(step * Math.PI / 720);
  return Array.from({ length: count }, (_, i) => {
    const a = from + i * step, b = a + step, start = polar(a, rx, ry), end = polar(b, rx, ry);
    const at = (p: Point) => add(center, p);
    return {
      c1: at({ x: start.x - reach * rx * sind(a), y: start.y + reach * ry * cosd(a) }),
      c2: at({ x: end.x + reach * rx * sind(b), y: end.y - reach * ry * cosd(b) }),
      to: at(end)
    };
  });
}

export function bezier(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const s = 1 - t, a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

export class Bounds {
  minX = Infinity; minY = Infinity; maxX = -Infinity; maxY = -Infinity;
  get empty() { return this.minX > this.maxX; }
  add({ x, y }: Point, pad = 0): void {
    this.minX = Math.min(this.minX, x - pad); this.maxX = Math.max(this.maxX, x + pad);
    this.minY = Math.min(this.minY, y - pad); this.maxY = Math.max(this.maxY, y + pad);
  }
  addPath(path: readonly Segment[], pad = 0): void {
    let from: Point | undefined;
    for (const segment of path) {
      if (segment.type === "C" && from) {
        // Where the curve turns back, besides its ends.
        for (const axis of ["x", "y"] as const) {
          const p0 = from[axis], p1 = segment.c1[axis], p2 = segment.c2[axis], p3 = segment.to[axis];
          const a = -p0 + 3 * p1 - 3 * p2 + p3, b = 2 * (p0 - 2 * p1 + p2), c = p1 - p0, root = b * b - 4 * a * c;
          const turns = Math.abs(a) < 1e-9 ? (Math.abs(b) < 1e-9 ? [] : [-c / b]) : root < 0 ? [] : [(-b + Math.sqrt(root)) / (2 * a), (-b - Math.sqrt(root)) / (2 * a)];
          for (const t of turns) if (t > 0 && t < 1) this.add(bezier(from, segment.c1, segment.c2, segment.to, t), pad);
        }
      }
      this.add(segment.to, pad);
      from = segment.to;
    }
  }
}
