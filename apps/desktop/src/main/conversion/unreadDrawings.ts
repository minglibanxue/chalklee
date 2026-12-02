import type { OcrBox, OcrLayout } from "./ocrReference";
import { centredIn, joinRects, LARGE, layoutBox, pixelBox, type InkShape, type PageSize } from "./pageInk";

/** A place lower than this, in heights of type, is a line of something. */
const LEAST_HEIGHT = 4;
/** With more print than this outside what was read, a reading has left out words, and looking at it all takes long. */
const MOST_SHAPES = 1200;

/**
 * The drawings a reading left out, by the print outside all its blocks. OCR can read every word of a page and say
 * nothing of a chart on it, the same both times it is asked; the page then went to the model for that chart alone,
 * which cropped its other figures anew, and worse. Lines of words and tables are no drawings: what they say is missing.
 */
export function unreadDrawings(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number): OcrBox[] {
  const boxes = layouts.map(layout => pixelBox(layout.box, size)), margin = { x: size.width * .03, y: size.height * .03 };
  const open = shapes.filter(shape => (shape.ink >= 12 || shape.height >= type * .3) && shape.x >= margin.x && shape.x + shape.width <= size.width - margin.x
    && shape.y >= margin.y && shape.y + shape.height <= size.height - margin.y && !boxes.some(box => centredIn(shape, box, type * .5)));
  if (open.length > MOST_SHAPES) return [];
  return joinRects(open, type * 1.5, type * 1.5).flatMap(({ rect, items }) => {
    if (rect.height < type * LEAST_HEIGHT || rect.width < type * LEAST_HEIGHT) return [];
    // Strokes far longer than type's, as axes and outlines are.
    const large = items.filter(shape => Math.max(shape.width, shape.height) >= type * LARGE * 2);
    if (!large.length) return [];
    const spanned = (from: (shape: InkShape) => number, to: (shape: InkShape) => number) => Math.max(...large.map(to)) - Math.min(...large.map(from));
    if (spanned(shape => shape.y, shape => shape.y + shape.height) < rect.height * .4 || spanned(shape => shape.x, shape => shape.x + shape.width) < rect.width * .3) return [];
    const rules = large.filter(shape => shape.width >= rect.width * .8 && shape.height <= type * .5);
    const frame = large.some(shape => shape.width >= rect.width * .8 && shape.height >= rect.height * .6 && items.filter(item => item !== shape && centredIn(item, shape)).length > 30);
    if (rules.length >= 3 || frame) return [];
    // Rows of type that fill most of its width are words, beside a drawing or under it.
    const glyphs = items.filter(shape => shape.height >= type * .5 && shape.height <= type * 1.4 && shape.width <= type * 1.6);
    const rows = joinRects(glyphs, size.width, -type * .2).filter(row => row.items.reduce((sum, shape) => sum + shape.width, 0) >= rect.width * .5);
    if (rows.length > 1) return [];
    // The words around it are farther from it than this.
    const pad = type * .3, x = Math.max(0, rect.x - pad), y = Math.max(0, rect.y - pad);
    return [layoutBox({ x, y, width: Math.min(size.width, rect.x + rect.width + pad) - x, height: Math.min(size.height, rect.y + rect.height + pad) - y }, size)];
  });
}

/** The blocks with drawings among them: each before the nearest block under it, or after the nearest over it where that is nearer. */
export function withDrawings(layouts: readonly OcrLayout[], drawings: readonly OcrBox[]): OcrLayout[] {
  const result = [...layouts];
  drawings.forEach((box, at) => {
    const [x, y, width, height] = box;
    const beside = result.map((layout, index) => ({ index, over: y - (layout.box[1] + layout.box[3]), under: layout.box[1] - (y + height), across: Math.min(x + width, layout.box[0] + layout.box[2]) - Math.max(x, layout.box[0]) }))
      .filter(({ across }) => across > 0);
    const nearest = (side: "over" | "under") => beside.filter(item => item[side] >= -height / 2).sort((a, b) => a[side] - b[side])[0];
    const under = nearest("under"), over = nearest("over");
    const index = under && (!over || under.under <= over.over) ? under.index : over ? over.index + 1 : 0;
    result.splice(index, 0, { id: `unread_${at + 1}`, type: "image", box });
  });
  return result;
}
