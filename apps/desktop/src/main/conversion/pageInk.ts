import type { PixelRect } from "./crop";
import type { OcrBox, OcrLayout } from "./ocrReference";

/** One printed shape: strokes that touch each other, such as a character's radical or a whole drawing. */
export interface InkShape extends PixelRect {
  ink: number;
  /** For a long flat shape, how tall it is where it is tallest: a rule stays thin though it slopes across the scan. */
  thickest?: number;
}
export interface PageSize { width: number; height: number }

/**
 * Collects the dark pixels joined to one into the queue, takes them off the mask, and gives how many there are and what
 * they take up. A function of its own: inside the search for the next one, the engine now and then makes fast code for
 * these loops and throws it away again at every pixel, and a page takes seconds instead of milliseconds.
 */
function joinedPixels(mask: Uint8Array, queue: Int32Array, start: number, w: number, h: number): { count: number; left: number; right: number; top: number; bottom: number } {
  let head = 0, tail = 1, left = w, right = 0, top = h, bottom = 0;
  queue[0] = start; mask[start] = 0;
  while (head < tail) {
    const at = queue[head++], x = at % w, y = (at - x) / w;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
    for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) {
      const next = b * w + a;
      if (mask[next]) { mask[next] = 0; queue[tail++] = next; }
    }
  }
  return { count: tail, left, right, top, bottom };
}

/** Every printed shape on a page, specks left out. The pixels are Electron's: four bytes each, blue first. */
export function pageInkShapes(pixels: Uint8Array, size: PageSize, smallest = 8): InkShape[] {
  const { width: w, height: h } = size, mask = new Uint8Array(w * h), queue = new Int32Array(w * h), found: InkShape[] = [];
  for (let at = 0; at < mask.length; at++) if (pixels[at * 4 + 3] > 32 && Math.min(pixels[at * 4], pixels[at * 4 + 1], pixels[at * 4 + 2]) < 140) mask[at] = 1;
  for (let start = mask.indexOf(1); start >= 0; start = mask.indexOf(1, start + 1)) {
    const { count, left, right, top, bottom } = joinedPixels(mask, queue, start, w, h);
    if (count < smallest) continue;
    const shape: InkShape = { x: left, y: top, width: right - left + 1, height: bottom - top + 1, ink: count };
    if (shape.width >= 30 && shape.width >= shape.height * 3) {
      const highest = new Int32Array(shape.width).fill(h), lowest = new Int32Array(shape.width).fill(-1);
      for (let item = 0; item < count; item++) {
        const at = queue[item], x = at % w, y = (at - x) / w, column = x - left;
        if (y < highest[column]) highest[column] = y;
        if (y > lowest[column]) lowest[column] = y;
      }
      shape.thickest = highest.reduce((most, y, column) => Math.max(most, lowest[column] - y + 1), 0);
    }
    found.push(shape);
  }
  return found;
}

export const pixelBox = (box: OcrBox, size: PageSize): PixelRect => ({
  x: box[0] * size.width / 1000, y: box[1] * size.height / 1000, width: box[2] * size.width / 1000, height: box[3] * size.height / 1000
});
export const layoutBox = (rect: PixelRect, size: PageSize): OcrBox => [rect.x / size.width * 1000, rect.y / size.height * 1000, rect.width / size.width * 1000, rect.height / size.height * 1000];
export const unionRect = (rects: readonly PixelRect[]): PixelRect => {
  const x = Math.min(...rects.map(rect => rect.x)), y = Math.min(...rects.map(rect => rect.y));
  return { x, y, width: Math.max(...rects.map(rect => rect.x + rect.width)) - x, height: Math.max(...rects.map(rect => rect.y + rect.height)) - y };
};
/** Whether the middle of one rectangle lies in another, or within `pad` pixels of it. */
export const centredIn = (inner: PixelRect, outer: PixelRect, pad = 0): boolean => {
  const x = inner.x + inner.width / 2, y = inner.y + inner.height / 2;
  return x >= outer.x - pad && x <= outer.x + outer.width + pad && y >= outer.y - pad && y <= outer.y + outer.height + pad;
};
/** The distance between two spans; below zero, how far they overlap. */
const gapBetween = (a: number, aEnd: number, b: number, bEnd: number) => Math.max(a, b) - Math.min(aEnd, bEnd);

