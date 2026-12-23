import type { Binary, Matrix } from "./binary";
import type { DrawingStyles } from "./drawing";
import { lineCap, shaftEnd } from "./lineCaps";
import { apply, threePointArc, type Point } from "./geometry";
import { inkOpacity, printColor } from "./styles";

const turn = Math.PI * 2;

/** The outer rectangle is one continuous stroke. Its dash phase
 * carries around the corners, but each inner line starts afresh.
 * Transform coordinates first so the pen remains in paper units. */
export function gridPath([x, y]: Point, [u, v]: Point, columns: number, rows: number, matrix: Matrix,
  include: (point: Point) => void) {
  const at = (a: number, b: number) => apply(matrix, [a, b]);
  const frame = [at(x, y), at(u, y), at(u, v), at(x, v)];
  for (const point of frame) include(point);
  let path = "M" + frame.join("L") + "Z";
  function line([x1, y1]: Point, [x2, y2]: Point) {
    path += `M${x1} ${y1}` + (x1 === x2 ? "V" + y2 : y1 === y2 ? "H" + x2 : `L${x2} ${y2}`);
  }
  // A zero subdivision count omits the interior lines on that axis.
  for (let i = 1; i < columns; i++) {
    const a = x + Math.trunc((u - x) * i / columns);
    line(at(a, y), at(a, v));
  }
  for (let i = 1; i < rows; i++) {
    const b = y + Math.trunc((v - y) * i / rows);
    line(at(x, b), at(u, b));
  }
  return path;
}

/** Values and increments are stored in hundredths. The increment
 * selects the number of digits even when the origin is more precise. */
function rulerText(value: number, places: number, fixed: boolean) {
  const magnitude = Math.abs(value);
  const whole = (value < 0 ? "-" : "") + Math.trunc(magnitude / 100);
  if (!places) return whole;
  const digits = Math.trunc(magnitude % 100 / (places === 2 ? 1 : 10)).toString().padStart(places, "0");
  const fraction = fixed ? digits : digits.replace(/0+$/, "");
  return fraction ? whole + "." + fraction : whole;
}

/** A ruler stores an origin and two limits. The latter share one
 * coordinate pair, even when the ruler itself has been rotated. */
