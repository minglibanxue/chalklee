import type { WhiteboardItem, WhiteboardShapeItem, WhiteboardSolidItem } from "../../../../shared/whiteboard/types";
import { guidesOnBoard, type BoardFigure } from "../lineUp";
import { wordsOn, type Box } from "./axesLabels";
import { shapeLetters } from "./flatShapes";
import type { Letter } from "./names";
import { solidLetters } from "./solids";

type Spot = [number, number];
type Lettered = WhiteboardShapeItem | WhiteboardSolidItem;

/** The size letters are drawn at. */
export const LETTER_SIZE = 20;
/** Of the digits and primes after a letter, as a share of its size. */
export const LETTER_SMALL = 0.68;
/** How far digits reach below their letter, as a share of its size. */
export const LETTER_DROP = 0.2;
/** How far from its corner the middle of a letter can be dragged, so that it is still seen which corner it names. */
export const LETTER_REACH = 48;

/** A letter where it stands: its middle, and half its width and height. */
export interface PlacedLetter { id: string; index: number; letter: Letter; color: string; corner: Spot; x: number; y: number; w: number; h: number }

/** Widths of capitals in the formula font, in ems. */
const WIDE: Record<string, number> = { A: 0.75, B: 0.76, C: 0.71, D: 0.83, E: 0.74, F: 0.64, G: 0.79, H: 0.83, I: 0.44, J: 0.55, K: 0.85, L: 0.68, M: 0.97, N: 0.8, O: 0.76, P: 0.64, Q: 0.79, R: 0.76, S: 0.61, T: 0.58, U: 0.68, V: 0.58, W: 0.94, X: 0.83, Y: 0.58, Z: 0.68 };
const widthOf = ({ base, sub, prime }: Letter) => LETTER_SIZE * ((WIDE[base] ?? 0.55) + LETTER_SMALL * Math.max(sub.length * 0.5, prime.length * 0.28));

interface Side { ax: number; ay: number; bx: number; by: number }
/** The lines of one thing on the board, half as wide as `half`. */
interface Lines { sides: Side[]; half: number; minX: number; minY: number; maxX: number; maxY: number }

function linesFrom(sides: Side[], half: number): Lines {
  const lines: Lines = { sides, half, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const { ax, ay, bx, by } of sides) {
    lines.minX = Math.min(lines.minX, ax, bx); lines.maxX = Math.max(lines.maxX, ax, bx);
    lines.minY = Math.min(lines.minY, ay, by); lines.maxY = Math.max(lines.maxY, ay, by);
  }
  return lines;
}
const sidesOf = (figures: readonly BoardFigure[], items: readonly WhiteboardItem[]) => guidesOnBoard(figures, items).sides.map(({ a, b }): Side => ({ ax: a.x, ay: a.y, bx: b.x, by: b.y }));

const known = new WeakMap<WhiteboardItem, Lines>();
/** What a letter is hard to read across: drawn lines, edges, axes and curves. Text and highlighting are not. */
function linesOf(item: WhiteboardItem): Lines {
  let lines = known.get(item);
  if (!lines) {
    if (item.kind === "stroke") lines = linesFrom(item.tool === "pen" ? item.points.slice(1).map(([bx, by], i) => ({ ax: item.points[i][0], ay: item.points[i][1], bx, by })) : [], item.width / 2);
    else if (item.kind === "image") lines = linesFrom(sidesOf([item], []), 1);
    else lines = linesFrom(item.kind === "text" ? [] : sidesOf([], [item]), item.kind === "shape" || item.kind === "solid" ? item.width / 2 : 1.25);
    known.set(item, lines);
  }
  return lines;
}

const written = new WeakMap<WhiteboardItem, Box[]>();
function wordsOf(item: WhiteboardItem): Box[] {
  if (item.kind !== "axes") return [];
  let words = written.get(item);
  if (!words) written.set(item, words = wordsOn(item));
  return words;
}

/** How far a line runs into a box: 0 past its edge, 1 through its middle. */
function into({ ax, ay, bx, by }: Side, x: number, y: number, w: number, h: number): number {
  const u = (ax - x) / w, v = (ay - y) / h, du = (bx - ax) / w, dv = (by - ay) / h;
  if (u > 1 && u + du > 1 || u < -1 && u + du < -1 || v > 1 && v + dv > 1 || v < -1 && v + dv < -1) return 0;
  let least = Infinity;
  // The larger of both distances is least at an end, on an axis or on a diagonal.
  for (const t of [0, 1, -u / du, -v / dv, (v - u) / (du - dv), -(u + v) / (du + dv)]) if (t >= 0 && t <= 1) least = Math.min(least, Math.max(Math.abs(u + du * t), Math.abs(v + dv * t)));
  return Math.max(0, 1 - least);
}

const TURNS = Array.from({ length: 16 }, (_, turn): Spot => [Math.cos(turn * Math.PI / 8), Math.sin(turn * Math.PI / 8)]);
/** Further off than usual, for a corner with lines all around. */
const FURTHER = [0, 7];
/** Room between a letter and a line. */
const CLEAR = 1;
/** A line that only brushes a letter does not move it. */
const BRUSHES = 0.06;

