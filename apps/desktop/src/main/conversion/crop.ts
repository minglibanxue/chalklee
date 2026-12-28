import { nativeImage } from "electron";
import { assertImportBox, type ImportBox } from "./transcript";

export interface PixelRect { x: number; y: number; width: number; height: number }
export type PixelBox = [number, number, number, number];
type Ink = (x: number, y: number) => boolean;

/** Prepared pages and figures are PNGs. Reading IHDR avoids allocating a full
 * decoded bitmap just to describe an image to an agent. */
export function importImageSize(dataUrl: string): { width: number; height: number } {
  if (dataUrl.startsWith("data:image/png;base64,")) {
    const header = Buffer.from(dataUrl.slice(22, 54), "base64");
    if (header.length >= 24 && header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      && header.toString("ascii", 12, 16) === "IHDR") {
      const width = header.readUInt32BE(16), height = header.readUInt32BE(20);
      if (width > 0 && height > 0 && width <= 100000 && height <= 100000) return { width, height };
    }
  }
  const size = nativeImage.createFromDataURL(dataUrl).getSize();
  if (!size.width || !size.height) throw new Error("原稿图像无法解码。");
  return size;
}

/** Remove an isolated printed option marker without narrowing the drawing's
 * rectangle and losing detached axis labels. All other pixels are retained. */
export function maskCropPrefix(image: Electron.NativeImage, crop: PixelRect, prefix: PixelRect): Electron.NativeImage {
  const size = image.getSize();
  const left = Math.max(0, Math.floor((prefix.x - crop.x) * size.width / crop.width));
  const top = Math.max(0, Math.floor((prefix.y - crop.y) * size.height / crop.height));
  const right = Math.min(size.width, Math.ceil((prefix.x + prefix.width - crop.x) * size.width / crop.width));
  const bottom = Math.min(size.height, Math.ceil((prefix.y + prefix.height - crop.y) * size.height / crop.height));
  if (right <= left || bottom <= top || prefix.width * prefix.height > crop.width * crop.height * .1
    || (right - left) * (bottom - top) > size.width * size.height * .1
    || !(right <= size.width * .25 || bottom <= size.height * .2 || top >= size.height * .8))
    throw new Error("选项前缀区域必须是裁图外围的独立小块，不能遮去图内内容。");
  const pixels = Buffer.from(image.toBitmap());
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) pixels.fill(0, (y * size.width + x) * 4, (y * size.width + x + 1) * 4);
  return nativeImage.createFromBitmap(pixels, size);
}

/** Judge ink against nearby paper, so photographed grey paper and gradual
 * shadows do not become one page-sized connected stroke. Source pixels stay
 * untouched; this mask is only used to inspect crop boundaries. */
export function sourceInk(pixels: Uint8Array, size: { width: number; height: number }) {
  const { width, height } = size, stride = width + 1;
  const tones = new Uint8Array(width * height), sums = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const at = y * width + x, offset = at * 4;
      const tone = pixels[offset + 3] > 32 ? Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]) : 255;
      tones[at] = tone; row += tone;
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
    }
  }
  return (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const tone = tones[y * width + x];
    if (tone >= 180) return false;
    const left = Math.max(0, x - 15), top = Math.max(0, y - 15), right = Math.min(width, x + 16), bottom = Math.min(height, y + 16);
    const mean = (sums[bottom * stride + right] - sums[top * stride + right] - sums[bottom * stride + left] + sums[top * stride + left]) / ((right - left) * (bottom - top));
    return tone < Math.min(180, mean - Math.max(16, mean * .2));
  };
}

/** Pixel edges as a whole-page box; a crop touching the right or bottom edge must not come out a hair past 1000. */
function pageBox(left: number, top: number, right: number, bottom: number, size: { width: number; height: number }): ImportBox {
  const x = left / size.width * 1000, y = top / size.height * 1000;
  return [x, y, Math.min((right - left) / size.width * 1000, 1000 - x), Math.min((bottom - top) / size.height * 1000, 1000 - y)];
}

/** Pillow-compatible [left, top, right, bottom], with exclusive right/bottom. */
export function pixelCropBox(box: PixelBox, size: { width: number; height: number }): ImportBox {
  if (!Array.isArray(box) || box.length !== 4 || box.some(value => !Number.isInteger(value))) throw new Error("裁框必须是四个整数像素：[left, top, right, bottom]。");
  const [left, top, right, bottom] = box;
  if (left < 0 || top < 0 || right > size.width || bottom > size.height || right <= left || bottom <= top) throw new Error("裁框超出原稿或没有面积，请根据 sourcePixelSize 重新选择。");
  return pageBox(left, top, right, bottom, size);
}

