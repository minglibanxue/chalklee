import type { PixelRect } from "./crop";
import type { OcrBox } from "./ocrReference";
import type { ImportBox } from "./transcript";
import { layoutBox, pixelBox, unionRect, type PageSize } from "./pageInk";

/** A drawing near a figure's box: where it is, its pixels, how many of them are inside the box, and whether it goes on past what was looked at. */
interface Drawing { rect: PixelRect; pixels: number[]; inside: number; open: boolean }

const SMALLEST = 10;

/** How far a pixel is from the paper: how much darker, or how much colour it has. */
function unlikePaper(pixels: Uint8Array, at: number, paper: number): number {
  if (pixels[at + 3] <= 32) return 0;
  const low = Math.min(pixels[at], pixels[at + 1], pixels[at + 2]), high = Math.max(pixels[at], pixels[at + 1], pixels[at + 2]);
  return Math.max(paper - (low + high) / 2, (high - low) * 1.5);
}
/** Print and drawn lines, and the palest colour that can be told from paper: one is enough to find a drawing by, the other to see that nothing is there. */
const DRAWN = 90, PALEST = 22;

/** How light the paper is around a place: most of any page is paper. */
function paperAt(pixels: Uint8Array, size: PageSize, place: PixelRect): number {
  const light: number[] = [], step = Math.max(1, Math.floor(Math.sqrt(place.width * place.height / 4000)));
  for (let y = place.y; y < place.y + place.height; y += step) for (let x = place.x; x < place.x + place.width; x += step) {
    const at = (y * size.width + x) * 4;
    light.push((Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) + Math.max(pixels[at], pixels[at + 1], pixels[at + 2])) / 2);
  }
  return light.sort((a, b) => a - b)[Math.floor(light.length * .75)] ?? 255;
}

/** Everything drawn in a place, each joined of what touches or nearly does. */
function drawingsIn(far: (at: number) => number, size: PageSize, place: PixelRect, box: PixelRect, white: readonly PixelRect[]): Drawing[] {
  const { width, height } = place, mask = new Uint8Array(width * height), drawings: Drawing[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (far((place.y + y) * size.width + place.x + x) >= DRAWN) mask[y * width + x] = 1;
  for (const part of white) {
    for (let y = Math.max(0, Math.round(part.y) - place.y); y < Math.min(height, Math.round(part.y + part.height) - place.y); y++) for (let x = Math.max(0, Math.round(part.x) - place.x); x < Math.min(width, Math.round(part.x + part.width) - place.x); x++) mask[y * width + x] = 0;
  }
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    const found = [start];
    mask[start] = 2;
    let left = width, right = 0, top = height, bottom = 0, inside = 0;
    for (let next = 0; next < found.length; next++) {
      const at = found[next], x = at % width, y = (at - x) / width;
      if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
      if (place.x + x >= box.x && place.x + x < box.x + box.width && place.y + y >= box.y && place.y + y < box.y + box.height) inside++;
      for (let row = Math.max(0, y - 2); row <= Math.min(height - 1, y + 2); row++) for (let column = Math.max(0, x - 2); column <= Math.min(width - 1, x + 2); column++) {
        const other = row * width + column;
        if (mask[other] === 1) { mask[other] = 2; found.push(other); }
      }
    }
    if (found.length < SMALLEST) continue;
    drawings.push({ rect: { x: place.x + left, y: place.y + top, width: right - left + 1, height: bottom - top + 1 }, inside,
      pixels: found.map(at => (place.y + (at - at % width) / width) * size.width + place.x + at % width),
      open: left === 0 && place.x > 0 || top === 0 && place.y > 0 || right === width - 1 && place.x + width < size.width || bottom === height - 1 && place.y + height < size.height });
  }
  return drawings;
}

