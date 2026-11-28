/**
 * How many columns a PDF is printed in, read from its rendered pages, so a conversion lays the document out in as many.
 * A page reads as columns of equal width when a gutter stays clear down nearly every printed row where that many
 * columns put it, and the lines past each gutter start at the column's left edge.
 */

/** One page (or one half of a split spread), measured in fractions of its own width. */
export interface PdfPageColumns {
  /** Columns of equal width, 1 to 3. */
  count: number;
  /** Horizontal extent of the print, 0..1. */
  left: number;
  right: number;
}

const MAX_COLUMNS = 3;
/** Share of printed rows a gutter must stay clear in: a heading across the columns or scanner specks still leave it. */
const CLEAR_ROWS = 0.95;
/** Share of printed rows each column must print in, so a few lines past a blank strip are no column. */
const COLUMN_ROWS = 0.03;
/** Share of a column's printed rows that start at its left edge. */
const ALIGNED_ROWS = 0.25;

/**
 * Measures the columns of a rendered page, or of the part of it between `fromX` and `toX` (pixels), as for one half of
 * a spread. Undefined for a page with too little print to tell.
 */
export function measurePdfColumns(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  region: { fromX?: number; toX?: number } = {}
): PdfPageColumns | undefined {
  const fromX = Math.max(0, Math.floor(region.fromX ?? 0)), toX = Math.min(width, Math.ceil(region.toX ?? width));
  if (toX - fromX < 120 || height < 120 || pixels.length < width * height * 4) return undefined;
  const columns = Math.min(toX - fromX, 480);
  // Running heads and page numbers sit in the outer bands and often run across the columns.
  const yStart = Math.floor(height * 0.06), yEnd = Math.ceil(height * 0.94);
  const rows = Math.min(yEnd - yStart, 400);
  const luminance = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    const alpha = pixels[i + 3] / 255;
    return 255 * (1 - alpha) + Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) * alpha;
  };
  const sampleX = (column: number) => fromX + Math.min(toX - fromX - 1, Math.floor((column + 0.5) * (toX - fromX) / columns));
  const sampleY = (row: number) => yStart + Math.min(yEnd - yStart - 1, Math.floor((row + 0.5) * (yEnd - yStart) / rows));

  // Ink is what is clearly darker than the paper, which a scan can tint grey or yellow.
  const values = new Uint8Array(columns * rows), histogram = new Uint32Array(256);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) histogram[values[row * columns + column] = Math.round(luminance(sampleX(column), sampleY(row)))]++;
  }
  let paper = 0;
  for (let seen = 0; paper < 255 && (seen += histogram[paper]) < values.length * 0.9;) paper++;
  const threshold = Math.min(185, paper - 50);
  const ink = new Uint8Array(columns * rows);
  for (let i = 0; i < ink.length; i++) ink[i] = values[i] < threshold ? 1 : 0;

  // A thin rule printed down a gutter is not print across it: a dark line at most two samples wide with clear paper
  // beside it is set aside.
  const density = new Float32Array(columns);
  for (let column = 0; column < columns; column++) {
    let dark = 0;
    for (let row = 0; row < rows; row++) dark += ink[row * columns + column];
    density[column] = dark / rows;
  }
  const densest = (from: number, to: number) => {
    let most = 0;
    for (let c = Math.max(0, from); c <= Math.min(columns - 1, to); c++) most = Math.max(most, density[c]);
    return most;
  };
  for (let column = 0; column < columns; column++) {
    if (density[column] < 0.3) continue;
    let end = column;
    while (end + 1 < columns && density[end + 1] >= 0.3) end++;
    if (end - column < 2 && densest(column - 4, column - 2) < 0.12 && densest(end + 2, end + 4) < 0.12) {
      for (let c = column; c <= end; c++) {
        for (let row = 0; row < rows; row++) ink[row * columns + c] = 0;
        density[c] = 0;
      }
    }
    column = end;
  }

  const printedRows: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) if (ink[row * columns + column]) { printedRows.push(row); break; }
  }
  if (printedRows.length < rows * 0.15) return undefined;
  // The print's extent: the outermost samples printed in at least 1% of the rows, so a speck is not the margin.
  let left = 0, right = columns - 1;
  while (left < columns - 1 && density[left] < 0.01) left++;
  while (right > 0 && density[right] < 0.01) right--;
  if (right - left < columns * 0.25) return undefined;

  // A gutter: a band about 1% of the width wide clear of ink down almost every printed row.
  const band = Math.max(1, Math.round(columns * 0.006));
  const clearAt = (column: number) => {
    let rowsClear = 0;
    for (const row of printedRows) {
      let blank = true;
      for (let c = Math.max(0, column - band); c <= Math.min(columns - 1, column + band) && blank; c++) if (ink[row * columns + c]) blank = false;
      if (blank) rowsClear++;
    }
    return rowsClear / printedRows.length;
  };
  const prints = (from: number, to: number) => {
    let printing = 0;
    for (const row of printedRows) {
      for (let c = from; c <= to; c++) if (ink[row * columns + c]) { printing++; break; }
    }
    return printing / printedRows.length;
  };
  // Papers are printed in columns of equal width: look for each gutter near where that many columns put it, so a
  // blank strip inside a column, or a narrow slogan bar beside the page, is no gutter.
  const span = right - left + 1, reach = Math.round(span * 0.07), indent = Math.max(2, Math.round(span * 0.05));
  const found = [3, 2].flatMap(count => {
    const gutters: number[] = [], clears: number[] = [];
    for (let i = 1; i < count; i++) {
      const expected = Math.round(left + i * span / count);
      let best = -1, bestClear = 0;
      for (let column = expected - reach; column <= expected + reach; column++) {
        const value = clearAt(column);
        if (value > bestClear) { best = column; bestClear = value; }
      }
      if (bestClear < CLEAR_ROWS) return [];
      gutters.push(best);
      clears.push(bestClear);
    }
    // A column's lines start at its left edge, while lines past a blank strip inside a column start anywhere. The edge
    // is where most lines past the gutter start, however few lines the column holds or a heading runs across it.
    const edges = gutters.map((gutter, i) => {
      const from = gutter + band + 1, to = i + 1 < gutters.length ? gutters[i + 1] : right + 1;
      const firsts = new Uint32Array(columns);
      let printing = 0;
      for (const row of printedRows) {
        for (let c = from; c < to; c++) if (ink[row * columns + c]) { firsts[c]++; printing++; break; }
      }
      let starting = 0, most = 0, edge = from;
      for (let c = from; c < to; c++) {
        starting += firsts[c] - (c - indent >= from ? firsts[c - indent] : 0);
        if (starting > most) { most = starting; edge = Math.max(from, c - indent + 1); }
      }
      return { edge, aligned: printing ? most / printing : 0 };
    });
    const bounds = [left, ...edges.map(edge => edge.edge), right + 1];
    for (let i = 0; i + 1 < bounds.length; i++) if (prints(bounds[i], bounds[i + 1] - 1) < COLUMN_ROWS) return [];
    const aligned = Math.min(...edges.map(edge => edge.aligned));
    return aligned >= ALIGNED_ROWS ? [{ count, aligned, clear: Math.min(...clears) }] : [];
  });
  const matches = found.sort((a, b) => b.clear - a.clear || b.aligned - a.aligned).map(match => match.count);
  return { count: matches[0] ?? 1, left: left / columns, right: (right + 1) / columns };
}

