import type { PixelRect } from "./crop";
import type { OcrLayout } from "./ocrReference";
import { centredIn, layoutBox, pixelBox, unionRect, type InkShape, type PageSize } from "./pageInk";

/** How much further from gray than the paper a pixel is, of 255, where it is printed in color. */
const COLORED = 26;
/** Against the page's type: the least a picture in a line measures each way, and the most. A label in a colored frame is longer. */
const LEAST = .8, MOST = 3;
/** The least part of its box a picture colors, which the strokes of a character printed in color do not. */
const FILLED = .42;
const PICTURES = new Set(["image", "chart"]);
/** What OCR writes for a small picture in a line, whatever it shows. */
const EMOJI = /\p{Extended_Pictographic}\uFE0F?/gu;
const PICTURE_MARK = "\uFFFC";

/** How far the page's paper is from gray, as a scan yellowed all over is. */
function paperTint(pixels: Uint8Array, size: PageSize): number {
  const counts = new Uint32Array(256), step = Math.max(1, Math.floor(size.width * size.height / 20_000)) * 4;
  let light = 0;
  for (let at = 0; at + 2 < pixels.length; at += step) {
    const most = Math.max(pixels[at], pixels[at + 1], pixels[at + 2]);
    if (most >= 200) { counts[most - Math.min(pixels[at], pixels[at + 1], pixels[at + 2])]++; light++; }
  }
  for (let tint = 0, seen = 0; tint < 256; tint++) if ((seen += counts[tint]) * 2 >= light) return tint;
  return 0;
}

/**
 * The small colored pictures standing in lines of words, as the fish in "要想使🐟排在最中间": OCR reads the line over
 * them and says nothing of them, and they are no larger than the type. In reading order, in thousandths of the page.
 */
function inlinePictures(pixels: Uint8Array, size: PageSize, layouts: readonly OcrLayout[], type: number): PixelRect[] {
  const pictures = layouts.filter(layout => PICTURES.has(layout.type)).map(layout => pixelBox(layout.box, size));
  const least = paperTint(pixels, size) + COLORED;
  const colored = (x: number, y: number) => {
    const at = (y * size.width + x) * 4, [b, g, r] = [pixels[at], pixels[at + 1], pixels[at + 2]];
    return Math.max(r, g, b) - Math.min(r, g, b) >= least;
  };
  const found: PixelRect[] = [];
  for (const layout of layouts) {
    if (layout.type !== "text" || !layout.text?.trim()) continue;
    const box = pixelBox(layout.box, size), pad = Math.round(type * .3);
    const left = Math.max(0, Math.floor(box.x)), top = Math.max(0, Math.floor(box.y) - pad), width = Math.min(size.width, Math.ceil(box.x + box.width)) - left, height = Math.min(size.height, Math.ceil(box.y + box.height) + pad) - top;
    if (width <= 0 || height <= 0) continue;
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (colored(left + x, top + y)) mask[y * width + x] = 1;
    // Strokes of one picture stand a pixel or two apart.
    const near = Math.max(1, Math.round(type * .12));
    for (let start = 0; start < mask.length; start++) {
      if (mask[start] !== 1) continue;
      const queue = [start];
      let x0 = width, y0 = height, x1 = 0, y1 = 0, ink = 0;
      mask[start] = 2;
      while (queue.length) {
        const at = queue.pop()!, x = at % width, y = (at - x) / width;
        ink++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (let dy = -near; dy <= near; dy++) for (let dx = -near; dx <= near; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < width && ny < height && mask[ny * width + nx] === 1) { mask[ny * width + nx] = 2; queue.push(ny * width + nx); }
        }
      }
      const rect = { x: left + x0, y: top + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
      if (Math.min(rect.width, rect.height) < type * LEAST || Math.max(rect.width, rect.height) > type * MOST || ink < rect.width * rect.height * FILLED) continue;
      const covered = (other: PixelRect) => rect.x + rect.width / 2 > other.x && rect.x + rect.width / 2 < other.x + other.width && rect.y + rect.height / 2 > other.y && rect.y + rect.height / 2 < other.y + other.height;
      if (pictures.some(covered) || found.some(covered)) continue;
      const room = Math.max(1, Math.round(type * .08));
      found.push({ x: Math.max(0, rect.x - room), y: Math.max(0, rect.y - room), width: rect.width + 2 * room, height: rect.height + 2 * room });
    }
  }
  return found.sort((a, b) => Math.abs(a.y - b.y) > type ? a.y - b.y : a.x - b.x);
}

