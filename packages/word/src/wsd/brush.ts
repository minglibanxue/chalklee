import type { WordAsset } from "../model";
import type { Binary } from "./binary";
import { gradientTile } from "./gradient";
import type { DrawingStyles, Matrix } from "./drawing";
import { inkOpacity, printColor } from "./styles";

interface Stop { position: number; first: number; last: number; mix: number }
interface Gradient {
  kind: "gradient"; flags: number; stops: Stop[]; angle: number; focus: number[];
  rect: number[]; matrix: Matrix;
}
interface Hatch { kind: "hatch"; foreground: number; background: number; pattern: number; matrix: Matrix }
interface Picture { kind: "picture"; key: number; texture?: { x: number; y: number; zoom: number }; matrix: Matrix }
export type Brush = number | Gradient | Hatch | Picture;

/** Frame paths and canvas paths use the same brush stream. The caller
 * owns the record boundary, type and opacity. */
export function readBrush(data: Binary, type: number, take: (n: number) => number): Brush {
  const word = () => data.word(take(2)), int = () => data.int(take(4)), float = () => data.float(take(4));
  if (type === 1) return int();
  const mask = data.byte(take(1));
  if (mask > 63) throw new RangeError();
  const matrix = [1, 0, 0, 1, 0, 0].map((v, i) => mask & (1 << i) ? float() : v) as Matrix;
  if (!matrix.every((v, i) => Number.isFinite(v) && Math.abs(v) < (i < 4 ? 1000 : 1e8))) throw new RangeError();
  if (type === 20) {
    word(); // hatch settings
    return { kind: "hatch", foreground: int(), background: int(), pattern: data.byte(take(1)), matrix };
  }
  if (type === 21 || type === 22) {
    // Before 1.6.8.12 picture adjustments were optional and preceded
    // the resource key. In particular the flag byte is not an image ID.
    if (data.byteLength >= 12 && data.int(8) >= 0x01000000 && data.int(8) < 0x0106080c) {
      if (type === 21) {
        take(1);
        const x = float(), y = float();
        if (!(Math.abs(x) <= 1e7 && Math.abs(y) <= 1e7)) throw new RangeError();
        return { kind: "picture", key: word(), matrix, texture: { x, y, zoom: 1 } };
      }
      const options = data.byte(take(1));
      if (options & 1) take(4);
      if (options & 2) take(4);
      if (options & 4) take(4);
      return { kind: "picture", key: word(), matrix };
    }
    const key = word();
    take(8); // image adjustments
    const texture = type === 21 ? { x: float(), y: float(), zoom: float() } : undefined;
    if (texture && !(Math.abs(texture.x) <= 1e7 && Math.abs(texture.y) <= 1e7 && texture.zoom > 0 && texture.zoom <= 100)) {
      throw new RangeError();
    }
    return { kind: "picture", key, matrix, texture };
  }
  if (type !== 19) throw new RangeError();
  // A gradient either interpolates a pair of inks using a blend curve,
  // or stores one ink per stop. Each array is serialized separately.
  const flags = word();
  word();
  const count = int();
  if (count < 2 || count > 256) throw new RangeError();
  const pair = !!(flags & 16);
  const inks = take(pair ? 8 : count * 4), offsets = take(count * 4), stops = [];
  let previous = 0;
  for (let i = 0; i < count; i++) {
    const position = data.float(offsets + 4 * i), mix = pair ? float() : 0;
    if (!(position >= previous && position <= 1 && mix >= 0 && mix <= 1)) throw new RangeError();
    const first = data.int(pair ? inks : inks + 4 * i);
    stops.push({ position, mix, first, last: pair ? data.int(inks + 4) : first });
    previous = position;
  }
  const focus = [float(), float()], angle = word(), rect = [int(), int(), int(), int()];
  return { kind: "gradient", flags, stops, angle, focus, rect, matrix };
}

// Raster-only modes also consume the drawing's expansion budget.
export function brushCost(brush: Exclude<Brush, number>) {
  if (brush.kind !== "gradient") return 0;
  return brush.stops.length + ((brush.flags & 15) > 2 ? 512 : 0);
}