/** Joins rectangles no farther apart than the gaps, until none are left to join; a gap below zero asks them to overlap. */
export function joinRects<T extends PixelRect>(items: readonly T[], across: number, down: number): { rect: PixelRect; items: T[] }[] {
  const groups = items.map(item => ({ rect: { x: item.x, y: item.y, width: item.width, height: item.height } as PixelRect, items: [item] }));
  for (let joined = true; joined;) {
    joined = false;
    search: for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i].rect, b = groups[j].rect;
      if (gapBetween(a.x, a.x + a.width, b.x, b.x + b.width) > across || gapBetween(a.y, a.y + a.height, b.y, b.y + b.height) > down) continue;
      groups[i] = { rect: unionRect([a, b]), items: [...groups[i].items, ...groups[j].items] };
      groups.splice(j, 1);
      joined = true;
      break search;
    }
  }
  return groups;
}

const PICTURES = new Set(["image", "chart", "table"]);
const TITLES = new Set(["doc_title", "paragraph_title"]);
const FURNITURE = new Set(["header", "footer", "number", "header_image", "footer_image", "seal", "aside_text"]);
const isWords = (layout: OcrLayout) => !!layout.text && !PICTURES.has(layout.type) && !TITLES.has(layout.type) && !FURNITURE.has(layout.type);

/** How tall the page's type is, in pixels: a full Chinese character or a digit, whatever else the page has. */
export function typeHeight(shapes: readonly InkShape[], layouts: readonly OcrLayout[], size: PageSize, least = 20): number | undefined {
  const words = layouts.filter(isWords).map(layout => pixelBox(layout.box, size));
  const heights = shapes.filter(shape => shape.height >= 10 && shape.width >= 8 && shape.width <= shape.height * 1.8 && words.some(box => centredIn(shape, box, 3)))
    .map(shape => shape.height).sort((a, b) => a - b);
  return heights.length >= least ? heights[Math.floor(heights.length * .7)] : undefined;
}

/** Of the box of one line of words, its type is about this much, and at most this much more when that is measured. */
const OF_LINE = .6, MOST_OVER = 1.25, LEAST_LINES = 5, LEAST_SHAPES = 5;
/**
 * The same for a page that can have little on it. A page of answers has few characters, so its type had no height and
 * nothing that goes by it was looked at; or most of what is tall on it are the brackets of "【1题答案】", a third taller
 * than its type. The boxes of its lines say how tall that can be.
 */
export function sparseTypeHeight(shapes: readonly InkShape[], layouts: readonly OcrLayout[], size: PageSize): number | undefined {
  const usual = typeHeight(shapes, layouts, size);
  const lines = layouts.filter(layout => isWords(layout) && layout.type === "text" && !layout.text!.includes("\n") && !/\\(?:d?frac|sqrt|sum|int|begin|x[a-z]+)/.test(layout.text!))
    // Words that go on over a second line are no line.
    .map(layout => pixelBox(layout.box, size)).filter(box => box.height <= size.height * .03).map(box => box.height).sort((a, b) => a - b);
  if (lines.length < LEAST_LINES) return usual ?? typeHeight(shapes, layouts, size, LEAST_SHAPES);
  const byLines = Math.round(lines[lines.length >> 1] * OF_LINE);
  return usual === undefined || usual > byLines * MOST_OVER ? byLines : usual;
}

/** A place in the page's words that type alone does not explain. */
export interface DrawnPlace {
  /**
   * "drawn": strokes much larger than type, such as figures laid out in matchsticks or a drawing read as words;
   * "sum": a sum set out in columns over a rule; "unread": something no block of the reading covers.
   */
  kind: "drawn" | "sum" | "unread";
  rect: PixelRect;
}

