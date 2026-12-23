import type { PixelRect } from "./crop";
import type { OcrLayout } from "./ocrReference";
import { centredIn, joinRects, LARGE, layoutBox, pixelBox, unionRect, type InkShape, type PageSize } from "./pageInk";

/** Blocks OCR gives no real place: so many on a page, and it is read again. One or two can be a little off. */
export const MOST_ASTRAY = 2;
/** A line of words in a box this tall, in thousandths of the page, was not placed at all. */
const FAR_TOO_TALL = 300;
/** A mark of so few characters, read in a box of its own, is often placed beside its print, by up to so many of its heights. */
const MARK = 3, ASIDE = 2;
const isWords = (layout: OcrLayout) => !!layout.text?.trim() && !["table", "image", "chart"].includes(layout.type);

/** Print is this much darker than the paper around it, however pale; paper's grain is not. */
const DARKER = 45;
/** Whether something is printed in a place, by its own paper: on a blurred or faint scan, print is too pale to make shapes. */
function hasPalePrint(pixels: Uint8Array, size: PageSize, rect: PixelRect): boolean {
  const left = Math.max(0, Math.floor(rect.x)), top = Math.max(0, Math.floor(rect.y)), right = Math.min(size.width, Math.ceil(rect.x + rect.width)), bottom = Math.min(size.height, Math.ceil(rect.y + rect.height));
  const levels = new Uint32Array(256);
  let count = 0;
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const at = (y * size.width + x) * 4;
    levels[Math.min(pixels[at], pixels[at + 1], pixels[at + 2])]++;
    count++;
  }
  if (!count) return false;
  // Most of a line of words is paper.
  let paper = 255;
  for (let above = 0; paper > 0 && (above += levels[paper]) < count * .3; paper--);
  let darker = 0;
  for (let level = 0; level < paper - DARKER; level++) darker += levels[level];
  return darker >= count * .015;
}

/**
 * How many blocks of words are not where anything is printed. A reading that goes on with what is not there, as with
 * answers to questions 14 to 23 after the last one, gives them places in the blank below, or the whole page. Boxes as
 * large as the page also hide from the check for unread print whatever was left out. With the page's `pixels`, what is
 * too pale to be among its shapes counts as printed, as most of a blurred scan is. The letters under a question's
 * pictures, each a little to the side of its box, say nothing against the rest of the page.
 */
export function blocksAstray(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, pixels?: Uint8Array): number {
  const printed = shapes.filter(shape => shape.ink >= 12);
  return layouts.filter(layout => {
    if (!isWords(layout)) return false;
    const text = layout.text!.trim();
    if (layout.box[3] > FAR_TOO_TALL && text.length <= 40 && !text.includes("\n")) return true;
    const rect = pixelBox(layout.box, size), aside = [...text].length <= MARK ? rect.height * ASIDE : 0;
    return !printed.some(shape => centredIn(shape, { ...rect, x: rect.x - aside, width: rect.width + aside * 2 }, 4)) && !(pixels && pixels.length >= size.width * size.height * 4 && hasPalePrint(pixels, size, rect));
  }).length;
}

/**
 * How well the blocks of words lie on their print, from 0 to 1: how much of a block's box and of the print centred in it
 * is in both, over all of them. A reader sometimes gives a whole column's blocks the same edges and spreads them down the
 * page, about where they are: hardly one is where nothing is printed, but its pictures are framed as far off.
 */
export function placedOnPrint(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize): number {
  const printed = shapes.filter(shape => shape.ink >= 6), words = layouts.filter(isWords);
  if (!words.length || !printed.length) return 1;
  return words.reduce((sum, layout) => {
    const rect = pixelBox(layout.box, size), own = printed.filter(shape => centredIn(shape, rect));
    if (!own.length) return sum;
    const print = unionRect(own);
    const both = Math.max(0, Math.min(print.x + print.width, rect.x + rect.width) - Math.max(print.x, rect.x)) * Math.max(0, Math.min(print.y + print.height, rect.y + rect.height) - Math.max(print.y, rect.y));
    return sum + both / (print.width * print.height + rect.width * rect.height - both);
  }, 0) / words.length;
}

