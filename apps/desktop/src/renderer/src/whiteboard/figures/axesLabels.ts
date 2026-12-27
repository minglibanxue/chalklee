import type { WhiteboardAxesItem } from "../../../../shared/whiteboard/types";
import { axesScene, axesView, LINE_FOOT, LINE_HEIGHT, onBoard, ticksOf, type AxesScene } from "./axes";
import type { Spot } from "./curves";
import { exactLatex, rounded } from "./exactNumber";

export interface AxesLabel {
  key: string;
  latex: string;
  /** Which curve it belongs to, for its color. */
  row: number;
  /** From the upper left of the coordinate system. */
  x: number;
  y: number;
  /** How much of its own width and height it is moved back by. */
  back: [number, number];
}

export const LABEL_SIZE = 18;
/** Room between a point and its coordinates. */
const GAP = 9;

/** Widths of signs in ems, with the space a relation or operator keeps around it. */
const WIDTHS: Record<string, number> = { "=": 1.33, "<": 1.33, ">": 1.33, "\\le": 1.33, "\\ge": 1.33, "\\ne": 1.33, "\\approx": 1.33, "+": 1.22, "-": 1.22, "−": 1.22, "(": 0.39, ")": 0.39, "|": 0.28, ",": 0.44, ".": 0.28, " ": 0, "\\left": 0, "\\right": 0, "\\,": 0.17, "\\;": 0.28, "\\!": 0, "\\quad": 1, "\\sin": 1.4, "\\cos": 1.5, "\\tan": 1.55, "\\log": 1.45, "\\ln": 1, "\\lg": 1, "\\sqrt": 0.85 };
const SMALL = 0.7;

/** About how much room a formula takes, before it is drawn. */
export function sizeOf(latex: string): Spot {
  const pieces = /^(.*?)\\begin\{cases\}([\s\S]*)\\end\{cases\}(.*)$/.exec(latex);
  const lines = /^\\begin\{array\}\{l\}([\s\S]*)\\end\{array\}$/.exec(latex);
  if (lines) { const rows = lines[1].split("\\\\[4pt]").map(sizeOf); return [Math.max(...rows.map(([wide]) => wide)), rows.reduce((sum, [, high]) => sum + high, 6)]; }
  if (pieces) { const rows = pieces[2].split("\\\\").map(row => sizeOf(row.replace(/&/g, "\\quad "))); return [sizeOf(pieces[1])[0] + sizeOf(pieces[3])[0] + 0.7 * LABEL_SIZE + Math.max(...rows.map(([wide]) => wide)), rows.length * 1.6 * LABEL_SIZE]; }
  const parts = latex.match(/\\[a-zA-Z]+|\\.|./g) ?? [];
  let tall = false, at = 0;
  /** What is in braces from here, or the one sign without them. */
  const box = (): number => { if (parts[at] !== "{") return one(); at++; let wide = 0; while (at < parts.length && parts[at] !== "}") wide += one(); at++; return wide; };
  function one(): number {
    const part = parts[at++];
    if (part === "^" || part === "_") return box() * SMALL;
    if (part === "{") { at--; return box(); }
    if (part === "\\frac") { tall = true; const above = box(), below = box(); return Math.max(above, below) * SMALL + 0.25; }
    if (/^\\(text|mathrm|operatorname)$/.test(part ?? "")) return box();
    return WIDTHS[part] ?? (/\d/.test(part) ? 0.5 : 0.57);
  }
  let wide = 0;
  while (at < parts.length) wide += one();
  return [wide * LABEL_SIZE + 4, LABEL_SIZE * (tall ? 2.1 : 1.3)];
}

export interface Box { x: number; y: number; w: number; h: number }
const CELL = 8;

