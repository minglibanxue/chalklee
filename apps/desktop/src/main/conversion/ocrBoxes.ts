import type { PixelRect } from "./crop";
import { readingTokens } from "./ocrReadings";
import type { OcrLayout, OcrReference } from "./ocrReference";
import { centredIn, joinRects, layoutBox, pixelBox, PRINT_SPACING, printedWidth, textWidth, unionRect, type InkShape, type PageSize } from "./pageInk";

const PARAGRAPHS = new Set(["text", "content", "reference"]);
const bottom = (rect: PixelRect) => rect.y + rect.height, right = (rect: PixelRect) => rect.x + rect.width;
const area = (rect: PixelRect) => rect.width * rect.height;
const overlap = (a: PixelRect, b: PixelRect) => Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) * Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));
const said = (text: string) => readingTokens(text).map(token => token.value).join("");

/**
 * Puts right the boxes that do not go with what was read in them, before anything is looked for outside them: a
 * picture boxed over the text of a page, a line boxed as wide as the page over what is printed beside it, and a
 * paragraph whose box ends above its last lines, which would be taken for lines nobody read.
 */
export function fitBoxes(layouts: readonly OcrLayout[], second: OcrReference | undefined, shapes: readonly InkShape[], size: PageSize, type: number): OcrLayout[] {
  const rectOf = (layout: OcrLayout) => pixelBox(layout.box, size);
  const kept = layouts.filter(layout => {
    const rect = rectOf(layout);
    if (layout.type !== "image" && layout.type !== "chart" || area(rect) < size.width * size.height * .3) return true;
    if (layouts.filter(other => other !== layout && centredIn(rectOf(other), rect)).length < 3) return true;
    return !!second?.layouts.some(other => other.type === layout.type && overlap(rectOf(other), rect) >= area(rect) * .8);
  });
  return kept.map(flat => {
    if (!flat.text || !PARAGRAPHS.has(flat.type) && flat.type !== "display_formula") return flat;
    // A box lower than its line shows half of every character.
    const thin = rectOf(flat), cut = thin.height > type * 1.1 ? [] : shapes.filter(shape => shape.ink >= 12 && shape.height >= type * .5 && shape.height <= type * 1.7
      && shape.x + shape.width / 2 > thin.x && shape.x + shape.width / 2 < right(thin) && Math.min(bottom(shape), bottom(thin)) - Math.max(shape.y, thin.y) >= shape.height * .25
      && !kept.some(other => other !== flat && centredIn(shape, rectOf(other), 2)));
    const layout = cut.length ? { ...flat, box: layoutBox(unionRect([thin, ...cut]), size) } : flat;
    if (!PARAGRAPHS.has(layout.type) || !layout.text) return layout;
    const rect = rectOf(layout), needed = textWidth(layout.text) * PRINT_SPACING, own = said(layout.text);
    // The same words in a smaller box that still has room for them are printed there.
    const tight = own.length >= 6 ? second?.layouts.find(other => other.text && PARAGRAPHS.has(other.type) && said(other.text) === own) : undefined;
    if (tight) {
      const small = rectOf(tight);
      if (area(small) < area(rect) * .75 && overlap(small, rect) >= area(small) * .85 && printedWidth(shapes, small, type) >= needed * .8) return { ...layout, box: tight.box };
    }
    let printed = printedWidth(shapes, rect, type);
    if (needed < 12 || needed <= printed * 1.2 + 2) return layout;
    const others = kept.filter(other => other !== flat).map(rectOf);
    const below = shapes.filter(shape => shape.ink >= 12 && shape.y + shape.height / 2 > bottom(rect) && bottom(shape) < size.height * .995
      && shape.x >= rect.x - type && right(shape) <= right(rect) + type && !others.some(other => centredIn(shape, other, 4)));
    let grown = rect, best = rect, off = needed - printed;
    for (const row of joinRects(below, 1e6, -type * .15).sort((a, b) => a.rect.y - b.rect.y)) {
      const next = unionRect([grown, row.rect]);
      if (row.rect.y - bottom(grown) > type * 1.6 || others.some(other => overlap(next, other) > area(other) * .1 + overlap(grown, other))) break;
      grown = next;
      printed = printedWidth(shapes, grown, type);
      // The last line is the one that brings what is printed closest to what was read.
      if (Math.abs(needed - printed) < Math.abs(off)) { best = grown; off = needed - printed; }
      if (printed > needed * 1.1 + 2) break;
    }
    return best !== rect && off <= needed * .17 + 2 ? { ...layout, box: layoutBox(best, size) } : layout;
  });
}