/**
 * Small pictures side by side, beads on a string or a row of fruit, are one drawing: with words between them they fill less
 * than half of the line. It takes in what stands against its ends and is wider than a letter, as a pale bead is.
 */
function joinedRows(found: readonly PixelRect[], shapes: readonly InkShape[], type: number): { pictures: PixelRect[]; rows: PixelRect[] } {
  const middle = (rect: PixelRect) => rect.y + rect.height / 2, rows: PixelRect[] = [], taken = new Set<PixelRect>();
  for (const first of found) {
    if (taken.has(first)) continue;
    const row = [first];
    for (const rect of found) {
      const last = row.at(-1)!;
      if (rect !== first && !taken.has(rect) && Math.abs(middle(rect) - middle(first)) < type * .6 && rect.x > last.x && rect.x - last.x - last.width < type * 3) row.push(rect);
    }
    let whole = unionRect(row);
    if (row.length < 3 || row.reduce((sum, rect) => sum + rect.width, 0) < whole.width / 2) continue;
    row.forEach(rect => taken.add(rect));
    const beside = shapes.filter(shape => shape.width > type * 1.2 && shape.height < type * MOST && Math.abs(middle(shape) - middle(first)) < type);
    for (let grown = true; grown;) {
      const next = beside.find(shape => (shape.x < whole.x || shape.x + shape.width > whole.x + whole.width) && shape.x - whole.x - whole.width < type * .4 && whole.x - shape.x - shape.width < type * .4);
      grown = !!next;
      if (next) whole = unionRect([whole, next]);
    }
    const room = Math.max(1, Math.round(type * .08));
    rows.push({ x: Math.max(0, whole.x - room), y: Math.max(0, whole.y - room), width: whole.width + 2 * room, height: whole.height + 2 * room });
  }
  return { pictures: found.filter(rect => !taken.has(rect)), rows };
}

/**
 * The reading with the small pictures in its lines: in the words where OCR wrote an emoji for each, which it gets wrong,
 * and as a picture after the line where it wrote nothing.
 */
export function withInlinePictures(pixels: Uint8Array, shapes: readonly InkShape[], size: PageSize, layouts: readonly OcrLayout[], type: number): OcrLayout[] {
  const all = inlinePictures(pixels, size, layouts, type);
  // Each of a row OCR wrote an emoji for has its place in the words already.
  const written = layouts.filter(layout => layout.text?.match(EMOJI)).map(layout => pixelBox(layout.box, size));
  const placed = all.filter(rect => written.some(box => rect.x + rect.width / 2 > box.x && rect.x < box.x + box.width && rect.y + rect.height > box.y && rect.y < box.y + box.height));
  const { pictures, rows } = joinedRows(all.filter(rect => !placed.includes(rect)), shapes, type);
  const found = [...placed, ...pictures, ...rows].sort((a, b) => Math.abs(a.y - b.y) > type ? a.y - b.y : a.x - b.x);
  if (!found.length) return [...layouts];
  const pad = type * .3, taken = new Set<PixelRect>();
  return layouts.flatMap((layout): OcrLayout[] => {
    if (layout.type !== "text" || !layout.text?.trim() || layout.pictures?.length) return [layout];
    const box = pixelBox(layout.box, size);
    const own = found.filter(rect => !taken.has(rect) && rect.x + rect.width / 2 > box.x && rect.x + rect.width / 2 < box.x + box.width && rect.y + rect.height / 2 > box.y - pad && rect.y + rect.height / 2 < box.y + box.height + pad);
    if (!own.length) return [layout];
    own.forEach(rect => taken.add(rect));
    const boxes = own.map(rect => layoutBox(rect, size));
    if (layout.text.match(EMOJI)?.length === own.length) return [{ ...layout, text: layout.text.replace(EMOJI, PICTURE_MARK), pictures: boxes }];
    return [layout, ...boxes.map((box, index) => ({ id: `${layout.id}_inline_${index + 1}`, type: "image", box }))];
  });
}