/** Anything this many times as tall as the page's type is not set in it; a bracket is about a quarter taller than type. */
export const LARGE = 1.6;
/** A line to write on, or to draw under words, is printed as a rule but belongs to the words. */
const BLANK = /_{2,}|\\_|\\underline|<u>/;
const ARROW = /\\x?(?:long)?rightarrow|→|\\(?:over|under)brace/;
const ANSWER_BOX = /\\square|\\Box|[□☐]/g;
const right = (rect: PixelRect) => rect.x + rect.width, bottom = (rect: PixelRect) => rect.y + rect.height;
const sameRow = (a: PixelRect, b: PixelRect) => Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) >= Math.min(a.height, b.height) * .4;

/** A block boxed over several others says nothing about where its words are: it is put where nothing else is read. */
export function placeStrayBlocks(shapes: readonly InkShape[], layouts: readonly OcrLayout[], size: PageSize): OcrLayout[] {
  return layouts.map((layout, index) => {
    const box = pixelBox(layout.box, size), others = layouts.filter(other => other !== layout);
    if (!isWords(layout) || others.filter(other => centredIn(pixelBox(other.box, size), box)).length < 3) return layout;
    const before = layouts[index - 1], after = layouts[index + 1];
    const top = before ? bottom(pixelBox(before.box, size)) : 0, end = after ? pixelBox(after.box, size).y : size.height * .985;
    const free = shapes.filter(shape => shape.height >= 8 && shape.y >= top - 4 && bottom(shape) <= end + 4 && shape.x > size.width * .03 && right(shape) < size.width * .97
      && !others.some(other => centredIn(shape, pixelBox(other.box, size), 4)));
    return free.length ? { ...layout, box: layoutBox(unionRect(free), size) } : layout;
  });
}

/**
 * Whether something is a character rather than a sign such as + - × =: lines across and down a character meet three
 * strokes or more again and again, those of a sign two at most.
 */
function isCharacter(rect: PixelRect, pixels: Uint8Array, size: PageSize): boolean {
  const dark = (x: number, y: number) => { const at = (y * size.width + x) * 4; return pixels[at + 3] > 32 && Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) < 140; };
  const many = (lines: number, length: number, at: (line: number, step: number) => boolean) => {
    let found = 0;
    for (let line = 0; line < lines; line++) {
      let runs = 0, inside = false;
      for (let step = 0; step < length; step++) { const ink = at(line, step); if (ink && !inside) runs++; inside = ink; }
      if (runs >= 3) found++;
    }
    return found >= lines * .25;
  };
  return many(rect.height, rect.width, (line, step) => dark(rect.x + step, rect.y + line)) || many(rect.width, rect.height, (line, step) => dark(rect.x + line, rect.y + step));
}

