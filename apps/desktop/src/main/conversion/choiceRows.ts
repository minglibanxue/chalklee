import type { OcrBox, OcrLayout } from "./ocrReference";
import { centredIn, joinRects, layoutBox, pixelBox, unionRect, type InkShape, type PageSize } from "./pageInk";
import type { PixelRect } from "./crop";

const LETTERS = "ABCDEFGH", MOST_ROWS = 8;
/** Fewer marks under a figure say nothing of choices; where OCR read the letters, two in a row are choices. */
const LEAST_CHOICES = 3, LEAST_READ = 2;
/** A choice's letter in a block of its own. */
const LETTER = /^[（(]?([A-H])[)）]?$/;
/** Choices in words, whose letters under the pictures only name them. */
const IN_WORDS = /^\s*[（(]?A[)）]?\s*[.．、]/;
const QUESTION = /^\s*\d{1,3}\s*[.．、]/;
const letterOf = (layout: OcrLayout) => LETTER.exec(layout.text?.trim() ?? "")?.[1];
const isFigure = (layout: OcrLayout) => ["image", "chart"].includes(layout.type);

interface ChoiceRow { pictures: OcrBox[]; letters: OcrBox[]; row: OcrBox }

/**
 * A figure's box as a row of pictures with something the size of a letter under the middle of each and nothing beside
 * those: where the pictures are, and their letters. A picture has nothing drawn over the gap to the next one, so points
 * named under one drawing are no such row.
 */
export function choiceRow(layout: OcrLayout, layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number, least = LEAST_CHOICES): ChoiceRow | undefined {
  const box = pixelBox(layout.box, size), others = layouts.filter(other => other !== layout).map(other => pixelBox(other.box, size));
  // The letters can be just under the box, and the box can reach into the line of words under them.
  const near = shapes.filter(shape => centredIn(shape, { ...box, height: box.height + type * 1.5 }, 2) && !others.some(other => centredIn(shape, other, type * .5)));
  const inside = near.filter(shape => shape.ink >= 12);
  if (inside.length <= least) return undefined;
  const lowest = inside.reduce((low, shape) => shape.y + shape.height > low.y + low.height ? shape : low), middle = lowest.y + lowest.height / 2;
  const onRow = inside.filter(shape => Math.abs(shape.y + shape.height / 2 - middle) <= type * .6);
  // A thin letter can be printed in two pieces.
  const letters = joinRects(onRow, type * .15, 0).map(({ rect }) => rect).sort((a, b) => a.x - b.x);
  if (letters.length < least || letters.length > LETTERS.length || letters.some(({ width, height }) => height < type * .5 || height > type * 1.2 || width < type * .4 || width > type * 1.3)) return undefined;
  const top = Math.min(...letters.map(letter => letter.y)), above = inside.filter(shape => !onRow.includes(shape)).sort((a, b) => a.x - b.x);
  if (above.some(shape => shape.y + shape.height > top + 2)) return undefined;
  const drawn = [above, withoutTopLine(above, type)].find(drawn => drawn.length && partedAt(drawn, letters, type)), cuts = drawn && partedAt(drawn, letters, type);
  if (!cuts) return undefined;
  // What was left out over the pictures leaves its points and commas out too.
  const highest = drawn!.length === above.length ? -Infinity : Math.min(...drawn!.map(shape => shape.y));
  const pictures: OcrBox[] = [];
  for (const [index, letter] of letters.entries()) {
    const left = cuts[index - 1]?.at ?? -Infinity, right = cuts[index]?.at ?? Infinity;
    const between = (shape: PixelRect) => shape.x + shape.width / 2 > left && shape.x + shape.width / 2 < right;
    const own = drawn!.filter(between);
    if (!own.length) return undefined;
    const main = unionRect(own), under = letter.x + letter.width / 2;
    if (main.height < type * 1.2 || under < main.x || under > main.x + main.width) return undefined;
    // An axis's "x" printed thin has as little ink as a speck, but stands by the drawing.
    const thin = near.filter(shape => shape.ink < 12 && between(shape) && shape.y >= highest && shape.y + shape.height < top && centredIn(shape, main, type * 1.5));
    const rect = unionRect([...own, ...thin]);
    // Nearer the letter than the drawing: a crop with ink in its last two rows is made a few pixels longer, to the letter.
    const beside = Math.min(type * .4, ...[cuts[index - 1], cuts[index]].flatMap(cut => cut ? [cut.gap / 2] : [])), below = Math.min(type * .4, Math.max(0, (top - rect.y - rect.height) * .7));
    pictures.push(layoutBox({ x: Math.max(0, rect.x - beside), y: Math.max(0, rect.y - type * .3), width: rect.width + beside * 2, height: rect.height + type * .3 + below }, size));
  }
  const row = unionRect(letters);
  return { pictures, letters: letters.map(letter => layoutBox(letter, size)),
    row: layoutBox({ x: Math.max(0, row.x - type), y: Math.max(0, row.y - type * .3), width: row.width + type * 2, height: row.height + type * .6 }, size) };
}