/** A separate inspection image; red bounds never alter the saved source crop. */
export function cropContextBitmap(pixels: Uint8Array, size: { width: number; height: number }, crop: PixelRect, neighbors: PixelRect[] = []) {
  const padding = Math.max(48, Math.min(96, Math.ceil(Math.max(crop.width, crop.height) * .2)));
  let x = Math.max(0, crop.x - padding), y = Math.max(0, crop.y - padding);
  let rightEdge = Math.min(size.width, crop.x + crop.width + padding), bottomEdge = Math.min(size.height, crop.y + crop.height + padding);
  // Another retained figure is not evidence of a missing label in this one.
  // Keep the intervening whitespace and all current pixels, while excluding
  // already-owned neighboring drawings from the detail comparison.
  for (const other of neighbors) {
    if (Math.min(other.x + other.width, crop.x + crop.width) > Math.max(other.x, crop.x)) {
      if (other.y + other.height <= crop.y) y = Math.max(y, other.y + other.height);
      if (other.y >= crop.y + crop.height) bottomEdge = Math.min(bottomEdge, other.y);
    }
    if (Math.min(other.y + other.height, crop.y + crop.height) > Math.max(other.y, crop.y)) {
      if (other.x + other.width <= crop.x) x = Math.max(x, other.x + other.width);
      if (other.x >= crop.x + crop.width) rightEdge = Math.min(rightEdge, other.x);
    }
  }
  const width = rightEdge - x, height = bottomEdge - y;
  const bitmap = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * size.width + x) * 4;
    bitmap.set(pixels.subarray(start, start + width * 4), row * width * 4);
  }
  const left = crop.x - x, top = crop.y - y, right = left + crop.width, bottom = top + crop.height;
  // Draw immediately outside the crop so nearby detached labels stay visible.
  for (let row = Math.max(0, top - 2); row < Math.min(height, bottom + 2); row++) for (let col = Math.max(0, left - 2); col < Math.min(width, right + 2); col++) {
    if (row >= top && row < bottom && col >= left && col < right) continue;
    const offset = (row * width + col) * 4;
    bitmap[offset] = 40; bitmap[offset + 1] = 40; bitmap[offset + 2] = 230; bitmap[offset + 3] = 255;
  }
  return { bitmap, rect: { x, y, width, height }, dataUrl: nativeImage.createFromBitmap(bitmap, { width, height }).toDataURL() };
}

/** Equivalent to Pillow's size check and ImageChops.difference(...).getbbox(). */
export function cropAssetMatches(source: Electron.NativeImage, rect: PixelRect, bytes: Uint8Array): boolean {
  const expected = source.crop(rect), actual = nativeImage.createFromBuffer(Buffer.from(bytes));
  const a = actual.getSize(), b = expected.getSize();
  return a.width === b.width && a.height === b.height && Buffer.from(actual.toBitmap()).equals(Buffer.from(expected.toBitmap()));
}

/** Overlapping whitespace is harmless; repeating another owner's drawing is not. */
export function overlappingCropInk(pixels: Uint8Array, size: { width: number; height: number }, figures: { id: string; owner: string; rect: PixelRect }[]): [string, string][] {
  const ink = sourceInk(pixels, size);
  const count = (rect: PixelRect) => {
    let total = 0;
    for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
      if (ink(x, y)) total++;
    }
    return total;
  };
  const inkCounts = new Map<string, number>();
  const collisions: [string, string][] = [];
  for (let i = 0; i < figures.length; i++) for (let j = i + 1; j < figures.length; j++) {
    const a = figures[i], b = figures[j];
    if (a.owner === b.owner) continue;
    const x = Math.max(a.rect.x, b.rect.x), y = Math.max(a.rect.y, b.rect.y);
    const width = Math.min(a.rect.x + a.rect.width, b.rect.x + b.rect.width) - x;
    const height = Math.min(a.rect.y + a.rect.height, b.rect.y + b.rect.height) - y;
    if (width <= 0 || height <= 0) continue;
    const shared = count({ x, y, width, height });
    if (shared < 8) continue;
    for (const figure of [a, b]) if (!inkCounts.has(figure.id)) inkCounts.set(figure.id, count(figure.rect));
    if (shared >= Math.min(inkCounts.get(a.id)!, inkCounts.get(b.id)!) * .1) collisions.push([a.id, b.id]);
  }
  return collisions;
}

/**
 * Pages decoded lately. A page's figures are checked, bounded and cropped one after another, and decoding the same page
 * PNG for each was most of that work on the main process. The images are never changed in place (crop makes a new one).
 */
const decodedPages = new Map<string, Electron.NativeImage>();
const DECODED_PAGES = 6;
function decodePage(dataUrl: string): Electron.NativeImage {
  const cached = decodedPages.get(dataUrl);
  if (cached) { decodedPages.delete(dataUrl); decodedPages.set(dataUrl, cached); return cached; }
  const image = nativeImage.createFromDataURL(dataUrl);
  if (!image.getSize().width) return image;
  decodedPages.set(dataUrl, image);
  if (decodedPages.size > DECODED_PAGES) decodedPages.delete(decodedPages.keys().next().value!);
  return image;
}

/** A box in thousandths of a page as pixels of its image. */
export function cropPixels(box: ImportBox, size: { width: number; height: number }): PixelRect {
  const x = Math.min(size.width - 1, Math.round(box[0] * size.width / 1000)), y = Math.min(size.height - 1, Math.round(box[1] * size.height / 1000));
  return { x, y, width: Math.min(size.width - x, Math.max(1, Math.round(box[2] * size.width / 1000))), height: Math.min(size.height - y, Math.max(1, Math.round(box[3] * size.height / 1000))) };
}