export function drawnPlaces(shapes: readonly InkShape[], layouts: readonly OcrLayout[], size: PageSize, type: number, pixels: Uint8Array): DrawnPlace[] {
  const boxes = layouts.map(layout => ({ layout, rect: pixelBox(layout.box, size) }));
  const pictures = boxes.filter(({ layout }) => PICTURES.has(layout.type)), words = boxes.filter(({ layout }) => isWords(layout));
  const margin = { x: size.width * .03, y: size.height * .03 };
  const open = shapes.filter(shape => shape.x >= margin.x && right(shape) <= size.width - margin.x && shape.y >= margin.y
    && !pictures.some(({ rect }) => centredIn(shape, rect, type * .25))
    && !boxes.some(({ layout, rect }) => (TITLES.has(layout.type) || FURNITURE.has(layout.type)) && centredIn(shape, rect, type * .5)));
  const holder = (shape: PixelRect) => words.find(({ rect }) => centredIn(shape, rect, 4));
  // A long rule is seldom quite level in a scan.
  const isRule = (shape: InkShape) => shape.width >= type * 1.8 && Math.min(shape.height, shape.height <= shape.width * .06 ? shape.thickest ?? Infinity : Infinity) <= Math.max(6, type * .3);
  // The bracket of a long division is printed joined to the rule over the number it divides.
  const isBracket = (shape: PixelRect) => shape.width >= type * 2.5 && shape.height >= type * .9 && shape.height <= type * 1.9;
  const dividing = open.filter(shape => isBracket(shape) && (shape as InkShape).ink <= (shape.width + shape.height) * type * .22);
  const glyphs = open.filter(shape => !isRule(shape) && !dividing.includes(shape));
  const places: DrawnPlace[] = [];

  const rules: (PixelRect & { divides?: boolean })[] = [...open.filter(shape => isRule(shape) && !BLANK.test(holder(shape)?.layout.text ?? "")),
    ...dividing.map(shape => ({ x: shape.x, y: shape.y, width: shape.width, height: Math.ceil(type * .2), divides: true }))];

  /**
   * The row of glyphs within the columns a rule spans. Where its words run on past them on either side it is a line
   * of text; a divisor printed before the number under a long division's rule belongs to it.
   */
  const rowsWithin = (from: number, to: number, taken: ReadonlySet<PixelRect>) => {
    // The digits of a sum set beside this one, after a comma, are none of its row.
    const elsewhere = rules.filter(rule => !taken.has(rule));
    const inAnother = (shape: PixelRect) => elsewhere.some(rule => shape.x + shape.width / 2 > rule.x && shape.x + shape.width / 2 < right(rule)
      && gapBetween(shape.y, bottom(shape), rule.y, bottom(rule)) <= type * .4);
    const band = glyphs.filter(shape => shape.height >= type * .3 && shape.x + shape.width / 2 > from && shape.x + shape.width / 2 < to);
    return joinRects(band, size.width, -type * .2).map(({ rect }) => {
      // "一" is one flat stroke, and part of its line all the same.
      const beside = glyphs.filter(shape => Math.max(shape.width, shape.height) >= type * .3 && sameRow(shape, rect) && (centredIn(shape, rect) || !inAnother(shape)));
      let start = rect.x, end = right(rect);
      for (let grown = true; grown;) {
        grown = false;
        for (const shape of beside) {
          if (shape.x < start && right(shape) > start - type * .55) { start = shape.x; grown = true; }
          if (right(shape) > end && shape.x < end + type * .55) { end = right(shape); grown = true; }
        }
      }
      return { rect, before: rect.x - start, after: end - right(rect), whole: { x: start, y: rect.y, width: end - start, height: rect.height } };
    }).sort((a, b) => a.rect.y - b.rect.y);
  };
  const used = new Set<PixelRect>(), close = type * 1.1;
  for (const rule of [...rules].sort((a, b) => a.y - b.y)) {
    if (used.has(rule)) continue;
    const taken = new Set<(typeof rules)[number]>([rule]);
    let region: PixelRect = { x: rule.x, y: rule.y, width: rule.width, height: rule.height }, from = rule.x - type * .45, to = right(rule) + type * .45;
    let above = 0, below = 0, topRule = true;
    // The rows of one sum are set alike: a gap much wider than those between its rows ends it. A rule may stand off.
    const gaps: number[] = [];
    const reachable = (gap: number, fromRule: boolean) => gap <= Math.min(close, fromRule || !gaps.length ? close : Math.max(type * .35, Math.max(...gaps) * 1.7));
    const take = (other: (typeof rules)[number]) => {
      if (other.y < region.y) topRule = true;
      taken.add(other);
      region = unionRect([region, other]);
      from = Math.min(from, other.x - type * .45);
      to = Math.max(to, right(other) + type * .45);
    };
    const inBand = (other: PixelRect) => other.x < to && right(other) > from;
    for (let grown = true; grown;) {
      grown = false;
      for (const other of rules) if (!taken.has(other) && !other.divides && inBand(other) && gapBetween(region.y, bottom(region), other.y, bottom(other)) <= close) { take(other); below = 0; grown = true; }
      const lowest = Math.max(...[...taken].map(item => item.y));
      // A part's number may stand before a row, and a comma after it; a line of text runs on.
      const fits = (row: ReturnType<typeof rowsWithin>[number]) => row.after <= type * .6 && row.before <= type * 2.5;
      const rows = rowsWithin(from, to, taken);
      const over = rows.filter(row => row.rect.y + row.rect.height / 2 < region.y).at(-1);
      const overGap = over ? gapBetween(region.y, bottom(region), over.rect.y, bottom(over.rect)) : 0;
      if (over && fits(over) && reachable(overGap, topRule) && !(above && rule.divides)) {
        if (!topRule) gaps.push(Math.max(1, overGap));
        topRule = false;
        region = unionRect([region, over.rect]);
        above++;
        grown = true;
        continue;
      }
      // Under the last rule stands one row, the result; rows between two rules all belong.
      const under = rows.filter(row => row.rect.y + row.rect.height / 2 > bottom(region));
      let reach = -1, edge = bottom(region), ruled = !below;
      const between: number[] = [];
      for (const [index, row] of under.entries()) {
        const divisor = [...taken].some(item => item.divides && row.rect.y >= item.y && row.rect.y - bottom(item) <= type * .7), gap = row.rect.y - edge;
        if (!reachable(gap, ruled) || !fits(row) && !divisor || rules.some(other => other.divides && !taken.has(other) && inBand(other) && other.y > edge - type * .4 && other.y < row.rect.y)) break;
        if (!ruled) between.push(Math.max(1, gap));
        ruled = false;
        edge = bottom(row.rect);
        if (index === 0 && !below) reach = Math.max(reach, 0);
        if (rules.some(other => !taken.has(other) && !other.divides && inBand(other) && other.y > lowest && other.y >= edge - type * .4 && other.y - edge <= close)) reach = index;
      }
      for (const row of under.slice(0, reach + 1)) {
        region = unionRect([region, row.rect]);
        below++;
        grown = true;
      }
      if (reach > 0) gaps.push(...between.slice(0, reach));
    }
    // The number a long division divides by stands before its bracket.
    for (const item of taken) if (item.divides) {
      const beside = glyphs.filter(shape => shape.height >= type * .3 && right(shape) <= item.x + type * .6 && shape.x >= item.x - type * 5.5
        && shape.y + shape.height / 2 > item.y && shape.y + shape.height / 2 < item.y + type * 1.9).sort((a, b) => b.x - a.x);
      let edge = item.x + type * .6;
      for (const shape of beside) { if (edge - right(shape) > type * 1.3) break; region = unionRect([region, shape]); edge = shape.x; }
    }
    if (!above && ![...taken].some(item => item.divides) || !below) continue;
    for (const item of taken) used.add(item);
    places.push({ kind: "sum", rect: region });
  }
  const inSum = (shape: PixelRect) => places.some(place => place.kind === "sum" && centredIn(shape, place.rect, type * .2));

  // Shapes larger than type among the words. What is laid out in strokes, such as matchsticks, may not touch, so the
  // strokes one above another are taken together. The signs between two large shapes on a row go with them.
  const loose = open.filter(shape => holder(shape) && !inSum(shape) && !isRule(shape));
  const stacked = joinRects(loose.filter(shape => shape.height < type * LARGE && !/\\d?frac|\\begin/.test(holder(shape)!.layout.text!)), type * .05, type * .1)
    .filter(({ rect, items }) => items.length > 1 && rect.height >= type * LARGE && rect.height <= type * 3.5 && rect.width <= type * 2.5).map(({ rect }) => rect);
  const seeds: PixelRect[] = [...loose.filter(shape => shape.height >= type * LARGE || shape.width >= type * 2.2 && shape.height >= type * .3), ...stacked];
  const drawn: PixelRect[] = [];
  for (const { rect: row } of joinRects(seeds, size.width, -type * .5)) {
    const onRow = open.filter(shape => !inSum(shape) && shape.y + shape.height / 2 >= row.y - 1 && shape.y + shape.height / 2 <= bottom(row) + 1);
    const pieces = joinRects(onRow, type * .08, size.height).map(piece => piece.rect).sort((a, b) => a.x - b.x)
      .map(rect => ({ rect, large: rect.height >= type * (LARGE - .1) || rect.width >= type * 2.2 && rect.height >= type * .3 && seeds.some(seed => centredIn(seed, rect)) }));
    let run: PixelRect | undefined, between: PixelRect[] = [];
    for (const piece of pieces) {
      if (!piece.large) { if (run) between.push(piece.rect); continue; }
      // A sign may be laid out in pieces itself. A comma or full stop ends a sum, and so does a word.
      const stop = between.some(item => Math.max(item.width, item.height) < type * .5 && Math.abs(item.y + item.height / 2 - row.y - row.height / 2) > type * .28);
      const signs = !stop && joinRects(between, type * .35, size.height).map(item => item.rect).every(item => !(Math.min(item.width, item.height) >= type * .5 && isCharacter(item, pixels, size)) && item.width <= Math.max(type, row.height * .45) * 1.9 && item.height <= Math.max(type, row.height * .45) * 1.4 && Math.max(item.width, item.height) >= type * .5);
      // Large figures stand as much farther apart as they are larger.
      const gap = run ? piece.rect.x - right(run) : 0, unit = Math.max(type, row.height * .45);
      if (run && signs && (between.length ? between.length <= 6 && gap <= unit * 4 : gap <= unit * .95)) run = unionRect([run, ...between, piece.rect]);
      else { if (run) drawn.push(run); run = piece.rect; }
      between = [];
    }
    if (run) drawn.push(run);
  }
  for (let rect of drawn) {
    const inside = seeds.filter(shape => centredIn(shape, rect)), text = (holder(rect) ?? holder(inside[0] ?? rect))?.layout.text ?? "";
    // A bracket is tall but thin, and alone around a fraction it is type.
    if (inside.length && inside.every(shape => shape.width <= type * .5) && /\\frac|\\left|\\begin|\\sqrt|\\[{}]/.test(text)) continue;
    if (inside.length && inside.every(shape => shape.height < type * 1.2) && (BLANK.test(text) || ARROW.test(text))) continue;
    // Boxes to fill in are read as such.
    const boxed = inside.filter(shape => shape.width <= type * 2.2 && Math.abs(shape.width - shape.height) <= type * .4);
    if (inside.length && boxed.length === inside.length && (text.match(ANSWER_BOX)?.length ?? 0) >= boxed.length) continue;
    // A line with points marked on it has their letters above or below.
    if (rect.width >= type * 4 && rect.height < type * 1.75) {
      const names = rowsWithin(rect.x - type * .7, right(rect) + type * .7, new Set(rules)).filter(row => !row.before && !row.after && !centredIn(row.rect, rect) && gapBetween(rect.y, bottom(rect), row.rect.y, bottom(row.rect)) <= type * .9);
      rect = unionRect([rect, ...names.map(row => row.rect)]);
    }
    places.push({ kind: "drawn", rect });
  }

  // What no block covers: a figure beside the words, a question's number, a line cut off.
  const outside = open.filter(shape => !isRule(shape) && !boxes.some(({ layout, rect }) => centredIn(shape, isWords(layout) ? { ...rect, y: rect.y - type * .35, height: rect.height + type * .7 } : rect, type * .3))
    && !places.some(place => centredIn(shape, place.rect, type * .3)));
  // The dark edge of a scan is at its foot, but so may the last line be, its taller characters across the limit.
  const left = outside.filter(shape => bottom(shape) <= size.height - margin.y / 2);
  const foot = outside.filter(shape => !left.includes(shape) && shape.height >= type * .3 && shape.height <= type * 1.5 && bottom(shape) < size.height - 3);
  const unread = left.filter(shape => shape.height >= type * .3), letters = unread.filter(shape => shape.height >= type * .5 && shape.height <= type * 1.5);
  // "一" and the strokes of "三" are flat, and part of their line all the same.
  const flat = left.filter(shape => shape.height < type * .3 && shape.width >= type * .4 && letters.some(glyph =>
    gapBetween(shape.x, right(shape), glyph.x, right(glyph)) <= type * 1.2 && shape.y + shape.height / 2 > glyph.y - type * .1 && shape.y + shape.height / 2 < bottom(glyph) + type * .1));
  const found = joinRects([...unread, ...flat], type * .9, type * .3)
    .filter(({ rect, items }) => items.reduce((sum, shape) => sum + shape.ink, 0) >= 40 && rect.height >= type * .5).map(({ rect }) => rect);
  // One line of words is one place: a character on its own is easily taken for something else, "个" for an arrow.
  const isLine = (rect: PixelRect) => rect.height <= type * 1.7;
  // So is one with a blank to fill in between its words, "3 − 2 ≡ __ (mod 2)": its halves apart are read as other signs.
  // The blank is at the foot of the line, and as high as the words only to find them.
  const blanks = open.filter(shape => shape.height <= type * .3 && shape.width >= type * .8 && shape.width <= type * 12 && !found.some(rect => centredIn(shape, rect)))
    .map(blank => ({ x: blank.x, y: blank.y - type, width: blank.width, height: type + blank.height, blank }));
  const rows = found.filter(isLine).map(rect => foot.length ? joinRects([rect, ...foot], type * 1.6, -type * .4).find(({ items }) => items.includes(rect))!.rect : rect);
  const lines = joinRects<PixelRect & { blank?: InkShape }>([...rows, ...blanks], type * 1.6, -type * .4).flatMap(({ items }) => {
    const words = items.filter(item => !item.blank);
    if (words.length < 2) return words;
    const row = unionRect(words);
    return [unionRect([row, ...items.flatMap(({ blank }) => blank && blank.x > row.x && right(blank) < right(row) ? [blank] : [])])];
  });
  for (const rect of [...lines, ...found.filter(rect => !isLine(rect))]) places.push({ kind: "unread", rect });
  return places;
}

