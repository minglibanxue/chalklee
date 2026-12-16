import { brushCost, brushFill, readBrush, type Brush } from "./brush";
import type { WordAsset } from "../model";
import type { Binary } from "./binary";
import type { DrawingStyles } from "./drawing";
import { paperScale } from "./metrics";
import { inkOpacity, printColor } from "./styles";

interface Shape { path: string; stroke?: number; weight: number; fill?: Brush; alpha: number }
interface Edge {
  shapes: Shape[]; size: number; x: number; y: number; width: number; height: number;
  labelX: number; labelY: number; baseline: number; start: number; end: number;
  markerFont: number; bodyFont: number; align: number; full: boolean;
}

/** The dictionary following the palettes stores numbered frames as nested
 * groups of paths. Coordinates are already in frame space. The independent
 * matrix after the group maps the numbering point into the same space. */
export function edgeStyles(data: Binary, start: number, limit: number, images?: Map<number, WordAsset>) {
  const result = new Map<number, Edge>();
  if (!start || start + 4 > limit) return result;
  // A box style sheet, when present, has ordered nonzero keys and
  // fixed-size 20-byte values. A sparse edge sheet can also start at
  // a nonzero key, so check all keys and the following header.
  const boxes = data.word(start), after = start + 4 + boxes * 22;
  if (boxes && boxes <= 4096 && after + 7 <= limit && data.word(start + 4) && data.byte(after + 6) === 1) {
    const last = data.word(start + 2);
    let key = 0;
    for (let i = 0; i < boxes; i++) {
      const next = data.word(start + 4 + 22 * i);
      if (next <= key || next > last) { key = 0; break; }
      key = next;
    }
    if (key && key === last) start = after;
  }
  let p = start, nodes = 4096, points = 65536;
  const take = (bytes: number) => {
    if (p + bytes > limit) throw new RangeError();
    p += bytes;
    return p - bytes;
  };
  const byte = () => data.byte(take(1)), word = () => data.word(take(2)), int = () => data.int(take(4));
  function matrix() {
    const mask = byte();
    if (mask > 63) throw new RangeError();
    return [1, 0, 0, 1, 0, 0].map((v, i) => mask & (1 << i) ? data.float(take(4)) : v);
  }
  let pathBottom = 0;
  function path() {
    const count = word();
    if (!count || (points -= count) < 0) throw new RangeError();
    const xy = take(count * 8), types = take(count);
    const commands = [];
    for (let i = 0; i < count;) {
      const type = data.byte(types + i) & 7;
      if ((!i && type) || (type !== 0 && type !== 1 && type !== 3)) throw new RangeError();
      commands.push(type === 0 ? "M" : type === 1 ? "L" : "C");
      for (let k = type === 3 ? 3 : 1; k > 0; k--, i++) {
        if (i >= count || (data.byte(types + i) & 7) !== type) throw new RangeError();
        const y = data.int(xy + 8 * i + 4);
        pathBottom = Math.max(pathBottom, y);
        commands.push(data.int(xy + 8 * i), y);
      }
      if (data.byte(types + i - 1) & 128) commands.push("Z");
    }
    return commands.join(" ");
  }
  let unsupported = false;
  function object(shapes: Shape[], depth: number) {
    if (depth > 32 || --nodes < 0) throw new RangeError();
    const tag = byte();
    if (tag === 1) {
      const count = word();
      for (let i = 0; i < count; i++) object(shapes, depth + 1);
      return;
    }
    if (tag !== 2) throw new RangeError();
    const flags = word(), stroke = flags & 4096 ? int() : undefined, weight = word();
    let alpha = 255, fill;
    if (flags & 8192) {
      const brush = byte();
      alpha = byte();
      fill = readBrush(data, brush, take);
      if (typeof fill === "number") alpha *= inkOpacity(fill);
      else {
        if ((points -= brushCost(fill)) < 0) throw new RangeError();
        if (fill.kind === "picture" && !images?.has(fill.key)) unsupported = true;
      }
    }
    const d = path();
    if (stroke !== undefined || fill !== undefined) shapes.push({ path: d, stroke, weight, fill, alpha });
  }
  const count = word(), last = word();
  if (count > 512 || count > last + 1) return result;
  let previous = -1;
  try {
    for (let i = 0; i < count; i++) {
      const key = word(), shapes: Shape[] = [];
      if (key <= previous || key > last) throw new RangeError();
      previous = key;
      pathBottom = 0;
      unsupported = false;
      object(shapes, 0);
      const [a, b, c, d, e, f] = matrix();
      const flags = word(), size = int() / 75;
      word(); // limit margin
      const u = int(), v = int(), base = int(), left = int(), right = int();
      const x = int(), y = int(), width = int() - x, bottom = int();
      const markerFont = word(), bodyFont = word();
      take(word() * 4); // additional cut-in positions
      const labelX = u * a + v * c + e - x, labelY = u * b + v * d + f - y;
      // A transformed marker can extend below the nominal text rectangle.
      // Keep its full outline only when its number is also in that extension.
      const height = (labelY > bottom - y && pathBottom - bottom <= size / paperScale
        ? Math.max(bottom, pathBottom) : bottom) - y;
      if (unsupported || !(bottom > y && shapes.length && size >= 4 && size <= 256 && width > 0 && height > 0 &&
          labelX >= 0 && labelX <= width && labelY >= 0 && labelY <= height &&
          left >= x && left < right && right <= x + width && base >= y && base <= y + height)) continue;
      result.set(key, { shapes, size, x, y, width, height, labelX, labelY, baseline: base - y,
        start: left - x, end: right - x, markerFont, bodyFont, align: flags & 3, full: !!(flags & 1024) });
    }
  } catch {
    // Unknown object kinds have no byte count. Only preceding complete
    // frames are usable. The paragraph reader has an independent boundary.
    return result;
  }
  if (previous !== last) result.clear();
  return result;
}

/** Generate paths from decoded numbers only. The input never supplies markup. */
export function drawEdge(edge: Edge, styles: DrawingStyles, images?: Map<number, WordAsset>): WordAsset {
  let bytes = 0;
  const picture = (key: number) => {
    const asset = images?.get(key);
    if (asset && (bytes += asset.bytes.length) <= 16 * 1024 * 1024) return asset;
  };
  const { x, y, width, height, shapes } = edge;
  const svg = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" preserveAspectRatio="none">`];
  for (const [index, shape] of shapes.entries()) {
    const paint = shape.fill === undefined ? "none" : brushFill(shape.fill, "g" + index, styles, svg, picture);
    const stroke = shape.stroke === undefined ? "none" : printColor(shape.stroke, styles);
    svg.push(`<path d="${shape.path}" fill="${paint}" fill-rule="evenodd" fill-opacity="${shape.alpha / 255}" stroke="${stroke}" stroke-opacity="${shape.stroke === undefined ? 0 : inkOpacity(shape.stroke)}" stroke-width="${shape.weight}"/>`);
  }
  svg.push("</svg>");
  return { bytes: new TextEncoder().encode(svg.join("")), mime: "image/svg+xml" };
}
