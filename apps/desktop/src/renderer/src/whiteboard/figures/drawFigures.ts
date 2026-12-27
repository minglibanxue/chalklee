import type { WhiteboardAxesItem, WhiteboardHue, WhiteboardItem, WhiteboardSolidItem } from "../../../../shared/whiteboard/types";
import { axesScene, axesView, LINE_FOOT, LINE_HEIGHT, onBoard, ticksOf, type HeldAxis, type Tick } from "./axes";
import { levelOf, numbersBeside } from "./axesLabels";
import type { Spot } from "./curves";
import { shapeCenter } from "./flatShapes";
import { LETTER_SIZE as LETTER, LETTER_DROP, LETTER_SMALL, type PlacedLetter } from "./letters";
import { isRound, solidParts } from "./solids";

export interface FigureColors {
  /** Of the board, kept clear around letters and numbers. */
  board: string;
  grid: string;
  hues: Record<WhiteboardHue, { line: string; text: string }>;
}

const NUMBER = 14, MATH = "KaTeX_Math, 'Times New Roman', serif", UPRIGHT = "KaTeX_Main, 'Times New Roman', serif";
let fontsAsked = false;
/** Has the letters' fonts loaded, which the canvas does not do by itself, and tells when they are there. */
export function loadFigureFonts(whenThere: () => void): void {
  if (fontsAsked || typeof document === "undefined" || !document.fonts) return;
  fontsAsked = true;
  void Promise.all([`italic ${LETTER}px KaTeX_Math`, `${NUMBER}px KaTeX_Main`].map(font => document.fonts.load(font, "Ax1"))).then(whenThere, () => undefined);
}

export const dashOf = (width: number): number[] => [Math.max(7, width * 2.8), Math.max(6, width * 2.2)];

function text(ctx: CanvasRenderingContext2D, written: string, x: number, y: number, color: string, board: string): void {
  ctx.lineJoin = "round";
  ctx.lineWidth = 4;
  ctx.strokeStyle = board;
  ctx.strokeText(written, x, y);
  ctx.fillStyle = color;
  ctx.fillText(written, x, y);
}

function drawLetter(ctx: CanvasRenderingContext2D, { letter: { base, sub, prime }, x, y, h, color }: PlacedLetter, board: string): void {
  ctx.save();
  ctx.setLineDash([]);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = `italic ${LETTER}px ${MATH}`;
  const wide = ctx.measureText(base).width, small = LETTER * LETTER_SMALL;
  ctx.font = `${small}px ${UPRIGHT}`;
  const beside = sub ? ctx.measureText(sub).width : 0, all = wide + Math.max(beside, prime ? ctx.measureText(prime).width : 0);
  const left = x - all / 2, floor = y + h - (sub ? LETTER * LETTER_DROP : 0);
  if (sub) text(ctx, sub, left + wide + 0.5, floor + LETTER * LETTER_DROP, color, board);
  if (prime) text(ctx, prime, left + wide + 1, floor - LETTER * 0.3, color, board);
  ctx.font = `italic ${LETTER}px ${MATH}`;
  text(ctx, base, left, floor, color, board);
  ctx.restore();
}

export function drawLetters(ctx: CanvasRenderingContext2D, items: readonly WhiteboardItem[], letters: readonly PlacedLetter[], board: string): void {
  for (const item of items) {
    // The middle of a circle is only seen when it has a name.
    const center = item.kind === "shape" && item.names ? shapeCenter(item) : null;
    if (center && item.kind === "shape") dot(ctx, center, item.width * 0.5 + 1.5, item.color);
  }
  for (const letter of letters) drawLetter(ctx, letter, board);
}

/** Shows which letter is held, or would be by a press. */
export function drawHeldLetter(ctx: CanvasRenderingContext2D, { x, y, w, h }: PlacedLetter, zoom: number, color: string): void {
  const off = 4 / zoom;
  ctx.save();
  ctx.setLineDash([]);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.25 / zoom;
  ctx.beginPath();
  ctx.roundRect(x - w - off, y - h - off, 2 * (w + off), 2 * (h + off), 4 / zoom);
  ctx.stroke();
  ctx.restore();
}

function dot(ctx: CanvasRenderingContext2D, [x, y]: Spot, r: number, color: string, hollow?: string): void {
  ctx.save();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = hollow ?? color;
  ctx.fill();
  if (hollow) { ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke(); }
  ctx.restore();
}
export const dotRadius = (width: number) => width * 0.9 + 1.8;
export const drawDot = dot;