/** What is already drawn, so that labels go where there is room. */
class Taken {
  private readonly cells = new Map<string, number>();
  private readonly boxes: Box[] = [];
  /** `cost` tells curves, which a label is hard to read across, from axes and dashed lines. */
  line(points: readonly Spot[], cost = 1) {
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1], [bx, by] = points[i], steps = Math.min(400, Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 2)) || 1);
      for (let s = 0; s <= steps; s++) { const cell = `${Math.floor((ax + (bx - ax) * s / steps) / CELL)},${Math.floor((ay + (by - ay) * s / steps) / CELL)}`; this.cells.set(cell, Math.max(cost, this.cells.get(cell) ?? 0)); }
    }
  }
  box(box: Box) { this.boxes.push(box); }
  crossed({ x, y, w, h }: Box): number {
    let count = 0;
    for (let i = Math.floor(x / CELL); i <= Math.floor((x + w) / CELL); i++) for (let j = Math.floor(y / CELL); j <= Math.floor((y + h) / CELL); j++) count += this.cells.get(`${i},${j}`) ?? 0;
    for (const box of this.boxes) {
      const across = Math.min(x + w, box.x + box.w) - Math.max(x, box.x), down = Math.min(y + h, box.y + box.h) - Math.max(y, box.y);
      if (across > 0 && down > 0) count += 6 + across * down / 40;
    }
    return count;
  }
}

/** Where each label was last put. It stays there while a letter is dragged, unless another place is clearly better. */
const lastPlaces = new Map<string, number>();
const STAYS = 3, REMEMBERED = 600;

const SIDES: readonly Spot[] = [[1, -1], [1, 1], [-1, -1], [-1, 1], [0, -1], [0, 1], [1, 0], [-1, 0]];

const kept = new WeakMap<AxesScene, { line: string; labels: AxesLabel[] }>();

/** The coordinates beside marked points, the names of lines and what each curve is, each where it covers least. */
export function axesLabels(item: WhiteboardAxesItem): AxesLabel[] {
  const scene = axesScene(item), look = `${item.labels}|${item.grid}|${item.width}|${item.height}|${JSON.stringify(item.params)}`, before = kept.get(scene);
  if (before?.line === look) return before.labels;
  const labels = item.line ? lineLabels(item, scene) : planeLabels(item, scene);
  kept.set(scene, { line: look, labels });
  return labels;
}

