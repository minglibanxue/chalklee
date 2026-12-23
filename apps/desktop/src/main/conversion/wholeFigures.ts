import type { PixelRect } from "./crop";
import type { OcrLayout } from "./ocrReference";
import { centredIn, layoutBox, pixelBox, unionRect, type InkShape, type PageSize } from "./pageInk";

/** How far from a drawing its own words are printed, such as an axis's numbers and name, in heights of the page's type. */
const LABEL_ACROSS = 1.1, LABEL_DOWN = .9;
/** A drawing completed is at most this many times what was boxed; more is a frame around other things, or another drawing. */
const MOST_GROWN = 3.5;
/** And at least this much of it: less, and some of the drawing is too pale to be seen as print. */
const LEAST_LEFT = .5;
/** The white left around a drawing, in heights of the type. */
const MARGIN = .15;
/** Of a drawing's shape, the least part in a box for the box to be that drawing's. */
const LEAST_IN = .3;
/** How much of a box a frame goes around for the box to be a part of what the frame holds. */
const FRAMED = .75;
/** What a drawing in a row is called, "(a)基于空间本底" or "图1", printed under it. */
const NAME = /^\s*(?:[（(]\s*(?:[a-h]|[一二三四甲乙丙丁])\s*[)）]|图\s*\d{0,2}\s*[a-h甲乙丙丁]?)[^\n。，,？?]{0,16}$/;
/** The letter of an option, on its own or before its words. */
const OPTION_LETTER = /^\s*[A-H]\s*(?:[.．、]|$)/, BARE_LETTER = /^\s*[A-H]\s*[.．、]?\s*$/;
/** What is taller and wider than this many heights of the type is drawn, whatever words were read around it. */
const LETTER = 1.6;
/** How far off its words a line's box can be, and the most between two characters of a line, in heights of the type. */
const ASKEW = .35, IN_LINE = .45;
/** The widest gap between two words of a line that runs on, in heights of the type. */
const IN_WORDS = 1.5;
/** How far from the middle of a line's words a mark of the line can be. */
const OFF_LINE = .75;

const right = (rect: PixelRect) => rect.x + rect.width, bottom = (rect: PixelRect) => rect.y + rect.height;
const shared = (a: PixelRect, b: PixelRect) => Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) * Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));
const area = (rect: PixelRect) => rect.width * rect.height;
const apart = (a: PixelRect, b: PixelRect) => ({ across: Math.max(a.x, b.x) - Math.min(right(a), right(b)), down: Math.max(a.y, b.y) - Math.min(bottom(a), bottom(b)) });
const sticksOut = (shape: PixelRect, rect: PixelRect) => shape.x < rect.x - 2 || shape.y < rect.y - 2 || right(shape) > right(rect) + 2 || bottom(shape) > bottom(rect) + 2;
const within = (inner: PixelRect, outer: PixelRect) => !sticksOut(inner, outer);
const isPicture = (layout: OcrLayout) => (layout.type === "image" || layout.type === "chart") && !layout.text;

/**
 * What is drawn on a page, and not a word of its text. A line beside a drawing often has its last characters outside the
 * box it was read from, so characters that follow on from a word are words too.
 */
function drawnShapes(shapes: readonly InkShape[], words: readonly PixelRect[], pictures: readonly PixelRect[], size: PageSize, type: number): InkShape[] {
  const letter = (shape: InkShape) => Math.min(shape.width, shape.height) <= type * LETTER;
  const read: InkShape[] = [], left = new Set<InkShape>();
  // A name under a drawing can reach into the box of the line below it, and is off the middle of that line's words.
  const middle = (shape: PixelRect) => shape.y + shape.height / 2;
  const lines = words.map(rect => {
    const inIt = rect.height < type * 2 ? shapes.filter(shape => letter(shape) && centredIn(shape, rect, type * ASKEW)).map(middle).sort((a, b) => a - b) : [];
    return { rect, middle: inIt.length > 4 ? inIt[inIt.length >> 1] : undefined };
  });
  for (const shape of shapes) if (letter(shape) && lines.some(line => centredIn(shape, line.rect, type * ASKEW) && (line.middle === undefined || Math.abs(middle(shape) - line.middle) <= type * OFF_LINE))) read.push(shape); else left.add(shape);
  const near = (shape: InkShape) => pictures.some(rect => { const { across, down } = apart(rect, shape); return across < type * 3 && down < type * 3; });
  const beside = [...left].filter(shape => Math.max(shape.width, shape.height) <= type * LETTER && near(shape)), queue = read.filter(near);
  for (let word = queue.pop(); word; word = queue.pop()) for (const shape of beside) {
    if (!left.has(shape)) continue;
    const { across, down } = apart(word, shape);
    if (across > type * IN_LINE || -down < Math.min(word.height, shape.height) * .5) continue;
    left.delete(shape); queue.push(shape);
  }
  return [...left].filter(shape => shape.width < size.width * .85 && shape.height < size.height * .85);
}

