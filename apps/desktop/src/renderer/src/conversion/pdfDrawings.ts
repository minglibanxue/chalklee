import { OPS, type PDFPageProxy } from "pdfjs-dist";
import { IMPORT_PDF_FIGURE_MAX_PIXELS, importPdfFigureScale } from "../../../shared/conversion/pdfPage";
import type { ImportImage } from "../../../shared/conversion/types";
import { multiplyMatrix, type PdfMatrix } from "./pdfImages";

interface Operations { fnArray: ArrayLike<number>; argsArray: ArrayLike<any> }
/** An object of a page, by its first and last drawing step, and where it is on the page in points. */
export interface PdfDrawnObject { from: number; to: number; box: [number, number, number, number] }
interface PixelRect { x: number; y: number; width: number; height: number }

/** No figure is smaller than this, in points; formulas saved as drawings mostly are. */
const SMALLEST = 36;
/** A page with more than this many objects this large is drawn otherwise: only its largest are looked at. */
const MOST = 12;

const PATH_PAINTS = new Set<number>([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
const PAINTS = new Set<number>([...PATH_PAINTS, OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText, OPS.shadingFill, OPS.rawFillPath,
  OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup, OPS.paintImageXObjectRepeat,
  OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask]);
/** Whether a step puts anything on the page; the others only say where and how the next ones do. */
export const pdfStepPaints = ({ fnArray, argsArray }: Operations, index: number) =>
  fnArray[index] === OPS.constructPath ? PATH_PAINTS.has(argsArray[index]?.[0]) : PAINTS.has(fnArray[index]);

/** The objects a page draws that are large enough for a figure and have lines in them, the largest first. */
export function pdfDrawnObjects(operations: Operations, viewport: { width: number; height: number; transform: readonly number[] }): PdfDrawnObject[] {
  let transform: PdfMatrix = [1, 0, 0, 1, 0, 0], depth = 0, lines = 0;
  let current: PdfDrawnObject | undefined;
  const stack: PdfMatrix[] = [], found: PdfDrawnObject[] = [];
  for (let index = 0; index < operations.fnArray.length; index++) {
    const step = operations.fnArray[index], args = operations.argsArray[index];
    if (step === OPS.save) stack.push(transform);
    else if (step === OPS.restore) transform = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (step === OPS.transform) transform = multiplyMatrix(transform, args as PdfMatrix);
    else if (step === OPS.paintFormXObjectBegin) {
      stack.push(transform);
      if (args?.[0]) transform = multiplyMatrix(transform, [...args[0]] as PdfMatrix);
      if (!depth++ && args?.[1]) {
        const screen = multiplyMatrix(viewport.transform as PdfMatrix, transform), [x1, y1, x2, y2] = args[1] as number[];
        const points = [[x1, y1], [x2, y1], [x1, y2], [x2, y2]].map(([x, y]) => [screen[0] * x + screen[2] * y + screen[4], screen[1] * x + screen[3] * y + screen[5]]);
        const left = Math.min(...points.map(point => point[0])), top = Math.min(...points.map(point => point[1]));
        current = { from: index, to: index, box: [left, top, Math.max(...points.map(point => point[0])) - left, Math.max(...points.map(point => point[1])) - top] };
        lines = 0;
      }
    } else if (step === OPS.paintFormXObjectEnd) {
      transform = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      depth = Math.max(0, depth - 1);
      if (!depth && current) {
        const [x, y, width, height] = current.box;
        if (lines >= 3 && width >= SMALLEST && height >= SMALLEST && width * height <= viewport.width * viewport.height * .45
          && x >= -2 && y >= -2 && x + width <= viewport.width + 2 && y + height <= viewport.height + 2) found.push({ ...current, to: index });
        current = undefined;
      }
    } else if (step === OPS.constructPath && depth) lines++;
  }
  return found.sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3]).slice(0, MOST);
}

const dark = (pixels: ArrayLike<number>, at: number) => Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) < 200;

/**
 * How much the page shows in a rectangle that none of the objects drawn there has. `alone` is each object on white, at
 * the page's own pixels, so a stroke is the same in both; a pixel beside one is its soft edge.
 */
export function missingInk(page: ArrayLike<number>, pageWidth: number, rect: PixelRect, alone: readonly { rect: PixelRect; pixels: ArrayLike<number> }[]): number {
  const drawn = (x: number, y: number) => alone.some(({ rect: own, pixels }) =>
    x >= own.x && y >= own.y && x < own.x + own.width && y < own.y + own.height && dark(pixels, ((y - own.y) * own.width + x - own.x) * 4));
  let missing = 0;
  for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
    if (!dark(page, (y * pageWidth + x) * 4)) continue;
    let found = false;
    for (let dy = -1; dy <= 1 && !found; dy++) for (let dx = -1; dx <= 1 && !found; dx++) found = drawn(x + dx, y + dy);
    if (!found) missing++;
  }
  return missing;
}