export function importCropRect(dataUrl: string, box: ImportBox): { image: Electron.NativeImage; size: { width: number; height: number }; rect: PixelRect } {
  assertImportBox(box);
  const image = decodePage(dataUrl);
  const size = image.getSize();
  if (!size.width || !size.height) throw new Error("原稿图像无法解码。");
  return { image, size, rect: cropPixels(box, size) };
}

/** Detect strokes that cross the exact requested crop boundary. Ignore isolated
 * scan dust; never silently enlarge a reviewed crop into adjacent content. */
export function cutCropEdges(source: Uint8Array | Ink, size: { width: number; height: number }, rect: PixelRect): string[] {
  return crossedInkEdges(typeof source === "function" ? source : sourceInk(source, size), rect);
}

function crossedInkEdges(ink: Ink, rect: PixelRect): string[] {
  const { x, y, width: w, height: h } = rect;
  const continues = (x: number, y: number, dx: number, dy: number) => {
    let points = [[x, y]];
    for (let step = 0; step < 4; step++) {
      const next = new Map<string, number[]>();
      for (const [px, py] of points) for (let offset = -1; offset <= 1; offset++) {
        const nx = px + dx + (dy ? offset : 0), ny = py + dy + (dx ? offset : 0);
        if (ink(nx, ny)) next.set(`${nx},${ny}`, [nx, ny]);
      }
      points = [...next.values()];
      if (!points.length) return false;
    }
    return true;
  };
  const crosses = (count: number, point: (i: number) => [number, number, number, number]) => {
    let shared = 0;
    for (let i = 0; i < count; i++) {
      const [a, b, c, d] = point(i);
      if (!ink(a, b)) continue;
      if (ink(c, d) && ++shared >= 3) return true;
      const dx = c - a, dy = d - b;
      for (let offset = -1; offset <= 1; offset++) {
        const nx = c + (dy ? offset : 0), ny = d + (dx ? offset : 0);
        if (ink(nx, ny) && continues(a, b, -dx, -dy) && continues(nx, ny, dx, dy)) return true;
      }
    }
    return shared >= 3;
  };
  return [
    crosses(h, i => [x, y + i, x - 1, y + i]) && "left",
    crosses(h, i => [x + w - 1, y + i, x + w, y + i]) && "right",
    crosses(w, i => [x + i, y, x + i, y - 1]) && "top",
    crosses(w, i => [x + i, y + h - 1, x + i, y + h]) && "bottom"
  ].filter((side): side is string => !!side);
}

/** Before visual review, complete a stroke clipped by coordinate rounding.
 * Only add nearby original pixels, within a small bound; never trim content.
 * Larger corrections still require choosing a new crop against the source. */
export function completeCropStrokes(source: Uint8Array | Ink, size: { width: number; height: number }, rect: PixelRect, limit = 16): PixelRect | undefined {
  const ink = typeof source === "function" ? source : sourceInk(source, size);
  let current = { ...rect };
  // Curved letters may cross an edge through only a couple of pixels. Use
  // the same connected strokes as the final check, within the same bound.
  const extending = connectedInk(ink, size, rect).filter(part => part.extendsRegion);
  const left = Math.min(rect.x, ...extending.map(part => part.rect.x));
  const top = Math.min(rect.y, ...extending.map(part => part.rect.y));
  const right = Math.max(rect.x + rect.width, ...extending.map(part => part.rect.x + part.rect.width));
  const bottom = Math.max(rect.y + rect.height, ...extending.map(part => part.rect.y + part.rect.height));
  const extended = Math.max(rect.x - left, rect.y - top, right - rect.x - rect.width, bottom - rect.y - rect.height);
  if (extended > limit) return undefined;
  current = { x: left, y: top, width: right - left, height: bottom - top };
  for (let step = extended; step <= limit; step++) {
    const edges = crossedInkEdges(ink, current);
    if (!edges.length) {
      // Leave a small source-pixel margin around edge-touching ink. A stroke
      // ending exactly at a low-resolution boundary can be clipped when the
      // same region is rendered again at print resolution.
      const touches = (horizontal: boolean, position: number) => {
        const start = horizontal ? current.x : current.y, length = horizontal ? current.width : current.height;
        for (let point = start; point < start + length; point++) {
          if (horizontal ? ink(point, position) : ink(position, point)) return true;
        }
        return false;
      };
      const left = touches(false, current.x) || touches(false, current.x + Math.min(1, current.width - 1)) ? Math.max(0, current.x - 3) : current.x;
      const top = touches(true, current.y) || touches(true, current.y + Math.min(1, current.height - 1)) ? Math.max(0, current.y - 3) : current.y;
      const right = touches(false, current.x + current.width - 1) || touches(false, current.x + Math.max(0, current.width - 2)) ? Math.min(size.width, current.x + current.width + 3) : current.x + current.width;
      const bottom = touches(true, current.y + current.height - 1) || touches(true, current.y + Math.max(0, current.height - 2)) ? Math.min(size.height, current.y + current.height + 3) : current.y + current.height;
      return { x: left, y: top, width: right - left, height: bottom - top };
    }
    const left = edges.includes("left") ? 1 : 0, top = edges.includes("top") ? 1 : 0;
    const right = edges.includes("right") ? 1 : 0, bottom = edges.includes("bottom") ? 1 : 0;
    current = { x: current.x - left, y: current.y - top, width: current.width + left + right, height: current.height + top + bottom };
  }
  return undefined;
}