/** Boxes to write in, three or more in a row; OCR miscounts them as often as not. */
const BOXES = /[□☐](?:[^\S\n]*[□☐]){2,}/g;

/** The reading with as many boxes in a row as are printed, where a line has one such row and its boxes are told apart. */
export function withPrintedBoxes(shapes: readonly InkShape[], size: PageSize, layouts: readonly OcrLayout[], type: number): OcrLayout[] {
  return layouts.map(layout => {
    const [run, another] = layout.type === "text" && layout.text ? [...layout.text.matchAll(BOXES)] : [];
    if (!run || another) return layout;
    const box = pixelBox(layout.box, size);
    const squares = shapes.filter(shape => shape.width >= type * .8 && shape.width <= type * 4 && Math.abs(shape.width - shape.height) <= shape.width * .25
      && shape.ink <= shape.width * shape.height * .4 && centredIn(shape, box, type * .3));
    const rows = squares.map(first => squares.filter(shape => Math.abs(shape.y - first.y) <= type * .3 && Math.abs(shape.width - first.width) <= first.width * .15));
    // One with a gap in its outline is no shape of its own: its place in the row counts.
    const places = (row: readonly InkShape[]) => {
      const lefts = row.map(shape => shape.x).sort((x, y) => x - y), step = Math.min(...lefts.slice(1).map((x, index) => x - lefts[index]));
      const steps = lefts.slice(1).map((x, index) => (x - lefts[index]) / step);
      return steps.every(value => Math.abs(value - Math.round(value)) <= .15) ? steps.reduce((sum, value) => sum + Math.round(value), 1) : 0;
    };
    const count = Math.max(0, ...rows.filter(row => row.length >= 3).map(places)), read = run[0].replace(/\s/g, "").length;
    if (count < 3 || count === read || Math.abs(count - read) > 3) return layout;
    return { ...layout, text: layout.text!.slice(0, run.index) + "□".repeat(count) + layout.text!.slice(run.index! + run[0].length) };
  });
}

const sharedArea = (one: PixelRect, other: PixelRect) => Math.max(0, Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x)) * Math.max(0, Math.min(one.y + one.height, other.y + other.height) - Math.max(one.y, other.y));

/**
 * The reading with a picture framed in two parts, side by side without a gap, in one frame again: three cats in a row,
 * two in one frame and the third in the next. Pictures of their own have paper between them, or a letter each.
 */
export function withJoinedPictures(size: PageSize, layouts: readonly OcrLayout[], type: number): OcrLayout[] {
  const all = [...layouts];
  const isPart = (layout: OcrLayout) => PICTURES.has(layout.type) && !layout.text?.trim();
  for (let at = 0; at < all.length; at++) {
    if (!isPart(all[at])) continue;
    const one = pixelBox(all[at].box, size), next = all.findIndex((layout, index) => {
      if (index === at || !isPart(layout)) return false;
      const other = pixelBox(layout.box, size), gap = other.x - one.x - one.width, level = Math.min(one.y + one.height, other.y + other.height) - Math.max(one.y, other.y);
      return Math.abs(gap) <= Math.max(1, type * .12) && level >= Math.max(one.height, other.height) * .7;
    });
    if (next < 0) continue;
    all[at] = { ...all[at], box: layoutBox(unionRect([one, pixelBox(all[next].box, size)]), size) };
    all.splice(next, 1);
    at = -1;
  }
  return all;
}

/**
 * The reading with an empty box to answer in, framed as a picture of its own, put in the picture printed over it: what
 * is written there is about that picture. The box is about square, with nothing inside but the cross some are ruled with.
 */
