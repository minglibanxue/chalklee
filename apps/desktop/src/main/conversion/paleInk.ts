import type { PageSize } from "./pageInk";

const TILE = 32;
/** Print is this much darker than the paper beside it, however pale; paper's grain is not. */
const DARKER = 45;
/** Below this, the checks of a page's print take a pixel for ink. */
const DARK = 140;
/** Print that is dark in less than this much of it is pale. On clear scans it is in 28% or more, on blurred ones in 18% at most. */
const LEAST_DARK = .2;

/**
 * A pale page's pixels with its print as dark as on a plain scan and its paper white, without the shade that falls on
 * it; those of any other page as they are. The checks of what is printed look for dark ink, and on a blurred or faint
 * scan found next to none. Only they are given these: the page is read, shown and cropped as it is.
 */
export function withPlainInk(pixels: Uint8Array, size: PageSize): Uint8Array {
  const { width, height } = size, tone = (at: number) => Math.min(pixels[at], pixels[at + 1], pixels[at + 2]);
  const columns = Math.ceil(width / TILE), rows = Math.ceil(height / TILE);
  if (!width || !height || pixels.length < width * height * 4) return pixels;
  // Most of a tile is paper, unless a figure fills it; then the paper is that of a tile beside it.
  const own = new Uint8Array(columns * rows), levels = new Uint32Array(256);
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    levels.fill(0);
    let count = 0;
    for (let y = row * TILE; y < Math.min(height, (row + 1) * TILE); y += 2) for (let x = column * TILE; x < Math.min(width, (column + 1) * TILE); x += 2) { levels[tone((y * width + x) * 4)]++; count++; }
    let level = 255;
    for (let above = levels[255]; level > 0 && above < count * .3; above += levels[--level]);
    own[row * columns + column] = level;
  }
  const paper = own.map((_level, at) => {
    const row = Math.floor(at / columns), column = at % columns;
    let most = 0;
    for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y++) for (let x = Math.max(0, column - 1); x <= Math.min(columns - 1, column + 1); x++) most = Math.max(most, own[y * columns + x]);
    return most;
  });
  const paperAt = (x: number, y: number) => {
    const a = Math.max(0, Math.min(columns - 1, (x + .5) / TILE - .5)), b = Math.max(0, Math.min(rows - 1, (y + .5) / TILE - .5));
    const left = Math.floor(a), top = Math.floor(b), right = Math.min(columns - 1, left + 1), bottom = Math.min(rows - 1, top + 1), dx = a - left, dy = b - top;
    return (paper[top * columns + left] * (1 - dx) + paper[top * columns + right] * dx) * (1 - dy) + (paper[bottom * columns + left] * (1 - dx) + paper[bottom * columns + right] * dx) * dy;
  };
  const differences = new Uint32Array(256), printedIn = new Uint32Array(own.length), darkIn = new Uint32Array(own.length);
  let printed = 0;
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
    const level = tone((y * width + x) * 4), difference = Math.round(paperAt(x, y) - level), tile = Math.floor(y / TILE) * columns + Math.floor(x / TILE);
    if (difference <= DARKER) continue;
    differences[difference]++; printed++; printedIn[tile]++;
    if (level < DARK) darkIn[tile]++;
  }
  // Judged by the tiles that hold words, as a figure can be dark on a pale page, and so is paper deep in shade.
  const sampled = (TILE / 2) ** 2, shares: number[] = [];
  printedIn.forEach((count, tile) => { if (count >= sampled * .02 && count <= sampled * .35) shares.push(darkIn[tile] / count); });
  shares.sort((a, b) => a - b);
  if (!shares.length || shares[Math.floor(shares.length / 2)] >= LEAST_DARK) return pixels;
  // Most of a stroke's pixels are its edges, which are paler than its middle.
  let ink = 255;
  for (let above = differences[255]; ink > DARKER && above < printed * .3; above += differences[--ink]);
  const scale = 200 / ink, plain = new Uint8Array(pixels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4, level = paperAt(x, y);
    for (let channel = at; channel < at + 3; channel++) plain[channel] = Math.max(0, Math.min(255, Math.round(255 - (level - pixels[channel]) * scale)));
  }
  return plain;
}
