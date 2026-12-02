import type { OcrBox, OcrLayout, OcrReference } from "./ocrReference";
import { centredIn, joinRects, layoutBox, pixelBox, type InkShape, type PageSize } from "./pageInk";

const MOST_PLACES = 6, MOST_SHAPES = 600;
/** What joins two figures, or the number of the part that begins beside one, the first of whose thin brackets can be too pale to find. */
const JOINS = /^(?:[或和与及、]|[（(]?\d{1,2}[）)])$/;

/** What begins an answer, a question or a part is never a figure's own label, as names of what it shows are. */
const BEGINS = /^\s*(?:【[^】]{1,8}】|\d{1,2}\s*[.．、](?!\d)|[（(]\s*\d{1,2}\s*[）)])\s*$/;
const isFigure = (layout: OcrLayout) => ["image", "chart"].includes(layout.type);
const shared = (a: OcrBox, b: OcrBox) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));

/**
 * The first reading's blocks with a label such as "【答案】" taken out of a figure's box and put before the figure, where
 * the second reading has the two apart and nothing is printed between them. Boxed into the figure, it was missing from
 * the words, and took the figure several rounds of repairs.
 */
export function wordsOutOfFigures(layouts: readonly OcrLayout[], second: OcrReference | undefined, shapes: readonly InkShape[], size: PageSize, type: number): OcrLayout[] {
  if (!second) return [...layouts];
  return layouts.flatMap((layout, at): OcrLayout[] => {
    if (!isFigure(layout)) return [layout];
    const label = second.layouts.find(item => item.type === "text" && BEGINS.test(item.text ?? "") && shared(item.box, layout.box) >= item.box[2] * item.box[3] * .8);
    if (!label || layouts.some(other => !isFigure(other) && other.text?.trim() && shared(other.box, label.box) > label.box[2] * label.box[3] * .3)) return [layout];
    if (!second.layouts.some(item => isFigure(item) && shared(item.box, layout.box) >= item.box[2] * item.box[3] * .7 && !shared(item.box, label.box))) return [layout];
    const rect = pixelBox(layout.box, size), words = pixelBox(label.box, size), inside = shapes.filter(shape => shape.ink >= 12 && centredIn(shape, rect, 2));
    const own = inside.filter(shape => centredIn(shape, words, type * .3)), others = inside.filter(shape => !own.includes(shape));
    if (!own.length || !others.length) return [layout];
    const end = Math.max(...own.map(shape => shape.x + shape.width)), start = Math.min(...others.map(shape => shape.x));
    const below = Math.max(...own.map(shape => shape.y + shape.height)), top = Math.min(...others.map(shape => shape.y));
    const text = { ...label, id: `label_${at + 1}` };
    if (start - end >= type * .3) {
      const x = (end + start) / 2;
      return [text, { ...layout, box: layoutBox({ ...rect, x, width: rect.x + rect.width - x }, size) }];
    }
    if (top - below >= type * .3) {
      const y = (below + top) / 2;
      return [text, { ...layout, box: layoutBox({ ...rect, y, height: rect.y + rect.height - y }, size) }];
    }
    return [layout];
  });
}

/** A part's number, "(2)". */
const PART = /^[（(]\d{1,2}[）)]$/;
/** A whole label: what is cut off from the rest of one can still be read with both brackets, "【答】". */
const LABEL = /^【(?:(?:第?\d{1,2}题)?(?:答案|解析|详解|分析|解答)|小问\d{1,2}详解)】$/;
const MOST_NUMBERS = 6;

/**
 * The blocks with a part's number, or a label such as "【答案】", taken out of the box of the figure to its right, where no
 * reading has it as words: "(2)" beside a graph. Left in, it was cut off with what is beside the figure, and its answer
 * stood with the part before. What stands alone at the left, apart from all of the figure, is read on its own (`read`).
 */
export async function numbersOutOfFigures(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number, read: (box: OcrBox) => Promise<string | undefined>): Promise<OcrLayout[]> {
  const found = layouts.flatMap((layout, index) => {
    if (!isFigure(layout)) return [];
    const rect = pixelBox(layout.box, size);
    // A bracket has hardly any ink, but is as tall as type.
    const inside = shapes.filter(shape => (shape.ink >= 12 || shape.height >= type * .6) && centredIn(shape, rect, 2)).sort((a, b) => a.x - b.x);
    let end = -Infinity, count = 0;
    while (count < inside.length && (!count || inside[count].x - end < type * .6)) { end = Math.max(end, inside[count].x + inside[count].width); count++; }
    const own = inside.slice(0, count), others = inside.slice(count);
    if (!own.length || own.length > 10 || !others.length) return [];
    const top = Math.min(...own.map(shape => shape.y)), bottom = Math.max(...own.map(shape => shape.y + shape.height)), left = own[0].x, middle = (top + bottom) / 2;
    const over = Math.min(...others.map(shape => shape.y)), under = Math.max(...others.map(shape => shape.y + shape.height));
    if (bottom - top > type * 1.7 || bottom - top < type * .6 || end - left > type * 5 || under - over < type * 3 || middle < over || middle > under) return [];
    const x = (end + Math.min(...others.map(shape => shape.x))) / 2, from = Math.max(0, left - type * 1.2);
    // Its brackets can be too pale to find.
    const box = layoutBox({ x: from, y: top - type * .4, width: x - from, height: bottom - top + type * .8 }, size);
    if (layouts.some(other => other !== layout && !isFigure(other) && other.text?.trim() && shared(other.box, box) > box[2] * box[3] * .3)) return [];
    return [{ index, box, figure: { ...layout, box: layoutBox({ ...rect, x, width: rect.x + rect.width - x }, size) } }];
  }).slice(0, MOST_NUMBERS);
  if (!found.length) return [...layouts];
  const words = await Promise.all(found.map(item => read(item.box))), result: OcrLayout[][] = layouts.map(layout => [layout]);
  found.forEach(({ index, box, figure }, at) => {
    const text = (words[at] ?? "").replace(/[$\s]/g, "");
    if (PART.test(text) || LABEL.test(text)) result[index] = [{ id: `number_${index + 1}`, type: "text", box, text }, figure];
  });
  return result.flat();
}

