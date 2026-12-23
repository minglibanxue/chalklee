import type { Matrix } from "./binary";

export type Point = [number, number];
export const identity: Matrix = [1, 0, 0, 1, 0, 0];

/** Three-point arcs start at the first point and pass through the
 * second. For a complete circle the second point is diametrically
 * opposite the common endpoints. Angles run clockwise from twelve. */
export function threePointArc(points: Point[]) {
  if (points.length !== 3) throw new RangeError();
  const [[x, y], [u, v], [lastX, lastY]] = points;
  const a = u - x, b = v - y, c = lastX - x, d = lastY - y;
  const cross = a*d - b*c, complete = !c && !d;
  if (!cross && !complete) return;
  const p = a*a + b*b, q = c*c + d*d;
  const cx = x + (complete ? a/2 : (p*d - b*q)/(2*cross));
  const cy = y + (complete ? b/2 : (a*q - c*p)/(2*cross));
  const radius = Math.hypot(x - cx, y - cy);
  if (!radius || !Number.isFinite(radius)) return;
  const from = Math.atan2(x - cx, cy - y), to = Math.atan2(lastX - cx, cy - lastY);
  const sign = cross >= 0 ? 1 : -1, turn = 2*Math.PI;
  const span = complete ? turn : ((to - from)*sign + turn) % turn;
  return { cx, cy, radius, from, to, span, sign, complete };
}

export function apply([a, b, c, d, e, f]: Matrix, [x, y]: Point): Point {
  return [a * x + c * y + e, b * x + d * y + f];
}

export function compose(m: Matrix, [a, b, c, d, e, f]: Matrix): Matrix {
  return [m[0]*a + m[2]*b, m[1]*a + m[3]*b, m[0]*c + m[2]*d, m[1]*c + m[3]*d, ...apply(m, [e, f])];
}

/** A brush is placed relative to the parent. SVG paint servers are
 * evaluated inside the path's transform. */
export function localPaint([a, b, c, d, e, f]: Matrix, brush: Matrix): Matrix {
  const det = a*d - b*c;
  if (Math.abs(det) < 1e-10) return identity;
  return compose([d/det, -b/det, -c/det, a/det, (c*f-d*e)/det, (b*e-a*f)/det], brush);
}

export interface Stroke {
  points: Point[];
  /** One command per point. Two spaces follow a cubic control point. */
  commands: string;
  connected?: boolean;
  closed?: boolean;
}

export function pathData({ points, commands, closed, connected }: Stroke) {
  let path = "";
  for (let i = connected ? 1 : 0; i < points.length; i++) path += commands[i] + points[i];
  return path + (closed ? "Z" : "");
}

/** Control points determine the tangents, but are generally outside
 * the ink. A canvas is sized to the extrema of the transformed curve. */
export function pathBounds(paths: Stroke[], transform: Matrix) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const path of paths) {
    const points = transform === identity ? path.points : path.points.map(p => apply(transform, p));
    for (let i = 0; i < points.length; i++) {
      const [x, y] = points[i];
      if (!Number.isFinite(x + y) || Math.abs(x) > 1e7 || Math.abs(y) > 1e7) throw new RangeError();
      if (path.commands[i] === "C") {
        if (i < 1 || i + 2 >= points.length) throw new RangeError();
        const a = points[i - 1], b = points[i], c = points[i + 1], d = points[i + 2];
        for (const value of extrema(a[0], b[0], c[0], d[0])) {
          left = Math.min(left, value);
          right = Math.max(right, value);
        }
        for (const value of extrema(a[1], b[1], c[1], d[1])) {
          top = Math.min(top, value);
          bottom = Math.max(bottom, value);
        }
        continue;
      }
      if (path.commands[i] === " " && path.commands[i - 1] === "C") continue;
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x); bottom = Math.max(bottom, y);
    }
  }
  return { left, top, right, bottom };
}

function extrema(a: number, b: number, c: number, d: number) {
  if (Math.min(b,c) >= Math.min(a,d) && Math.max(b,c) <= Math.max(a,d)) return [];
  const k = -a + 3*b - 3*c + d, h = a - 2*b + c, j = b - a;
  const disc = h*h - k*j;
  if (disc < 0) return [];
  const roots = Math.abs(k) < 1e-8 ? [-j / (2*h)] : [(-h + Math.sqrt(disc)) / k, (-h - Math.sqrt(disc)) / k];
  return roots.filter(t => t > 0 && t < 1).map(t => a + t * (3*j + t * (3*h + t*k)));
}