/** An empty pair of brackets, as OCR writes "15-冠-5( )" for "15-冠-5(" with the structure printed there. */
const EMPTY = /[（(]\s*[)）]/g;
/** The space for an answer at the end of a question is an empty pair as well. */
const ANSWER = /[（(]\s*[)）]\s*[。．.]?\s*$/;
/** A drawing is this many times as tall as type; a line's tall brackets, its formulas and waves under it are lower or thin. */
const LEAST_HEIGHT = 4, LEAST_WIDTH = 2.5;
/** A crop does not end at the last stroke, nor reach more than half of the way to what is printed beside it. */
const withMargin = (place: PixelRect, shapes: readonly InkShape[], type: number, size: PageSize): PixelRect => {
  const right = place.x + place.width, bottom = place.y + place.height;
  const others = shapes.filter(shape => shape.ink >= 4 && !centredIn(shape, place));
  const room = (gaps: number[]) => Math.min(type * .15, ...gaps.filter(gap => gap >= 0).map(gap => gap / 2));
  const beside = others.filter(shape => shape.y < bottom && shape.y + shape.height > place.y), over = others.filter(shape => shape.x < right && shape.x + shape.width > place.x);
  const x = Math.max(0, place.x - room(beside.map(shape => place.x - (shape.x + shape.width)))), y = Math.max(0, place.y - room(over.map(shape => place.y - (shape.y + shape.height))));
  return { x, y, width: Math.min(size.width, right + room(beside.map(shape => shape.x - right))) - x, height: Math.min(size.height, bottom + room(over.map(shape => shape.y - bottom))) - y };
};
/** With this much type in it, it is a frame around words, or words that are run together. */
const MOST_TYPE = 12;

/**
 * What is drawn in the blocks of words, by its print. It starts from the shapes much larger than type, of which a page
 * of words has hardly any: looking at all of a full page's print together takes seconds, and nothing else runs meanwhile.
 * A drawing has its labels, as the "Cl" at the end of a bond; the words before and after it are on the line's own row.
 */
export function drawnInLines(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number): PixelRect[] {
  return layouts.flatMap(layout => {
    if (layout.type !== "text" || !layout.text) return [];
    const rect = pixelBox(layout.box, size);
    // Only a box this tall has room for one.
    if (rect.height < type * LEAST_HEIGHT) return [];
    // A subscript has little ink, as a speck has, but is a third as tall as type.
    const inside = shapes.filter(shape => (shape.ink >= 12 || shape.height >= type * .3) && centredIn(shape, rect, 2));
    const large = inside.filter(shape => shape.ink >= 12 && shape.height >= type * LARGE && shape.width >= type * .8);
    if (!large.length) return [];
    const grownOver = joinRects(large, type, type).map(({ rect: core }) => {
      const beside = inside.filter(shape => shape.height >= type * .6 && shape.height <= type * 1.3
        && (shape.x + shape.width < core.x - type || shape.x > core.x + core.width + type * 2)).map(shape => shape.y + shape.height / 2).sort((a, b) => a - b);
      const row = beside[Math.floor(beside.length / 2)];
      let whole = core;
      for (let grown = true; grown;) {
        grown = false;
        for (const shape of inside) {
          if (centredIn(shape, whole) || shape.x > whole.x + whole.width + type * .6 || shape.x + shape.width < whole.x - type * .6
            || shape.y > whole.y + whole.height + type * .6 || shape.y + shape.height < whole.y - type * .6) continue;
          // On the row of the words, only what is over or under the drawing's own strokes, or reaches in between them, is
          // part of it. A subscript is a little under its row.
          const onRow = row !== undefined && Math.abs(shape.y + shape.height / 2 - row) < type * .5;
          if (onRow && (shape.x + shape.width <= core.x || shape.x >= core.x + core.width)) continue;
          const next = unionRect([whole, shape]);
          if (next.width > whole.width || next.height > whole.height) { whole = next; grown = true; }
        }
      }
      return whole;
    });
    // A ring with letters in it is several strokes, and each grows over the rest of it.
    return joinRects(grownOver, 0, 0).map(({ rect: whole }) => whole);
  });
}

/** Nothing is printed in a line beside a drawing, to its right. */
const nothingAfter = (place: PixelRect, shapes: readonly InkShape[], rect: PixelRect, type: number) =>
  !shapes.some(shape => shape.ink >= 12 && shape.height >= type * .6 && shape.x > place.x + place.width + type * .5 && centredIn(shape, rect));
