/** Pixels as a canvas holds them, four bytes each. */
export interface FigurePixels { width: number; height: number; data: Uint8ClampedArray }

/** How much darker than the paper something is to count as drawn. */
const DARKER = 60;
/** Drawn things this close in the other picture, as a share of the longer side, are the same ones. */
const NEAR = 0.014;
/** The share of what is drawn that may lie outside what is lined up, so that a speck does not move everything. */
const STRAY = 0.002;

const ONLY_ORIGINAL = [0xe5, 0x48, 0x4d], ONLY_DRAWING = [0x00, 0x90, 0xff], BOTH = [0xb9, 0xbb, 0xc6];

/** Where something is drawn, told from the paper, which a scan may show in gray. */
function inkOf({ width, height, data }: FigurePixels): Uint8Array {
  const light = new Uint8Array(width * height), counts = new Uint32Array(256);
  for (let i = 0; i < light.length; i++) counts[light[i] = Math.round(0.299 * data[4 * i] + 0.587 * data[4 * i + 1] + 0.114 * data[4 * i + 2])]++;
  let paper = 255;
  for (let seen = 0; paper > 0 && (seen += counts[paper]) < light.length * 0.1;) paper--;
  return light.map(value => value < paper - DARKER ? 1 : 0);
}

/** The first and last row or column within which nearly everything is drawn, or nothing when nothing is. */
function extent(ink: Uint8Array, width: number, height: number, across: boolean): [number, number] | null {
  const counts = new Uint32Array(across ? width : height);
  let total = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (ink[y * width + x]) { counts[across ? x : y]++; total++; }
  if (!total) return null;
  const spare = total * STRAY;
  let first = 0, last = counts.length - 1;
  for (let seen = counts[first]; seen <= spare && first < last;) seen += counts[++first];
  for (let seen = counts[last]; seen <= spare && last > first;) seen += counts[--last];
  return [first, last];
}

/** Everything within `reach` of what is drawn. */
function widened(ink: Uint8Array, width: number, height: number, reach: number): Uint8Array {
  const pass = (from: Uint8Array, length: number, lines: number, step: number, line: number) => {
    const out = new Uint8Array(from.length);
    for (let k = 0; k < lines; k++) {
      let count = 0;
      for (let i = -reach; i < length; i++) {
        if (i + reach < length) count += from[k * line + (i + reach) * step];
        if (i - reach - 1 >= 0) count -= from[k * line + (i - reach - 1) * step];
        if (i >= 0) out[k * line + i * step] = count ? 1 : 0;
      }
    }
    return out;
  };
  return pass(pass(ink, width, height, 1, width), height, width, width, 1);
}

/** Lines this close lie on each other, as a share of the longer side. */
const CLOSE = 0.005;
/** How much larger one may be drawn for both to be lined up. Beyond that something at the edge is likely missing. */
const MOST_SCALE = 1.25;

/** Moves and stretches the original, in shares of its width and height, so that what is drawn in both lies on each other. */
export interface FigureAlignment { x: number; y: number; scaleX: number; scaleY: number }

/**
 * How to lay the original over its drawing, both shown in the same frame. Nothing when that would mislead, or when more
 * lies on each other as it is: what reaches furthest can be a letter, which says little about the lines.
 */
export function figureAlignment(original: FigurePixels, drawing: FigurePixels): FigureAlignment | null {
  const ink = inkOf(original), drawn = inkOf(drawing);
  const along = (across: boolean) => {
    const own = extent(ink, original.width, original.height, across), other = extent(drawn, drawing.width, drawing.height, across);
    if (!own || !other) return null;
    const [from, to] = own.map((at, i) => (at + i) / (across ? original.width : original.height));
    const [first, last] = other.map((at, i) => (at + i) / (across ? drawing.width : drawing.height));
    const scale = (last - first) / (to - from);
    return scale > MOST_SCALE || scale < 1 / MOST_SCALE ? null : { scale, move: first - from * scale };
  };
  const x = along(true), y = along(false);
  if (!x || !y) return null;
  const { width, height } = original, reach = Math.max(1, Math.round(Math.max(width, height) * CLOSE)), nearInk = widened(ink, width, height, reach);
  /** The shares of what is drawn in each that lies on the other, added up. */
  const overlap = (across: { scale: number; move: number }, down: { scale: number; move: number }) => {
    const laid = new Uint8Array(width * height);
    const columns = Array.from({ length: width }, (_, i) => Math.floor((across.move + (i + 0.5) / width * across.scale) * drawing.width));
    for (let row = 0; row < height; row++) {
      const from = Math.floor((down.move + (row + 0.5) / height * down.scale) * drawing.height);
      if (from < 0 || from >= drawing.height) continue;
      for (let i = 0; i < width; i++) if (columns[i] >= 0 && columns[i] < drawing.width) laid[row * width + i] = drawn[from * drawing.width + columns[i]];
    }
    const nearLaid = widened(laid, width, height, reach), share = (of: Uint8Array, near: Uint8Array) => {
      let all = 0, on = 0;
      for (let i = 0; i < of.length; i++) if (of[i]) { all++; on += near[i]; }
      return all ? on / all : 0;
    };
    return share(ink, nearLaid) + share(laid, nearInk);
  };
  const asIs = { scale: 1, move: 0 };
  return overlap(x, y) > overlap(asIs, asIs) ? { x: x.move, y: y.move, scaleX: x.scale, scaleY: y.scale } : null;
}

/**
 * Lays a drawing over its original, each as large as what is drawn in it: red is only in the original, blue only in the
 * drawing, gray in both. It shows where to look, not what is wrong, as another font or place comes out colored as well.
 * Nothing when one of them is empty.
 */
export function figureDifference(original: FigurePixels, drawing: FigurePixels): FigurePixels | null {
  const { width, height } = original, ink = inkOf(original), drawn = inkOf(drawing);
  const [across, down] = [true, false].map(way => [extent(ink, width, height, way), extent(drawn, drawing.width, drawing.height, way)]);
  if (!across[0] || !across[1] || !down[0] || !down[1]) return null;
  /** Where a place of the original is in the drawing. */
  const place = (at: number, [[from, to], [first, last]]: (readonly [number, number] | null)[] & [[number, number], [number, number]]) =>
    Math.round(first + (at - from) * (to > from ? (last - first) / (to - from) : 1));
  const columns = Array.from({ length: width }, (_, x) => place(x, across as [[number, number], [number, number]]));
  const laid = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = place(y, down as [[number, number], [number, number]]);
    if (row < 0 || row >= drawing.height) continue;
    for (let x = 0; x < width; x++) if (columns[x] >= 0 && columns[x] < drawing.width) laid[y * width + x] = drawn[row * drawing.width + columns[x]];
  }
  const reach = Math.max(2, Math.round(Math.max(width, height) * NEAR)), nearInk = widened(ink, width, height, reach), nearDrawn = widened(laid, width, height, reach);
  const data = new Uint8ClampedArray(4 * width * height).fill(255);
  for (let i = 0; i < ink.length; i++) {
    const color = ink[i] ? nearDrawn[i] ? BOTH : ONLY_ORIGINAL : laid[i] ? nearInk[i] ? BOTH : ONLY_DRAWING : null;
    if (color) for (let k = 0; k < 3; k++) data[4 * i + k] = color[k];
  }
  return { width, height, data };
}
