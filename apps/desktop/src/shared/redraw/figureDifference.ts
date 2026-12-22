/** Pixels as a canvas holds them, four bytes each. */
export interface FigurePixels { width: number; height: number; data: Uint8ClampedArray }

/** How much darker than the paper something is to count as drawn. */
const DARKER = 60;
/** Drawn things this close in the other picture, as a share of the longer side, are the same ones. */
const NEAR = 0.014;
/** The share of what is drawn that may lie outside what is lined up, so that a speck does not move everything. */
const STRAY = 0.002;

const ONLY_ORIGINAL = [0xe5, 0x48, 0x4d], ONLY_DRAWING = [0x00, 0x90, 0xff], BOTH = [0xb9, 0xbb, 0xc6];

/** Where something is drawn, told from the paper, which a scan may show in gray. */
export function inkOf({ width, height, data }: FigurePixels): Uint8Array {
  const light = new Uint8Array(width * height), counts = new Uint32Array(256);
  for (let i = 0; i < light.length; i++) counts[light[i] = Math.round(0.299 * data[4 * i] + 0.587 * data[4 * i + 1] + 0.114 * data[4 * i + 2])]++;
  let paper = 255;
  for (let seen = 0; paper > 0 && (seen += counts[paper]) < light.length * 0.1;) paper--;
  return light.map(value => value < paper - DARKER ? 1 : 0);
}

/** The first and last row or column within which nearly everything is drawn, or nothing when nothing is. */
function extent(ink: Uint8Array, width: number, height: number, across: boolean): [number, number] | null {
  const counts = new Uint32Array(across ? width : height);
  let total = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (ink[y * width + x]) { counts[across ? x : y]++; total++; }
  if (!total) return null;
  const spare = total * STRAY;
  let first = 0, last = counts.length - 1;
  for (let seen = counts[first]; seen <= spare && first < last;) seen += counts[++first];
  for (let seen = counts[last]; seen <= spare && last > first;) seen += counts[--last];
  return [first, last];
}

/** Everything within `reach` of what is drawn. */
function widened(ink: Uint8Array, width: number, height: number, reach: number): Uint8Array {
  const pass = (from: Uint8Array, length: number, lines: number, step: number, line: number) => {
    const out = new Uint8Array(from.length);
    for (let k = 0; k < lines; k++) {
      let count = 0;
      for (let i = -reach; i < length; i++) {
        if (i + reach < length) count += from[k * line + (i + reach) * step];
        if (i - reach - 1 >= 0) count -= from[k * line + (i - reach - 1) * step];
        if (i >= 0) out[k * line + i * step] = count ? 1 : 0;
      }
    }
    return out;
  };
  return pass(pass(ink, width, height, 1, width), height, width, width, 1);
}

/** Lines this close lie on each other, as a share of the longer side. Farther ones are looked for first, and closer ones last. */
const CLOSE = 0.005, LOOKED_FOR = [0.03, 0.012, CLOSE, 0.002, 0.001];
/** How much larger one may be drawn for both to be lined up, and how much more so one way than the other. */
const MOST_SCALE = 1.7, MOST_STRETCH = 1.12;
/** How many places of each picture are compared, and how many ways to lay them are looked into. */
const COMPARED = 2_500, KEPT = 5;
/** How much more has to lie on each other for something else than as they are, and than with the same edges. */
const BETTER = 0.05, BETTER_THAN_EDGES = 0.01;

/** Moves and stretches the original, in shares of its width and height, so that what is drawn in both lies on each other. */
export interface FigureAlignment { x: number; y: number; scaleX: number; scaleY: number }

/** Every so many places where something is drawn, as shares of the width and height. */
function placesOf(ink: Uint8Array, width: number, height: number): Float32Array {
  const all: number[] = [];
  for (let i = 0; i < ink.length; i++) if (ink[i]) all.push(i);
  const step = Math.max(1, all.length / COMPARED), places: number[] = [];
  for (let k = 0; k < all.length; k += step) { const i = all[Math.floor(k)]; places.push((i % width + 0.5) / width, (Math.floor(i / width) + 0.5) / height); }
  return Float32Array.from(places);
}

