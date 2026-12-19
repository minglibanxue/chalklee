import { nativeImage } from "electron";
import { sourceInk, type PixelRect } from "../conversion/crop";

type Size = { width: number; height: number };

/**
 * Whatever a picture's size, a service makes it about this many pixels for its model, so the more there is on a picture
 * the smaller its type is when it is read. Past three pages of a paper in one picture models begin to make up words,
 * without saying that they could not read them.
 */
const SEEN_PIXELS = 1_200_000;
/** The least height of type, in the pixels the model sees, that is read without mistakes. */
const READABLE_TYPE = 13;
/** Services refuse a picture longer than this on a side. */
const MAX_SIDE = 8000;
/** Where to cut is looked for on a copy no wider than this. */
const LOOKED_AT_WIDTH = 1200;

/** Runs of true in `marks` between two places, as [from, to). */
function runs(marks: readonly boolean[], from: number, to: number): [number, number][] {
  const found: [number, number][] = [];
  for (let at = from; at < to; at++) {
    if (!marks[at]) continue;
    const last = found.at(-1);
    if (last && last[1] === at) last[1] = at + 1; else found.push([at, at + 1]);
  }
  return found;
}

/**
 * The parts to read a picture in, in reading order, so that its type is large enough in each: its two columns, where a
 * blank strip runs down its middle, each cut between lines. One part is the whole picture; so is a picture with no
 * blank rows to cut at, as words are never cut through.
 */
export function pictureParts(pixels: Uint8Array, size: Size, scale = 1): PixelRect[] {
  const whole = { x: 0, y: 0, width: size.width, height: size.height };
  // A picture of one page is left as it is without looking at it closely.
  if (size.height <= MAX_SIDE * scale && size.width <= MAX_SIDE * scale && size.height <= size.width * 1.2 && size.width <= size.height * 1.2) return [whole];
  const ink = sourceInk(pixels, size);
  const rowsIn = (left: number, right: number) => Array.from({ length: size.height }, (_, y) => {
    // A speck is not a line.
    let count = 0;
    for (let x = left; x < right && count < 2; x++) if (ink(x, y)) count++;
    return count >= 2;
  });
  const linesIn = (inked: readonly boolean[], width: number) => runs(inked, 0, size.height).map(([from, to]) => to - from).filter(height => height >= 6 && height <= width * .06).sort((a, b) => a - b);
  /** How high its lines are, for which the letters of figures and loose signs are too low. Too few to tell count as large, which leaves the picture whole. */
  const typeIn = (inked: readonly boolean[], width: number) => { const heights = linesIn(inked, width); return heights.length >= 3 ? heights[Math.floor(heights.length * .7)] : Infinity; };
  /** How high a part this wide can be. A little over is not worth a cut. */
  const highest = (width: number, type: number) => Math.min(SEEN_PIXELS * (type / READABLE_TYPE) ** 2 / width, MAX_SIDE * scale);
  const fits = (height: number, most: number) => height <= Math.min(most * 1.1, MAX_SIDE * scale);
  const cut = (left: number, right: number): PixelRect[] => {
    const inked = rowsIn(left, right), most = highest(right - left, typeIn(inked, right - left)), edges = [0];
    const gaps = runs(inked.map(row => !row), 0, size.height).filter(([from, to]) => to - from >= 3 && from > 0 && to < size.height);
    while (!fits(size.height - edges.at(-1)!, most)) {
      const last = edges.at(-1)!;
      // The widest blank a part can end at, between questions rather than between lines, and of those the farthest.
      const ends = gaps.map(([from, to]) => ({ at: Math.round((from + to) / 2), wide: to - from })).filter(({ at }) => at - last >= most * .5 && at - last <= most);
      if (!ends.length) break;
      const widest = Math.max(...ends.map(({ wide }) => wide));
      edges.push(ends.filter(({ wide }) => wide >= widest * .9).at(-1)!.at);
    }
    return edges.map((top, index) => ({ x: left, y: top, width: right - left, height: (edges[index + 1] ?? size.height) - top }));
  };
  const middle = size.height <= size.width * 1.6 ? gutter(ink, size) : null;
  // A page of short lines is as blank down its middle as one in two columns: both sides must have lines of their own.
  const apart = middle !== null && [[0, middle], [middle, size.width]].every(([left, right]) => linesIn(rowsIn(left, right), right - left).length >= 6);
  const columns: [number, number][] = apart ? [[0, middle], [middle, size.width]] : [[0, size.width]];
  // The lines of two columns seldom stand level, so their type is measured in each.
  const type = Math.min(...columns.map(([left, right]) => typeIn(rowsIn(left, right), right - left)));
  if (size.width <= MAX_SIDE * scale && fits(size.height, highest(size.width, type))) return [whole];
  return columns.flatMap(([left, right]) => cut(left, right));
}

/** Where a blank strip, or one with a line down it, parts a picture into two columns; null where none does. */
function gutter(ink: (x: number, y: number) => boolean, size: Size): number | null {
  const from = Math.round(size.width * .4), to = Math.round(size.width * .6);
  const open = Array.from({ length: size.width }, (_, x) => {
    if (x < from || x >= to) return false;
    let count = 0;
    for (let y = 0; y < size.height; y++) if (ink(x, y)) count++;
    return count <= size.height * .005 || count >= size.height * .8;
  });
  const [left, right] = runs(open, from, to).reduce((a, b) => b[1] - b[0] > a[1] - a[0] ? b : a, [0, 0]);
  return right - left >= size.width * .015 ? Math.round((left + right) / 2) : null;
}

export interface PicturePart { /** Where it is in the whole picture, in its pixels. */ rect: PixelRect; dataUrl: string }

/** A picture as a model reads it best, with the size it has whole. */
export function readablePicture(dataUrl: string): { size: Size; parts: PicturePart[] } {
  const image = nativeImage.createFromDataURL(dataUrl), size = image.getSize();
  if (!size.width || !size.height) throw new Error("图片无法读取。");
  const scale = Math.min(1, LOOKED_AT_WIDTH / size.width), height = Math.max(1, Math.round(size.height * scale)), width = Math.round(size.width * scale);
  const looked = scale < 1 ? image.resize({ width, height, quality: "good" }) : image;
  const parts = pictureParts(looked.toBitmap(), { width, height }, scale).map(part => {
    const x = Math.round(part.x / scale), y = Math.round(part.y / scale);
    return { x, y, width: Math.min(size.width, Math.round((part.x + part.width) / scale)) - x, height: Math.min(size.height, Math.round((part.y + part.height) / scale)) - y };
  });
  return { size, parts: parts.map(rect => {
    const longest = Math.max(rect.width, rect.height);
    if (parts.length === 1 && longest <= MAX_SIDE) return { rect, dataUrl };
    const part = parts.length === 1 ? image : image.crop(rect);
    return { rect, dataUrl: (longest > MAX_SIDE ? part.resize(rect.width >= rect.height ? { width: MAX_SIDE } : { height: MAX_SIDE }) : part).toDataURL() };
  }) };
}