/** Remove large, uniformly white outer margins only. Even very pale marks
 * and detached labels constrain the bounds; grey photographed paper stays. */
export function trimCropWhiteMargins(pixels: Uint8Array, size: { width: number; height: number }, rect: PixelRect): PixelRect {
  let left = rect.x + rect.width, right = rect.x, top = rect.y + rect.height, bottom = rect.y;
  for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
    const at = (y * size.width + x) * 4;
    if (pixels[at + 3] <= 32 || Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) >= 248) continue;
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (right <= left || bottom <= top) return rect;
  const horizontal = Math.max(12, rect.width * .15), vertical = Math.max(12, rect.height * .15);
  left = left - rect.x >= horizontal ? Math.max(rect.x, left - 3) : rect.x;
  right = rect.x + rect.width - right >= horizontal ? Math.min(rect.x + rect.width, right + 3) : rect.x + rect.width;
  top = top - rect.y >= vertical ? Math.max(rect.y, top - 3) : rect.y;
  bottom = rect.y + rect.height - bottom >= vertical ? Math.min(rect.y + rect.height, bottom + 3) : rect.y + rect.height;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Offer nearby whitespace boundaries for visual review, never apply them
 * automatically: an inward alternative may exclude a label and must be checked. */
export function cropWhitespaceAlternatives(pixels: Uint8Array, size: { width: number; height: number }, rect: PixelRect): PixelRect[] {
  const ink = sourceInk(pixels, size);
  const edges = crossedInkEdges(ink, rect);
  if (!edges.length) return [];
  const results: PixelRect[] = [];
  for (const direction of [-1, 1]) {
    let left = rect.x, top = rect.y, right = left + rect.width, bottom = top + rect.height;
    for (const edge of edges) {
      const horizontal = edge === "top" || edge === "bottom", start = horizontal ? rect.x : rect.y, length = horizontal ? rect.width : rect.height;
      const position = edge === "left" ? rect.x : edge === "right" ? rect.x + rect.width : edge === "top" ? rect.y : rect.y + rect.height;
      const sign = edge === "left" || edge === "top" ? -direction : direction;
      for (let distance = 1; distance <= 48; distance++) {
        const candidate = position + sign * distance, maximum = horizontal ? size.height : size.width;
        if (candidate < 2 || candidate >= maximum - 2 || direction < 0 && distance > (horizontal ? rect.height : rect.width) / 4) break;
        let count = 0;
        for (let point = start; point < start + length && count < 3; point++) for (let offset = -1; offset <= 1; offset++) {
          if (horizontal ? ink(point, candidate + offset) : ink(candidate + offset, point)) count++;
        }
        if (count >= 3) continue;
        if (edge === "left") left = candidate; else if (edge === "right") right = candidate;
        else if (edge === "top") top = candidate; else bottom = candidate;
        break;
      }
    }
    const next = { x: left, y: top, width: right - left, height: bottom - top };
    if (JSON.stringify(next) !== JSON.stringify(rect) && !crossedInkEdges(ink, next).length) results.push(next);
  }
  return results;
}

export type CropSide = "left" | "right" | "top" | "bottom";

/**
 * Moves each given side inward past body text left inside the crop, to the blank gap between that text and the
 * drawing. The text must be a narrow band at the side; a side whose first ink inward is wide, or that has no blank
 * gap after its ink, is not moved, and then nothing is returned.
 */
export function trimCropTextSides(pixels: Uint8Array, size: { width: number; height: number }, rect: PixelRect, sides: CropSide[]): PixelRect | undefined {
  const ink = sourceInk(pixels, size);
  let left = rect.x, top = rect.y, right = rect.x + rect.width, bottom = rect.y + rect.height;
  for (const side of new Set(sides)) {
    const horizontal = side === "top" || side === "bottom";
    const extent = horizontal ? bottom - top : right - left;
    const step = side === "left" || side === "top" ? 1 : -1;
    const from = side === "left" ? left : side === "right" ? right - 1 : side === "top" ? top : bottom - 1;
    const blank = (position: number) => {
      let count = 0;
      for (let point = horizontal ? left : top; point < (horizontal ? right : bottom) && count < 2; point++) if (horizontal ? ink(point, position) : ink(position, point)) count++;
      return count < 2;
    };
    let inked = -1, gap = -1, moved: number | undefined;
    for (let distance = 0; distance < extent / 3; distance++) {
      if (!blank(from + step * distance)) {
        if (inked < 0) inked = distance;
        // Body text left at a side is a line or two, or the ends of characters; a wider band is the drawing.
        if (distance - inked > Math.max(12, extent / 6)) break;
        gap = -1; continue;
      }
      if (inked < 0) continue;
      if (gap < 0) gap = distance;
      // Strokes of one character can be a few pixels apart; the gap before the drawing is wider. The side goes to
      // the middle of that gap: right beside the text, rendering the figure again at print resolution brings back
      // the edges of its glyphs.
      if (distance - gap >= 4) {
        let end = distance;
        while (end + 1 < extent / 3 && blank(from + step * (end + 1))) end++;
        moved = from + step * (gap + Math.floor((end - gap) / 2));
        break;
      }
    }
    if (moved === undefined) return undefined;
    if (side === "left") left = moved; else if (side === "right") right = moved + 1; else if (side === "top") top = moved; else bottom = moved + 1;
  }
  const next = { x: left, y: top, width: right - left, height: bottom - top };
  return next.width * next.height >= rect.width * rect.height * .4 && JSON.stringify(next) !== JSON.stringify(rect) ? next : undefined;
}

