/**
 * The size body text is printed at in an original, and the size figures cut from it are drawn at in the converted
 * document. A conversion sets the text again at the document's own size but cuts each figure at its size on the paper:
 * on an original printed in larger or smaller type, such as a first-grade workbook in 20 pt, the figures would stand out
 * of proportion with the text around them. They are drawn larger or smaller by as much as the type was.
 */

/** Letters and digits, what body text is mostly made of; unlike punctuation, rules and blanks. */
const LETTERS = /[\p{Script=Han}A-Za-z0-9]/gu;

/**
 * Of a page with a text layer (pdf.js text items), the size most of its letters are set in, in the page's own points;
 * undefined with too few letters to tell.
 */
export function textLayerBodySize(items: readonly unknown[]): number | undefined {
  const sizes: [number, number][] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || !("str" in item) || !("transform" in item)) continue;
    const { str, transform } = item as { str: unknown; transform: unknown };
    if (typeof str !== "string" || !Array.isArray(transform)) continue;
    const letters = str.match(LETTERS)?.length ?? 0, size = Math.hypot(Number(transform[2]), Number(transform[3]));
    if (letters && size > 0 && Number.isFinite(size)) sizes.push([size, letters]);
  }
  const total = sizes.reduce((sum, [, letters]) => sum + letters, 0);
  if (total < 50) return undefined;
  sizes.sort((a, b) => a[0] - b[0]);
  let counted = 0;
  for (const [size, letters] of sizes) if ((counted += letters) >= total / 2) return size;
  return undefined;
}

/**
 * How tall the ink of a line of type is for its size: about 0.89 for Chinese characters, 0.72 for Latin letters from
 * ascenders to descenders. Measured on rendered PDFs, against the sizes their text layers give.
 */
const HAN_INK = 0.89, LATIN_INK = 0.72;
/** Latin letters leave the top quarter of a line nearly empty, but for ascenders and capitals; Chinese characters fill it. */
const HAN_TOP_SHARE = 0.15;
/** Strips the page is read in, narrow enough that a slightly skewed scan still leaves gaps between its lines. */
const STRIPS = 8;

/**
 * Of a page picture (four bytes a pixel, alpha last), the size its body text is printed at, in pixels; undefined when the
 * page has too few lines of one height to tell, as a page of pictures, tables or formulas has.
 */
export function scannedBodySize(pixels: ArrayLike<number>, width: number, height: number): number | undefined {
  const strip = Math.floor(width / STRIPS);
  if (strip < 8 || height < 50 || pixels.length < width * height * 4) return undefined;
  const sizes: number[] = [], counts = new Uint32Array(height);
  for (let at = 0; at < STRIPS; at++) {
    const left = at * strip;
    for (let y = 0; y < height; y++) {
      let count = 0;
      for (let x = left, p = (y * width + left) * 4; x < left + strip; x++, p += 4) {
        if (pixels[p + 3] > 127 && pixels[p] * 299 + pixels[p + 1] * 587 + pixels[p + 2] * 114 < 150_000) count++;
      }
      counts[y] = count;
    }
    // A run of rows with ink in them is a line of type in this strip, or a picture, a table or a rule.
    let start = -1;
    for (let y = 0; y <= height; y++) {
      if (y < height && counts[y] >= 2) { if (start < 0) start = y; continue; }
      if (start < 0) continue;
      const tall = y - start, quarter = Math.max(1, Math.round(tall / 4));
      let ink = 0, top = 0;
      for (let row = start; row < y; row++) { ink += counts[row]; if (row < start + quarter) top += counts[row]; }
      // A rule or a filled shape is inked over more than half of it.
      if (tall >= 5 && ink < tall * strip / 2) sizes.push(tall / (top / ink >= HAN_TOP_SHARE ? HAN_INK : LATIN_INK));
      start = -1;
    }
  }
  if (sizes.length < 12) return undefined;
  sizes.sort((a, b) => a - b);
  const median = sizes[sizes.length >> 1];
  // Body text makes many lines of one height.
  return sizes.filter(size => Math.abs(size / median - 1) <= .15).length >= sizes.length * .3 ? median : undefined;
}

/** The size an original is printed at, from those found on its pages: the middle one, as a few pages may be a cover or an answer key. */
export function printedBodySize(pages: readonly number[]): number | undefined {
  const sizes = pages.filter(size => size > 0 && Number.isFinite(size)).sort((a, b) => a - b);
  if (!sizes.length) return undefined;
  const middle = sizes.length >> 1;
  return sizes.length % 2 ? sizes[middle] : (sizes[middle - 1] + sizes[middle]) / 2;
}

/**
 * How much larger figures cut from an original printed in `printedPt` type are drawn beside text set in `bodyPt`: as much
 * as the type, but not for a change of a tenth or less, which estimating the size cannot tell from none, and at most
 * half as large or a third larger again.
 */
export function figureTextScale(bodyPt: number, printedPt: number | undefined): number {
  if (!printedPt || !(printedPt > 0) || !(bodyPt > 0)) return 1;
  const scale = bodyPt / printedPt;
  return Math.abs(Math.log(scale)) <= Math.log(1.1) ? 1 : Math.min(4 / 3, Math.max(.5, scale));
}

/**
 * The body size of a document that keeps the type size of its original, as a workbook printed in large type for young
 * pupils is kept: in half points from 10 to 16 pt; undefined when that is within a tenth of `usualPt`, so it stays.
 */
export function printedDocumentBodySize(printedPt: number | undefined, usualPt: number): number | undefined {
  if (!printedPt || !(printedPt > 0)) return undefined;
  const size = Math.min(16, Math.max(10, Math.round(printedPt * 2) / 2));
  return Math.abs(Math.log(size / usualPt)) <= Math.log(1.1) ? undefined : size;
}