/** How much is drawn along the width or height, in `BINS` parts, somewhat spread out. */
const BINS = 160;
function profile(places: Float32Array, across: boolean, scale: number): Float32Array {
  const out = new Float32Array(BINS);
  for (let i = across ? 0 : 1; i < places.length; i += 2) {
    const at = places[i] * scale * BINS - 0.5, first = Math.floor(at), part = at - first;
    if (first >= 0 && first < BINS) out[first] += 1 - part;
    if (first + 1 >= 0 && first + 1 < BINS) out[first + 1] += part;
  }
  return out;
}

/** The move with which the most of one profile falls on the other. */
function bestMove(own: Float32Array, other: Float32Array): number {
  let best = 0, most = -1;
  for (let move = 1 - BINS; move < BINS; move++) {
    let both = 0;
    for (let i = Math.max(0, -move); i < Math.min(BINS, BINS - move); i++) both += Math.min(own[i], other[i + move]);
    if (both > most) { most = both; best = move; }
  }
  return best / BINS;
}

/**
 * How to lay the original over its drawing, both shown in the same frame. Something at the edge that only one of them has
 * moves and scales all the rest in the frame, so the way is looked for in which the most lies on each other. Nothing when
 * that is as they are.
 */
export function figureAlignment(original: FigurePixels, drawing: FigurePixels): FigureAlignment | null {
  const ink = inkOf(original), drawn = inkOf(drawing), places = placesOf(ink, original.width, original.height), others = placesOf(drawn, drawing.width, drawing.height);
  if (!places.length || !others.length) return null;
  const near = LOOKED_FOR.map(reach => ({
    ink: widened(ink, original.width, original.height, Math.max(1, Math.round(Math.max(original.width, original.height) * reach))),
    drawn: widened(drawn, drawing.width, drawing.height, Math.max(1, Math.round(Math.max(drawing.width, drawing.height) * reach)))
  }));
  const share = (from: Float32Array, onto: Uint8Array, { width, height }: FigurePixels, x: number, y: number, scaleX: number, scaleY: number) => {
    let on = 0;
    for (let i = 0; i < from.length; i += 2) {
      const column = Math.floor((x + from[i] * scaleX) * width), row = Math.floor((y + from[i + 1] * scaleY) * height);
      if (column >= 0 && column < width && row >= 0 && row < height) on += onto[row * width + column];
    }
    return on / (from.length / 2);
  };
  /** The shares of what is drawn in each that lies on the other, added up. */
  const overlap = ({ x, y, scaleX, scaleY }: FigureAlignment, level: number) => share(places, near[level].drawn, drawing, x, y, scaleX, scaleY)
    + share(others, near[level].ink, original, -x / scaleX, -y / scaleY, 1 / scaleX, 1 / scaleY);

  const along = (across: boolean) => {
    const own = extent(ink, original.width, original.height, across)!, other = extent(drawn, drawing.width, drawing.height, across)!;
    const [from, to] = own.map((at, i) => (at + i) / (across ? original.width : original.height)), [first, last] = other.map((at, i) => (at + i) / (across ? drawing.width : drawing.height));
    return { from, to, first, last, scale: (last - first) / (to - from) };
  };
  const across = along(true), down = along(false), asIs = { x: 0, y: 0, scaleX: 1, scaleY: 1 }, fits = (scale: number) => scale <= MOST_SCALE && scale >= 1 / MOST_SCALE;
  const edges = fits(across.scale) && fits(down.scale) ? { x: across.first - across.from * across.scale, y: down.first - down.from * down.scale, scaleX: across.scale, scaleY: down.scale } : null;

  const tried: FigureAlignment[] = edges ? [asIs, edges] : [asIs];
  const columns = profile(others, true, 1), rows = profile(others, false, 1);
  for (let scale = 1 / MOST_SCALE; scale <= MOST_SCALE; scale *= 1.03) {
    const moves = [across, down].map(({ from, to, first, last }) => [first - from * scale, last - to * scale]);
    moves[0].push(bestMove(profile(places, true, scale), columns));
    moves[1].push(bestMove(profile(places, false, scale), rows));
    for (const x of moves[0]) for (const y of moves[1]) tried.push({ x, y, scaleX: scale, scaleY: scale });
  }
  let best = tried.map(way => ({ way, score: overlap(way, 0) })).sort((a, b) => b.score - a.score).slice(0, KEPT);

  const middleX = (across.from + across.to) / 2, middleY = (down.from + down.to) / 2;
  const changed = ({ x, y, scaleX, scaleY }: FigureAlignment, right: number, lower: number, wider: number, higher: number): FigureAlignment => ({
    x: x + right - middleX * scaleX * (wider - 1), y: y + lower - middleY * scaleY * (higher - 1), scaleX: scaleX * wider, scaleY: scaleY * higher
  });
  LOOKED_FOR.forEach((reach, level) => {
    best = best.map(({ way }) => {
      let score = overlap(way, level);
      for (let step = reach; step > reach / 10; step /= 2) for (let again = true, turns = 0; again && turns < 20; turns++) {
        again = false;
        for (const size of [step, -step]) for (const next of [
          changed(way, size, 0, 1, 1), changed(way, 0, size, 1, 1), changed(way, 0, 0, 1 + 2 * size, 1 + 2 * size), ...(level ? [changed(way, 0, 0, 1 + 2 * size, 1), changed(way, 0, 0, 1, 1 + 2 * size)] : [])
        ]) {
          const stretch = next.scaleX / next.scaleY;
          if (!fits(next.scaleX) || !fits(next.scaleY) || stretch > MOST_STRETCH || stretch < 1 / MOST_STRETCH) continue;
          const found = overlap(next, level);
          if (found > score + 1e-6) { score = found; way = next; again = true; }
        }
      }
      return { way, score };
    }).sort((a, b) => b.score - a.score).slice(0, level ? 1 : 2);
  });
  const close = LOOKED_FOR.indexOf(CLOSE), plain = overlap(asIs, close), simple = edges ? overlap(edges, close) : -1, found = overlap(best[0].way, close);
  if (found > plain + BETTER && found > simple + BETTER_THAN_EDGES) return best[0].way;
  return edges && simple > plain ? edges : null;
}

