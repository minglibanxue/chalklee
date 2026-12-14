import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";

/** The page as drawn: RGBA `pixels`, `width` by `height`, and where a point of the page falls on them. */
export interface DrawnPage {
  pixels: ArrayLike<number>;
  width: number;
  height: number;
  toPixels: (x: number, y: number) => number[];
}

/** How far apart the lightest and darkest of each colour must be where words are set for them to show. */
const SHOWS = 16;

/**
 * The page's text without words set in white or drawn invisibly that leave no mark where they are, such as a
 * distributor's code in white type in a corner of the page. Nobody reading the paper sees them, so a conversion does not
 * take them in. `hidden` are the places such words begin. Words in white on a coloured band show and are kept, as are
 * words the page sets in black that the renderer cannot draw. Each word left out keeps its place as empty words, so the
 * lines around it end where they did.
 */
export function withoutHiddenText(content: TextContent, hidden: readonly (readonly [number, number])[] | undefined, page: DrawnPage): TextContent {
  if (!hidden?.length) return content;
  let left = false;
  const items = content.items.map(item => {
    if (!("str" in item) || !item.str.trim()) return item;
    const [x, y] = [item.transform[4], item.transform[5]];
    if (!hidden.some(([hx, hy]) => Math.abs(hx - x) < .5 && Math.abs(hy - y) < .5) || shows(item, page)) return item;
    left = true;
    return { ...item, str: "", width: 0 };
  });
  return left ? { ...content, items } : content;
}

function shows(item: TextItem, { pixels, width, height, toPixels }: DrawnPage): boolean {
  const [a, b, c, d, e, f] = item.transform;
  const run = Math.hypot(a, b), rise = Math.hypot(c, d), size = rise || run;
  // Words whose size or length is not known are kept, as before.
  if (!(size > 0) || !(item.width > 0) || ![a, b, c, d, e, f, item.width].every(Number.isFinite)) return true;
  const along = run ? [a / run, b / run] : [1, 0], up = rise ? [c / rise, d / rise] : [-along[1], along[0]];
  // From a little below the baseline, where descenders reach, to the top of the type.
  const corners = [[-.3, 0], [-.3, item.width], [1, 0], [1, item.width]].map(([over, on]) => toPixels(
    e + along[0] * on + up[0] * over * size,
    f + along[1] * on + up[1] * over * size
  ));
  const left = Math.max(0, Math.floor(Math.min(...corners.map(p => p[0])))), right = Math.min(width, Math.ceil(Math.max(...corners.map(p => p[0]))));
  const top = Math.max(0, Math.floor(Math.min(...corners.map(p => p[1])))), bottom = Math.min(height, Math.ceil(Math.max(...corners.map(p => p[1]))));
  if (left >= right || top >= bottom) return false;
  const low = [255, 255, 255], high = [0, 0, 0];
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const at = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const value = pixels[at + channel];
        if (value < low[channel]) low[channel] = value;
        if (value > high[channel]) high[channel] = value;
        if (high[channel] - low[channel] > SHOWS) return true;
      }
    }
  }
  return false;
}