const meets = (a: PixelRect, b: PixelRect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
const sharedArea = (a: PixelRect, b: PixelRect) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const apart = (a: PixelRect, b: PixelRect) => Math.max(a.x - b.x - b.width, b.x - a.x - a.width, a.y - b.y - b.height, b.y - a.y - a.height);

/**
 * A figure's box, as it was given, put right at its edges, and the places in it to be made white. A model that looks at a
 * page is off by a few thousandths on each side, a different way each time: it cuts a drawing's edge, or takes in part
 * of what is beside it. A drawing that is mostly inside is taken whole: the box only grows. One that is mostly outside is
 * left out, where that takes nothing else with it, not even the palest colour, a dog's body or a dashed frame; or it is
 * made white, where it comes in from outside and is well away from the figure. Drawn tight around its lines, a box lost whatever was pale.
 * `words` has the places of blocks of words and the height of their type: what is no larger than that in one that is
 * mostly outside, such as a comma after a small picture, is not part of the figure when it stands apart from it. What is
 * in `white` is to be made white already. Undefined where the box is left as it is.
 */
export function fitCrop(pixels: Uint8Array, size: PageSize, given: PixelRect, words?: { places: readonly PixelRect[]; type: number }, white: readonly PixelRect[] = []): { rect: PixelRect; erase: PixelRect[] } | undefined {
  if (pixels.length < size.width * size.height * 4) return undefined;
  const x = Math.max(0, Math.round(given.x)), y = Math.max(0, Math.round(given.y));
  const box = { x, y, width: Math.min(size.width, Math.round(given.x + given.width)) - x, height: Math.min(size.height, Math.round(given.y + given.height)) - y };
  if (box.width < 8 || box.height < 8) return undefined;
  const reach = Math.round(Math.max(size.width * .02, Math.min(size.width * .06, Math.max(box.width, box.height) * .4)));
  const place = { x: Math.max(0, x - reach), y: Math.max(0, y - reach), width: 0, height: 0 };
  place.width = Math.min(size.width, x + box.width + reach) - place.x;
  place.height = Math.min(size.height, y + box.height + reach) - place.y;
  const paper = paperAt(pixels, size, place), far = (at: number) => unlikePaper(pixels, at * 4, paper);
  const drawings = drawingsIn(far, size, place, box, white), type = words?.type ?? size.width * .014;
  // How much of a drawing that goes on past what was looked at is inside cannot be told: it can be half of the figure.
  if (drawings.some(({ open, pixels: all, inside }) => open && inside >= all.length * .3)) return undefined;
  // Of a frame with two of its sides outside, most of the place is inside, but not most of its ink. A table's line around a
  // picture has next to none inside.
  const mostly = drawings.filter(({ rect, pixels: all, inside }) => inside >= all.length * .5 || inside >= all.length * .3 && sharedArea(rect, box) >= rect.width * rect.height * .6);
  const beside = words?.places.filter(line => meets(line, box) && sharedArea(line, box) < line.width * line.height * .5) ?? [];
  const letter = ({ rect }: Drawing) => Math.max(rect.width, rect.height) <= type * 1.4 && beside.some(line => sharedArea(rect, line) >= rect.width * rect.height * .7);
  const sure = mostly.filter(drawing => !letter(drawing));
  if (!sure.length) return undefined;
  // A foot is as small as a letter, but close to the leg; so are a die's spots, but on the die.
  const whole = unionRect(sure.map(drawing => drawing.rect));
  const own = mostly.filter(drawing => !letter(drawing) || meets(drawing.rect, whole) || sure.some(other => apart(drawing.rect, other.rect) < type * .4));
  const others = drawings.filter(drawing => !own.includes(drawing) && meets(drawing.rect, box));
  const figure = unionRect(own.map(drawing => drawing.rect));

  // Out to the whole of what is cut, with paper around it as far as half of the way to anything beside it.
  const outside = drawings.filter(drawing => !own.includes(drawing)).map(({ rect }) => rect), most = Math.max(3, Math.round(size.width * .004));
  const room = (gaps: number[]) => Math.min(most, ...gaps.filter(gap => gap >= 0).map(gap => Math.floor(gap / 2)));
  const across = outside.filter(rect => rect.y < figure.y + figure.height && rect.y + rect.height > figure.y), down = outside.filter(rect => rect.x < figure.x + figure.width && rect.x + rect.width > figure.x);
  let left = box.x, top = box.y, right = box.x + box.width, bottom = box.y + box.height;
  if (figure.x < left) left = Math.max(0, figure.x - room(across.map(rect => figure.x - rect.x - rect.width)));
  if (figure.y < top) top = Math.max(0, figure.y - room(down.map(rect => figure.y - rect.y - rect.height)));
  if (figure.x + figure.width > right) right = Math.min(size.width, figure.x + figure.width + room(across.map(rect => rect.x - figure.x - figure.width)));
  if (figure.y + figure.height > bottom) bottom = Math.min(size.height, figure.y + figure.height + room(down.map(rect => rect.y - figure.y - figure.height)));

  // In from what is beside it, where there is nothing else in what that leaves out.
  const theirs = new Set(others.flatMap(drawing => drawing.pixels)), erase: PixelRect[] = [];
  const empty = (from: number, to: number, above: number, below: number) => {
    let pale = 0;
    const most = Math.max(6, (to - from) * (below - above) * .002);
    for (let row = above; row < below; row++) for (let column = from; column < to; column++) {
      const at = row * size.width + column;
      if (far(at) < PALEST || theirs.has(at)) continue;
      // The soft edge of a stroke is part of it.
      if ([-2, -1, 1, 2].some(step => theirs.has(at + step) || theirs.has(at + step * size.width))) continue;
      if (++pale > most) return false;
    }
    return true;
  };
  for (const { rect, pixels: all, inside } of others) {
    if (!meets(rect, { x: left, y: top, width: right - left, height: bottom - top })) continue;
    const end = rect.x + rect.width, foot = rect.y + rect.height, half = (gap: number) => Math.min(3, Math.max(0, Math.floor(gap / 2)));
    const sides = [
      ...end < figure.x ? [{ cost: (end - left) * (bottom - top), run: () => empty(left, end + 1, top, bottom) && (left = end + 1 + half(figure.x - end - 1), true) }] : [],
      ...rect.x > figure.x + figure.width ? [{ cost: (right - rect.x) * (bottom - top), run: () => empty(rect.x, right, top, bottom) && (right = rect.x - half(rect.x - figure.x - figure.width), true) }] : [],
      ...foot < figure.y ? [{ cost: (foot - top) * (right - left), run: () => empty(left, right, top, foot + 1) && (top = foot + 1 + half(figure.y - foot - 1), true) }] : [],
      ...rect.y > figure.y + figure.height ? [{ cost: (bottom - rect.y) * (right - left), run: () => empty(left, right, rect.y, bottom) && (bottom = rect.y - half(rect.y - figure.y - figure.height), true) }] : []
    ].sort((a, b) => a.cost - b.cost);
    if (sides.some(side => side.run())) continue;
    // Only what comes in from outside: what is all in the box may be the figure's, whatever it looks like.
    if (inside < all.length && own.every(drawing => apart(rect, drawing.rect) >= type * .4)) erase.push({ x: rect.x - 2, y: rect.y - 2, width: rect.width + 4, height: rect.height + 4 });
  }
  const rect = { x: left, y: top, width: right - left, height: bottom - top };
  return rect.x === box.x && rect.y === box.y && rect.width === box.width && rect.height === box.height && !erase.length ? undefined : { rect, erase };
}

/** Where the blocks of words on a page are, in thousandths of it, and how tall their type is in pixels. */
export interface PageWords { places: OcrBox[]; type: number }

/** A figure's box and the places in it to be made white, as `fitCrop` fits them, in thousandths of the page. */
export function fitFigure(pixels: Uint8Array, size: PageSize, box: ImportBox, erase: readonly ImportBox[] = [], words?: PageWords): { box: ImportBox; erase: ImportBox[] } | undefined {
  const rects = (boxes: readonly ImportBox[]) => boxes.map(item => pixelBox(item, size));
  const fitted = fitCrop(pixels, size, pixelBox(box, size), words && { places: rects(words.places), type: words.type }, rects(erase));
  return fitted && { box: layoutBox(fitted.rect, size), erase: [...erase, ...fitted.erase.map(rect => layoutBox(rect, size))] };
}

/** Type is no larger than this many times its height; a drawing's shape is. */
const LETTER = 1.6;
const isLetter = (shape: PixelRect, type: number) => Math.max(shape.width, shape.height) <= type * LETTER;

/** What is left of a place without another: up to four of them. */
function without(place: PixelRect, taken: PixelRect): PixelRect[] {
  if (!sharedArea(place, taken)) return [place];
  const right = place.x + place.width, foot = place.y + place.height, top = Math.max(place.y, taken.y), bottom = Math.min(foot, taken.y + taken.height);
  return [
    { x: place.x, y: place.y, width: place.width, height: top - place.y }, { x: place.x, y: bottom, width: place.width, height: foot - bottom },
    { x: place.x, y: top, width: taken.x - place.x, height: bottom - top }, { x: taken.x + taken.width, y: top, width: right - taken.x - taken.width, height: bottom - top }
  ].filter(({ width, height }) => width > 1 && height > 1);
}

/**
 * What to make white in a figure's box where a place asked for goes through the figure: what is beside the drawing it
 * cuts, and not a corner of that. A place read a little off the page took the corner. A smudge or a
 * line of words joined up that is mostly in the place, and small in the figure, is what it was asked for. None where nothing is printed beside the drawing.
 */
export function spareDrawing(pixels: Uint8Array, shapes: readonly PixelRect[], size: PageSize, box: ImportBox, asked: ImportBox, type: number): ImportBox[] {
  const rect = pixelBox(box, size), left = pixelBox(asked, size), x = Math.max(0, Math.round(left.x)), y = Math.max(0, Math.round(left.y));
  const area = { x, y, width: Math.min(size.width, Math.round(left.x + left.width)) - x, height: Math.min(size.height, Math.round(left.y + left.height)) - y };
  const cut = shapes.filter(shape => {
    const all = shape.width * shape.height, shared = sharedArea(shape, area);
    return !isLetter(shape, type) && shared > 0 && (shared < all * .6 || all > rect.width * rect.height * .15) && sharedArea(shape, rect) >= all * .7;
  });
  if (area.width <= 0 || area.height <= 0 || !cut.length) return [asked];
  const paper = paperAt(pixels, size, area);
  const printed = (place: PixelRect) => {
    let count = 0;
    for (let row = place.y; row < place.y + place.height; row++) for (let column = place.x; column < place.x + place.width; column++) if (unlikePaper(pixels, (row * size.width + column) * 4, paper) >= PALEST && ++count > 6) return true;
    return false;
  };
  return cut.reduce<PixelRect[]>((places, { x, y, width, height }) => places.flatMap(place => without(place, { x: x - 2, y: y - 2, width: width + 4, height: height + 4 })), [area])
    .filter(printed).map(place => layoutBox(place, size));
}

/**
 * Whether a figure's box, asked for again, takes in nothing but words beside the figure: seen small in the preview, a whole
 * drawing looks as if a part of it were missing, and a wider box only adds the line of words under it.
 */
export function addsOnlyWords(shapes: readonly PixelRect[], size: PageSize, before: ImportBox, after: ImportBox, words: PageWords): boolean {
  const from = pixelBox(before, size), to = pixelBox(after, size), places = words.places.map(place => pixelBox(place, size));
  if (sharedArea(from, to) < from.width * from.height * .97) return false;
  return shapes.every(shape => {
    const area = shape.width * shape.height;
    return sharedArea(shape, to) - sharedArea(shape, from) <= area * .1 || isLetter(shape, words.type) && places.some(place => sharedArea(shape, place) >= area * .7);
  });
}
