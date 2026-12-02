import { setImmediate } from "node:timers/promises";
import { nativeImage } from "electron";
import type { ImportUnit } from "../../shared/conversion/types";
import { readPageFile } from "./bookReadings";
import { importCropRect } from "./crop";
import { fitFigure, type PageWords } from "./cropFit";
import { DeepSeekPageRecognizer } from "./deepseekOcr";
import { DIGITS } from "./ocrPageCheck";
import { OcrError, type OcrBox, type OcrReference, type PageRecognizer } from "./ocrReference";
import { ocrPageTranscript } from "./ocrTranscript";
import type { PageFigure } from "./pageAgent";
import { pageInkShapes, typeHeight } from "./pageInk";

/** A page as it is given to the model that lays it out: its figures cropped, numbered on the page, and its words as OCR read them. */
export interface PreparedPage { figures: PageFigure[]; text: string; marked: string; words?: PageWords }

const READING_MS = 30_000, MOST_FIGURES = 60, MOST_TEXT = 12_000;
/** Room around a figure, in thousandths of the page, where there is nothing near it. */
const ROOM = 4;
const PICTURES = new Set(["image", "chart"]);

/** The figure's box with a little room, but no more than half of the way to a block of words beside it. */
function withRoom([x, y, width, height]: OcrBox, reading: OcrReference): OcrBox {
  const right = x + width, bottom = y + height, words = reading.layouts.filter(layout => !PICTURES.has(layout.type) && layout.text?.trim()).map(layout => layout.box);
  const room = (gaps: number[]) => Math.min(ROOM, ...gaps.filter(gap => gap >= 0).map(gap => gap / 2));
  const beside = words.filter(box => box[1] < bottom && box[1] + box[3] > y), over = words.filter(box => box[0] < right && box[0] + box[2] > x);
  const left = Math.max(0, x - room(beside.map(box => x - box[0] - box[2]))), top = Math.max(0, y - room(over.map(box => y - box[1] - box[3])));
  return [left, top, Math.min(1000, right + room(beside.map(box => box[0] - right))) - left, Math.min(1000, bottom + room(over.map(box => box[1] - bottom))) - top];
}

/** The page with each figure framed in red and its number beside the frame's corner. */
export function numberedPage(dataUrl: string, boxes: readonly OcrBox[]): string {
  const image = nativeImage.createFromDataURL(dataUrl), { width, height } = image.getSize(), pixels = Buffer.from(image.toBitmap());
  const paint = (x: number, y: number, w: number, h: number, [red, green, blue]: [number, number, number]) => {
    for (let row = Math.max(0, Math.round(y)); row < Math.min(height, Math.round(y + h)); row++) for (let column = Math.max(0, Math.round(x)); column < Math.min(width, Math.round(x + w)); column++) {
      const at = (row * width + column) * 4;
      pixels[at] = blue; pixels[at + 1] = green; pixels[at + 2] = red; pixels[at + 3] = 255;
    }
  };
  const red: [number, number, number] = [220, 0, 40], line = Math.max(2, Math.round(width / 600)), dot = Math.max(2, Math.round(width / 480));
  boxes.forEach(([x, y, w, h], index) => {
    const left = x * width / 1000, top = y * height / 1000, right = (x + w) * width / 1000, bottom = (y + h) * height / 1000;
    for (const [a, b, c, d] of [[left, top, right - left, line], [left, bottom - line, right - left, line], [left, top, line, bottom - top], [right - line, top, line, bottom - top]]) paint(a, b, c, d, red);
    // The tag stands over the frame, or in it at the page's top, so it hides as little as it can of what is cropped.
    const digits = [...String(index + 1)].map(Number), tagWidth = (digits.length * 4 + 1) * dot, tagHeight = 7 * dot, tagTop = top >= tagHeight ? top - tagHeight : top;
    paint(left, tagTop, tagWidth, tagHeight, red);
    digits.forEach((digit, place) => DIGITS[digit].forEach((bits, row) => {
      for (let column = 0; column < 3; column++) if (bits & 4 >> column) paint(left + (place * 4 + column + 1) * dot, tagTop + (row + 1) * dot, dot, dot, [255, 255, 255]);
    }));
  });
  return nativeImage.createFromBitmap(pixels, { width, height }).toDataURL();
}

/** The reading of a page's image, or of a file of it alone where that cannot be read. Nothing without either. */
async function readPage(recognizer: PageRecognizer, page: ImportUnit["images"][number], signal: AbortSignal): Promise<OcrReference | undefined> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(READING_MS)]);
  try { return await recognizer.recognize(page.dataUrl.slice(page.dataUrl.indexOf(",") + 1), `${page.id}.png`, limit); }
  catch (error) {
    signal.throwIfAborted();
    if (error instanceof OcrError && error.account) throw error;
  }
  try { return recognizer instanceof DeepSeekPageRecognizer ? await readPageFile(recognizer, page, limit) : undefined; }
  catch (error) {
    signal.throwIfAborted();
    if (error instanceof OcrError && error.account) throw error;
    return undefined;
  }
}

/**
 * OCR boxes a page's pictures closely, where a model that looks for them leaves room around them and takes in the words
 * beside them, each time in another way, and spends most of a page's rounds on it. So the page comes with every picture
 * OCR found, and the model uses them, leaves out ornaments, and crops again only what is wrong.
 */
export async function preparePage(recognizer: PageRecognizer, unit: ImportUnit, signal: AbortSignal): Promise<PreparedPage | undefined> {
  const page = unit.images.find(image => image.id === unit.id);
  if (!page) return undefined;
  const reading = await readPage(recognizer, page, signal);
  if (!reading) return undefined;
  const transcript = ocrPageTranscript(reading), kept = transcript.figures.filter(figure => figure.crop && figure.crop[2] >= 8 && figure.crop[3] >= 8).slice(0, MOST_FIGURES);
  const ids = new Map(kept.map((figure, index) => [figure.id, `fig_${index + 1}`]));
  const image = nativeImage.createFromDataURL(page.dataUrl), size = image.getSize(), pixels = image.toBitmap();
  const type = typeHeight(pageInkShapes(pixels, size), reading.layouts, size);
  // A table's pictures are in its place; they are not words.
  const words = type ? { type, places: reading.layouts.filter(layout => !PICTURES.has(layout.type) && layout.type !== "table" && layout.text?.trim()).map(layout => layout.box) } : undefined;
  const figures: PageFigure[] = [];
  for (const figure of kept) {
    // A page full of pictures takes a while; the window stays in use.
    await setImmediate();
    signal.throwIfAborted();
    const { box, erase } = fitFigure(pixels, size, figure.crop!, [], words) ?? { box: withRoom(figure.crop as OcrBox, reading), erase: [] };
    const { rect } = importCropRect(page.dataUrl, box), widthPt = Math.min(page.widthPt * rect.width / size.width, 420);
    figures.push({ id: ids.get(figure.id)!, box, erase, widthPt, heightPt: widthPt * rect.height / rect.width });
  }
  const text = transcript.markdown.replace(/\[\[(figure_\d+)\]\]/g, (_mark, id: string) => ids.has(id) ? `{${ids.get(id)}}` : "").trim().slice(0, MOST_TEXT);
  return figures.length || text ? { figures, text, marked: numberedPage(page.dataUrl, figures.map(figure => figure.box as OcrBox)), ...(words ? { words } : {}) } : undefined;
}
