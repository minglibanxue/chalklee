import type { Matrix } from "./binary";
import { apply, localPaint, type Point } from "./geometry";
import { lineCap } from "./lineCaps";

interface Atom {
  anchor: Point;
  transform: Matrix;
  box: { left: number; top: number; width: number; height: number };
}

/** The label and the incident bonds are siblings, in either order.
 * Intersect in the label's own coordinates, before positioning the
 * shortened terminals back on the original bond. */
export class BondGroup {
  labels: Atom[] = [];
  pending: (() => void)[] = [];

  trim(points: Point[], m: Matrix): Point[] {
    if (!this.labels.length || points.length !== 2) return points;
    const [a, b] = points;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 400) return points;
    const trim = (start: Point, end: Point) => {
      const [x, y] = apply(m, start);
      for (const { anchor, transform, box } of this.labels) {
        if (Math.hypot(anchor[0] - x, anchor[1] - y) >= 100) continue;
        const t = localPaint(transform, m);
        const [u, v] = apply(t, start), [r, s] = apply(t, end);
        const exit = (a: number, b: number, left: number, width: number) =>
          a === b ? Infinity : (left + (b > a ? width : 0) - a) / (b - a);
        const f = Math.min(.5, exit(u, r, box.left, box.width), exit(v, s, box.top, box.height));
        if (f > 0) return [start[0] + f*(end[0] - start[0]), start[1] + f*(end[1] - start[1])] as Point;
      }
      return start;
    };
    return [trim(a,b), trim(b,a)];
  }

  finish() {
    for (const draw of this.pending) draw();
    this.labels.length = this.pending.length = 0;
  }
}

/** Bond type, direction and nominal length are independent of the
 * actual endpoint distance. One length unit equals 100 paper units. */
export function chemicalBond(points: Point[], flags: number, unit: number, ink: string, paper: string,
  weight: number, stroke: string, include: (point: Point) => void, charge: (count: number) => void) {
  const type = flags & 31;
  if (points.length !== 2 || type > 17 || unit < 0 || (flags & 0x40)) throw new RangeError();
  const [start, end] = flags & 32 ? [points[1], points[0]] : points;
  const [x, y] = start, dx = end[0] - x, dy = end[1] - y;
  const length = Math.hypot(dx, dy);
  if (!length) return "";
  const d = unit || Math.max(1, Math.trunc(length / 100));
  const at = (along: number, offset: number): Point => {
    const pt: Point = [x + (along * dx - offset * dy) / length, y + (along * dy + offset * dx) / length];
    include(pt);
    return pt;
  };
  const line = (offset: number, inset = 0) => `M${at(inset, offset)}L${at(length - inset, offset)}`;
  const path = (data: string, dash = false) =>
    `<path d="${data}" fill="none" stroke="${ink}" ${dash ? `stroke-width="${weight}" stroke-dasharray="${weight*4} ${weight*3}"` : stroke}/>`;
  const w = d * 5;
  if (type === 0 || type === 6) return path(line(0), type === 6);
  if (type === 1 || type === 4) return path(line(-w) + line(w), type === 4);
  if (type === 2) return path(line(-8*d) + line(0) + line(8*d));
  if (type === 3) return path([-12, -4, 4, 12].map(n => line(n*d)).join(""));
  if (type === 5) return path(line(-w)) + path(line(w), true);
  if (type === 7 || type === 8) {
    const outline = [at(0,-w), at(length,-w), at(length,w), at(0,w)];
    return `<path d="M${outline.join("L")}Z" fill="${ink}"/>` + (type === 8 ? path(line(-3*w)) : "");
  }
  if (type === 9 || type === 10 || type === 15) {
    const count = Math.max(1, Math.trunc(length / (8*d))), step = length / count;
    charge(count * 3);
    let data = type === 10 ? "M" + start : "";
    for (let i = 0; i < count; i++) {
      if (type === 10) {
        const h = (i % 2 ? -1 : 1) * step;
        data += `C${at((i + 1/3)*step,h)} ${at((i + 2/3)*step,h)} ${at((i + 1)*step,0)}`;
      } else {
        const half = type === 15 ? step * (i + 1) / (count + 1) : step;
        data += `M${at(i*step,-half)}L${at(i*step,half)}`;
      }
    }
    return path(data);
  }
  if (type === 11 || type === 16) {
    const cx = length / 2, h = 28*d, tick = h / 3;
    const side = (dir: number) => {
      const outer = cx + (type === 11 ? dir * tick : 0);
      return `M${at(outer,-h)}L${at(outer-dir*tick,-h)}L${at(outer-dir*tick,h)}L${at(outer,h)}`;
    };
    const bracket = `M${at(cx-tick,-h)}L${at(cx,-h)}L${at(cx,h)}L${at(cx-tick,h)}`;
    if (type === 16) return path(line(0) + bracket);
    const [tx, ty] = at(cx + tick, h + tick);
    include(at(cx + tick + 20*d, h + tick));
    return path(line(0) + side(-1)) + `<text transform="translate(${tx} ${ty}) rotate(${Math.atan2(dy,dx)*180/Math.PI})" font-family="serif" font-size="${40*d}" fill="${ink}">n</text>`;
  }
  if (type === 12) return path(line(0)) + lineCap(0x302, [start, end], true, weight, ink, paper, include);
  if (type === 13 || type === 14) {
    const tip = length + Math.trunc(w / 3);
    const outline = `M${start}L${at(tip,-w)}L${at(tip,w)}Z`;
    return type === 13 ? `<path d="${outline}" fill="${ink}"/>` :
      `<path d="${outline}" fill="${paper}" stroke="${ink}" stroke-width="${weight/2}"/>`;
  }
  return path(line(0) + line(-2*w, Math.min(w, length/2)));
}