/**
 * Moves the bottom of an option's crop up past the option's own letter, printed under the drawing, to the middle of
 * the blank gap between them. The letter is all the ink below that gap: one mark under the drawing's middle, no taller
 * than a line of type and about as wide as "A.", where "图1" is wider. Anything else there is the drawing's own, and
 * then nothing is returned.
 */
export function trimCropOptionLetter(pixels: Uint8Array, size: { width: number; height: number }, rect: PixelRect): PixelRect | undefined {
  const marks = cropInkComponents(pixels, size, rect).map(component => {
    const { x, y, width, height } = component.rect;
    return { left: Math.max(x, rect.x), top: Math.max(y, rect.y), right: Math.min(x + width, rect.x + rect.width), bottom: Math.min(y + height, rect.y + rect.height) };
  }).filter(mark => mark.right > mark.left && mark.bottom > mark.top);
  // The marks below the first blank band up from the bottom. The dot of "A." is a few pixels from the letter.
  const ordered = [...marks].sort((a, b) => b.bottom - a.bottom);
  let edge = Infinity, gap = 0;
  const letter: typeof marks = [];
  for (const mark of ordered) {
    if (letter.length && edge - mark.bottom >= Math.max(4, (letter[0].bottom - edge) * .3)) { gap = edge - mark.bottom; break; }
    letter.push(mark);
    edge = Math.min(edge, mark.top);
  }
  const rest = marks.filter(mark => !letter.includes(mark));
  if (!rest.length || !gap) return undefined;
  const box = (items: typeof marks) => ({ left: Math.min(...items.map(m => m.left)), top: Math.min(...items.map(m => m.top)), right: Math.max(...items.map(m => m.right)), bottom: Math.max(...items.map(m => m.bottom)) });
  const mark = box(letter), drawing = box(rest);
  const width = mark.right - mark.left, height = mark.bottom - mark.top;
  // Body type is at least about a hundredth of the page and at most a few hundredths; a stroke's end, such as the last
  // dash of a dashed line, is thinner than any letter.
  const page = Math.max(size.width, size.height);
  if (height < page * .006 || height > page * .03 || width < height * .4 || width > height * 1.6 || gap < Math.max(3, height * .2)) return undefined;
  if (drawing.bottom - drawing.top < height * 1.5 || Math.abs((mark.left + mark.right) / 2 - (drawing.left + drawing.right) / 2) > (drawing.right - drawing.left) * .25) return undefined;
  return { x: rect.x, y: rect.y, width: rect.width, height: Math.round(mark.top - gap / 2) - rect.y };
}

export function adjustCropBox(rect: PixelRect, size: { width: number; height: number }, edges: { left?: number; top?: number; right?: number; bottom?: number }): ImportBox {
  const x = rect.x + Math.round(edges.left ?? 0), y = rect.y + Math.round(edges.top ?? 0);
  const right = rect.x + rect.width - Math.round(edges.right ?? 0), bottom = rect.y + rect.height - Math.round(edges.bottom ?? 0);
  if (x < 0 || y < 0 || right > size.width || bottom > size.height || right <= x || bottom <= y) throw new Error("调整后的裁框超出原稿或没有面积，请根据pagePixelSize和pixelRect重新计算。");
  return pageBox(x, y, right, bottom, size);
}

/** A page pixel, as [x, y] on the page image a figure is cropped from. */
export type PixelPoint = [number, number];
/** `seed` is one pixel of the component: erasing the component starts there. */
export interface InkComponent { id: number; rect: PixelRect; inkPixels: number; extendsRegion?: true; seed?: PixelPoint }

/** Offer the interiors of ruled grids as individual source crops. These are
 * candidates, never an automatic decision that a table is a set of choices. */