export function scaleDrawing(data: Binary, tag: number, p: number, limit: number, points: Point[], styles: DrawingStyles,
  include: (pt: Point) => void, pen: (style: number, width: number) => string) {
  if (points.length < 2) throw new RangeError();
  const [[x, y], [a, b]] = points;
  const labels = tag === 0x600a || tag === 0x600b;
  const oldLabels = labels && data.int(8) < 0x01090326;
  const axis = tag >= 0x5001 && tag <= 0x5005;
  const size = tag === 0x5005 ? 29 : tag === 0x5004 ? 1 : tag === 0x6003 ? 32 :
    tag === 0x6004 ? 4 : tag === 0x6005 ? 2 : labels ? oldLabels ? 9 : 13 : 5;
  const end = p + size + (axis ? 16 : 12);
  if (end > limit) throw new RangeError();
  const ink = data.ink(p + size), style = data.int(p + size + 4), weight = data.int(p + size + 8);
  const color = printColor(ink, styles), paper = printColor(0xff02, styles);
  let d = "", extra = "", cost = 0;
  function line(start: Point, stop: Point, caps = false) {
    if (++cost > 5000) throw new RangeError();
    include(start); include(stop);
    const width = Math.min(10000, Math.max(2, weight));
    const a = caps ? shaftEnd(start, stop, data.word(end - 4), width) : start;
    const b = caps ? shaftEnd(stop, start, data.word(end - 2), width) : stop;
    d += "M" + a + "L" + b;
    if (caps) for (const tail of [false, true]) {
      const code = data.word(end - (tail ? 2 : 4));
      extra += lineCap(code, [start, stop], tail, width, color, paper, include) ?? "";
    }
  }
  if (tag === 0x5004) {
    const mode = data.byte(p) | (data.int(8) < 0x0200002e ? 128 : 0);
    const parts = (mode & 127) + 1;
    const head = data.word(end - 4), tail = data.word(end - 2);
    const size = Math.min(10000, Math.max(2, weight));
    // Each segment advances by an integer step. The remainder belongs
    // to the last interval, including when the line runs backwards.
    const expanded = [points[0]];
    for (let i = 1; i < points.length; i++) {
      if ((cost += parts) > 5000) throw new RangeError();
      const [x, y] = points[i - 1], [u, v] = points[i];
      const dx = Math.trunc((u - x) / parts), dy = Math.trunc((v - y) / parts);
      for (let k = 1; k < parts; k++) expanded.push([x + dx * k, y + dy * k]);
      expanded.push(points[i]);
    }
    d = "M" + expanded.join("L");
    for (const pt of points) include(pt);
    if (head && tail) {
      // The arrows occur in pairs. The high bit includes the outer
      // ends and the original vertices of subdivided lines.
      for (let i = 1; i < expanded.length; i++) {
        const j = expanded.length - 1 - i;
        if (!(mode & 128) && (!j || parts > 1 && i % parts === 0)) continue;
        extra += lineCap(head, [expanded[j], expanded[j + 1]], false, size, color, paper, include) ?? "";
        extra += lineCap(tail, [expanded[i - 1], expanded[i]], true, size, color, paper, include) ?? "";
      }
    }
  } else if (tag === 0x6004) {
    const height = data.int(p);
    let lo = x, hi = x;
    for (const [u] of points) {
      lo = Math.min(lo, u);
      hi = Math.max(hi, u);
      line([u, y], [u, y - height]);
    }
    // Only the baseline uses the chosen dash pattern.
    extra += `<path d="${d}" fill="none" stroke="${color}" ${pen(0, weight)}/>`;
    d = "";
    line([lo, y], [hi, y]);
  } else if (tag === 0x6005) {
    const gap = Math.max(200, data.word(p)), length = Math.hypot(a - x, b - y);
    const cos = (a - x) / length, sin = (b - y) / length;
    line([x,y], [a,b]);
    for (let i = 1; i <= length / gap; i++) {
      const u = x + i * cos * gap, v = y + i * sin * gap;
      line([u,v], [u - (cos + sin) * gap, v + (cos - sin) * gap]);
    }
  } else if (tag === 0x6003) {
    const cx = data.int(p + 16), cy = data.int(p + 20), gap = data.int(p + 24);
    const radius = data.float(p + 4), other = data.float(p + 28);
    const start = data.float(p + 8), end = data.float(p + 12), sign = data.int(p) ? 1 : -1;
    if (!Number.isFinite(radius + other + start + end) || gap <= 0) throw new RangeError();
    const outer = Math.max(radius, other, 100), inner = Math.max(100, Math.min(radius, other));
    const span = ((end - start) * sign % turn + turn) % turn || turn;
    const count = Math.floor((outer - inner) / gap) + 1 + Number(other > gap && (outer - inner) % gap > 10);
    if (count > 5000 || outer > 1e7) throw new RangeError();
    for (let i = 0; i < count; i++) {
      const r = Math.trunc(outer - i * gap);
      if (r <= 0) break;
      const point = (t: number, distance = r): Point => [cx + Math.sin(t)*distance, cy - Math.cos(t)*distance];
      if (!i) {
        include(point(start)); include(point(end));
        for (let j = 0; j < 4; j++) {
          const t = j * turn / 4;
          if (((t - start)*sign % turn + turn) % turn < span) include(point(t));
        }
        include(point(start,inner)); include(point(end,inner));
      }
      if (span === turn) {
        extra += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" ${pen(style, weight)}/>`;
      } else {
        d += `M${point(start)}A${r} ${r} 0 ${span > Math.PI ? 1 : 0} ${sign > 0 ? 1 : 0} ${point(end)}`;
      }
      cost++;
    }
  } else if (tag === 0x5005) {
    // Radial segments share a center and two radii. A full circle
    // excludes its final ray, a sector includes both endpoints.
    const cx = data.int(p + 16), cy = data.int(p + 20);
    const radius = data.float(p + 4), inner = data.float(p + 25);
    const from = data.float(p + 8), to = data.float(p + 12), n = data.byte(p + 24);
    if (!Number.isFinite(radius + inner + from + to) || !n) throw new RangeError();
    const start = data.int(p) ? from : to;
    const span = ((data.int(p) ? to : from) - start + turn) % turn || turn;
    const step = span / Math.max(1, from === to ? n : n - 1);
    for (let i = 0; i < n; i++) {
      const angle = start + step * i;
      const at = (r: number): Point => [cx + Math.sin(angle) * r, cy - Math.cos(angle) * r];
      line(at(radius), at(inner), true);
    }
  } else {
    const height = data.word(p), spacing = data.word(p + 2), flags = data.byte(p + 4);
    if (!spacing && (labels || flags & 3)) throw new RangeError();
    const divisions = flags & 4 ? 10 : flags & 8 ? 2 : 1;
    const interval = spacing * 10 / divisions;
    const tick = (i: number) => height * (i % divisions === 0 ? 1 : i % 5 === 0 && (flags & 12) === 12 ? .75 : .5);
    if (labels) {
      const vertical = tag === 0x600b, origin = vertical ? y : x;
      const zero = data.int(p + 5) * (oldLabels ? 100 : 1);
      const unit = oldLabels ? height * (flags & 8 ? -100 : 100) : data.int(p + 9);
      const decimals = !(unit % 100 || zero % 100) ? 0 : unit % 10 ? 2 : 1;
      const step = 10 * spacing;
      const left = Math.floor(Math.abs(origin - a) / step), right = Math.floor(Math.abs(b - origin) / step);
      if (left + right > 5000) throw new RangeError();
      for (let i = -left; i <= right; i++) {
        const value = rulerText(zero + i * unit * (vertical ? -1 : 1), decimals, !!(flags & 4));
        const u = vertical ? x : x + i * step, v = vertical ? y + i * step : y;
        const anchor = flags & 2 ? "end" : flags & 1 ? "start" : "middle";
        const l = u - (anchor === "middle" ? 250 : anchor === "end" ? 500 : 0) * value.length;
        include([l, v - 500]); include([l + 500 * value.length, v + 500]);
        extra += `<text x="${u}" y="${v}" font-size="1200" font-family="FS Math Type, Times New Roman, serif" text-anchor="${anchor}" dominant-baseline="central" fill="${color}">${value}</text>`;
        cost++;
      }
    } else if (tag === 0x6009) {
      const circle = threePointArc(points);
      if (!circle) throw new RangeError();
      const { cx, cy, radius: r, from, sign, span, complete } = circle;
      const step = interval * turn / 3600;
      const count = complete ? Math.ceil(turn / step - 1e-7) : Math.floor(span / step + 1e-7) + 1;
      if (flags & 3) for (let i = 0; i < count; i++) {
        const angle = from + sign * step * i;
        const at = (d: number): Point => [cx + Math.sin(angle) * d, cy - Math.cos(angle) * d];
        line(at(r + (flags & 1 ? tick(i) : 0)), at(r - (flags & 2 ? tick(i) : 0)));
      }
    } else {
      const straight = (vertical: boolean, l: number, r: number) => {
        const origin = vertical ? y : x;
        const at = (u: number, v = 0): Point => vertical ? [x + v, u] : [u, y + v];
        if (axis) line(at(l), at(r), true);
        if (flags & 3) for (let i = -Math.floor(Math.abs(origin - l) / interval); i <= Math.abs(r - origin) / interval; i++) {
          const u = origin + i * interval, length = tick(i);
          line(at(u, flags & 1 ? -length : 0), at(u, flags & 2 ? length : 0));
        }
      };
      if (tag === 0x5001 && points[2]) {
        straight(false, a, points[2][0]);
        straight(true, points[2][1], b);
      } else straight(tag === 0x5003, a, b);
    }
  }
  const path = d ? `<path d="${d}" fill="none" stroke="${color}" ${pen(style, weight)}/>` : "";
  return { end, cost, svg: `<g opacity="${inkOpacity(ink)}">${path}${extra}</g>` };
}
