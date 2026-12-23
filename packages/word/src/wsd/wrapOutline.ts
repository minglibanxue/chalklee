import type { WordCanvasWrap } from "../model";

/** Exclusion width, measured inwards from the selected side of the
 * column. A sloping side varies linearly over its vertical extent. */
export interface WrapBand { top: number; bottom: number; from: number; to: number }

function at(line: WrapBand, y: number) {
  return line.from + (line.to - line.from) * ((y - line.top) / (line.bottom - line.top));
}

// Each input is ordered, with at most one active edge per height.
// Keep the farther edge, including a possible changeover inside a band.
function combine(a: WrapBand[], b: WrapBand[]) {
  if (!a.length) return b;
  if (!b.length) return a;
  const out: WrapBand[] = [];
  let i = 0, j = 0, y = Math.min(a[0].top, b[0].top);
  while (i < a.length || j < b.length) {
    const x = a[i], z = b[j];
    const left = x && x.top <= y, right = z && z.top <= y;
    const bottom = Math.min(left ? x.bottom : x?.top ?? Infinity, right ? z.bottom : z?.top ?? Infinity);
    if (left && right) {
      const x0 = at(x, y), x1 = at(x, bottom), z0 = at(z, y), z1 = at(z, bottom);
      const start = x0 - z0, end = x1 - z1;
      if (start * end < 0) {
        const cross = y + (bottom - y) * start / (start - end);
        if (y < cross && cross < bottom) {
          out.push({ top: y, bottom: cross, from: Math.max(x0, z0), to: at(x, cross) });
          y = cross;
        }
      }
      out.push({ top: y, bottom, from: Math.max(at(x, y), at(z, y)), to: Math.max(x1, z1) });
    } else if (left || right) {
      const line = left ? x : z;
      out.push({ top: y, bottom, from: at(line, y), to: at(line, bottom) });
    }
    if (x?.bottom === bottom) i++;
    if (z?.bottom === bottom) j++;
    y = bottom;
  }
  return out;
}

/** The projected edge can be concave. A contour that starts above
 * this paragraph must be clipped at the actual intersection, without
 * moving a vertex into the remaining part of the page. */
export function wrapBands(parts: WordCanvasWrap[], width: number, padding: number, top: number, bottom = Infinity) {
  const edges: WrapBand[] = [];
  function add(y1: number, y2: number, w1: number, w2: number): void {
    if (y1 > y2) return add(y2, y1, w2, w1);
    if (y2 <= top || y1 >= bottom || y1 === y2 || Math.max(w1, w2) <= 0) return;
    let lo = Math.max(top, y1), hi = Math.min(bottom, y2);
    if (w1 < 0 || w2 < 0) {
      const zero = y1 + (y2 - y1) * w1 / (w1 - w2);
      if (w1 < 0) lo = Math.max(lo, zero);
      else hi = Math.min(hi, zero);
    }
    if (lo >= hi) return;
    const edge = { top: y1, bottom: y2, from: w1, to: w2 };
    edges.push({ top: lo - top, bottom: hi - top, from: Math.max(0, at(edge, lo)), to: Math.max(0, at(edge, hi)) });
  }
  for (const part of parts) {
    const inset = (x: number) => (part.side === "right" ? width - x : x) - padding;
    const points = part.contour;
    if (!points?.length) {
      add(part.y, part.bottom, inset(part.x), inset(part.x));
      continue;
    }
    let last = points[points.length - 1];
    for (const point of points) {
      add(part.y + last[1], part.y + point[1], inset(last[0]), inset(point[0]));
      last = point;
    }
  }
  function merge(start: number, end: number): WrapBand[] {
    if (end - start <= 1) return edges.slice(start, end);
    const mid = (start + end) >>> 1;
    return combine(merge(start, mid), merge(mid, end));
  }
  return merge(0, edges.length);
}

export function bandWidth(bands: WrapBand[]) {
  return bands.reduce((max, band) => Math.max(max, band.from, band.to), 0);
}