/**
 * Boxes that run on over the lines of text above or below a drawing, cut back to the drawing. Such a line runs into the box
 * from outside it without a gap, which a drawing's own names do not, and all that is printed past it is text as well.
 */
function withoutLinesBeside(all: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number): OcrLayout[] {
  const texts = all.filter(layout => !isPicture(layout) && layout.text?.trim()).map(layout => pixelBox(layout.box, size));
  const lines = texts.filter(rect => rect.height < type * 2).map(rect => ({ rect, words: shapes.filter(shape => centredIn(shape, rect, type * ASKEW)).sort((a, b) => a.x - b.x) }))
    .filter(({ words }) => words.length >= 5 && words.every((word, at) => !at || word.x - Math.max(...words.slice(0, at).map(right)) <= type * IN_WORDS));
  return all.map(layout => {
    if (!isPicture(layout)) return layout;
    const rect = pixelBox(layout.box, size), inside = shapes.filter(shape => shared(shape, rect) > 0);
    let top = rect.y, foot = bottom(rect);
    for (const { words } of lines) {
      const within = words.filter(word => centredIn(word, rect)).length;
      if (within < 3 || within === words.length) continue;
      const over = Math.min(...words.map(word => word.y)), under = Math.max(...words.map(bottom));
      const said = (shape: InkShape) => words.includes(shape) || texts.some(text => centredIn(shape, text, type * ASKEW));
      if (over > rect.y + rect.height * .4 && inside.every(shape => bottom(shape) <= over || said(shape))) foot = Math.min(foot, over - 1);
      else if (under < bottom(rect) - rect.height * .4 && inside.every(shape => shape.y >= under || said(shape))) top = Math.max(top, under + 1);
    }
    return top === rect.y && foot === bottom(rect) || foot - top < rect.height * .4 ? layout : { ...layout, box: layoutBox({ ...rect, y: top, height: foot - top }, size) };
  });
}

/**
 * OCR's boxes put right by the print where they cut through a drawing: a chart without its top, two charts side by side
 * each with half of the other's frame. Every shape drawn goes to the box that has most of it, a box is then as large as
 * its shapes and the words printed at them, and a box left with nothing of its own is dropped. Where that would take in
 * words that were read, run into another drawing or make far more of it than was boxed, the page's boxes are left as
 * they were read, for the check that looks at them.
 */
