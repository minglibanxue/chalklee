import type { DrawingStyles } from "./drawing";
import { type Binary, escapeXml } from "./binary";
import { axisOffset, formulaLabel, readFormulaLabel, type LabelPicture } from "./formulaLabels";
import { lineCap, shaftEnd } from "./lineCaps";
import { pen } from "./pen";
import { printColor } from "./styles";
import { defaultTextSize, paperScale } from "./metrics";

type Point = [number, number];

/** Two 12-byte rulers precede the shared tick pen, grid, font and legend
 * settings. A ruler's physical pitch and numerical increment are independent. */
function ruler(data: Binary, at: number, zoom: number, legacy: boolean) {
  const flags = data.word(at), interval = data.word(at + 2);
  // Old integer origins were promoted to signed 24-bit thousandths.
  const packed = legacy ? data.signedWord(at + 6) * 1000 << 8 : data.int(at + 4);
  const offset = (packed >> 8) / 1000;
  const raw = data.int(at + 8);
  const increment = raw < 0 ? ((raw >>> 16) & 0x7fff) / (raw & 0xffff) : raw / 10000;
  const pi = (flags & 14) === 2;
  const auto = Math.round((interval ? interval * 100 : 4000) * (flags & 14 ? Math.PI : 1));
  // Auto pitch only contracts for proper fractions. Decimal increments
  // affect the displayed values independently of the physical pitch.
  const pitch = raw < 0 ? Math.round(auto * Math.min(1, increment)) : auto;
  const step = Math.round((interval >= 400 ? interval : Math.max(400, Math.min(40000, pitch))) * (zoom || 1));
  if (!Number.isFinite(step + increment) || step <= 0) throw new RangeError();
  const label = (n: number) => {
    const value = raw < 0 ? Math.trunc(offset) + increment * n : Math.round((offset + increment * n) * 10000) / 10000;
    if (!value) return "0";
    const sign = value < 0 ? "−" : "";
    if (raw < 0) {
      let num = Math.round(Math.abs(value) * (raw & 0xffff)), den = raw & 0xffff;
      let a = num, b = den;
      while (b) [a, b] = [b, a % b];
      num /= a; den /= a;
      return sign + (pi && num === 1 ? "" : num) + (pi ? "π" : "") + (den === 1 ? "" : "/" + den);
    }
    const precision = flags >>> 13, number = Math.abs(value);
    const digits = String(+number.toFixed(4));
    const decimal = number.toFixed(precision);
    return sign + (pi && number === 1 && !precision ? "" : decimal.length > digits.length ? decimal : digits) + (pi ? "π" : "");
  };
  // Label space is reserved before glyph measurement. The vertical
  // ruler estimates the widest number from its origin, unit and decimal
  // places, or from the denominator for stacked fractions.
  const precision = flags >>> 13;
  const magnitude = raw < 0 ? raw & 0xffff : Math.trunc(Math.max(Math.abs(offset), increment));
  const positions = 2 + (magnitude ? String(magnitude).length : 0) + (raw >= 0 && precision ? precision + 1 : 0);
  const labelSpace = [raw < 0 ? 2600 : 1200, 650 * positions];
  return { reversed: !!(flags & 1), step, label, labelSpace, fractional: raw < 0, side: (flags >> 8) & 3, labels: (flags >> 4) & 3,
    grid: (flags >> 6) & 3, style: (flags >> 10) & 7, divisions: data.byte(at + 4) || 10 };
}

/** The space at each end is rounded down to a multiple of half a step
 * plus one document unit, before counting major and minor divisions.
 * The origin may lie outside the visible segment. */
function tickRange(axis: ReturnType<typeof ruler>, min: number, max: number, swap: boolean) {
  const half = Math.floor(axis.step / 2) + 1;
  const room = (length: number, arrow: boolean) => length <= 0 ? length
    : Math.trunc((length - (arrow ? 2000 : 1000)) / half) * half;
  const before = room(-min, swap && max > 500), after = room(max, !swap && max > 500);
  const style = Math.max(axis.style, axis.grid - 1);
  const count = style === 1 ? 2 : style ? axis.divisions : 1;
  const middle = count % 2 ? count : style === 4 ? 2 : count / 2;
  const stride = Math.max(1, Math.floor(axis.step / count));
  const extent = (space: number) => Math.max(0, axis.side || axis.grid ? Math.trunc(space / stride) * stride : space);
  return { stride, count, middle, low: -extent(before), high: extent(after), first: -Math.trunc(before / stride), last: Math.trunc(after / stride),
    firstLabel: -Math.trunc(before / axis.step), lastLabel: Math.trunc(after / axis.step) };
}

/** Coordinates are local to the enclosing drawing. A zero-length second
 * axis represents a number line. Hidden axes retain their labels on disk. */