function planeLabels(item: WhiteboardAxesItem, scene: AxesScene): AxesLabel[] {
  const at = (spot: Spot): Spot => { const [x, y] = onBoard(item, spot); return [x - item.x, y - item.y]; }, inside = ([x, y]: Spot) => x >= -1 && y >= -1 && x <= item.width + 1 && y <= item.height + 1;
  const taken = new Taken(), labels: AxesLabel[] = [], [ox, oy] = at([0, 0]);
  taken.line([[0, oy], [item.width, oy]]);
  taken.line([[ox, 0], [ox, item.height]]);
  if (item.numbers) {
    const { ux, uy } = axesView(item);
    for (const { at: x, latex } of ticksOf(item.xMin, item.xMax, ux, item.pi ? 38 : 30, item.pi).ticks) if (latex) { const [w] = sizeOf(latex); taken.box({ x: at([x, 0])[0] - w / 2, y: oy + 4, w, h: 16 }); }
    for (const { at: y, latex } of ticksOf(item.yMin, item.yMax, uy, 26).ticks) if (latex) { const [w] = sizeOf(latex); taken.box({ x: ox - 6 - w, y: at([0, y])[1] - 8, w, h: 16 }); }
  }
  const curves = scene.rows.map(({ lines }) => lines.map(line => line.map(at)));
  for (const lines of curves) for (const line of lines) taken.line(line.filter(inside), 3);
  for (const { dashes } of scene.rows) for (const { a, b } of dashes) taken.line([at(a), at(b)]);
  for (const { dots } of scene.rows) for (const { at: spot } of dots) { const [x, y] = at(spot); taken.box({ x: x - 5, y: y - 5, w: 10, h: 10 }); }
  /** The label by whichever of the places suits best, in the first of the ways to write it unless a later one covers less. */
  const put = (key: string, ways: readonly string[], row: number, places: { at: Spot; gap: number; dear?: number }[]) => {
    const place = `${item.id}|${key}`, last = lastPlaces.get(place);
    let best: { cost: number; label: AxesLabel; box: Box; nth: number } | null = null;
    ways.forEach((latex, way) => { const [w, h] = sizeOf(latex); places.forEach(({ at: [x, y], gap, dear = 0 }, n) => SIDES.forEach(([dx, dy], i) => {
      const near = dx && dy ? gap * 0.7 : gap, back: Spot = [(dx - 1) / 2, (dy - 1) / 2], left = x + dx * near, top = y + dy * near, box = { x: left + back[0] * w, y: top + back[1] * h, w, h };
      const out = Math.max(0, -box.x) + Math.max(0, box.x + w - item.width) + Math.max(0, -box.y) + Math.max(0, box.y + h - item.height), nth = (way * 1000 + n) * SIDES.length + i, cost = taken.crossed(box) + out * 1.2 + i * 0.3 + dear + way * 3 - (nth === last ? STAYS : 0);
      if (!best || cost < best.cost) best = { cost, box, nth, label: { key, latex, row, x: left, y: top, back: [back[0], back[1]] } };
    })); });
    const found = best as { label: AxesLabel; box: Box; nth: number } | null;
    if (found) {
      lastPlaces.delete(place);
      lastPlaces.set(place, found.nth);
      if (lastPlaces.size > REMEMBERED) lastPlaces.delete(lastPlaces.keys().next().value!);
      taken.box(found.box); labels.push(found.label); }
  };
  scene.rows.forEach(({ dots }, row) => dots.forEach((dot, i) => { const place = at(dot.at); if (dot.latex && inside(place)) put(`${row}-dot-${i}`, [dot.latex], row, [{ at: place, gap: GAP }, { at: place, gap: GAP + 20, dear: 3 }]); }));
  scene.rows.forEach(({ dashes }, row) => dashes.forEach(({ a, b, latex }, i) => {
    const [from, to] = [at(a), at(b)], along = [0.96, 0.9, 0.84, 0.04, 0.1, 0.16, 0.76, 0.68, 0.6, 0.24, 0.32].map((share): Spot => [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share]).filter(inside);
    // The upper or right end first, as it is where such a line is usually named.
    put(`${row}-line-${i}`, [latex], row, along.map((place, n) => ({ at: place, gap: 7, dear: n < 3 ? 0 : n < 6 ? 1.5 : 3 })));
  }));
  if (item.labels) scene.rows.forEach(({ row: { latex }, curve, error }, row) => {
    if (!curve || error) return;
    const places = curves[row].flatMap(line => {
      const seen = line.filter(([x, y]) => x > 4 && y > 4 && x < item.width - 4 && y < item.height - 4), found: { at: Spot; gap: number; dear: number }[] = [];
      let gone = 0;
      for (let i = seen.length - 1; i > 0 && gone < 280; i--) {
        const step = Math.hypot(seen[i][0] - seen[i - 1][0], seen[i][1] - seen[i - 1][1]);
        if (step > 40) break;
        if (!found.length || Math.floor((gone + step) / 14) > Math.floor(gone / 14)) found.push({ at: seen[i], gap: 10, dear: gone / 40 });
        gone += step;
      }
      gone = 0;
      for (let i = 1; i < seen.length && gone < 280; i++) {
        const step = Math.hypot(seen[i][0] - seen[i - 1][0], seen[i][1] - seen[i - 1][1]);
        if (step > 40) break;
        if (Math.floor((gone + step) / 14) > Math.floor(gone / 14)) found.push({ at: seen[i], gap: 10, dear: 2 + gone / 40 });
        gone += step;
      }
      return found;
    });
    // A corner is better than right across the curves.
    const corners: { at: Spot; gap: number; dear: number }[] = ([[8, 8], [item.width - 8, 8], [8, item.height - 8], [item.width - 8, item.height - 8]] as Spot[]).map(at => ({ at, gap: 0, dear: 8 }));
    put(`${row}-curve`, withValues(latex, scene, item), row, [...places, ...corners]);
  });
  return labels;
}

/** The formula followed by what its letters stand for now, with that beneath it, and alone where there is no room for more. */
export function withValues(latex: string, scene: AxesScene, item: WhiteboardAxesItem): string[] {
  const used = scene.letters.filter(name => new RegExp(`(?:^|[^a-zA-Z\\\\])${name.replace(/[\\{}]/g, "\\$&")}(?![a-z]{2})`).test(latex) || latex.includes(`\\${name}`));
  if (!used.length) return [latex];
  const values = `(${used.map(name => `${letterLatex(name)}=${exactLatex(item.params[name] ?? 1) ?? rounded(item.params[name] ?? 1)}`).join(",\\,")})`;
  return [`${latex}\\quad${values}`, `\\begin{array}{l}${latex}\\\\[4pt]${values}\\end{array}`, latex];
}

