import { nativeImage } from "electron";
import { cropPixels, trimCropWhiteMargins, type PixelRect } from "../conversion/crop";
import { fitFigure } from "../conversion/cropFit";
import { layoutBox } from "../conversion/pageInk";
import type { ImportBox } from "../conversion/transcript";

type Size = { width: number; height: number };
/** Blank rows, in pixels, that set a line of words off from a figure. */
const GAP = 3;
/** A line of words is no higher than this share of the figure. */
const LINE = .4;
/** Letters this many line heights long, with no wider gap than one between them, are a line of words and not a figure's labels. */
const WORDS = 5;

/**
 * A crop without the lines of words above and below the figure that it took in: the end of the question's words, its
 * options, a table. The figure is the highest of the parts that blank rows divide the crop into. A part beyond it is a
 * line of words when it goes on outside the crop, where beside the figure there is nothing, or above it when it is long
 * and not centred over it, as the figure's title would be. What is farther out goes with it. Labels, captions, and
 * figures side by side with their captions are kept.
 */
export function withoutRunningLines(pixels: Uint8Array, size: Size, crop: PixelRect): PixelRect {
  const ink = (x: number, y: number) => { const at = (y * size.width + x) * 4; return pixels[at + 3] > 32 && Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) < 180; };
  const inked = (from: number, to: number, y: number) => { for (let x = from; x < to; x++) if (ink(x, y)) return true; return false; };
  const { x, y, width, height } = crop, right = x + width;
  const parts: { top: number; bottom: number }[] = [];
  for (let row = y; row < y + height; row++) {
    if (!inked(x, right, row)) continue;
    const last = parts.at(-1);
    if (last && row - last.bottom < GAP) last.bottom = row + 1; else parts.push({ top: row, bottom: row + 1 });
  }
  const high = (part: { top: number; bottom: number }) => part.bottom - part.top;
  const at = parts.reduce((best, part, index) => high(part) > high(parts[best]) ? index : best, 0), figure = parts[at];
  if (!figure) return crop;
  // What the crop cuts off itself is not beside it: a letter at its edge, a line a little too long.
  const reach = Math.max(8, Math.round(width * .15));
  const beside = (part: { top: number; bottom: number }) => {
    for (let row = part.top; row < part.bottom; row++) if (inked(0, Math.max(0, x - reach), row) || inked(Math.min(size.width, right + reach), size.width, row)) return true;
    return false;
  };
  /** A table's line that the crop cuts on both sides. */
  const through = (part: { top: number; bottom: number }) => {
    if (x < 1 || right >= size.width) return false;
    for (let row = part.top; row < part.bottom; row++) {
      let column = x - 1;
      while (column <= right && ink(column, row)) column++;
      if (column > right) return true;
    }
    return false;
  };
  /** Where there is ink across the rows of a part, as runs with no gap wider than its height. */
  const runs = (part: { top: number; bottom: number }) => {
    const found: { left: number; right: number }[] = [];
    for (let column = x; column < right; column++) {
      let any = false;
      for (let row = part.top; row < part.bottom && !any; row++) any = ink(column, row);
      if (!any) continue;
      const last = found.at(-1);
      if (last && column - last.right <= high(part)) last.right = column + 1; else found.push({ left: column, right: column + 1 });
    }
    return found;
  };
  const middle = (part: { top: number; bottom: number }) => { const found = runs(part); return (found[0].left + found.at(-1)!.right) / 2; };
  const alone = !beside(figure), centre = middle(figure);
  const words = (part: { top: number; bottom: number }, above: boolean) => high(part) <= high(figure) * LINE
    && (alone && (beside(part) || through(part)) || above && runs(part).some(run => run.right - run.left >= high(part) * WORDS) && Math.abs(middle(part) - centre) > high(part));
  let first = 0, last = parts.length;
  for (let index = at - 1; index >= 0; index--) if (words(parts[index], true)) { first = index + 1; break; }
  for (let index = at + 1; index < parts.length; index++) if (words(parts[index], false)) { last = index; break; }
  if (!first && last === parts.length) return crop;
  // Half of the blank rows between stay with the figure.
  const half = (from: number, to: number) => Math.floor((to - from) / 2);
  const top = first ? parts[first].top - Math.min(8, half(parts[first - 1].bottom, parts[first].top)) : y;
  const bottom = last < parts.length ? parts[last - 1].bottom + Math.min(8, half(parts[last - 1].bottom, parts[last].top)) : y + height;
  return { x, y: top, width, height: bottom - top };
}

/** The figures' boxes put right at their edges: models are off by a few thousandths on each side, a different way each time. */
export function fitPictureCrops(blocks: unknown[], picture: string): unknown[] {
  let page: { pixels: Uint8Array; size: Size } | undefined;
  const fit = (crop: unknown): unknown => {
    if (!Array.isArray(crop) || crop.length !== 4 || !crop.every(Number.isFinite)) return undefined;
    const [x, y, width, height] = crop as number[], left = Math.min(1000, Math.max(0, x)), top = Math.min(1000, Math.max(0, y));
    const box: ImportBox = [left, top, Math.min(1000, x + width) - left, Math.min(1000, y + height) - top];
    if (box[2] <= 0 || box[3] <= 0) return undefined;
    if (!page) { const image = nativeImage.createFromDataURL(picture); page = { pixels: image.toBitmap(), size: image.getSize() }; }
    const trimmed = layoutBox(trimCropWhiteMargins(page.pixels, page.size, withoutRunningLines(page.pixels, page.size, cropPixels(box, page.size))), page.size) as ImportBox;
    return fitFigure(page.pixels, page.size, trimmed)?.box ?? trimmed;
  };
  const visit = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== "object") return item;
    const block = item as Record<string, unknown>;
    if (block.type === "image" && block.crop !== undefined) { const { crop, ...rest } = block, fitted = fit(crop); return fitted ? { ...rest, crop: fitted } : rest; }
    return Object.fromEntries(Object.entries(block).map(([key, child]) => [key, visit(child)]));
  };
  return blocks.map(visit);
}