const HAN = "[\\u3400-\\u9fff]";
/** One sentence going on from another, "…条.所以…", a question that asks, or words that stop at a question's number. */
const NO_TITLE = new RegExp(`${HAN}\\s*[。.．；;]\\s*${HAN}|^\\s*\\d{1,3}\\s*[.．、].*[?？]\\s*$|${HAN}\\s*\\d{1,2}\\s*[.．、]\\s*$`);

const CHAPTER = /^\s*(?:#{1,6}\s+)?第\s*[\d一二三四五六七八九十百]{1,5}\s*[讲章节课编篇单部]/;

/**
 * A line taken for a title that cannot be one is text: under a title, what follows would no longer belong before it.
 * A speck can look like a full stop, "数.线段", so only a line in the type of the text around it is none.
 */
export function untitleLines(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number | undefined): OcrLayout[] {
  return layouts.map(layout => {
    if (layout.type !== "doc_title" && layout.type !== "paragraph_title" || !layout.text || !type || CHAPTER.test(layout.text) || !NO_TITLE.test(layout.text.trim())) return layout;
    const rect = pixelBox(layout.box, size);
    const heights = shapes.filter(shape => shape.ink >= 12 && shape.height >= type * .5 && centredIn(shape, rect, 2)).map(shape => shape.height).sort((a, b) => a - b);
    if (!heights.length || heights[Math.floor(heights.length * .75)] > type * 1.2) return layout;
    return { ...layout, type: "text", text: layout.text.replace(/^\s*#{1,6}\s+/, "") };
  });
}

/**
 * A picture's crop without a label its side cuts through: "(b)" printed before it is its number, read as text, and "(c)"
 * after it is the next picture's. A label is a letter or number in brackets, with nothing of the drawing level with it
 * between it and the side; the crop ends where the label starts.
 */
export function clearOfLabels(crop: PixelRect, shapes: readonly InkShape[], type: number, pixels: Uint8Array, size: PageSize): PixelRect {
  const end = crop.x + crop.width, foot = crop.y + crop.height;
  const small = shapes.filter(shape => shape.height >= type * .25 && shape.height <= type * 1.6 && shape.width <= type * 1.2 && shape.y + shape.height / 2 > crop.y && shape.y + shape.height / 2 < foot);
  /** Which way a tall narrow stroke bends: a bracket's middle stands out from its ends, and a straight stroke's does not. */
  const bend = (shape: InkShape): "(" | ")" | undefined => {
    if (shape.height < type * .75 || shape.width > type * .6 || shape.height < shape.width * 1.8) return undefined;
    const centre = (from: number, until: number) => {
      let sum = 0, count = 0;
      for (let y = shape.y + Math.floor(shape.height * from); y < shape.y + Math.ceil(shape.height * until); y++) for (let at = shape.x; at < shape.x + shape.width; at++) {
        const pixel = (y * size.width + at) * 4;
        if (Math.min(pixels[pixel], pixels[pixel + 1], pixels[pixel + 2]) < 140) { sum += at; count++; }
      }
      return count ? sum / count : NaN;
    };
    const out = centre(.3, .7) - (centre(0, .2) + centre(.8, 1)) / 2, least = Math.max(1, type * .05);
    return out <= -least ? "(" : out >= least ? ")" : undefined;
  };
  let { x } = crop, right = end;
  for (const opening of small.filter(shape => bend(shape) === "(")) {
    const level = small.filter(shape => shape !== opening && shape.x > opening.x && shape.x < opening.x + type * 2.4 && shape.y + shape.height > opening.y && shape.y < opening.y + opening.height).sort((a, b) => a.x - b.x);
    const closing = level.find(shape => bend(shape) === ")");
    if (!closing || closing === level[0] || level.indexOf(closing) > 3 || Math.abs(closing.y - opening.y) > type * .3) continue;
    const from = opening.x, to = closing.x + closing.width, beyond = (edge: number) => from < edge - 1 && to > edge + 1;
    const others = shapes.filter(shape => shape.height > type * .25 && (shape.x > to || shape.x + shape.width < from));
    const inside = (left: number, until: number) => others.some(shape => shape.x + shape.width > left && shape.x < until && shape.x >= crop.x - 1 && shape.x + shape.width <= end + 1 && shape.y + shape.height > crop.y && shape.y < foot);
    if (beyond(crop.x) && !inside(crop.x, to)) x = Math.max(x, to + 2);
    if (beyond(end) && !inside(from, end)) right = Math.min(right, from - 2);
  }
  return x === crop.x && right === end || right - x < crop.width * .6 ? crop : { ...crop, x, width: right - x };
}

/**
 * Pictures whose boxes run into each other, each with its own strokes again. A stroke that one box cuts and the other
 * has whole is the other's, and so is what stands among its strokes. A box inside another is left as it is.
 */
export function separatePictures(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize): OcrLayout[] {
  const out = [...layouts];
  const pictures = layouts.map((layout, index) => ({ layout, index })).filter(({ layout }) => layout.type === "image" || layout.type === "chart");
  for (const one of pictures) for (const other of pictures) {
    if (one.index >= other.index) continue;
    const first = pixelBox(out[one.index].box, size), second = pixelBox(out[other.index].box, size), shared = overlap(first, second);
    if (shared < Math.min(area(first), area(second)) * .03 || shared > Math.min(area(first), area(second)) * .8) continue;
    const whole = (shape: PixelRect, box: PixelRect) => shape.x >= box.x - 2 && right(shape) <= right(box) + 2 && shape.y >= box.y - 2 && bottom(shape) <= bottom(box) + 2;
    const near = shapes.filter(shape => whole(shape, first) || whole(shape, second));
    const only = (box: PixelRect, than: PixelRect) => near.filter(shape => whole(shape, box) && !whole(shape, than));
    const mine = only(first, second), theirs = only(second, first), both = near.filter(shape => whole(shape, first) && whole(shape, second));
    if (!mine.length || !theirs.length) continue;
    for (const shape of both) {
      const [a, b] = [unionRect(mine), unionRect(theirs)], inside = (box: PixelRect) => centredIn(shape, box);
      if (inside(b) === inside(a)) {
        const away = (box: PixelRect) => Math.max(0, box.y - bottom(shape), shape.y - bottom(box)) + Math.max(0, box.x - right(shape), shape.x - right(box));
        (away(b) < away(a) ? theirs : mine).push(shape);
      } else (inside(b) ? theirs : mine).push(shape);
    }
    const [a, b] = [unionRect(mine), unionRect(theirs)];
    // Drawings that really reach into each other cannot be parted by a straight side.
    if (overlap(a, b) > Math.min(area(a), area(b)) * .01) continue;
    const fit = (box: PixelRect) => layoutBox({ x: box.x - 3, y: box.y - 3, width: box.width + 6, height: box.height + 6 }, size);
    out[one.index] = { ...out[one.index], box: fit(a) };
    out[other.index] = { ...out[other.index], box: fit(b) };
  }
  return out;
}

/**
 * A picture's crop without words beside it that are read as text already, where their box runs into its side: nothing
 * of the drawing may be in that strip.
 */
export function clearOfWords(crop: PixelRect, words: readonly PixelRect[], shapes: readonly InkShape[]): PixelRect {
  let { x } = crop, end = right(crop);
  for (const block of words) {
    if (Math.min(bottom(block), bottom(crop)) - Math.max(block.y, crop.y) < block.height * .6) continue;
    const onlyWords = (from: number, to: number) => {
      const strip = shapes.filter(shape => right(shape) > from && shape.x < to && bottom(shape) > crop.y && shape.y < bottom(crop) && shape.x >= crop.x - 1 && right(shape) <= right(crop) + 1);
      return strip.length > 0 && strip.every(shape => centredIn(shape, block, 1));
    };
    if (block.x < crop.x && right(block) > x && right(block) < crop.x + crop.width * .35 && onlyWords(crop.x, right(block))) x = right(block) + 1;
    if (right(block) > right(crop) && block.x < end && block.x > crop.x + crop.width * .65 && onlyWords(block.x, right(crop))) end = block.x - 1;
  }
  return x === crop.x && end === right(crop) ? crop : { ...crop, x, width: end - x };
}