/** A letter as it is written: Greek ones are kept by their name. */
export const letterLatex = (name: string) => /^[a-zA-Z]{2,}/.test(name) ? `\\${name}` : name.replace(/_(\w{2,})$/, "_{$1}");

/** How far above a number line the stretches of a row run. */
export const levelOf = (order: number, count: number) => 18 + order * Math.min(14, 42 / Math.max(1, count - 1));

function lineLabels(item: WhiteboardAxesItem, scene: AxesScene): AxesLabel[] {
  const scale = item.height / LINE_HEIGHT, foot = item.height - LINE_FOOT * scale, { ux } = axesView(item), written = item.numbers ? ticksOf(item.xMin, item.xMax, ux, 30).ticks : [], labels: AxesLabel[] = [];
  const isWritten = (x: number) => Math.abs(x) < 1e-9 && item.numbers || written.some(tick => Math.abs(tick.at - x) * ux < 0.5), under = new Set<number>();
  const below = (x: number, row: number, latex: string) => {
    if (x <= item.xMin || x >= item.xMax || isWritten(x) || [...under].some(other => Math.abs(other - x) * ux < 2)) return;
    under.add(x);
    labels.push({ key: `${row}-under-${x}`, latex, row, x: (x - item.xMin) * ux, y: foot + 5, back: [-0.5, 0] });
  };
  scene.rows.forEach(({ dots, stretches }, row) => {
    dots.forEach(({ at: [x], latex }, i) => {
      if (!latex || x < item.xMin || x > item.xMax) return;
      if (/^[A-Za-z\\]/.test(latex) && !latex.startsWith("\\frac") && !latex.startsWith("\\sqrt") && !latex.startsWith("\\approx")) labels.push({ key: `${row}-dot-${i}`, latex, row, x: (x - item.xMin) * ux, y: foot - 8, back: [-0.5, -1] });
      else below(x, row, latex);
    });
    for (const { from, to } of stretches) for (const x of [from, to]) if (Number.isFinite(x)) below(x, row, exactLatex(x) ?? `\\approx ${rounded(x)}`);
  });
  return labels;
}

/** What is written on a coordinate system or number line, about where it stands on the board: numbers, names and formulas. */
export function wordsOn(item: WhiteboardAxesItem): Box[] {
  const { x, y, width, height } = item, right = x + width, floor = y + height, { ux, uy } = axesView(item), [ox, oy] = onBoard(item, [0, 0]), words: Box[] = [];
  const hasX = item.line || oy >= y && oy <= floor, hasY = !item.line && ox >= x && ox <= right, small = 14 / LABEL_SIZE;
  if (item.numbers) {
    const below = Math.max(y, Math.min(floor, oy)), beside = Math.max(x, Math.min(right, ox));
    for (const { at, latex, over } of ticksOf(item.xMin, item.xMax, ux, item.pi ? 38 : 30, item.pi).ticks) { const w = sizeOf(latex)[0] * small; words.push({ x: onBoard(item, [at, 0])[0] - w / 2, y: below + 6, w, h: over ? 30 : 14 }); }
    if (!item.line) for (const { at, latex } of ticksOf(item.yMin, item.yMax, uy, 26).ticks) { const w = sizeOf(latex)[0] * small; words.push({ x: beside - 6 - w, y: onBoard(item, [0, at])[1] - 7, w, h: 14 }); }
  }
  if (hasX && hasY) words.push({ x: ox - 20, y: oy + 4, w: 15, h: 15 });
  if (hasX) words.push({ x: right - 13, y: oy + 6, w: 12, h: 15 });
  if (hasY) words.push({ x: ox - 20, y: y - 4, w: 11, h: 16 });
  for (const { latex, x: left, y: top, back } of axesLabels(item)) { const [w, h] = sizeOf(latex); words.push({ x: x + left + back[0] * w, y: y + top + back[1] * h, w, h }); }
  return words;
}
/** Where numbers of a number line's own make way for the ends of its stretches. */
export const numbersBeside = (item: WhiteboardAxesItem): number[] => item.line ? axesLabels(item).filter(({ key }) => key.includes("-under-")).map(({ x }) => x) : [];
