import { nativeImage } from "electron";
import type { ImportImage, ImportUnit } from "../../shared/conversion/types";
import { pixelBox } from "./pageInk";
import { duplicatePdfFigureBounds } from "./pdfFigureFidelity";
import type { ImportBox, ImportTranscript, TranscriptFigure } from "./transcript";

const area = (box: ImportBox) => box[2] * box[3];
const shared = (a: ImportBox, b: ImportBox) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
const within = (x: number, y: number, box: ImportBox, pad = 0) => x >= box[0] - pad && x < box[0] + box[2] + pad && y >= box[1] - pad && y < box[1] + box[3] + pad;
/** What stands under a figure or names it, and is no part of it. */
const CAPTION = /^(?:[（(]?第?\s*\d{1,3}\s*题?\s*图?[）)]?|图\s*\d+(?:\s*[-–—.]\s*\d+)?|题\s*\d+\s*图?)$/;

/**
 * The object each figure's crop stands for, at most one for each: it fills the crop, and the crop holds no other. A crop
 * with two objects in it may be one figure of two parts, or two figures read as one; nothing is decided about it here.
 * `held` is how much of the object the crop must have.
 */
export function drawingsOfFigures(figures: readonly { id: string; bounds: ImportBox }[], drawings: readonly ImportImage[], held = .7): Map<string, ImportImage> {
  const placed = drawings.filter((drawing): drawing is ImportImage & { pageBounds: ImportBox } => !!drawing.pageBounds);
  const pairs = figures.flatMap(({ id, bounds }) => {
    const inside = placed.filter(drawing => shared(drawing.pageBounds, bounds) >= area(drawing.pageBounds) * .8);
    if (inside.length > 1) return [];
    return placed.flatMap(drawing => {
      const both = shared(drawing.pageBounds, bounds), share = both / (area(drawing.pageBounds) + area(bounds) - both);
      return share >= .45 && both >= area(drawing.pageBounds) * held ? [{ id, drawing, share }] : [];
    });
  }).sort((a, b) => b.share - a.share);
  const found = new Map<string, ImportImage>(), used = new Set<string>();
  for (const { id, drawing } of pairs) {
    if (found.has(id) || used.has(drawing.id)) continue;
    found.set(id, drawing);
    used.add(drawing.id);
  }
  return found;
}

/** Whether a crop has anything in it but its object, the objects beside it and the words around them. */
export function onlyDrawing(crop: ImportBox, drawing: ImportBox, others: readonly ImportBox[], lines: readonly { text: string; box: ImportBox }[], page: { pixels: ArrayLike<number>; width: number; height: number }): boolean {
  // A letter set as text in the crop, outside the object, names a point of the figure.
  if (lines.some(({ text, box }) => text.trim().length <= 4 && !CAPTION.test(text.trim()) && shared(box, crop) >= area(box) * .8 && shared(box, drawing) < area(box) * .5
    && !others.some(other => shared(box, other) >= area(box) * .5))) return false;
  const rect = pixelBox(crop, page);
  let left = 0;
  for (let y = Math.max(0, Math.floor(rect.y)); y < Math.min(page.height, rect.y + rect.height); y++) for (let x = Math.max(0, Math.floor(rect.x)); x < Math.min(page.width, rect.x + rect.width); x++) {
    const at = (y * page.width + x) * 4;
    if (Math.min(page.pixels[at], page.pixels[at + 1], page.pixels[at + 2]) >= 140) continue;
    const px = x / page.width * 1000, py = y / page.height * 1000;
    if (!within(px, py, drawing, 4) && !others.some(other => within(px, py, other, 4)) && !lines.some(({ box }) => within(px, py, box, 4))) left++;
  }
  return left <= 12;
}

/**
 * Puts the figures a PDF draws as objects of their own in place of crops of them. Such a figure has every stroke that is
 * its own and none of the figure beside it, so there is nothing to repair; one that does not plainly match keeps its crop.
 * A crop that was repaired must hold all of the object: one that has less had a part of it taken off.
 */
export function usePdfDrawings(transcript: ImportTranscript, unit: ImportUnit, repaired = false): ImportTranscript {
  const page = unit.images.find(image => image.id === unit.id), drawings = unit.drawings ?? [];
  if (!page || !drawings.length) return transcript;
  const boundsOf = (figure: TranscriptFigure) => figure.assetId?.startsWith("pdf_image_") ? undefined : figure.crop ?? unit.images.find(image => image.id === figure.assetId)?.pageBounds;
  const figures = transcript.figures.flatMap(figure => { const bounds = boundsOf(figure); return bounds ? [{ id: figure.id, bounds }] : []; });
  const found = drawingsOfFigures(figures, drawings, repaired ? .98 : undefined);
  if (!found.size) return transcript;
  const image = nativeImage.createFromDataURL(page.dataUrl), pixels = { pixels: image.toBitmap(), ...image.getSize() };
  const lines = (unit.pdfText?.lines ?? []).map(({ text, box }) => ({ text, box }));
  return { ...transcript, figures: transcript.figures.map(figure => {
    const drawing = found.get(figure.id), bounds = boundsOf(figure);
    if (!drawing?.pageBounds || !bounds) return figure;
    // Strokes a repair took out, or an option's letter that is masked, could be the object's own.
    if (figure.eraseInk?.length || figure.prefixMask && shared(figure.prefixMask, drawing.pageBounds) > 0) return figure;
    // One inside another's rectangle would be taken for a second copy of it, and merged with it.
    if (figures.some(other => other.id !== figure.id && duplicatePdfFigureBounds(drawing.pageBounds, found.get(other.id)?.pageBounds ?? other.bounds))) return figure;
    const others = drawings.filter(other => other !== drawing).flatMap(other => other.pageBounds ? [other.pageBounds] : []);
    if (!onlyDrawing(bounds, drawing.pageBounds, others, lines, pixels)) return figure;
    if (!unit.images.includes(drawing)) unit.images.push(drawing);
    const { crop: _crop, prefixMask: _mask, ...rest } = figure;
    return { ...rest, assetId: drawing.id };
  }) };
}