/**
 * Figures a PDF draws as objects of their own, each by itself on white. Two that reach into each other cannot be cut
 * apart by any rectangle, and the PDF says which stroke is whose. Word also saves formulas this way, so these are only
 * put in place of figures found on the page. Whatever an object lacks of what the page shows there, such as letters
 * set beside it as text, would be lost with it: such an object is left out. `steps` is how many steps drew the page:
 * they are told apart by their number, so a page drawn in other steps than it lists has none.
 */
export async function extractPdfDrawings(page: PDFPageProxy, pageNumber: number, drawnPage: { pixels: ArrayLike<number>; width: number; height: number; scale: number; steps: number }, signal?: AbortSignal): Promise<ImportImage[]> {
  const operations = await page.getOperatorList(), full = page.getViewport({ scale: 1 });
  if (operations.fnArray.length !== drawnPage.steps) return [];
  const objects = pdfDrawnObjects(operations, full);
  const draw = async (object: PdfDrawnObject, scale: number, rect: PixelRect) => {
    signal?.throwIfAborted();
    const canvas = document.createElement("canvas");
    canvas.width = rect.width; canvas.height = rect.height;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    await page.render({ canvas, canvasContext: context, viewport: page.getViewport({ scale, offsetX: -rect.x, offsetY: -rect.y }),
      operationsFilter: index => index >= object.from && index <= object.to || !pdfStepPaints(operations, index) }).promise;
    return { canvas, context };
  };
  const alone: { object: PdfDrawnObject; rect: PixelRect; pixels: Uint8ClampedArray }[] = [];
  for (const object of objects) {
    const [left, top, width, height] = object.box.map(value => value * drawnPage.scale);
    const x = Math.max(0, Math.floor(left)), y = Math.max(0, Math.floor(top));
    const rect = { x, y, width: Math.min(drawnPage.width, Math.ceil(left + width)) - x, height: Math.min(drawnPage.height, Math.ceil(top + height)) - y };
    const { canvas, context } = await draw(object, drawnPage.scale, rect);
    alone.push({ object, rect, pixels: context.getImageData(0, 0, rect.width, rect.height).data });
    canvas.width = canvas.height = 1;
  }
  const images: ImportImage[] = [];
  for (const { object, rect, pixels } of alone) {
    let left = rect.width, top = rect.height, right = -1, bottom = -1, ink = 0;
    for (let y = 0; y < rect.height; y++) for (let x = 0; x < rect.width; x++) if (dark(pixels, (y * rect.width + x) * 4)) {
      ink++; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (ink < 60) continue;
    // Around its strokes, with a little white. The object itself may be larger: its empty margin can reach under the
    // line of words above it, or have the figure's caption in it, which are no part of it.
    const x = Math.max(0, rect.x + left - 4), y = Math.max(0, rect.y + top - 4);
    const inked = { x, y, width: Math.min(drawnPage.width, rect.x + right + 5) - x, height: Math.min(drawnPage.height, rect.y + bottom + 5) - y };
    if (missingInk(drawnPage.pixels, drawnPage.width, { x: rect.x + left, y: rect.y + top, width: right - left + 1, height: bottom - top + 1 }, alone) > Math.max(8, ink * .01)) continue;
    const widthPt = inked.width / drawnPage.scale, heightPt = inked.height / drawnPage.scale;
    const scale = Math.min(importPdfFigureScale(full.width, full.height), IMPORT_PDF_FIGURE_MAX_PIXELS / Math.max(widthPt, heightPt)), larger = scale / drawnPage.scale;
    const { canvas } = await draw(object, scale, { x: Math.floor(inked.x * larger), y: Math.floor(inked.y * larger), width: Math.ceil(inked.width * larger), height: Math.ceil(inked.height * larger) });
    images.push({ id: `pdf_image_${pageNumber}_drawing_${images.length + 1}`, dataUrl: canvas.toDataURL("image/png"), widthPt, heightPt,
      pageBounds: [inked.x / drawnPage.width * 1000, inked.y / drawnPage.height * 1000, inked.width / drawnPage.width * 1000, inked.height / drawnPage.height * 1000] });
    canvas.width = canvas.height = 1;
  }
  return images;
}
