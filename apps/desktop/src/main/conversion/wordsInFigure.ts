import type { PixelRect } from "./crop";
import { centredIn, joinRects, type InkShape, type PageSize } from "./pageInk";

/** Four or more characters in a row, as in a heading or a line of words. */
function holdsLine(rect: PixelRect, shapes: readonly InkShape[], type: number): boolean {
  const characters = shapes.filter(shape => centredIn(shape, rect) && Math.max(shape.width, shape.height) >= type * .5 && Math.max(shape.width, shape.height) <= type * 1.4);
  return joinRects(characters, type * .5, -type * .4).some(row => row.items.length >= 4 && row.rect.width >= type * 3.4 && row.rect.height <= type * 1.7);
}

/**
 * Something as long as three characters and one line high standing by itself, however pale: the name of a link in light
 * blue has few of its strokes among the shapes, or none.
 */
function holdsPaleLine(rect: PixelRect, type: number, pixels: Uint8Array, size: PageSize): boolean {
  const cell = Math.max(4, Math.round(type / 2)), left = Math.max(0, Math.round(rect.x)), top = Math.max(0, Math.round(rect.y));
  const across = Math.floor(Math.min(rect.width, size.width - left) / cell), down = Math.floor(Math.min(rect.height, size.height - top) / cell);
  const marked = new Uint8Array(across * down);
  for (let row = 0; row < down; row++) for (let column = 0; column < across; column++) {
    let pale = 0;
    for (let y = top + row * cell; y < top + (row + 1) * cell; y++) for (let x = left + column * cell; x < left + (column + 1) * cell; x++) {
      const index = (y * size.width + x) * 4;
      if (Math.min(pixels[index], pixels[index + 1], pixels[index + 2]) < 215) pale++;
    }
    if (pale >= cell * cell * .12) marked[row * across + column] = 1;
  }
  for (let start = 0; start < marked.length; start++) if (marked[start] === 1) {
    const stack = [start];
    let from = across, to = 0, first = down, last = 0, count = 0;
    marked[start] = 2;
    while (stack.length) {
      const at = stack.pop()!, column = at % across, row = (at - column) / across;
      from = Math.min(from, column); to = Math.max(to, column); first = Math.min(first, row); last = Math.max(last, row); count++;
      for (const next of [column > 0 ? at - 1 : -1, column + 1 < across ? at + 1 : -1, at - across, at + across])
        if (next >= 0 && next < marked.length && marked[next] === 1) { marked[next] = 2; stack.push(next); }
    }
    const width = (to - from + 1) * cell, rows = last - first + 1;
    // A rule or an axis fills one row of cells of the two or three a line of words does.
    if (width >= type * 2.4 && rows >= 2 && rows * cell <= type * 2 && count >= (to - from + 1) * rows * .6) return true;
  }
  return false;
}

/** Whether a picture may have words printed in it that are not its own, as far as its print can tell. */
export const holdsWords = (rect: PixelRect, shapes: readonly InkShape[], type: number, pixels: Uint8Array, size: PageSize): boolean =>
  holdsLine(rect, shapes, type) || holdsPaleLine(rect, type, pixels, size);