export function withWholeFigures(read: readonly OcrLayout[], shapes: readonly InkShape[], size: PageSize, type: number): OcrLayout[] {
  const all = withoutLinesBeside(read, shapes, size, type);
  // A row of drawings boxed as a whole and again one by one is looked at as a whole, unless each is an option's.
  const boxed = all.filter(isPicture).map(layout => ({ layout, rect: pixelBox(layout.box, size) }));
  // A letter by itself can be under its drawing; words that begin with one, among the drawings.
  const letters = all.filter(layout => OPTION_LETTER.test(layout.text ?? "")).map(layout => { const { x, y } = pixelBox(layout.box, size); return { x, y, width: type, height: type, pad: BARE_LETTER.test(layout.text!) ? type * 2 : 0 }; });
  const holds = (whole: PixelRect, part: PixelRect) => area(whole) > area(part) * 1.2 && shared(whole, part) > area(part) * .9;
  // The whole of a question's options is left to the check that tells it from them.
  const rows = new Set(boxed.filter(item => letters.some(letter => centredIn(letter, item.rect, letter.pad)) && boxed.filter(part => holds(item.rect, part.rect)).length > 1).map(item => item.layout));
  const inside = new Set(boxed.filter(item => boxed.some(other => !rows.has(other.layout) && holds(other.rect, item.rect))).map(item => item.layout));
  const layouts = all.filter(layout => !inside.has(layout) && !rows.has(layout)), pictures = layouts.filter(isPicture);
  if (!pictures.length) return [...all];
  const words = layouts.filter(layout => !isPicture(layout)).map(layout => pixelBox(layout.box, size));
  const rects = pictures.map(picture => pixelBox(picture.box, size));
  const drawn = drawnShapes(shapes, words, rects, size, type);
  // Drawings in one frame, divided by a line or not, were boxed one by one: the frame would be cut by every box. They are
  // one picture, unless a letter among them makes each an option.
  // A frame with more in it than the drawings and their names, such as a passage set in a box, is no picture.
  const names = layouts.filter(layout => !isPicture(layout) && NAME.test(layout.text ?? "")).map(layout => pixelBox(layout.box, size));
  const frame = drawn.find(shape => {
    const inIt = rects.filter(rect => shared(shape, rect) >= area(rect) * FRAMED);
    return inIt.length > 1 && inIt.reduce((sum, rect) => sum + shared(shape, rect), 0) >= area(shape) * FRAMED && !letters.some(letter => centredIn(letter, shape, type))
      && !words.some(word => centredIn(word, shape) && !inIt.some(rect => centredIn(word, rect)) && !names.some(name => name.x === word.x && name.y === word.y));
  });
  if (frame) {
    const framed = pictures.filter((_, index) => shared(frame, rects[index]) >= area(rects[index]) * FRAMED), margin = Math.max(3, Math.round(type * MARGIN));
    const x = Math.max(0, frame.x - margin), y = Math.max(0, frame.y - margin);
    const box = layoutBox({ x, y, width: Math.min(size.width, right(frame) + margin) - x, height: Math.min(size.height, bottom(frame) + margin) - y }, size);
    const named = (layout: OcrLayout) => !isPicture(layout) && NAME.test(layout.text ?? "") && centredIn(pixelBox(layout.box, size), frame);
    return withWholeFigures(all.flatMap(layout => layout === framed[0] ? [{ ...layout, box }] : framed.includes(layout) || named(layout) ? [] : [layout]), shapes, size, type);
  }
  const owner = new Map<InkShape, number>();
  for (const shape of drawn) {
    let best = -1, most = 0;
    rects.forEach((rect, index) => { const part = shared(rect, { ...shape, width: Math.max(1, shape.width), height: Math.max(1, shape.height) }); if (part > most) { most = part; best = index; } });
    if (best >= 0 && most >= area(shape) * LEAST_IN) owner.set(shape, best);
  }
  // A box is looked at where a shape of its own runs out of it, or one of another box or of none runs into it.
  const cut = rects.map((rect, index) => drawn.some(shape => shared(rect, shape) > 0 && (owner.get(shape) === index ? sticksOut(shape, rect) : sticksOut(shape, rect) && Math.max(shape.width, shape.height) > type * .5)));
  if (!cut.some(Boolean)) return [...all];
  const whole = rects.map((rect, index) => { const own = drawn.filter(shape => owner.get(shape) === index); return own.length ? unionRect(own) : undefined; });
  // What is printed at a drawing and in no box is its own: numbers at an axis, a name over a lane.
  const loose = new Set(drawn.filter(shape => !owner.has(shape) && Math.max(shape.width, shape.height) < type * 6));
  for (let grown = true; grown;) {
    grown = false;
    for (const shape of loose) {
      let best = -1, least = Infinity;
      whole.forEach((rect, index) => {
        if (!rect || !cut[index]) return;
        const { across, down } = apart(rect, shape);
        if (across > type * LABEL_ACROSS || down > type * LABEL_DOWN) return;
        const distance = Math.max(0, across) + Math.max(0, down);
        if (distance < least) { least = distance; best = index; }
      });
      if (best < 0) continue;
      whole[best] = unionRect([whole[best]!, shape]); loose.delete(shape); grown = true;
    }
  }
  const drawnIn = new Set(drawn), text = shapes.filter(shape => !drawnIn.has(shape));
  const margin = Math.max(3, Math.round(type * MARGIN));
  const settled = rects.map((rect, index): PixelRect | "dropped" | undefined => {
    if (!cut[index]) return rect;
    const found = whole[index];
    const others = whole.flatMap((other, at) => at !== index && other ? [cut[at] ? other : rects[at]] : []);
    // Nothing of it is its own: what it boxed is part of the drawings beside it.
    if (!found) return others.some(other => shared(other, rect) > area(rect) * .3) ? "dropped" : undefined;
    if (area(found) > area(rect) * MOST_GROWN || area(found) < area(rect) * LEAST_LEFT || others.some(other => shared(other, found) > 0)) return undefined;
    const x = Math.max(0, found.x - margin), y = Math.max(0, found.y - margin);
    const box = { x, y, width: Math.min(size.width, right(found) + margin) - x, height: Math.min(size.height, bottom(found) + margin) - y };
    // All that was boxed is still in it, nothing is cut by it, and no words are taken in that were not in it.
    if (drawn.some(shape => !within(shape, box) && (shared(shape, box) > 0 || owner.get(shape) === undefined && centredIn(shape, rect)))) return undefined;
    if (text.some(shape => shared(shape, box) > 0 && (!within(shape, box) || !centredIn(shape, rect)))) return undefined;
    return box;
  });
  const boxes = new Map(pictures.map((picture, index) => [picture, settled[index]]));
  // The parts of a whole stay where the whole could not be made of it.
  const kept = new Set([...inside].filter(layout => { const rect = pixelBox(layout.box, size); return !pictures.some((_, index) => { const box = settled[index]; return cut[index] && box && box !== "dropped" && shared(box, rect) > area(rect) * .7; }); }));
  return all.flatMap(layout => {
    if (rows.has(layout)) return [layout];
    if (inside.has(layout)) return kept.has(layout) ? [layout] : [];
    const box = boxes.get(layout);
    if (box === "dropped") return [];
    return box && box !== rects[pictures.indexOf(layout)] ? [{ ...layout, box: layoutBox(box, size) }] : [layout];
  });
}