function run(ctx: CanvasRenderingContext2D, line: readonly Spot[]): void { line.forEach(([x, y], i) => { if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); }

/** With `casing`, only the edge of that color around its lines. */
export function drawSolid(ctx: CanvasRenderingContext2D, item: WhiteboardSolidItem, casing?: { color: string; by: number }): void {
  const { front, back, centers } = solidParts(item), { width } = item;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = casing?.color ?? item.color;
  ctx.lineWidth = Math.max(1.25, width * 0.7) + (casing ? 2 * casing.by : 0);
  ctx.setLineDash(dashOf(width * 0.8));
  ctx.beginPath();
  for (const line of back) run(ctx, line);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = width + (casing ? 2 * casing.by : 0);
  ctx.beginPath();
  for (const line of front) run(ctx, line);
  ctx.stroke();
  if (!casing && item.names && isRound(item.solid)) for (const center of centers) dot(ctx, center, width * 0.5 + 1.5, item.color);
  ctx.restore();
}

function arrowHead(ctx: CanvasRenderingContext2D, [x, y]: Spot, up: boolean, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  if (up) { ctx.lineTo(x - 4.5, y + 12); ctx.lineTo(x, y + 9.5); ctx.lineTo(x + 4.5, y + 12); }
  else { ctx.lineTo(x - 12, y - 4.5); ctx.lineTo(x - 9.5, y); ctx.lineTo(x - 12, y + 4.5); }
  ctx.closePath();
  ctx.fill();
}

function drawTick(ctx: CanvasRenderingContext2D, { latex, over }: Tick, x: number, y: number, align: "center" | "right", color: string, board: string): void {
  ctx.font = `${NUMBER}px ${UPRIGHT}`;
  ctx.textAlign = over ? "center" : align;
  ctx.textBaseline = align === "center" ? "top" : "middle";
  if (!over) { text(ctx, latex, x, y, color, board); return; }
  const minus = latex.startsWith("−"), above = minus ? latex.slice(1) : latex, wide = Math.max(ctx.measureText(above).width, ctx.measureText(String(over)).width), middle = align === "center" ? x : x - wide / 2 - 1, top = align === "center" ? y : y - NUMBER;
  ctx.textBaseline = "top";
  text(ctx, above, middle, top - 1, color, board);
  text(ctx, String(over), middle, top + NUMBER + 2, color, board);
  ctx.fillRect(middle - wide / 2 - 1, top + NUMBER, wide + 2, 1);
  if (minus) { ctx.textBaseline = "middle"; ctx.textAlign = "right"; text(ctx, "−", middle - wide / 2 - 2, top + NUMBER + 1, color, board); }
}

/** A coordinate system or number line with its curves. The coordinates and formulas on it are drawn apart, as formulas. */
export function drawAxes(ctx: CanvasRenderingContext2D, item: WhiteboardAxesItem, colors: FigureColors): void {
  ctx.save();
  ctx.lineCap = "butt";
  ctx.setLineDash([]);
  if (item.line) drawNumberLine(ctx, item, colors); else drawPlane(ctx, item, colors);
  ctx.restore();
}

function drawPlane(ctx: CanvasRenderingContext2D, item: WhiteboardAxesItem, { board, grid, hues }: FigureColors): void {
  const { x, y, width, height, color } = item, right = x + width, floor = y + height, { ux, uy } = axesView(item), at = (spot: Spot) => onBoard(item, spot), [ox, oy] = at([0, 0]);
  const across = ticksOf(item.xMin, item.xMax, ux, item.pi ? 38 : 30, item.pi), up = ticksOf(item.yMin, item.yMax, uy, 26), hasX = oy >= y && oy <= floor, hasY = ox >= x && ox <= right;
  if (item.grid) {
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const tick of across.ticks) { const [at_] = at([tick.at, 0]); ctx.moveTo(at_, y); ctx.lineTo(at_, floor); }
    for (const tick of up.ticks) { const [, at_] = at([0, tick.at]); ctx.moveTo(x, at_); ctx.lineTo(right, at_); }
    ctx.stroke();
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  if (hasX) { ctx.moveTo(x, oy); ctx.lineTo(right - 8, oy); }
  if (hasY) { ctx.moveTo(ox, floor); ctx.lineTo(ox, y + 8); }
  if (item.numbers) {
    if (hasX) for (const tick of across.ticks) { const [at_] = at([tick.at, 0]); if (at_ < right - 14 && Math.abs(at_ - ox) > 1) { ctx.moveTo(at_, oy); ctx.lineTo(at_, oy - 5); } }
    if (hasY) for (const tick of up.ticks) { const [, at_] = at([0, tick.at]); if (at_ > y + 14 && Math.abs(at_ - oy) > 1) { ctx.moveTo(ox, at_); ctx.lineTo(ox + 5, at_); } }
  }
  ctx.stroke();
  if (hasX) arrowHead(ctx, [right, oy], false, color);
  if (hasY) arrowHead(ctx, [ox, y], true, color);

  const { rows } = axesScene(item);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x - 1, y - 1, width + 2, height + 2);
  ctx.clip();
  ctx.lineJoin = "round";
  rows.forEach(({ row, lines, dashes }) => {
    ctx.strokeStyle = hues[row.hue].line;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    for (const { a, b } of dashes) run(ctx, [at(a), at(b)]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 2.75;
    ctx.beginPath();
    for (const line of lines) run(ctx, line.map(at));
    ctx.stroke();
  });
  ctx.restore();

  if (item.numbers) {
    const below = Math.max(y, Math.min(floor, oy)), beside = Math.max(x, Math.min(right, ox)), under = below + 7 + NUMBER * (item.pi ? 2.2 : 1) <= floor + 24, left = beside - x > 22 || hasY;
    for (const tick of across.ticks) { const [at_] = at([tick.at, 0]); if (at_ > x + 6 && at_ < right - 18 && !(hasY && Math.abs(at_ - ox) < 1)) drawTick(ctx, tick, at_, under ? below + 6 : below - 6 - NUMBER, "center", color, board); }
    for (const tick of up.ticks) { const [, at_] = at([0, tick.at]); if (at_ > y + 18 && at_ < floor - 6 && !(hasX && Math.abs(at_ - oy) < 1)) drawTick(ctx, tick, left ? beside - 6 : beside + 26, at_, "right", color, board); }
  }
  ctx.font = `italic ${LETTER - 1}px ${MATH}`;
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  if (hasX && hasY) text(ctx, "O", ox - 5, oy + 4, color, board);
  if (hasX) text(ctx, item.xName ?? "x", right - 1, oy + 7, color, board);
  if (hasY) text(ctx, item.yName ?? "y", ox - 9, y - 4, color, board);
  for (const { row, dots } of rows) for (const { at: spot, hollow } of dots) {
    const place = at(spot);
    if (place[0] >= x - 1 && place[0] <= right + 1 && place[1] >= y - 1 && place[1] <= floor + 1) dot(ctx, place, hollow ? 4 : 4.75, hues[row.hue].line, hollow ? board : undefined);
  }
}

/** Shows which axis is held, or would be by a press. */
export function drawHeldAxis(ctx: CanvasRenderingContext2D, item: WhiteboardAxesItem, held: HeldAxis, zoom: number, color: string): void {
  const [ox, oy] = onBoard(item, [0, 0]);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 6 / zoom;
  ctx.lineCap = "round";
  ctx.beginPath();
  if (held !== "y") { ctx.moveTo(item.x, oy); ctx.lineTo(item.x + item.width, oy); }
  if (held !== "x") { ctx.moveTo(ox, item.y); ctx.lineTo(ox, item.y + item.height); }
  ctx.stroke();
  ctx.restore();
}

function drawNumberLine(ctx: CanvasRenderingContext2D, item: WhiteboardAxesItem, { board, hues }: FigureColors): void {
  const { x, width, color } = item, right = x + width, { ux } = axesView(item), scale = item.height / LINE_HEIGHT, foot = item.y + item.height - LINE_FOOT * scale, at = (value: number) => x + (value - item.xMin) * ux;
  const { ticks } = ticksOf(item.xMin, item.xMax, ux, 30), { rows } = axesScene(item), taken = numbersBeside(item);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  ctx.moveTo(x, foot);
  ctx.lineTo(right - 8, foot);
  for (const tick of ticks) { const place = at(tick.at); if (place > x + 4 && place < right - 16) { ctx.moveTo(place, foot); ctx.lineTo(place, foot - (Math.abs(tick.at) < 1e-9 ? 8 : 6)); } }
  ctx.stroke();
  arrowHead(ctx, [right, foot], false, color);
  if (item.numbers) for (const tick of ticks) { const place = at(tick.at); if (place > x + 4 && place < right - 22 && !taken.some(other => Math.abs(other - (place - x)) < 24)) drawTick(ctx, tick, place, foot + 7, "center", color, board); }
  ctx.font = `italic ${LETTER - 1}px ${MATH}`;
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  text(ctx, item.xName ?? "x", right - 1, foot + 5, color, board);

  const drawn = rows.filter(({ stretches }) => stretches.length);
  drawn.forEach(({ row, stretches }, order) => {
    const level = foot - levelOf(order, drawn.length) * scale, hue = hues[row.hue].line;
    ctx.strokeStyle = hue;
    ctx.lineWidth = 2.25;
    ctx.lineJoin = "miter";
    ctx.beginPath();
    for (const { from, to } of stretches) {
      if (from === to || to <= item.xMin || from >= item.xMax) continue;
      const a = Math.max(x, at(from)), b = Math.min(right - 12, at(to));
      if (from > item.xMin) { ctx.moveTo(a, foot); ctx.lineTo(a, level); } else ctx.moveTo(a, level);
      ctx.lineTo(b, level);
      if (to < item.xMax) ctx.lineTo(b, foot);
    }
    ctx.stroke();
  });
  for (const { row, stretches, dots } of rows) {
    const hue = hues[row.hue].line, end = (value: number, closed: boolean) => { if (value > item.xMin && value < item.xMax) dot(ctx, [at(value), foot], closed ? 4.75 : 4.25, hue, closed ? undefined : board); };
    for (const { from, to, closedFrom, closedTo } of stretches) { end(from, closedFrom); if (to !== from) end(to, closedTo); }
    for (const { at: [value] } of dots) end(value, true);
  }
}
