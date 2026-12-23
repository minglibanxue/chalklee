import type { WordAsset } from "../model";
import { type Binary, type Matrix, readMatrix } from "./binary";
import { compactHatch, extendedHatch } from "./hatch";
import { gradientTile } from "./gradient";
import { identity } from "./geometry";
import { adjustedPicture, adjustmentCost, type ImageAdjustments, legacyAdjustments, readAdjustments } from "./imageAdjustments";
import type { DrawingStyles } from "./drawing";
import { inkOpacity, printColor } from "./styles";

interface Stop { position: number; first: number; last: number; mix: number }
interface Gradient {
  kind: "gradient"; flags: number; stops: Stop[]; angle: number; focus: number[];
  rect: number[]; matrix: Matrix;
}
interface Hatch { kind: "hatch"; foreground: number; background: number; pattern: number; spacing?: number; matrix: Matrix }
interface Picture { kind: "picture"; key: number; adjustments?: ImageAdjustments; texture?: { x: number; y: number; zoom: number; wrap: number }; matrix: Matrix }
export type Brush = number | Gradient | Hatch | Picture;

/** Frame paths and canvas paths use the same brush stream. The caller
 * owns the record boundary, type and opacity. */
export function readBrush(data: Binary, type: number, take: (n: number) => number): Brush {
  const word = () => data.word(take(2)), int = () => data.int(take(4)), float = () => data.float(take(4));
  const color = () => data.ink(take(4), "rgb");
  // An empty page fill has already been handled by its directory.
  // The brush factory uses a solid color for every unassigned type.
  if (type === 2) {
    // The compact hatch has no transform or trailing pattern byte.
    const pattern = word(), foreground = color(), background = color();
    return { kind: "hatch", pattern, foreground, background, matrix: identity };
  }
  if (type < 19 || type > 22) return color();
  const matrix = readMatrix(data, take, true);
  const version = data.byteLength >= 12 ? data.int(8) : 0;
  const legacy = data.byteLength >= 12 && data.legacyPages;
  const early = legacy || version >= 0x0106070b && version < 0x0106080c;
  if (type === 20) {
    const pattern = word(), foreground = color(), background = color(), spacing = data.byte(take(1));
    return { kind: "hatch", foreground, background, pattern, spacing, matrix };
  }
  if (type === 21 || type === 22) {
    // Early picture fills put optional settings before the key. A
    // texture has a separate layout with the settings after its key.
    if (early) {
      if (type === 21) {
        const wrap = data.byte(take(1)) & 3;
        const x = float(), y = float();
        if (!(Math.abs(x) <= 1e7 && Math.abs(y) <= 1e7)) throw new RangeError();
        const key = word(), packed = version >= 0x0106070b ? int() : 0;
        return { kind: "picture", key, matrix, texture: { x, y, zoom: 1, wrap }, adjustments: legacyAdjustments(packed) };
      }
      const options = data.byte(take(1));
      const filter = options & 1 ? int() & 255 : 0;
      const contrast = options & 2 ? int() & 255 : 128;
      const packed = options & 4 ? int() : 0;
      return { kind: "picture", key: word(), matrix, adjustments: legacyAdjustments(packed, 255, filter, contrast) };
    }
    const keyAt = take(2), key = data.word(keyAt), adjustments = readAdjustments(data, take);
    const texture = type === 21 ? { x: float(), y: float(), zoom: float(), wrap: data.byte(keyAt + 2) >>> 5 } : undefined;
    if (texture && !(Math.abs(texture.x) <= 1e7 && Math.abs(texture.y) <= 1e7 && texture.zoom > 0 && texture.zoom <= 100)) {
      throw new RangeError();
    }
    return { kind: "picture", key, matrix, texture, adjustments };
  }
  // A gradient either interpolates a pair of inks using a blend curve,
  // or stores one ink per stop. Each array is serialized separately.
  let flags = int();
  if (legacy || version >= 0x0106070b && version < 0x0107000d) {
    if (legacy) {
      if ((flags & 15) === 3) flags++;
      flags |= 32;
    }
    const mode = flags & 15;
    flags = (flags & ~15) | ([0, 3, 1, 2, 3][mode] ?? mode);
  }
  const count = int();
  if (count < 2 || count > 256) throw new RangeError();
  const pair = !!(flags & 16);
  // Early gradients store only interior offsets, in 1/200 units.
  const inks = take(pair ? 8 : count * 4), offsets = take((early ? count - 2 : count) * 4), stops: Stop[] = [];
  let previous = 0;
  for (let i = 0; i < count; i++) {
    const position = !early ? data.float(offsets + 4 * i) :
      !i ? 0 : i === count - 1 ? 1 : data.int(offsets + 4 * (i - 1)) / 200;
    const mix = !pair ? 0 : early ? 1 - int() / 100 : float();
    if (!(position >= previous && position <= 1 && mix >= 0 && mix <= 1)) throw new RangeError();
    const first = data.ink(pair ? inks : inks + 4 * i, "rgb");
    stops.push({ position, mix, first, last: pair ? data.ink(inks + 4, "rgb") : first });
    previous = position;
  }
  if (early && (flags & 15)) {
    stops.reverse();
    for (const stop of stops) stop.position = 1 - stop.position;
  }
  const focus = [float(), float()], angle = word(), rect = [int(), int(), int(), int()];
  return { kind: "gradient", flags, stops, angle, focus, rect, matrix };
}

// Raster-only modes also consume the drawing's expansion budget.
export function brushCost(brush: Exclude<Brush, number>) {
  if (brush.kind === "picture") return adjustmentCost(brush.adjustments);
  if (brush.kind !== "gradient") return 0;
  return brush.stops.length + ((brush.flags & 15) > 2 ? 512 : 0);
}