/** A choice, as far as its letter goes. */
const CHOICE = /^\s*([A-H])\s*[.．、]/;
/** The choices' blocks on a place's row to its left, the nearest first. */
const choicesBefore = (layouts: readonly OcrLayout[], [x, y, , height]: OcrBox) => layouts.filter(layout => layout.type === "text" && CHOICE.test(layout.text ?? "") && !layout.text!.includes("\n")
  && layout.box[0] + layout.box[2] <= x + 10 && y + height / 2 > layout.box[1] - 4 && y + height / 2 < layout.box[1] + layout.box[3] + 4).sort((a, b) => b.box[0] - a.box[0]);

/** Places of type that no block has and that stand apart from every block of words: beside figures on their row, or after the choices of one. */
export function strayWordPlaces(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number): OcrBox[] {
  const boxes = layouts.map(layout => pixelBox(layout.box, size));
  // A bracket has hardly any ink, but is as tall as type.
  const open = shapes.filter(shape => (shape.ink >= 12 || shape.height >= type * .6) && shape.x > size.width * .03 && shape.x + shape.width < size.width * .97 && shape.y > size.height * .03 && shape.y + shape.height < size.height * .9
    && !boxes.some(box => centredIn(shape, box, type * .6)));
  if (open.length > MOST_SHAPES) return [];
  const figures = boxes.filter((_box, at) => ["image", "chart"].includes(layouts[at].type));
  const places = joinRects(open, type * 3, type * .3).map(({ rect }) => rect).filter(rect => {
    if (rect.height < type * .6 || rect.height > type * 1.9 || rect.width < type * .5) return false;
    const middle = rect.y + rect.height / 2, onRow = (box: { y: number; height: number }) => middle > box.y && middle < box.y + box.height;
    const beside = boxes.filter((box, at) => !["image", "chart"].includes(layouts[at].type) && rect.x < box.x + box.width + type * 1.5 && rect.x + rect.width > box.x - type * 1.5);
    // Lines are closer to each other than this: what is over or under a row of choices says nothing of its last one.
    if (choicesBefore(layouts, layoutBox(rect, size)).length) return !beside.some(onRow);
    // Beside a figure, on its row: a label over or under one is the figure's.
    return rect.width <= type * 6 && figures.some(onRow) && !beside.some(box => rect.y < box.y + box.height + type * 1.5 && rect.y + rect.height > box.y - type * 1.5);
  });
  return places.length > MOST_PLACES ? [] : places.map(({ x, y, width, height }) => layoutBox({ x: Math.max(0, x - type), y: Math.max(0, y - type * .6), width: width + type * 2, height: height + type * 1.2 }, size));
}

/**
 * The blocks with the words that stand alone beside figures, which OCR leaves out of a row such as "(4) figure 或 figure
 * (5)", where each is read on its own (`read`, given its place on the page). Only what joins figures or begins a part is
 * taken: anything else there is a label, which belongs to its figure. So is the choice left out at the end of a row of
 * them, where its letter is the next after the one to its left.
 */
export async function withStrayWords(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number, read: (box: OcrBox) => Promise<string | undefined>): Promise<OcrLayout[]> {
  const places = strayWordPlaces(layouts, shapes, size, type);
  if (!places.length) return [...layouts];
  const words = await Promise.all(places.map(read)), result = [...layouts];
  places.forEach((box, at) => {
    const choice = (words[at] ?? "").replace(/\s*\n\s*/g, " ").trim(), before = choicesBefore(result, box)[0];
    if (before && CHOICE.exec(choice)?.[1].charCodeAt(0) === CHOICE.exec(before.text!)![1].charCodeAt(0) + 1) {
      result.splice(result.indexOf(before) + 1, 0, { id: `stray_${at + 1}`, type: "text", box, text: choice });
      return;
    }
    const read = choice.replace(/[$\s]/g, ""), text = /^\d/.test(read) ? `(${read}` : read;
    if (!JOINS.test(text)) return;
    // After the figure to its left on its row, or before the one to its right.
    const [x, y, width, height] = box, middle = y + height / 2;
    const onRow = result.map((layout, index) => ({ layout, index })).filter(({ layout }) => ["image", "chart"].includes(layout.type) && middle > layout.box[1] && middle < layout.box[1] + layout.box[3]);
    const left = onRow.filter(({ layout }) => layout.box[0] < x).sort((a, b) => b.layout.box[0] - a.layout.box[0])[0], right = onRow.find(({ layout }) => layout.box[0] >= x);
    if (!left && !right) return;
    result.splice(left ? left.index + 1 : right!.index, 0, { id: `stray_${at + 1}`, type: "text", box: [x, y, width, height], text });
  });
  return result;
}