export function cropGridCells(pixels: Uint8Array, size: { width: number; height: number }, frames: InkComponent[]) {
  const ink = sourceInk(pixels, size);
  const result: { grid: number; row: number; column: number; rect: PixelRect }[] = [];
  for (const frame of frames) {
    const { x, y, width, height } = frame.rect;
    if (width < 80 || height < 40) continue;
    const lines = (horizontal: boolean) => {
      const across = horizontal ? width : height, length = horizontal ? height : width;
      const bands: { start: number; end: number }[] = [];
      for (let position = 0; position < length; position++) {
        let count = 0;
        for (let point = 0; point < across; point++) {
          if ([-1, 0, 1].some(delta => horizontal ? ink(x + point, y + position + delta) : ink(x + position + delta, y + point))) count++;
        }
        if (count < across * .9) continue;
        const last = bands.at(-1);
        if (last && position <= last.end + 2) last.end = position;
        else bands.push({ start: position, end: position });
      }
      return bands;
    };
    const rows = lines(true), columns = lines(false);
    if (rows.length < 3 || columns.length < 3 || rows.length > 9 || columns.length > 9
      || rows[0].start > 4 || columns[0].start > 4 || rows.at(-1)!.end < height - 5 || columns.at(-1)!.end < width - 5) continue;
    for (let row = 0; row < rows.length - 1; row++) for (let column = 0; column < columns.length - 1; column++) {
      const left = x + columns[column].end + 2, top = y + rows[row].end + 2;
      const right = x + columns[column + 1].start - 1, bottom = y + rows[row + 1].start - 1;
      if (right - left < 12 || bottom - top < 12) continue;
      let count = 0;
      for (let r = top; r < bottom; r++) for (let c = left; c < right; c++) if (ink(c, r)) count++;
      if (count < 8) continue;
      result.push({ grid: frame.id, row: row + 1, column: column + 1, rect: { x: left, y: top, width: right - left, height: bottom - top } });
    }
  }
  return result.slice(0, 32);
}

/** A curved character can cross a boundary by only one or two pixels, without
 * enough straight continuation for cutCropEdges. Follow its full source ink. */
export function cutCropComponentEdges(pixels: Uint8Array, size: { width: number; height: number }, rect: PixelRect): string[] {
  return componentEdges(cropInkComponents(pixels, size, rect), rect);
}

export function componentEdges(components: InkComponent[], rect: PixelRect): string[] {
  const parts = components.filter(component => component.extendsRegion).map(component => component.rect);
  return [parts.some(part => part.x < rect.x) && "left", parts.some(part => part.x + part.width > rect.x + rect.width) && "right",
    parts.some(part => part.y < rect.y) && "top", parts.some(part => part.y + part.height > rect.y + rect.height) && "bottom"].filter((side): side is string => !!side);
}

/** Disconnected parts of a drawing may have overlapping bounds. Offer their
 * union as another candidate; visual review still decides what belongs together. */
export function overlappingComponentGroups(components: InkComponent[]): number[][] {
  const pending = [...components], groups: number[][] = [];
  const overlaps = (a: PixelRect, b: PixelRect) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x)
    && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
  while (pending.length) {
    const group = [pending.shift()!];
    for (let index = 0; index < group.length; index++) {
      for (let next = pending.length - 1; next >= 0; next--) {
        if (overlaps(group[index].rect, pending[next].rect)) group.push(pending.splice(next, 1)[0]);
      }
    }
    groups.push(group.map(component => component.id).sort((a, b) => a - b));
  }
  return groups;
}

/** Source-pixel connected components help the agent locate exact strokes,
 * separate an option prefix from its drawing, and keep detached point labels. */
export function cropInkComponents(pixels: Uint8Array, size: { width: number; height: number }, rect: PixelRect, solidThreshold?: number): InkComponent[] {
  const ink = solidThreshold === undefined ? sourceInk(pixels, size) : (x: number, y: number) => {
    const at = (y * size.width + x) * 4;
    return pixels[at + 3] > 32 && Math.max(pixels[at], pixels[at + 1], pixels[at + 2]) < solidThreshold;
  };
  return connectedInk(ink, size, rect);
}

export function connectedInk(ink: Ink, size: { width: number; height: number }, rect: PixelRect): InkComponent[] {
  // Only seed strokes inside the crop. Follow them across the whole page, including parts outside the crop.
  const { width: w, height: h } = size;
  const seen = new Uint8Array(w * h), queue = new Int32Array(w * h);
  const found: Omit<InkComponent, "id">[] = [];
  for (let row = rect.y; row < rect.y + rect.height; row++) for (let col = rect.x; col < rect.x + rect.width; col++) {
    const start = row * w + col;
    if (seen[start] || !ink(col, row)) continue;
    let head = 0, tail = 1, left = w, right = 0, top = h, bottom = 0;
    queue[0] = start; seen[start] = 1;
    while (head < tail) {
      const at = queue[head++], x = at % w, y = Math.floor(at / w);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const a = x + dx, b = y + dy, i = b * w + a;
        if (a >= 0 && b >= 0 && a < w && b < h && !seen[i] && ink(a, b)) { seen[i] = 1; queue[tail++] = i; }
      }
    }
    if (tail >= 8) found.push({ rect: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, inkPixels: tail, ...(left < rect.x || top < rect.y || right >= rect.x + rect.width || bottom >= rect.y + rect.height ? { extendsRegion: true as const } : {}), seed: [col, row] });
  }
  return found.sort((a, b) => b.inkPixels - a.inkPixels).slice(0, 100).map((component, index) => ({ id: index + 1, ...component }));
}