/** A mirrored tile repeats only after its reflected neighbour. Reuse
 * the original tile so a two-axis mirror embeds the image only once. */
function tiled(id: string, content: string, wrap: number, width: number, height: number, units = "") {
  const cols = wrap === 1 || wrap === 3 ? 2 : 1, rows = wrap === 2 || wrap === 3 ? 2 : 1;
  const copies = [`<pattern id="${id}" ${units}width="${width * cols}" height="${height * rows}" viewBox="0 0 ${cols} ${rows}" preserveAspectRatio="none">`];
  if (cols === 1 && rows === 1) copies.push(content);
  else {
    copies.push(`<g id="${id}-tile">${content}</g>`);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (x || y) copies.push(`<use href="#${id}-tile" transform="translate(${2 * x} ${2 * y}) scale(${x ? -1 : 1} ${y ? -1 : 1})"/>`);
    }
  }
  return copies.join("") + "</pattern>";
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
  const cols = flags >>> 24 || 1, rows = (flags >>> 16 & 255) || 1;
  const wrap = flags >>> 8 & 255;
  const transform = `matrix(${matrix.join(" ")}) translate(${left} ${top}) scale(${right - left} ${bottom - top})`;
  const grid = mode > 2 || rows > 1 || cols > 1 || (fixed && wrap > 0 && wrap <= 3);
  const units = fixed ? `patternUnits="userSpaceOnUse" patternTransform="${transform}" ` : "";
  if (mode > 2) {
    const source = imageSource(gradientTile(mode, cx, cy, ramp));
    const tile = `<image width="1" height="1" href="${source}" preserveAspectRatio="none"/>`;
    return tiled(id, tile, wrap, 1 / cols, 1 / rows, units);
  }
  const rampId = grid ? id + "-ramp" : id;
  const tag = mode ? "radialGradient" : "linearGradient";
  const unit = fixed && !grid ? ` gradientUnits="userSpaceOnUse" gradientTransform="${transform}"` : "";
  const a = angle * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a);
  const half = (Math.abs(dx) + Math.abs(dy)) / 2;
  const coords = mode ? `cx="${cx}" cy="${cy}" r="${mode === 2 ? Math.SQRT1_2 : .5}"`
    : `x1="${.5 - half * dx}" y1="${.5 - half * dy}" x2="${.5 + half * dx}" y2="${.5 + half * dy}"`;
  const parts = [`<${tag} id="${rampId}" ${coords}${unit}>`];
  for (const { position, rgb, opacity } of ramp) {
    parts.push(`<stop offset="${position}" stop-color="rgb(${rgb.join(",")})" stop-opacity="${opacity}"/>`);
  }
  parts.push(`</${tag}>`);
  const definition = parts.join("");
  if (!grid) return definition;
  const tile = `<rect width="1" height="1" fill="url(#${rampId})"/>`;
  return definition + tiled(id, tile, wrap, 1 / cols, 1 / rows, units);
}

function hatch(brush: Hatch, id: string, styles: DrawingStyles) {
  const { pattern, foreground, background, matrix, spacing } = brush;
  const tile = spacing === undefined ? compactHatch(pattern) : extendedHatch(pattern, spacing);
  const color = printColor(foreground, styles);
  const paint = tile.solid ? `fill="${color}"`
    : `stroke="${color}" fill="none" stroke-width="${tile.weight * 40 / tile.period}"`;
  const dash = tile.dash ? ` stroke-dasharray="${tile.dash}"` : "";
  return `<pattern id="${id}" width="${tile.period}" height="${tile.period}" viewBox="0 0 40 40" `
    + `patternUnits="userSpaceOnUse" patternTransform="matrix(${matrix.join(" ")})">`
    + `<rect width="40" height="40" fill="${printColor(background, styles)}" fill-opacity="${inkOpacity(background)}"/>`
    + `<path d="${tile.path}" ${paint}${dash} opacity="${inkOpacity(foreground)}"/></pattern>`;
}

export function imageSource({ bytes, mime }: WordAsset) {
  const prefix = `data:${mime};base64,`;
  const encode = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (encode) return prefix + encode.call(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return prefix + btoa(binary);
}

// The texture grid uses 100 drawing units per source pixel before zoom.
// Read only dimensions, never the contents of compressed image segments.
export function imagePixels({ mime, bytes }: WordAsset) {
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
    const pixels = texture || brush.adjustments ? imagePixels(asset) : undefined;
    const image = `<image width="1" height="1" href="${source}" preserveAspectRatio="none"/>`;
    const tile = adjustedPicture(image, brush.adjustments, styles, id + "-image", pixels);
    if (texture && pixels && pixels.every(n => n >= 1 && n <= 100000)) {
      const { x, y, zoom, wrap } = texture;
      const [w, h] = pixels.map(n => Math.max(1, n * zoom * 100));
      const transform = `matrix(${matrix.join(" ")})`;
      if (wrap === 4) {
        svg.push(`<pattern id="${id}" width="1" height="1" patternContentUnits="userSpaceOnUse">`
          + `<g transform="${transform} translate(${x} ${y}) scale(${w} ${h})">${tile}</g></pattern>`);
      } else {
        svg.push(tiled(id, tile, wrap, w, h, `patternUnits="userSpaceOnUse" x="${x}" y="${y}" patternTransform="${transform}" `));
      }
    } else svg.push(tiled(id, tile, 0, 1, 1));
  }
  return `url(#${id})`;
}