function gradient(brush: Gradient, id: string, styles: DrawingStyles) {
  const { angle, flags, rect, matrix, stops, focus } = brush;
  const mode = flags & 15;
  const [left, top, right, bottom] = rect;
  const [cx, cy] = focus.map(v => v >= 0 && v <= 1 ? v : .5);
  const ramp = stops.map(({ position, mix, first, last }) => {
    const colors = [first, last].map(ink => parseInt(printColor(ink, styles).slice(1), 16));
    const rgb = [16, 8, 0].map(shift => {
      const [a, b] = colors.map(c => (c >>> shift) & 255);
      return Math.round(a + mix * (b - a));
    });
    const opacity = inkOpacity(first) * (1 - mix) + inkOpacity(last) * mix;
    return { position, rgb, opacity };
  });
  // The stored rectangle is selected by bit 5. A stale rectangle is
  // otherwise ignored, even when its coordinates are nonzero.
  const fixed = !!(flags & 32) && right !== left && bottom !== top;
  if (mode > 2) {
    const source = imageSource(gradientTile(mode, cx, cy, ramp));
    const units = fixed ? `patternUnits="userSpaceOnUse" patternTransform="matrix(${matrix.join(" ")}) translate(${left} ${top}) scale(${right - left} ${bottom - top})" width="1" height="1"`
      : 'width="1" height="1"';
    return `<pattern id="${id}" ${units} viewBox="0 0 1 1" preserveAspectRatio="none">`
      + `<image width="1" height="1" href="${source}" preserveAspectRatio="none"/></pattern>`;
  }
  const tag = mode ? "radialGradient" : "linearGradient";
  const unit = fixed ? ` gradientUnits="userSpaceOnUse" gradientTransform="matrix(${matrix.join(" ")}) translate(${left} ${top}) scale(${right - left} ${bottom - top})"` : "";
  const a = angle * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a);
  const half = (Math.abs(dx) + Math.abs(dy)) / 2;
  const coords = mode ? `cx="${cx}" cy="${cy}" r="${mode === 2 ? Math.SQRT1_2 : .5}"`
    : `x1="${.5 - half * dx}" y1="${.5 - half * dy}" x2="${.5 + half * dx}" y2="${.5 + half * dy}"`;
  const parts = [`<${tag} id="${id}" ${coords}${unit}>`];
  for (const { position, rgb, opacity } of ramp) {
    parts.push(`<stop offset="${position}" stop-color="rgb(${rgb.join(",")})" stop-opacity="${opacity}"/>`);
  }
  parts.push(`</${tag}>`);
  return parts.join("");
}

function hatch(brush: Hatch, id: string, styles: DrawingStyles) {
  const { pattern, foreground, background, matrix } = brush;
  const directions = ["M0 400H800", "M400 0V800", "M0 0L800 800", "M0 800L800 0"];
  const d = pattern < 4 ? directions[pattern] : pattern === 4 ? directions[0] + directions[1] : directions[2] + directions[3];
  return `<pattern id="${id}" width="800" height="800" patternUnits="userSpaceOnUse" patternTransform="matrix(${matrix.join(" ")})">`
    + `<rect width="800" height="800" fill="${printColor(background, styles)}" fill-opacity="${inkOpacity(background)}"/>`
    + `<path d="${d}" stroke="${printColor(foreground, styles)}" stroke-opacity="${inkOpacity(foreground)}" stroke-width="80" fill="none"/></pattern>`;
}

export function imageSource(asset: WordAsset) {
  let binary = "";
  for (let i = 0; i < asset.bytes.length; i += 8192) binary += String.fromCharCode(...asset.bytes.subarray(i, i + 8192));
  return `data:${asset.mime};base64,${btoa(binary)}`;
}

// The texture grid uses 100 drawing units per source pixel before zoom.
// Read only dimensions, never the contents of compressed image segments.
function imagePixels({ mime, bytes }: WordAsset) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mime === "image/png" && bytes.length >= 24) return [view.getUint32(16), view.getUint32(20)];
  if (mime === "image/gif" && bytes.length >= 10) return [view.getUint16(6, true), view.getUint16(8, true)];
  if (mime === "image/bmp" && bytes.length >= 26) return [view.getUint32(18, true), Math.abs(view.getInt32(22, true))];
  if (mime === "image/svg+xml") {
    const header = new TextDecoder().decode(bytes.subarray(0, 512));
    return header.match(/ width="([\d.]+)" height="([\d.]+)"/)?.slice(1).map(Number);
  }
  if (mime !== "image/jpeg") return;
  for (let p = 2; p + 9 <= Math.min(bytes.length, 65536) && bytes[p] === 255;) {
    const tag = bytes[p + 1], size = view.getUint16(p + 2);
    if (tag === 0xda || size < 2 || size > bytes.length - p - 2) break;
    if (tag >= 0xc0 && tag <= 0xc3 && size >= 7) return [view.getUint16(p + 7), view.getUint16(p + 5)];
    p += 2 + size;
  }
}

/** SVG references are internal IDs and locally decoded image data only.
 * The drawing owns the size limit for embedded image bytes. */
export function brushFill(brush: Brush, id: string, styles: DrawingStyles, svg: string[], picture: (key: number) => WordAsset | undefined) {
  if (typeof brush === "number") return printColor(brush, styles);
  if (brush.kind === "gradient") svg.push(gradient(brush, id, styles));
  else if (brush.kind === "hatch") svg.push(hatch(brush, id, styles));
  else {
    const asset = picture(brush.key);
    if (!asset) return "none";
    const { texture, matrix } = brush;
    const source = imageSource(asset);
    let units = 'width="1" height="1"';
    if (texture) {
      const pixels = imagePixels(asset);
      if (pixels && pixels.every(n => n >= 1 && n <= 100000)) {
        const [w, h] = pixels.map(n => Math.max(1, n * texture.zoom * 100));
        units = `patternUnits="userSpaceOnUse" x="${texture.x}" y="${texture.y}" width="${w}" height="${h}" patternTransform="matrix(${matrix.join(" ")})"`;
      }
    }
    svg.push(`<pattern id="${id}" ${units} viewBox="0 0 1 1" preserveAspectRatio="none">`
      + `<image width="1" height="1" href="${source}" preserveAspectRatio="none"/></pattern>`);
  }
  return `url(#${id})`;
}