export function coordinateAxes(data: Binary, pts: Point[], pos: number, limit: number, include: (point: Point) => void,
  styles: DrawingStyles, color: (offset: number) => string, picture: (start: number) => LabelPicture,
  reserve: (count: number) => void) {
  const [[ox,oy],[x1,y1],[x2,y2]] = pts;
  const version = data.int(8), legacy = version < 0x0200012f;
  const count = legacy ? 0 : data.byte(pos + 24);
  const common = pos + 24 + (legacy ? 0 : 1 + count * 9);
  const scaled = version >= 0x0109082b;
  const fontKey = common + (scaled ? 48 : 40);
  const hasMask = version >= 0x01060308;
  if (fontKey + 26 + Number(hasMask) > limit) throw new RangeError();
  const offsets = new Map<number, Point>();
  for (let i = 0, at = pos + 25; i < count; i++, at += 9) {
    offsets.set(data.byte(at), [data.float(at + 1), data.float(at + 5)]);
  }
  const font = styles.fonts.get(data.word(fontKey));
  const size = (font?.size ?? defaultTextSize) / paperScale;
  const mask = hasMask ? data.byte(fontKey + 26) : 7, showOrigin = data.byte(common + 39);
  const legends = new Map<number, ReturnType<typeof readFormulaLabel>>();
  let cursor = fontKey + 26 + Number(hasMask);
  for (let i = 0; i < 3; i++) {
    if (!(mask & (1 << i))) continue;
    const item = readFormulaLabel(data, cursor, limit, styles, picture);
    cursor = item.end;
    if (item.rows.some(row => row.inlines.length)) legends.set(i, item);
  }
  const hasPen = cursor + 16 <= limit && data.int(cursor + 8) > 0 && data.int(cursor + 8) <= 10000;
  const ink = hasPen ? printColor(data.ink(cursor), styles) : data.int(common + 6) ? color(common + 6) : "#171717";
  const weight = hasPen ? data.int(cursor + 8) : Math.max(40, data.word(common + 2));
  const arrow = hasPen ? data.word(cursor + 14) : 0x302;
  const height = data.word(common), majorWidth = Math.max(1, data.word(common + 2));
  const axes = [0, 1].map(i => ruler(data, pos + i * 12, scaled ? data.float(common + 40 + i * 4) : 1, legacy));
  if (version < 0x02000230 && !axes[0].grid && !axes[0].side) axes[1].grid = 0;
  const grid: string[] = [], lines: string[] = [], text: string[] = [];
  const label = (value: string, x: number, y: number, anchor: "start" | "end" | "middle", at: Point, key: number) => {
    const negative = value.startsWith("−");
    const [top, bottom] = value.slice(negative ? 1 : 0).split("/");
    const width = (s: string) => (s.length * .5 - (s.includes(".") ? .25 : 0)) * size;
    const numberWidth = Math.max(width(top), bottom ? width(bottom) : 0);
    const minus = negative ? size * .45 : 0;
    const w = numberWidth + minus, h = bottom ? size : size / 2;
    const moved = offsets.get(key);
    const left = moved ? at[0] - axisOffset(moved[0], w)
      : x - (anchor === "middle" ? w / 2 : anchor === "end" ? w : 0);
    if (moved) y = at[1] - axisOffset(moved[1], 2 * h) + h;
    const center = left + minus + numberWidth / 2;
    include([left, y - h]); include([left + w, y + h]);
    const fill = font?.color ?? "#000000";
    const bar = (start: number, length: number) => `<path d="M${start},${y}h${length}" stroke="${fill}" stroke-width="${size / 16}"/>`;
    const digits = (s: string, dy: number) => `<text x="${center}" y="${y + dy}" text-anchor="middle" font-size="${size}" fill="${fill}">${escapeXml(s)}</text>`;
    // Signs and fraction bars are pen strokes. Keep the signed value as
    // one accessible label even when its digits occupy two rows.
    text.push(`<g aria-label="${escapeXml(value)}">`);
    if (negative) text.push(bar(left, minus));
    if (bottom) text.push(digits(top, -size / 2), bar(left + minus, numberWidth), digits(bottom, size / 2));
    else text.push(digits(top, 0));
    text.push("</g>");
  };
  const name = (id: number, x: number, y: number) => {
    const item = legends.get(id);
    if (!item) return;
    const dx = data.float(fontKey + 2 + id * 8), dy = data.float(fontKey + 6 + id * 8);
    const box = formulaLabel(item, x, y, "axis", dx, dy);
    include([box.left, box.top]); include([box.left + box.width, box.top + box.height]);
    text.push(box.svg);
  };
  name(0, ox, oy);
  // The horizontal ruler supplies the direction used when choosing
  // which end of the vertical axis gets arrow clearance.
  const ranges = axes.map((axis, i) => {
    const horizontal = i === 0;
    const direction = (axis.reversed ? -1 : 1) * (horizontal ? 1 : -1);
    const start = horizontal ? x1 - ox : y2 - oy, stop = horizontal ? x2 - ox : y1 - oy;
    const min = Math.min(start * direction, stop * direction), max = Math.max(start * direction, stop * direction);
    const point = (along: number, cross = 0): Point => horizontal ? [ox + along * direction, oy + cross] : [ox + cross, oy + along * direction];
    const ticks = tickRange(axis, min, max, !horizontal && axes[0].reversed !== axis.reversed);
    const ends = [ticks.low * direction, ticks.high * direction];
    return { direction, min, max, point, ticks, low: Math.min(...ends), high: Math.max(...ends) };
  });
  for (const [i, axis] of axes.entries()) {
    const horizontal = i === 0;
    const { direction, min, max, point, ticks } = ranges[i];
    const inside = (horizontal ? -1 : 1) * (axes[1 - i].reversed ? -1 : 1);
    const sign = axis.labels === 1 ? inside : -inside;
    if (axis.labels) include(point(0, sign * (height + axis.labelSpace[i])));
    if (horizontal ? x1 === x2 : y1 === y2) continue;
    const a = point(min), b = point(max);
    const end = max > 500 ? shaftEnd(b, a, arrow, weight) : b;
    lines.push(`<path d="M${a}L${end}" stroke="${ink}" stroke-width="${weight}"/>`);
    if (max > 500) lines.push(lineCap(arrow, [a,b], true, weight, ink, "#ffffff", include) ?? "");
    // Both axis names are positioned 2 mm inward from the positive
    // endpoint. This reference moves with a reversed axis.
    name(i + 1, ...point(max - 800));
    if (!axis.side && !axis.grid) continue;
    reserve(Math.max(0, ticks.last - ticks.first + 1) + Math.max(0, ticks.lastLabel - ticks.firstLabel + 1));
    for (let n = ticks.first; n <= ticks.last; n++) {
      const along = n * ticks.stride;
      if (along < min || along > max || (!n && (horizontal ? y1 !== y2 : x1 !== x2))) continue;
      const level = !(n % ticks.count) ? 0 : !(n % ticks.middle) ? 1 : 2;
      if (axis.grid > level && n) {
        // The last generated ticks bound the grid. The axis stubs and
        // the clearance reserved for arrowheads remain unruled.
        const other = ranges[1 - i];
        const gridA = point(along, other.low), gridB = point(along, other.high);
        const w = data.word(common + 14 + 2 * level);
        const dash = [0, 2, 4, 7][data.byte(common + 20 + level)] ?? 12;
        const ink = common + 23 + 4 * level;
        if (data.int(ink)) grid.push(`<path d="M${gridA}L${gridB}" stroke="${color(ink)}" ${pen(dash, w)}/>`);
      }
      if (!axis.side || axis.style < level) continue;
      const h = !level ? height : level === 1 && axis.style > 2 ? Math.floor(height * .75) : Math.floor(height / 2);
      const from = point(along, axis.side & 1 ? inside * h : 0), to = point(along, axis.side & 2 ? -inside * h : 0);
      include(from); include(to);
      const w = level ? Math.max(1, data.word(common + 4)) : majorWidth;
      lines.push(`<path d="M${from}L${to}" stroke="${color(common + (level ? 10 : 6))}" stroke-width="${w}"/>`);
    }
    if (!axis.labels) continue;
    const sameSide = axis.side === 3 || axis.side === axis.labels;
    const gap = horizontal
      ? (sameSide ? height : size * (sign < 0 ? .1 : .15)) + size * (axis.fractional ? 1 : .5)
      : (sameSide ? height : 0) + size * (axis.fractional ? .1 : .25);
    for (let n = ticks.firstLabel; n <= ticks.lastLabel; n++) {
      if ((!n && !(showOrigin & (2 << i))) || n * axis.step < min || n * axis.step > max) continue;
      const [x, y] = point(n * axis.step, sign * gap);
      // At most 15 labels per direction have individual anchors. The
      // direction is geometric, independent of the sign of the number.
      const side = (horizontal ? 0x40 : 0x60) + (n * direction > 0 ? 16 : 0);
      const key = n && Math.abs(n) < 16 ? side + Math.abs(n) : -1;
      label(axis.label(n), x, y, horizontal ? "middle" : sign < 0 ? "end" : "start", point(n * axis.step), key);
    }
  }
  return {
    svg: grid.join("") + lines.join("") + `<g dominant-baseline="central" font-family="Times New Roman, serif">${text.join("")}</g>`,
    end: cursor + (hasPen ? 16 : 0)
  };
}