/**
 * Every letter on the board; `figures` are the question's pictures. One that was dragged stays where it was put; the others stand outside their figure as usual,
 * or where that is on a line, a number or another letter, at the nearest place around the corner that is clear.
 */
export function lettersOn(items: readonly WhiteboardItem[], figures: readonly BoardFigure[] = []): PlacedLetter[] {
  const lettered = items.filter((item): item is Lettered => (item.kind === "shape" || item.kind === "solid") && Boolean(item.names));
  if (!lettered.length) return [];
  const all = [...items.map(linesOf), linesFrom(sidesOf(figures, []), 1)].filter(({ sides }) => sides.length), words = items.flatMap(wordsOf), placed: PlacedLetter[] = [], waiting: (PlacedLetter & { out: Spot; reach: number })[] = [];
  for (const item of lettered) (item.kind === "solid" ? solidLetters(item) : shapeLetters(item)).forEach(({ letter, at, out }, index) => {
    const moved = item.lettersAt?.[index], one = { id: item.id, index, letter, color: item.color, corner: at, x: at[0], y: at[1], w: widthOf(letter) / 2, h: LETTER_SIZE * (0.68 + (letter.sub ? LETTER_DROP : 0)) / 2 };
    if (moved) placed.push({ ...one, x: at[0] + moved[0], y: at[1] + moved[1] }); else waiting.push({ ...one, out, reach: 6 + item.width / 2 });
  });
  for (const { out, reach, ...one } of waiting) {
    const { corner: [cx, cy], w, h, letter } = one;
    // Two figures that share a corner and call it the same need its letter once.
    if (placed.some(other => Math.hypot(other.corner[0] - cx, other.corner[1] - cy) < 4 && other.letter.base === letter.base && other.letter.sub === letter.sub && other.letter.prime === letter.prime)) continue;
    const far = reach + FURTHER[FURTHER.length - 1] + 2 * Math.max(w, h), near = all.flatMap(({ sides, half, minX, minY, maxX, maxY }) => {
      const by = far + half;
      if (minX > cx + by || maxX < cx - by || minY > cy + by || maxY < cy - by) return [];
      const close = sides.filter(({ ax, ay, bx, by: end }) => Math.min(ax, bx) <= cx + by && Math.max(ax, bx) >= cx - by && Math.min(ay, end) <= cy + by && Math.max(ay, end) >= cy - by);
      return close.length ? [{ sides: close, half }] : [];
    });
    const numbers = words.filter(word => word.x <= cx + far && word.x + word.w >= cx - far && word.y <= cy + far && word.y + word.h >= cy - far);
    const place = ([dx, dy]: Spot, further: number): Spot => [cx + dx * (reach + further + w), cy + dy * (reach + further + h)];
    const covered = ([x, y]: Spot) => {
      let sum = 0;
      for (const { sides, half } of near) { let most = 0; for (const side of sides) most = Math.max(most, into(side, x, y, w + half + CLEAR, h + half + CLEAR)); sum += Math.max(0, most - BRUSHES); }
      for (const word of numbers) sum += Math.max(0, 1 - Math.max(Math.abs(x - word.x - word.w / 2) / (w + word.w / 2), Math.abs(y - word.y - word.h / 2) / (h + word.h / 2)) - BRUSHES);
      for (const other of placed) sum += Math.max(0, 1 - Math.max(Math.abs(x - other.x) / (w + other.w), Math.abs(y - other.y) / (h + other.h)));
      return sum;
    };
    let best = place(out, 0), least = 10 * covered(best);
    if (least > 0) {
      const long = Math.hypot(...out) || 1;
      for (const further of FURTHER) for (const turn of TURNS) {
        const spot = place(turn, further), cost = 10 * covered(spot) + 1.2 * (1 - (turn[0] * out[0] + turn[1] * out[1]) / long) + (further ? 0.8 : 0);
        if (cost < least - 1e-6) { best = spot; least = cost; }
      }
    }
    placed.push({ ...one, x: best[0], y: best[1] });
  }
  return placed;
}

/** The letter at a place, `slack` around it included, with how far its middle is. */
export function letterAt(letters: readonly PlacedLetter[], [x, y]: Spot, slack: number): { letter: PlacedLetter; away: number } | null {
  let found: { letter: PlacedLetter; away: number } | null = null;
  for (const letter of letters) {
    if (Math.abs(x - letter.x) > letter.w + slack || Math.abs(y - letter.y) > letter.h + slack) continue;
    const away = Math.hypot(x - letter.x, y - letter.y);
    if (!found || away < found.away) found = { letter, away };
  }
  return found;
}

/** The figure with the middle of one of its letters dragged to a place, or as near to that as its corner allows. */
export function withLetterAt<T extends Lettered>(item: T, { index, corner }: Pick<PlacedLetter, "index" | "corner">, to: Spot): T {
  const way: Spot = [to[0] - corner[0], to[1] - corner[1]], by = Math.min(1, LETTER_REACH / Math.max(1, Math.hypot(...way))), lettersAt = [...item.lettersAt ?? []];
  while (lettersAt.length <= index) lettersAt.push(null);
  lettersAt[index] = [Math.round(way[0] * by * 10) / 10, Math.round(way[1] * by * 10) / 10];
  return { ...item, lettersAt };
}
