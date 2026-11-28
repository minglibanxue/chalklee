/**
 * Detects whether a landscape PDF page is a two-page spread (left and right pages scanned side by side),
 * and maps coordinates when splitting it into two portrait halves.
 */

export type PdfSourceRegion = [number, number, number, number];

export interface PdfSpreadTextRun {
  /** Horizontal span in page pixels. */
  left: number;
  right: number;
  text: string;
}

export interface PdfSpread {
  /** Horizontal split ratio in 0.43..0.57. */
  split: number;
  /** The halves that carry the page's content, in reading order. */
  halves: ("left" | "right")[];
}

/**
 * Returns the horizontal split ratio (in 0.43..0.57) when a landscape page shows a clear vertical gutter
 * separating two populated halves, or undefined for single-page landscape sheets (wide tables, slides).
 */
export function detectPdfSpreadSplit(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: { widthPt?: number; heightPt?: number; textRuns?: PdfSpreadTextRun[] } = {}
): number | undefined {
  const spread = detectPdfSpread(pixels, width, height, options);
  return spread?.halves.length === 2 ? spread.split : undefined;
}

/**
 * A landscape scan of two portrait pages side by side: where its gutter lies and which halves are printed. The last
 * sheet of an odd page count prints only its left half; that half alone is the page, the blank half is left out.
 */
export function detectPdfSpread(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: { widthPt?: number; heightPt?: number; textRuns?: PdfSpreadTextRun[] } = {}
): PdfSpread | undefined {
  if (width < 200 || height < 200 || width <= height * 1.15) return undefined;
  if (options.widthPt !== undefined && options.heightPt !== undefined && Math.max(options.widthPt, options.heightPt) < 600) return undefined;
  if (pixels.length < width * height * 4) return undefined;

  const yStart = Math.floor(height * 0.06);
  const yEnd = Math.ceil(height * 0.94);
  const yStep = Math.max(1, Math.floor((yEnd - yStart) / 300));
  const sampledRows = Math.max(1, Math.ceil((yEnd - yStart) / yStep));

  const xStart = Math.floor(width * 0.43);
  const xEnd = Math.ceil(width * 0.57);
  let bestLen = 0, bestStart = 0, bestEnd = 0;
  let runStart = -1;

  for (let x = xStart; x < xEnd; x++) {
    let dark = 0;
    for (let y = yStart; y < yEnd; y += yStep) {
      const i = (y * width + x) * 4;
      const alpha = pixels[i + 3] / 255;
      const minRgb = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
      const luminance = 255 * (1 - alpha) + minRgb * alpha;
      if (luminance < 185) dark++;
    }
    if (dark / sampledRows < 0.012) {
      if (runStart < 0) runStart = x;
    } else if (runStart >= 0) {
      if (x - runStart > bestLen) { bestLen = x - runStart; bestStart = runStart; bestEnd = x - 1; }
      runStart = -1;
    }
  }
  if (runStart >= 0 && xEnd - runStart > bestLen) {
    bestLen = xEnd - runStart; bestStart = runStart; bestEnd = xEnd - 1;
  }

  const minGutterPx = Math.max(8, Math.round(width * 0.015));
  if (bestLen < minGutterPx) return undefined;

  const splitX = (bestStart + bestEnd) / 2;
  const splitRatio = splitX / width;

  // Reject single-page landscape documents whose native text lines cross the center gutter.
  if (options.textRuns?.length) {
    const crossing = options.textRuns.filter(run =>
      run.text.trim().length >= 4 && run.left < splitX - 6 && run.right > splitX + 6
    );
    if (crossing.length >= 2) return undefined;
  }

  // Both halves must carry real page content so a mostly blank page is not split arbitrarily.
  const xStep = Math.max(1, Math.floor(width / 320));
  const halfInk = (fromX: number, toX: number) => {
    let total = 0, dark = 0;
    for (let y = yStart; y < yEnd; y += yStep) {
      for (let x = fromX; x < toX; x += xStep) {
        const i = (y * width + x) * 4;
        const alpha = pixels[i + 3] / 255;
        const minRgb = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
        if (255 * (1 - alpha) + minRgb * alpha < 185) dark++;
        total++;
      }
    }
    return total ? dark / total : 0;
  };
  const marginX = Math.floor(width * 0.04);
  const left = halfInk(marginX, Math.floor(bestStart)), right = halfInk(Math.ceil(bestEnd), width - marginX);
  const split = Math.round(splitRatio * 1000) / 1000;
  if (left >= 0.003 && right >= 0.003) return { split, halves: ["left", "right"] };
  // One printed half beside a blank one; a blank half has next to no ink at all, not merely little.
  if (left >= 0.003 && right < 0.0005) return { split, halves: ["left"] };
  if (right >= 0.003 && left < 0.0005) return { split, halves: ["right"] };
  return undefined;
}

/**
 * Projects a 0..1000 xywh bounding box from the full PDF page into a clipped sub-region (normalized 0..1).
 * Returns undefined when less than 75% of the box lies inside the sub-region.
 */
export function clipPdfPageBounds(
  bounds: [number, number, number, number],
  region: PdfSourceRegion
): [number, number, number, number] | undefined {
  const [bx, by, bw, bh] = bounds;
  if (bw <= 0 || bh <= 0) return undefined;
  const rx = region[0] * 1000, ry = region[1] * 1000, rw = region[2] * 1000, rh = region[3] * 1000;
  if (rw <= 0 || rh <= 0) return undefined;
  const ix0 = Math.max(bx, rx), iy0 = Math.max(by, ry);
  const ix1 = Math.min(bx + bw, rx + rw), iy1 = Math.min(by + bh, ry + rh);
  const inter = Math.max(0, ix1 - ix0) * Math.max(0, iy1 - iy0);
  if (inter < bw * bh * 0.75) return undefined;
  return [
    Math.max(0, Math.min(1000, (ix0 - rx) / rw * 1000)),
    Math.max(0, Math.min(1000, (iy0 - ry) / rh * 1000)),
    Math.max(1, Math.min(1000, (ix1 - ix0) / rw * 1000)),
    Math.max(1, Math.min(1000, (iy1 - iy0) / rh * 1000))
  ];
}