/**
 * Lays a drawing over its original, each as large as what is drawn in it: red is only in the original, blue only in the
 * drawing, gray in both. It shows where to look, not what is wrong, as another font or place comes out colored as well.
 * Nothing when one of them is empty.
 */
export function figureDifference(original: FigurePixels, drawing: FigurePixels): FigurePixels | null {
  const { width, height } = original, ink = inkOf(original), drawn = inkOf(drawing);
  const [across, down] = [true, false].map(way => [extent(ink, width, height, way), extent(drawn, drawing.width, drawing.height, way)]);
  if (!across[0] || !across[1] || !down[0] || !down[1]) return null;
  /** Where a place of the original is in the drawing. */
  const place = (at: number, [[from, to], [first, last]]: (readonly [number, number] | null)[] & [[number, number], [number, number]]) =>
    Math.round(first + (at - from) * (to > from ? (last - first) / (to - from) : 1));
  const columns = Array.from({ length: width }, (_, x) => place(x, across as [[number, number], [number, number]]));
  const laid = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = place(y, down as [[number, number], [number, number]]);
    if (row < 0 || row >= drawing.height) continue;
    for (let x = 0; x < width; x++) if (columns[x] >= 0 && columns[x] < drawing.width) laid[y * width + x] = drawn[row * drawing.width + columns[x]];
  }
  const reach = Math.max(2, Math.round(Math.max(width, height) * NEAR)), nearInk = widened(ink, width, height, reach), nearDrawn = widened(laid, width, height, reach);
  const data = new Uint8ClampedArray(4 * width * height).fill(255);
  for (let i = 0; i < ink.length; i++) {
    const color = ink[i] ? nearDrawn[i] ? BOTH : ONLY_ORIGINAL : laid[i] ? nearInk[i] ? BOTH : ONLY_DRAWING : null;
    if (color) for (let k = 0; k < 3; k++) data[4 * i + k] = color[k];
  }
  return { width, height, data };
}