/** Where the pictures over a row of letters part: between two letters, the widest gap that nothing is drawn over. */
function partedAt(drawn: readonly PixelRect[], letters: readonly PixelRect[], type: number): { at: number; gap: number }[] | undefined {
  const cuts = letters.slice(1).map((letter, index) => {
    const from = letters[index].x + letters[index].width / 2, to = letter.x + letter.width / 2;
    let end = -Infinity, widest = { at: 0, gap: 0 };
    for (const shape of drawn) {
      const start = Math.min(to, shape.x), before = Math.max(from, end);
      if (start - before > widest.gap && end > -Infinity) widest = { at: (before + start) / 2, gap: start - before };
      end = Math.max(end, shape.x + shape.width);
    }
    return widest;
  });
  return cuts.some(cut => cut.gap < type * .4) ? undefined : cuts;
}

/** What is drawn without the line of words over it that its box reaches into: a row no taller than type, apart from the rest. */
function withoutTopLine(drawn: readonly InkShape[], type: number): InkShape[] {
  const ordered = [...drawn].sort((a, b) => a.y - b.y);
  let bottom = -Infinity;
  const next = ordered.findIndex(shape => { const apart = bottom > -Infinity && shape.y - bottom >= type * .3; bottom = Math.max(bottom, shape.y + shape.height); return apart; });
  const line = ordered.slice(0, Math.max(0, next));
  return line.length >= 3 && line.every(shape => shape.height <= type * 1.4) && unionRect(line).height <= type * 1.6 ? ordered.slice(next).sort((a, b) => a.x - b.x) : [];
}

/**
 * Rows of pictures OCR read with a letter under each, placed by their print. It boxes them a little to the side, with
 * the letter in the picture's box or a side of the picture left out: each was then looked at by a model, and cropped
 * again by one. Where the print is not as plain as that, a row stays as it was read.
 */
export function placeChoiceRows(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number): OcrLayout[] {
  const result = [...layouts];
  for (let start = 0; start + 1 < layouts.length; start++) {
    const pairs: { figure: number; letter: number }[] = [];
    for (let at = start; at + 1 < layouts.length && isFigure(layouts[at]); at += 2) {
      const letter = letterOf(layouts[at + 1]), box = layouts[at + 1].box, first = pairs.length ? layouts[pairs[0].letter] : undefined;
      if (!letter) break;
      // The next letter, on the same row.
      if (first && (letter !== LETTERS[LETTERS.indexOf(letterOf(first)!) + pairs.length] || Math.abs(box[1] + box[3] / 2 - first.box[1] - first.box[3] / 2) > first.box[3])) break;
      pairs.push({ figure: at, letter: at + 1 });
    }
    if (pairs.length < LEAST_READ) continue;
    const own = pairs.flatMap(({ figure, letter }) => [figure, letter]), whole = unionRect(own.map(at => pixelBox(layouts[at].box, size)));
    const row = choiceRow({ ...layouts[start], box: layoutBox({ ...whole, x: whole.x - type, width: whole.width + type * 2 }, size) }, layouts.filter((_layout, at) => at !== start && !own.includes(at)), shapes, size, type, LEAST_READ);
    if (row?.letters.length === pairs.length) pairs.forEach(({ figure, letter }, at) => {
      result[figure] = { ...layouts[figure], box: row.pictures[at] };
      result[letter] = { ...layouts[letter], box: row.letters[at] };
    });
    start += own.length - 1;
  }
  return result;
}

/**
 * The page's blocks with a question's row of pictures, which OCR now and then boxes as one with the letters under them
 * left out of its words, given as it boxes them otherwise: each picture, and its letter. What stands under the pictures
 * is read on its own (`read`), and only "A B C D" is taken. As one figure, the row had the whole page written anew by a
 * model to have its choices apart, and the places it gave their pictures were checked and repaired one after another.
 */
export async function withChoiceRows(layouts: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number, read: (box: OcrBox) => Promise<string | undefined>): Promise<OcrLayout[]> {
  const found = layouts.flatMap((layout, index) => {
    if (!isFigure(layout)) return [];
    const words = layouts.slice(index + 1).filter(other => !isFigure(other) && other.text?.trim()), next = words.findIndex(other => QUESTION.test(other.text!));
    if (words.slice(0, next < 0 ? 4 : next).some(other => IN_WORDS.test(other.text!))) return [];
    const row = choiceRow(layout, layouts, shapes, size, type);
    return row ? [{ index, ...row }] : [];
  }).slice(0, MOST_ROWS);
  if (!found.length) return placeChoiceRows(layouts, shapes, size, type);
  const words = await Promise.all(found.map(({ row }) => read(row))), result: OcrLayout[][] = layouts.map(layout => [layout]);
  found.forEach(({ index, pictures, letters }, at) => {
    if ((words[at] ?? "").replace(/\\(?:quad|qquad|text|mathrm)|[^A-Za-z0-9\u4e00-\u9fff]/g, "") !== LETTERS.slice(0, letters.length)) return;
    result[index] = pictures.flatMap((box, choice): OcrLayout[] => [{ ...layouts[index], id: `${layouts[index].id}_${choice + 1}`, box },
      { id: `letter_${index + 1}_${choice + 1}`, type: "text", box: letters[choice], text: LETTERS[choice] }]);
  });
  return placeChoiceRows(result.flat(), shapes, size, type);
}