/**
 * The ink components through the given page pixels, with the lighter edge pixels around them: what erasing another
 * figure's strokes from a crop takes away, where two drawings are printed interlocked and no rectangle keeps one
 * without the other. Ink not connected to them is never included, so the figure's own strokes stay whole however
 * close the others run. 1 marks a page pixel to erase.
 */
export function inkComponentsAt(pixels: Uint8Array, size: { width: number; height: number }, seeds: PixelPoint[]): Uint8Array {
  const { width: w, height: h } = size, ink = sourceInk(pixels, size);
  const erase = new Uint8Array(w * h), queue: number[] = [];
  let left = w, top = h, right = -1, bottom = -1;
  for (const [x, y] of seeds) if (ink(x, y) && !erase[y * w + x]) { erase[y * w + x] = 1; queue.push(y * w + x); }
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head], x = at % w, y = (at - x) / w;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const a = x + dx, b = y + dy, i = b * w + a;
      if (a >= 0 && b >= 0 && a < w && b < h && !erase[i] && ink(a, b)) { erase[i] = 1; queue.push(i); }
    }
  }
  // Pieces too small to be offered as strokes of their own (the prime of B′, a bit of a letter split off it) go with
  // the stroke printed right against them.
  if (right >= 0) {
    const near = 3, seen = new Uint8Array(w * h);
    for (let y = Math.max(0, top - near); y <= Math.min(h - 1, bottom + near); y++) for (let x = Math.max(0, left - near); x <= Math.min(w - 1, right + near); x++) {
      const start = y * w + x;
      if (erase[start] || seen[start] || !ink(x, y)) continue;
      const piece = [start];
      seen[start] = 1;
      // The whole piece is followed even past the size that rules it out, so none of it is taken for a piece later.
      for (let head = 0; head < piece.length; head++) {
        const at = piece[head], px = at % w, py = (at - px) / w;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const a = px + dx, b = py + dy, i = b * w + a;
          if (a >= 0 && b >= 0 && a < w && b < h && !erase[i] && !seen[i] && ink(a, b)) { seen[i] = 1; piece.push(i); }
        }
      }
      if (piece.length >= 8) continue;
      const touches = piece.some(at => {
        const px = at % w, py = (at - px) / w;
        for (let b = Math.max(0, py - near); b <= Math.min(h - 1, py + near); b++) for (let a = Math.max(0, px - near); a <= Math.min(w - 1, px + near); a++) if (erase[b * w + a]) return true;
        return false;
      });
      if (touches) for (const at of piece) erase[at] = 1;
    }
  }
  // A stroke's anti-aliased edge is lighter than ink: two pixels of it go with the stroke, so no grey outline is left.
  for (let pass = 0; pass < 2 && right >= 0; pass++) {
    left = Math.max(0, left - 1); top = Math.max(0, top - 1); right = Math.min(w - 1, right + 1); bottom = Math.min(h - 1, bottom + 1);
    const before = erase.slice();
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
      const at = y * w + x;
      if (!before[at] && !ink(x, y) && (x > 0 && before[at - 1] || x < w - 1 && before[at + 1] || y > 0 && before[at - w] || y < h - 1 && before[at + w])) erase[at] = 1;
    }
  }
  return erase;
}

/** How much of a crop's ink the erased strokes are, to refuse an erasure that would take the figure itself. */
export function erasedInkShare(pixels: Uint8Array, size: { width: number; height: number }, rect: PixelRect, erase: Uint8Array) {
  const ink = sourceInk(pixels, size);
  let total = 0, erased = 0;
  for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
    if (!ink(x, y)) continue;
    total++;
    if (erase[y * size.width + x]) erased++;
  }
  return { total, erased };
}

/** Page pixels with the erased strokes turned to paper, for checks of a crop's edges that must not see them. */
export function withoutErasedInk(pixels: Uint8Array, erase: Uint8Array): Uint8Array {
  const result = Uint8Array.from(pixels);
  for (let at = 0; at < erase.length; at++) if (erase[at]) result.fill(255, at * 4, at * 4 + 4);
  return result;
}

/** The part of a page's erase marks a crop covers, row by row, to keep beside the crop. */
export function cropEraseMarks(erase: Uint8Array, size: { width: number; height: number }, rect: PixelRect): Uint8Array {
  const marks = new Uint8Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y++) marks.set(erase.subarray((rect.y + y) * size.width + rect.x, (rect.y + y) * size.width + rect.x + rect.width), y * rect.width);
  return marks;
}

/**
 * Erases strokes from a crop of the page at any resolution, the crop drawn again from the PDF at print resolution
 * as well: each of its pixels takes the mark of the page pixel under it. Erased strokes become white paper, as the
 * crop is seen on the page; other pixels are kept as they are.
 */
