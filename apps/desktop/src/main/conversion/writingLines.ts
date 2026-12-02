import type { PixelRect } from "./crop";
import type { OcrLayout } from "./ocrReference";
import { pixelBox, type PageSize } from "./pageInk";

/** A line to write on as it is transcribed, with nothing else on its line. */
const WRITING_LINE = "_".repeat(40);
const STRIPS = 12;

/** The lines ruled across a place that has nothing else in it: how many of the strips it is cut into each one crosses, from the top. */
function ruledLines(pixels: Uint8Array, size: PageSize, rect: PixelRect, type: number): { middle: number; strips: number }[] {
  // A thin line in a scan is paler than type.
  const inked = (x: number, y: number) => { const at = (y * size.width + x) * 4; return pixels[at + 3] > 200 && Math.max(pixels[at], pixels[at + 1], pixels[at + 2]) < 190; };
  const left = Math.max(0, Math.round(rect.x)), right = Math.min(size.width, Math.round(rect.x + rect.width)), top = Math.max(0, Math.round(rect.y)), bottom = Math.min(size.height, Math.round(rect.y + rect.height));
  const width = Math.floor((right - left) / STRIPS), thickest = Math.max(5, type * .35);
  if (width < 8) return [];
  const lines: { middle: number; last: number; strips: number; end: number }[] = [];
  let ruled = 0, all = 0;
  for (let strip = 0; strip < STRIPS; strip++) {
    const from = left + strip * width, bands: { top: number; bottom: number; ink: number }[] = [];
    for (let y = top; y < bottom; y++) {
      let ink = 0;
      for (let x = from; x < from + width; x++) if (inked(x, y)) ink++;
      all += ink;
      // A line that slopes is in part on one row and in part on the next.
      if (ink < width * .25) continue;
      const band = bands.at(-1);
      if (band && y - band.bottom <= 2) { band.bottom = y; band.ink += ink; } else bands.push({ top: y, bottom: y, ink });
    }
    for (const band of bands) {
      if (band.bottom - band.top + 1 > thickest) return [];
      ruled += band.ink;
      const middle = (band.top + band.bottom) / 2, line = lines.find(item => item.end === strip - 1 && Math.abs(item.last - middle) < type * .4);
      if (line) { line.middle = (line.middle * line.strips + middle) / (line.strips + 1); line.last = middle; line.strips++; line.end = strip; }
      else lines.push({ middle, last: middle, strips: 1, end: strip });
    }
  }
  return all - ruled > ruled * .2 ? [] : lines.sort((a, b) => a.middle - b.middle);
}

/**
 * The blocks with lines to write on in place of the pictures that hold nothing else, as those under "Dear Chris," are
 * read. They are at least two, one under another at much the same distance, each across most of the picture but the
 * last, which can be shorter.
 */
export function readWritingLines(layouts: readonly OcrLayout[], pixels: Uint8Array, size: PageSize, type: number): OcrLayout[] {
  if (pixels.length < size.width * size.height * 4) return [...layouts];
  return layouts.map(layout => {
    if (!["image", "chart"].includes(layout.type)) return layout;
    const lines = ruledLines(pixels, size, pixelBox(layout.box, size), type), gaps = lines.slice(1).map((line, at) => line.middle - lines[at].middle);
    if (lines.length < 2 || lines.some((line, at) => line.strips < STRIPS * (at === lines.length - 1 ? .2 : .8)) || Math.min(...gaps) < type || Math.max(...gaps) > Math.min(...gaps) * 1.6) return layout;
    return { ...layout, type: "text", text: lines.map(() => WRITING_LINE).join("\n") };
  });
}