export function withAnswerBoxes(pixels: Uint8Array, shapes: readonly InkShape[], size: PageSize, layouts: readonly OcrLayout[], type: number): OcrLayout[] {
  const blank = (x: number, y: number) => {
    const at = (Math.round(y) * size.width + Math.round(x)) * 4;
    return Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) >= 190;
  };
  const quarters = [[.18, .4], [.6, .82]] as const;
  const isBox = ({ x, y, width, height }: PixelRect) => Math.min(width, height) >= type * .9 && Math.max(width, height) <= type * 2.8 && Math.max(width, height) <= Math.min(width, height) * 1.45
    && quarters.every(([left, right]) => quarters.every(([top, bottom]) => {
      let marked = 0, seen = 0;
      for (let down = top; down <= bottom; down += .04) for (let across = left; across <= right; across += .04) { seen++; if (!blank(x + width * across, y + height * down)) marked++; }
      return marked <= seen * .06;
    }));
  // The frame around one is often a little off it: its outline, where that is in one piece, is where it is.
  const outlined = (rect: PixelRect) => shapes.filter(shape => sharedArea(shape, rect) >= Math.max(shape.width * shape.height * .4, rect.width * rect.height * .25) && isBox(shape)).sort((a, b) => sharedArea(b, rect) - sharedArea(a, rect))[0] ?? rect;
  const pictures = layouts.filter(layout => PICTURES.has(layout.type) && !layout.text?.trim()).map(layout => ({ layout, rect: pixelBox(layout.box, size) }))
    .map(item => { const rect = outlined(item.rect); return isBox(rect) ? { ...item, rect } : item; });
  const words = layouts.filter(layout => layout.text?.trim()).map(layout => pixelBox(layout.box, size));
  const boxes = pictures.filter(({ rect }) => isBox(rect)), others = pictures.filter(item => !boxes.includes(item)), gone = new Set<OcrLayout>(), grown = new Map<OcrLayout, PixelRect>();
  for (const box of boxes) {
    const middle = box.rect.x + box.rect.width / 2, over = others.map(item => ({ ...item, gap: box.rect.y - item.rect.y - item.rect.height }))
      .filter(({ rect, gap }) => middle > rect.x && middle < rect.x + rect.width && gap > -box.rect.height * .5 && gap <= type * 2.5).sort((a, b) => a.gap - b.gap)[0];
    if (!over) continue;
    const rect = grown.get(over.layout) ?? over.rect, left = Math.min(rect.x, box.rect.x), top = Math.min(rect.y, box.rect.y);
    const both = { x: left, y: top, width: Math.max(rect.x + rect.width, box.rect.x + box.rect.width) - left, height: Math.max(rect.y + rect.height, box.rect.y + box.rect.height) - top };
    // With words between them, or beside the box, it is a figure of the next question.
    if (words.some(word => sharedArea(word, both) - sharedArea(word, rect) > type * type)) continue;
    gone.add(box.layout);
    grown.set(over.layout, both);
  }
  return layouts.filter(layout => !gone.has(layout)).map(layout => grown.has(layout) ? { ...layout, box: layoutBox(grown.get(layout)!, size) } : layout);
}

/** The reading without the square codes to scan, which a page of a workbook has two or three of and no question is about. */
export function withoutCodes(pixels: Uint8Array, size: PageSize, layouts: readonly OcrLayout[], type: number): OcrLayout[] {
  const dark = (x: number, y: number) => { const at = (Math.round(y) * size.width + Math.round(x)) * 4; return pixels[at] + pixels[at + 1] + pixels[at + 2] < 390; };
  const isCode = ({ x, y, width, height }: PixelRect) => {
    if (Math.min(width, height) < type * 2 || Math.max(width, height) > Math.min(width, height) * 1.6) return false;
    // Across it and down it, all over, print and paper change places again and again, about half of each.
    let ink = 0, seen = 0;
    const busy = (length: number, at: (step: number) => boolean) => {
      let changes = 0, before = at(0);
      for (let step = 0; step < length; step++) { const now = at(step); seen++; if (now) ink++; if (now !== before) changes++; before = now; }
      return changes >= 9;
    };
    let lines = 0;
    for (let part = .2; part < .82; part += .1) { if (busy(Math.floor(width), step => dark(x + step, y + height * part))) lines++; if (busy(Math.floor(height), step => dark(x + width * part, y + step))) lines++; }
    return lines >= 11 && ink >= seen * .3 && ink <= seen * .7;
  };
  return layouts.filter(layout => !PICTURES.has(layout.type) || layout.text?.trim() || !isCode(pixelBox(layout.box, size)));
}