export function eraseCropInk(image: Electron.NativeImage, crop: PixelRect, marks: Uint8Array): Electron.NativeImage {
  const size = image.getSize(), pixels = Buffer.from(image.toBitmap());
  for (let y = 0; y < size.height; y++) {
    const row = Math.min(crop.height - 1, Math.floor(y * crop.height / size.height)) * crop.width;
    for (let x = 0; x < size.width; x++) if (marks[row + Math.min(crop.width - 1, Math.floor(x * crop.width / size.width))]) pixels.fill(255, (y * size.width + x) * 4, (y * size.width + x) * 4 + 4);
  }
  return nativeImage.createFromBitmap(pixels, size);
}

export function cropComponentBox(components: InkComponent[], ids: number[], size: { width: number; height: number }): ImportBox {
  if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !components.some(component => component.id === id))) throw new Error("请选择已查看区域中存在的不同连通块编号。");
  const selected = components.filter(component => ids.includes(component.id)).map(component => component.rect);
  const x = Math.max(0, Math.min(...selected.map(r => r.x)) - 4), y = Math.max(0, Math.min(...selected.map(r => r.y)) - 4);
  const right = Math.min(size.width, Math.max(...selected.map(r => r.x + r.width)) + 4), bottom = Math.min(size.height, Math.max(...selected.map(r => r.y + r.height)) + 4);
  return pageBox(x, y, right, bottom, size);
}

/** Pale print is this much darker than the paper beside it; the grain of paper is not. */
const PALE_PRINT = 45;

/**
 * The tallest band of a page, in 0..1000 of its height, that holds printed ink none of an OCR reading's blocks covers.
 * A reading that stops partway down the page, without saying it is unfinished, leaves the rest of the questions out;
 * the gaps between a whole reading's blocks are blank paper. Only the page's middle is looked at, so margin strips
 * and binding marks do not count, and a row needs more than a speck of ink.
 *
 * Print on a blurred or faint scan is nowhere dark, and half a page of it went unseen. Where the words that were read are
 * as pale as that, so is what was not: it is told by the paper beside it, which can be in shade. On other pages only dark
 * ink counts, as a pale mark there is a watermark.
 */
export function uncoveredInkBand(pixels: Uint8Array, size: { width: number; height: number }, boxes: ImportBox[]): number {
  return uncoveredBand(pixels, size, boxes).height;
}

/** {@link uncoveredInkBand}, with where it begins. */
export function uncoveredBand(pixels: Uint8Array, size: { width: number; height: number }, boxes: ImportBox[]): { top: number; height: number } {
  const { width, height } = size;
  if (!width || !height) return { top: 0, height: 0 };
  const covered = new Uint8Array(height);
  for (const [, top, , boxHeight] of boxes) {
    // Blocks sit a little loose or tight on their lines; a small margin keeps line spacing from counting as a gap.
    const from = Math.max(0, Math.floor((top - 12) * height / 1000)), to = Math.min(height, Math.ceil((top + boxHeight + 12) * height / 1000));
    covered.fill(1, from, to);
  }
  const left = Math.floor(width * .12), right = Math.ceil(width * .88), step = Math.max(1, Math.floor((right - left) / 400));
  const first = Math.floor(height * .04), end = Math.ceil(height * .96), total = Math.ceil((right - left) / step);
  const dark = new Uint16Array(height), pale = new Uint16Array(height), tones = new Uint8Array(total), beside = 50;
  for (let y = first; y < end; y++) {
    for (let at = 0; at < total; at++) {
      const offset = (y * width + left + at * step) * 4;
      tones[at] = pixels[offset + 3] > 32 ? Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]) : 255;
      if (tones[at] < 140) dark[y]++;
    }
    for (let from = 0; from < total; from += beside) {
      const part = tones.slice(from, from + beside).sort(), paper = part[Math.floor(part.length * .8)];
      for (const tone of part) if (tone < paper - PALE_PRINT) pale[y]++;
    }
  }
  const sum = (rows: Uint16Array) => { let found = 0; for (let y = first; y < end; y++) if (covered[y]) found += rows[y]; return found; };
  const ink = sum(dark) < sum(pale) * .3 ? pale : dark;
  let longest = 0, run = 0, blank = 0, start = first, longestStart = first;
  const ended = () => { if (run > longest) { longest = run; longestStart = start; } };
  for (let y = first; y < end; y++) {
    const inked = !covered[y] && ink[y] / total > .01;
    // A band of questions has blank line spacing inside it; it ends at a long stretch of blank or covered rows.
    if (inked) { if (!run) start = y; run += blank + 1; blank = 0; }
    else if (run && ++blank > height * .03) { ended(); run = blank = 0; }
  }
  ended();
  return { top: Math.round(longestStart * 1000 / height), height: Math.round(longest * 1000 / height) };
}

/** {@link uncoveredBand} of a page image. */
export function uncoveredPageBand(dataUrl: string, boxes: ImportBox[]): { top: number; height: number } {
  const image = decodePage(dataUrl);
  return uncoveredBand(new Uint8Array(image.toBitmap()), image.getSize(), boxes);
}

/** {@link uncoveredInkBand} of a page image. */
export function uncoveredPageInk(dataUrl: string, boxes: ImportBox[]): number {
  const image = decodePage(dataUrl), size = image.getSize();
  return size.width && size.height ? uncoveredInkBand(new Uint8Array(image.toBitmap()), size, boxes) : 0;
}