/** A column of letters and numbers, which is what OCR makes of a drawing with a few in it. */
const COLUMN = /\$\s*(?:\\left\s*\\?[{[(|.])?\s*\\begin\s*\{array\}(?:(?!\\end\s*\{array\})[^$])*\\end\s*\{array\}\s*(?:\\right\s*\\?[}\])|.])?\s*\$/g;
/** Equations set one under another are no drawing. */
const RELATION = /[=<>≤≥≠]|\\(?:leq?|geq?|neq?|approx|equiv)\b/;

/**
 * Drawings printed in lines of words, as structures in a chemistry question are: OCR gives their line a tall box and an
 * empty pair of brackets, or what it made of the strokes. Where a line has as many empty pairs as drawings, they go in
 * them from left to right, each with its own place. So they do in as many columns of letters and numbers, which are
 * read in the drawings, as is what comes after the last one where nothing is printed there. Otherwise it is not plain which words they stand for, and the line
 * is pointed out. One alone at the end of its line is put there as well: what was read of it stays before it, as that
 * may be a formula. `places` are what is drawn on the page by its print.
 */
export function placeInlineDrawings(layouts: readonly OcrLayout[], places: readonly PixelRect[], shapes: readonly InkShape[], size: PageSize, type: number): { layouts: OcrLayout[]; unsure: OcrLayout[] } {
  const taken = layouts.filter(layout => ["image", "chart", "table"].includes(layout.type)).map(layout => pixelBox(layout.box, size));
  const drawings = (leastHeight: number, mostType: number) => places.filter(place => place.height >= type * leastHeight && place.width >= type * LEAST_WIDTH && !taken.some(rect => centredIn(place, rect))
    && shapes.filter(shape => shape.height >= type * .6 && shape.height <= type * 1.3 && centredIn(shape, place)).length <= mostType);
  // Where a column was read for each of them, lower ones and ones with more letters are drawings as well.
  const drawn = drawings(LEAST_HEIGHT, MOST_TYPE), read = drawings(LEAST_HEIGHT / 2, MOST_TYPE * 2);
  const unsure: OcrLayout[] = [];
  const placed = layouts.map(layout => {
    if (layout.type !== "text" || !layout.text || layout.pictures?.length) return layout;
    const rect = pixelBox(layout.box, size), inLine = (all: readonly PixelRect[]) => all.filter(place => centredIn(place, rect)).sort((a, b) => a.x - b.x);
    // Drawings on several lines are not in one order from left to right.
    const isRow = (all: readonly PixelRect[]) => all.every(place => place.y < all[0].y + all[0].height && all[0].y < place.y + place.height);
    const pairs = layout.text.match(EMPTY)?.length ?? 0, columns = [...layout.text.matchAll(COLUMN)], asRead = inLine(read);
    if (columns.length && !pairs && columns.length === asRead.length && isRow(asRead) && !layout.text.includes("\n") && !columns.some(match => RELATION.test(match[0]))) {
      const text = nothingAfter(asRead.at(-1)!, shapes, rect, type) ? layout.text.trimEnd().replace(/\$[\s\d+-]*$/, "$") : layout.text;
      return { ...layout, text: text.replace(COLUMN, "\uFFFC"), pictures: asRead.map(place => layoutBox(withMargin(place, shapes, type, size), size)) };
    }
    const here = inLine(drawn), oneRow = isRow(here);
    if (!here.length) return layout;
    if (pairs !== here.length || ANSWER.test(layout.text) || !oneRow) {
      const last = here.length === 1 && !pairs && !layout.text.includes("\n") && nothingAfter(here[0], shapes, rect, type);
      const result = last ? { ...layout, text: `${layout.text.trimEnd()} \uFFFC`, pictures: [layoutBox(withMargin(here[0], shapes, type, size), size)] } : layout;
      unsure.push(result);
      return result;
    }
    return { ...layout, text: layout.text.replace(EMPTY, "(￼)"), pictures: here.map(place => layoutBox(withMargin(place, shapes, type, size), size)) };
  });
  return { layouts: placed, unsure };
}