/**
 * How wide the words in a rectangle are printed, in characters: the gaps between words on a row are not counted, nor
 * the lines drawn under them, nor anything larger than type.
 */
export function printedWidth(shapes: readonly InkShape[], rect: PixelRect, type: number, except: readonly PixelRect[] = []): number {
  const inside = shapes.filter(shape => shape.ink >= 12 && shape.height <= type * 1.7 && !(shape.width > type * 1.8 && shape.height < type * .3)
    && centredIn(shape, rect, 2) && !except.some(place => centredIn(shape, place, 4)));
  let width = 0;
  for (const { items } of joinRects(inside, 1e6, -type * .15)) {
    let end = -Infinity;
    for (const shape of [...items].sort((a, b) => a.x - b.x)) {
      width += Math.max(0, right(shape) - (shape.x - end <= type * .55 ? end : shape.x));
      end = Math.max(end, right(shape));
    }
  }
  return width / type;
}

/** About how many characters wide the print of a reading is. */
export function textWidth(text: string): number {
  const plain = text.replace(/\\(?:begin|end)\s*\{[^}]*\}(?:\s*\{[clr|\s]+\})?|\\\\/g, "").replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, over: string, under: string) => over.length > under.length ? over : under)
    .replace(/\\(?:text|mathrm|mathbf|operatorname)\s*\{([^{}]*)\}/g, "$1").replace(/\\p?b?mod\b/g, "mod")
    .replace(/\\(?:times|div|equiv|rightarrow|square|bigcirc|leq?|geq?|neq|cdots|ldots|triangle|angle|approx|circ|pm)\b/g, "+")
    .replace(/\\[a-zA-Z]+|[{}$\\&\s_]|\uFFFC/g, "");
  let width = 0;
  for (const char of plain) width += /[\u3400-\u9fff]/.test(char) ? 1 : /[，。；：！？、（）“”]/.test(char) ? .8 : /[.,;:!?'()[\]]/.test(char) ? .6 : /[=+\-×÷<>≡→]/.test(char) ? 1.15 : /[a-zA-Z0-9]/.test(char) ? .62 : .8;
  return width;
}
/** Print is this much wider than {@link textWidth} says, whatever the book: the spacing between characters. */
export const PRINT_SPACING = 1.16;
