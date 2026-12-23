import { type Binary, escapeXml } from "./binary";
import { formulaLabel, readFormulaLabel, type LabelPicture } from "./formulaLabels";
import { dimensionLeader, dimensionProjection, fitDimension } from "./linearDimension";
import { lineCap, shaftEnd } from "./lineCaps";
import { defaultTextSize, paperScale } from "./metrics";
import type { DrawingStyles } from "./drawing";
import { surfaceFinish } from "./surfaceFinish";
import { printColor } from "./styles";

type Point = [number, number];
type Label = ReturnType<typeof readFormulaLabel>;

/** A dimension has its own text stream, including stacked tolerances.
 * Its witness points and offset are local to the surrounding transform. */
export function dimension(data: Binary, tag: number, at: number, end: number, include: (pt: Point) => void,
  styles: DrawingStyles, pen: (pattern: number, width: number) => string, picture: (start: number) => LabelPicture) {
  const count = data.word(at);
  if (count > 32) throw new RangeError();
  let pos = at + 2;
  const point = (): Point => {
    const p: Point = [data.int(pos), data.int(pos + 4)];
    pos += 8;
    return p;
  };
  const points = Array.from({ length: count }, point);
  const style = styles.dimensions?.get(data.word(pos));
  pos += 2;
  const ink = (color: number) => color ? printColor(color, styles) : "none";
  const primary = style ? `stroke="${ink(style.ink)}" ${pen(style.pattern, style.width)}`
    : 'stroke="#171717" stroke-width="60"';
  const extension = style?.extension
    ? `stroke="${ink(style.extension.ink)}" ${pen(0, style.extension.width)}` : primary;
  const line = (pts: Point[], stroke = primary) => {
    if (pts.length < 2) throw new RangeError();
    pts.forEach(include);
    return `<path d="M${pts.join("L")}" fill="none" ${stroke}/>`;
  };
  if (tag === 0x800e) {
    const flags = data.byte(pos++);
    let svg = line(points);
    if (flags & 12) {
      const count = data.byte(pos);
      const text = data.text(pos + 3, count);
      pos += 3 + count * 2;
      for (const [x, y] of [points[0], points.at(-1)!]) {
        include([x - 600*text.length, y-1000]);
        include([x + 600*text.length, y+1000]);
        svg += `<text x="${x}" y="${y}" font-size="1650" text-anchor="middle" dominant-baseline="central" stroke="white" stroke-width="170" paint-order="stroke">${escapeXml(text)}</text>`;
      }
    }
    if (pos > end) throw new RangeError();
    return { svg, end: pos };
  }
  const readLabel = () => {
    const box = readFormulaLabel(data, pos, end, styles, picture, 32);
    pos = box.end;
    if (pos > end) throw new RangeError();
    return box;
  };
  const singleLines = (box: Label) => box.rows.map(row => ({ ...box, rows: [row] }));
  let strokes = "";
  if (tag === 0x8001 || tag === 0x8002) {
    // Linear and angular dimensions have the same tree of intervals.
    // Their two coordinates are (x, y) or (angle, distance from vertex).
    // A branch owns its own line. A chain continues on its parent's line.
    const angular = tag === 0x8002;
    if (!points.length) throw new RangeError();
    const [x, y] = points[0];
    const angle = () => {
      const t = data.float(pos);
      pos += 4;
      if (!Number.isFinite(t)) throw new RangeError();
      return t;
    };
    const position = (): Point => {
      if (!angular) return point();
      const t = angle(), length = data.int(pos);
      pos += 4;
      return [t, length];
    };
    const at = (t: number, r: number): Point => angular ? [x + r*Math.sin(t), y - r*Math.cos(t)] : [t, r];
    interface Interval {
      rows: Label[]; textPoint: Point; to: Point; flags: number; level: number;
      branches: Interval[]; chain: Interval[];
    }
    let budget = 512;
    function intervals(count: number, main: boolean, depth: number): Interval[] {
      if (depth > 12 || (budget -= count) < 0 || pos > end) throw new RangeError();
      return Array.from({ length: count }, () => {
        const rows = singleLines(readLabel());
        const textPoint = point();
        const to = position();
        const children = data.byte(pos++), flags = angular ? data.byte(pos++) : 0;
        const branches = intervals(children, true, depth + 1);
        const level = main ? data.int(pos) : 0;
        if (main) pos += 4;
        const chain = main ? intervals(data.byte(pos++), false, depth + 1) : [];
        return { rows, textPoint, to, flags, branches, level, chain };
      });
    }

    // The first level is absolute. Other levels are signed distances
    // from it, rounded by magnitude on the dimension style's grid.
    const { spacing = 1600, offset = 252, overhang = 500 } = style?.extension ?? {};
    function levelAt(base: number, delta: number) {
      if (spacing < 2) return base + delta;
      const distance = Math.abs(delta), remainder = distance % spacing;
      const steps = Math.trunc(distance / spacing) + (remainder >= Math.trunc(spacing / 2) ? 1 : 0);
      const level = base + Math.sign(delta) * steps * spacing;
      return !angular || level >= 400 ? level : level + Math.ceil((400 - level) / spacing) * spacing;
    }
    function witness([axis, value]: Point, levels: number[]) {
      let low = Math.min(...levels) - overhang, high = Math.max(...levels) + overhang;
      if (value < low) low = value + offset;
      else if (value > high) high = value - offset;
      strokes += line([at(axis, low), at(axis, high)], extension);
    }
    function drawInterval(segment: Interval, from: Point, level: number, base: number, first = true, last = !segment.chain.length) {
      const { to, rows, flags, branches, chain } = segment;
      const a = from[0], b = to[0];
      if (angular) {
        if (level <= 0 || level > 1e7) throw new RangeError();
        const sign = flags & 1 ? 1 : -1, turn = 2 * Math.PI;
        const span = ((b - a) * sign % turn + turn) % turn;
        for (let j = 0; j < 4; j++) {
          const t = j * turn / 4;
          if (((t - a) * sign % turn + turn) % turn < span) include(at(t, level));
        }
        const start = at(a, level), stop = at(b, level);
        include(start); include(stop);
        strokes += `<path d="M${start}A${level} ${level} 0 ${span > Math.PI ? 1 : 0} ${sign > 0 ? 1 : 0} ${stop}" fill="none" ${primary}/>`;
        strokes += label(at(a + sign * span / 2, level + 1100), rows);
      } else {
        const text = style?.text ?? 0x50;
        // The drawing transform already rotates the entire dimension.
        // Horizontal lettering cancels that rotation in its own frame.
        const horizontal = !(text & 0xc0) && orientation !== 0;
        const mode = horizontal ? 0 : text & 0x30;
        const rotation = horizontal ? orientation : mirror ? 180 : 0;
        const side = mode === 0x10 ? (mirror ? 1 : -1) : mode === 0x20 ? (to[1] > level ? -1 : 1) : 0;
        const boxes = rows.map(row => formulaLabel(row, 0, 0, 4, 0, 0));
        const width = Math.max(0, ...boxes.map(box => box.width));
        const em = Math.trunc((rows[0]?.rows[0].font.size ?? defaultTextSize) / paperScale);
        const height = boxes.reduce((h, box) => h + box.height, 0);
        const projected = dimensionProjection(width, height, rotation);
        const place = fitDimension(a, b, projected.width, em, text, first, last, projected.half, !mode);
        const { middle, dotStart, dotEnd, leader } = place;

        // Each half ends at its witness, with its own end symbol.
        // Outside tips point inwards. Only a continuous middle portion
        // is painted when the dimension has a separate bridge.
        function arm(x: number, other: number, code: number, dot: boolean) {
          const tip = at(x, level), from = at(other, level);
          const weight = 2 * (style?.width ?? 40);
          const cap = dot ? (code & 0xff00) | 16 : code;
          const stop = shaftEnd(tip, from, cap, weight);
          if (x !== other) strokes += line([from, stop]);
          if (style && cap) strokes += lineCap(cap, [tip, from], false, weight,
            ink(style.ink), printColor(0xff02, styles), include) ?? "";
        }
        if (!(text & 0x400)) arm(a, place.start, style?.tip ?? 0, dotStart);
        if (!(text & 0x800)) arm(b, place.end, ((style?.tip ?? 0) & 0xff00) | (style?.secondTip ?? (style?.tip ? 1 : 0)), dotEnd);
        if (place.bridge) strokes += line([at(a, level), at(b, level)]);
        if (leader) {
          const tag = dimensionLeader(middle, level, to[1] <= level,
            segment.textPoint, width, projected.width, em, rotation, !!(text & 0x200000));
          if (tag.points.length) strokes += line(tag.points);
          strokes += label(tag.center, rows, { side: 0, rotation }, boxes);
        } else {
          strokes += label([place.x, level], rows, { side, rotation }, boxes);
        }
      }
      const levels = branches.map(child => levelAt(base, child.level));
      if (angular || !((style?.text ?? 0) & 0x200)) witness(to, [level, ...levels]);
      branches.forEach((child, i) => drawInterval(child, to, levels[i], base));
      let previous = to;
      for (const [i, child] of chain.entries()) {
        drawInterval(child, previous, level, base, false, i === chain.length - 1);
        previous = child.to;
      }
    }
    // The linear record also stores a text orientation. Its segment
    // matrix already accounts for rotation of the dimension itself.
    const orientation = angular ? 0 : angle();
    const mirror = orientation > 90 && orientation <= 270;
    const start = angular ? position() : points[0];
    const segments = intervals(data.byte(pos++), true, 0);
    if (!segments.length || pos > end) throw new RangeError();
    const base = segments[0].level;
    const levels = segments.map((segment, i) => i ? levelAt(base, segment.level) : base);
    if (angular || !((style?.text ?? 0) & 0x100)) witness(start, levels);
    segments.forEach((segment, i) => drawInterval(segment, start, levels[i], base));
    return { svg: strokes, end: pos };
  }
  // General dimensions own a counted array of formula boxes. In
  // contrast each interval above embeds a single positioned box.
  const labels = Array.from({ length: data.byte(pos++) }, readLabel);
  if (tag === 0x800c) {
    if (pos + 6 > end) throw new RangeError();
    const flags = data.word(pos), rotation = data.float(pos + 2);
    const svg = surfaceFinish(points, flags, rotation, labels, style, primary, style ? ink(style.ink) : "#171717", include);
    return { svg, end: pos + 6 };
  }
  const rows = labels.flatMap(singleLines);
  let center: Point | undefined;
  if (tag === 0x8006 || tag === 0x8007) {
    const [x, y] = point(), [radius, offset] = point();
    const angle = data.float(pos);
    pos += 4;
    if (!Number.isFinite(angle)) throw new RangeError();
    const edge: Point = [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
    const start: Point = tag === 0x8006 ? [2*x - edge[0], 2*y - edge[1]] : [x, y];
    strokes = line([start, edge]);
    center = [edge[0] + Math.cos(angle)*offset, edge[1] + Math.sin(angle)*offset];
  } else if (tag === 0x8004) {
    const kind = data.byte(pos++), [u, v] = points.at(-1)!, [x] = points.at(-2)!;
    if (kind > 3 || pos > end) throw new RangeError();
    const vertical = !!(kind & 1), circled = !!(kind & 2);
    const dir = vertical || u >= x ? 1 : -1;
    strokes = line(points);
    const pitch = 2500;
    for (let i = 0; i < rows.length; i++) {
      const a = u + (vertical ? 0 : dir * pitch * (i + .5)), b = v + (vertical ? pitch*i : 0);
      if (circled) {
        include([a - pitch/2, b - pitch/2]); include([a + pitch/2, b + pitch/2]);
        strokes += `<circle cx="${a}" cy="${b}" r="${pitch/2}" fill="white" ${primary}/>`;
      } else strokes += line([[a - pitch/2, b], [a + pitch/2, b]]);
      strokes += label([a, circled ? b : b - 1000], [rows[i]]);
    }
    return { svg: strokes, end: pos };
  } else if (tag === 0x800b) {
    const [[x, y], [u, v]] = points;
    const offset = data.int(pos), angle = data.float(pos + 4);
    if (!Number.isFinite(angle)) throw new RangeError();
    pos += 8;
    const m = (x+u)/2, side = Math.sign(offset) || 1, tip = y + offset, bar = y + .4*offset;
    const inset = Math.sign(u-x)*Math.min(Math.abs(offset*.4), Math.abs(u-x)/4);
    const corner = (a: number, delta: number) => `M${a},${y}Q${a},${bar} ${a+delta},${bar}H${m-delta}Q${m},${bar} ${m},${tip}`;
    include([x, y]); include([u, v]); include([m, tip]);
    center = [m, tip + side * (1000 + (side < 0 ? (rows.length - 1) * 1850 : 0))];
    strokes = `<path d="${corner(x,inset)}${corner(u,-inset)}" fill="none" ${primary}/>`;
  } else if (tag === 0x800d || tag === 0x800a) {
    const angle = data.float(pos);
    if (!Number.isFinite(angle)) throw new RangeError();
    pos += 4;
    center = point();
    if (tag === 0x800a && points.length > 1) strokes = line(points);
  } else if ([0x8003, 0x8103, 0x8008, 0x8009, 0x800f].includes(tag)) {
    if (points.length > 1) strokes = line(points);
    const [x, y] = points.at(-1)!;
    center = [x, y - 1150];
    if (tag === 0x8008) pos += 4;
    if (tag === 0x800f || tag === 0x8003 || tag === 0x8103) pos += 2;
  }
  if (!center || pos > end) throw new RangeError();
  return { svg: strokes + label(center, rows), end: pos };

  function label([x, y]: Point, lines: Label[], placement?: { side: number; rotation: number },
    boxes = lines.map(row => formulaLabel(row, 0, 0, 4, 0, 0))) {
    if (!lines.length) return "";
    const height = boxes.reduce((total, box) => total + box.height, 0);
    const width = boxes.reduce((max, box) => Math.max(max, box.width), 0);
    const clearance = (style?.width ?? 60) / 2 +
      (style && (style.text & 0x1000) ? Math.trunc((lines[0].rows[0].font.size ?? defaultTextSize) / (8 * paperScale)) : 0);
    const cy = placement ? y + placement.side * (height / 2 + clearance) : y + (height - boxes[0].height) / 2;
    let top = cy - height / 2;
    const rotation = placement?.rotation ?? 0;
    const bounds = rotation ? dimensionProjection(width, height, rotation) : { width, height };
    include([x - bounds.width / 2, cy - bounds.height / 2]);
    include([x + bounds.width / 2, cy + bounds.height / 2]);
    const fill = style?.background ? ink(style.background) : "none";
    const border = (style?.text ?? 0) & 0x1000 ? primary : 'stroke="none"';
    let svg = placement && width && (style?.background || (style?.text ?? 0) & 0x1000)
      ? `<rect x="${x - width/2}" y="${top}" width="${width}" height="${height}" fill="${fill}" ${border}/>` : "";
    for (const box of boxes) {
      svg += `<g transform="translate(${x} ${top - box.top})">${box.svg}</g>`;
      top += box.height;
    }
    return rotation ? `<g transform="rotate(${rotation} ${x} ${cy})">${svg}</g>` : svg;
  }
}