/**
 * The column count to lay a converted PDF out in: the count most pages are printed in when that is more than half of
 * the pages that tell, else one. A page whose last columns are still empty, as on an exam's final sheet, counts the
 * columns its pitch leaves room for; a page printed down one narrow column only tells nothing.
 */
export function pdfDocumentColumnCount(pages: (PdfPageColumns | undefined)[]): number {
  const measured = pages.filter((page): page is PdfPageColumns => !!page);
  if (!measured.length) return 1;
  // The print's full extent, from the pages that reach furthest, as a final sheet may stop short.
  const quantile = (values: number[], q: number) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))];
  const printLeft = quantile(measured.map(page => page.left), 0.25), printRight = quantile(measured.map(page => page.right), 0.75);
  const printWidth = printRight - printLeft;
  const votes = new Map<number, number>();
  let voters = 0;
  for (const page of measured) {
    let count = page.count;
    if (count > 1) {
      const pitch = (page.right - page.left) / count;
      count = Math.min(MAX_COLUMNS, count + Math.max(0, Math.floor((printRight - page.right) / pitch + 0.2)));
    } else if (page.right - page.left < printWidth * 0.6) continue;
    votes.set(count, (votes.get(count) ?? 0) + 1);
    voters++;
  }
  const [count, tally] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [1, 0];
  return count > 1 && tally > voters / 2 ? count : 1;
}
