import { WHITEBOARD_HUES, type WhiteboardAxesItem, type WhiteboardAxesRow, type WhiteboardCurveMark, type WhiteboardHue } from "../../../../shared/whiteboard/types";
import { curveOf, heldOn, holding, marksFor, rootsOf, specialOf, turnsOf, type Curve, type Spot, type Straight, type View } from "./curves";
import { numberLatex, placeLatex } from "./exactNumber";
import { eachPart, FigureError, IncompleteFormula, namesIn, worked, type Expr, type Meanings } from "./expression";
import { functionNamed, readLineRow, readRow, type Condition, type Statement } from "./statements";

export interface Dot { at: Spot; hollow?: boolean; latex?: string; /** Which of the row's `spots` it is, to move or remove it. */ spot?: number }
/** Part of a number line, from one number to another or on without end. */
export interface Stretch { from: number; to: number; closedFrom: boolean; closedTo: boolean }
export interface RowScene {
  row: WhiteboardAxesRow;
  statement: Statement | null;
  /** What to tell the teacher when it cannot be drawn. */
  error: string | null;
  /** Show the message only after the teacher leaves the formula. */
  incomplete?: boolean;
  curve: Curve | null;
  offered: WhiteboardCurveMark[];
  lines: Spot[][];
  dashes: Straight[];
  dots: Dot[];
  stretches: Stretch[];
}
export interface AxesScene { rows: RowScene[]; /** The letters to set with sliders, in the order they come up. */ letters: string[] }

/** A pause can last a whole explanation. Only leaving the row ends an unfinished formula. */
export function rowError(scene: RowScene | undefined, editing: boolean): string | null {
  return !scene || (editing && scene.incomplete) ? null : scene.error;
}

export const axesView = ({ width, height, xMin, xMax, yMin, yMax }: WhiteboardAxesItem): View => ({ xMin, xMax, yMin, yMax, ux: width / (xMax - xMin), uy: height / (yMax - yMin) });

export const LINE_HEIGHT = 96;
/** How far above the bottom of its box a number line runs. */
export const LINE_FOOT = 34;

/** From a coordinate system's own numbers to the board. */
export function onBoard(item: WhiteboardAxesItem, [x, y]: Spot): Spot {
  const { ux, uy } = axesView(item);
  return [item.x + (x - item.xMin) * ux, item.line ? item.y + item.height - LINE_FOOT * item.height / LINE_HEIGHT : item.y + (item.yMax - y) * uy];
}
export function onAxes(item: WhiteboardAxesItem, [x, y]: Spot): Spot {
  const { ux, uy } = axesView(item);
  return [item.xMin + (x - item.x) / ux, item.line ? 0 : item.yMax - (y - item.y) / uy];
}

type RowResult = Statement | { kind: "error"; message: string; incomplete: boolean };
const statementsKept = new Map<string, RowResult>();
function statementOf(row: WhiteboardAxesRow, line: boolean, functions: ReadonlySet<string>): RowResult {
  const key = `${line ? "line" : [...functions].sort().join(",")}\n${row.latex}`;
  let found = statementsKept.get(key);
  if (found === undefined) {
    try { found = line ? readLineRow(row.latex) : readRow(row.latex, functions); }
    catch (error) {
      if (!(error instanceof FigureError)) throw error;
      found = { kind: "error", message: error.message, incomplete: error instanceof IncompleteFormula };
    }
    if (statementsKept.size > 400) statementsKept.clear();
    statementsKept.set(key, found);
  }
  return found;
}

const partsOf = (statement: Statement): Expr[] => {
  const inConditions = (conditions: readonly Condition[]) => conditions.flatMap(({ parts }) => parts);
  switch (statement.kind) {
    case "function": return statement.pieces.flatMap(({ body, conditions }) => [body, ...inConditions(conditions)]);
    case "equation": return [statement.left, statement.right, ...inConditions(statement.conditions)];
    case "points": return statement.points.flatMap(({ x, y }) => [x, y]);
    case "ranges": return statement.any.flatMap(inConditions);
    case "numbers": return statement.numbers.map(({ at }) => at);
  }
};

function lettersIn(statements: readonly RowResult[]): string[] {
  const found = new Set<string>();
  for (const statement of statements) if (statement.kind !== "error") for (const part of partsOf(statement)) for (const name of namesIn(part)) if (name !== "x" && name !== "y") found.add(name);
  return [...found];
}

/** Where a letter starts, so that what is typed shows at once as it is usually drawn. */
export function startingValue(name: string, item: Pick<WhiteboardAxesItem, "rows" | "line">): number {
  const statements = item.rows.filter(({ latex }) => latex.trim()).map(row => statementOf(row, Boolean(item.line), functionsNamed(item.rows))), letters = lettersIn(statements);
  let base = false, whole = false;
  for (const statement of statements) if (statement.kind !== "error") {
    if (statement.kind === "equation") whole = true;
    for (const part of partsOf(statement)) eachPart(part, one => {
      const mentions = (expr: Expr) => expr.op === "name" && expr.name === name;
      if (one.op === "log" && mentions(one.base) || one.op === "power" && mentions(one.a) && namesIn(one.b).has("x")) base = true;
    });
  }
  if (base) return 2;
  if (whole) return ({ a: 3, b: 2, r: 2, p: 2 } as Record<string, number>)[name] ?? 1;
  if (["a", "b", "c"].every(letter => letters.includes(letter))) return ({ a: 1, b: -2, c: -3 } as Record<string, number>)[name] ?? 1;
  return ({ A: 2, varphi: 0 } as Record<string, number>)[name] ?? 1;
}

const functionsNamed = (rows: readonly WhiteboardAxesRow[]) => new Set(rows.flatMap(({ latex }) => functionNamed(latex) ?? []));

/** `rows` read again after a change, with values for new letters and without those no row uses. */
export function withLetters(item: WhiteboardAxesItem): WhiteboardAxesItem {
  const functions = functionsNamed(item.rows), statements = item.rows.filter(({ latex }) => latex.trim()).map(row => statementOf(row, Boolean(item.line), functions));
  const letters = lettersIn(statements), broken = statements.some(statement => statement.kind === "error"), params: Record<string, number> = {};
  for (const name of letters) params[name] = item.params[name] ?? startingValue(name, item);
  // While a row is being typed its letters may be gone for a moment; their values are kept until it can be read.
  if (broken) for (const [name, value] of Object.entries(item.params)) params[name] ??= value;
  const same = Object.keys(params).length === Object.keys(item.params).length && Object.entries(params).every(([name, value]) => item.params[name] === value);
  return same ? item : { ...item, params };
}

const scenes = new Map<string, AxesScene>();

/** Everything on a coordinate system or number line, in its own numbers. */
export function axesScene(item: WhiteboardAxesItem): AxesScene {
  const key = JSON.stringify([item.line, item.rows, item.params, item.xMin, item.xMax, item.yMin, item.yMax, Math.round(item.width), Math.round(item.height), item.pi]);
  const kept = scenes.get(key);
  if (kept) { scenes.delete(key); scenes.set(key, kept); return kept; }
  const scene = drawnScene(item);
  scenes.set(key, scene);
  if (scenes.size > 80) scenes.delete(scenes.keys().next().value!);
  return scene;
}

function drawnScene(item: WhiteboardAxesItem): AxesScene {
  const view = axesView(item), names = functionsNamed(item.rows), pi = Boolean(item.pi), read = item.rows.map(row => row.latex.trim() ? statementOf(row, Boolean(item.line), names) : null);
  const functions = new Map<string, Expr>();
  for (const statement of read) if (statement && statement.kind === "function" && statement.name && statement.pieces.length === 1) functions.set(statement.name, statement.pieces[0].body);
  const letters = lettersIn(read.filter(statement => statement !== null)), params = Object.fromEntries(letters.map(name => [name, item.params[name] ?? startingValue(name, item)])), meanings: Meanings = { params, functions };
  const rows = item.rows.map((row, i): RowScene => {
    const statement = read[i], scene: RowScene = { row, statement: null, error: null, curve: null, offered: [], lines: [], dashes: [], dots: [], stretches: [] };
    if (statement === null) return scene;
    if (statement.kind === "error") return { ...scene, error: statement.message, incomplete: statement.incomplete };
    try {
      scene.statement = statement;
      if (statement.kind === "function" || statement.kind === "equation") {
        scene.curve = curveOf(statement, meanings, view);
        scene.lines = scene.curve.lines;
        scene.dots = scene.curve.ends.map(({ at, closed }) => ({ at, hollow: !closed }));
        if (scene.curve.conic?.kind === "none") scene.error = "没有点满足这个方程";
      } else if (statement.kind === "points") {
        scene.dots = statement.points.map(({ name, x, y }) => { const at: Spot = [worked(x, meanings)(NaN, NaN), worked(y, meanings)(NaN, NaN)]; return { at, latex: name ?? placeLatex(at, pi) }; }).filter(({ at }) => at.every(Number.isFinite));
      } else if (statement.kind === "numbers") {
        scene.dots = statement.numbers.map(({ name, at }) => { const value = worked(at, meanings)(NaN, NaN); return { at: [value, 0] as Spot, latex: name ?? numberLatex(value) }; }).filter(({ at }) => Number.isFinite(at[0]));
      } else scene.stretches = stretchesOf(statement.any, meanings, item.xMin - 2 * (item.xMax - item.xMin), item.xMax + 2 * (item.xMax - item.xMin));
      if (statement.kind === "ranges" && !scene.stretches.length) scene.error = "没有数满足这个不等式";
    } catch (error) {
      if (!(error instanceof FigureError)) throw error;
      scene.error = error.message;
    }
    return scene;
  });
  const curves = rows.filter(({ curve }) => curve && curve.conic?.kind !== "none");
  for (const scene of rows) if (scene.curve) {
    const { curve, row } = scene, others = curves.filter(other => other !== scene).map(other => other.curve!);
    scene.offered = marksFor(curve, others.length);
    for (const mark of row.marks ?? []) {
      if (!scene.offered.includes(mark)) continue;
      const { points, lines } = specialOf(curve, mark, others, view, { pi });
      // A point where two curves meet is written once.
      const written = rows.slice(0, rows.indexOf(scene)).flatMap(({ dots }) => dots);
      scene.dots.push(...points.filter(({ at }) => ![...written, ...scene.dots].some(dot => dot.latex && Math.hypot(dot.at[0] - at[0], dot.at[1] - at[1]) < 1e-6)));
      scene.dashes.push(...lines);
    }
    row.spots?.forEach((spot, i) => { const at = heldOn(curve, spot); if (at) scene.dots.push({ at, latex: placeLatex(at, pi), spot: i }); });
  }
  return { rows, letters };
}

/** The parts of a number line where any of the conditions holds. */
export function stretchesOf(any: readonly (readonly Condition[])[], meanings: Meanings, from: number, to: number): Stretch[] {
  const holds = any.map(conditions => holding(conditions, meanings)), held = (x: number) => holds.some(all => all(x, NaN));
  const sides = any.flatMap(conditions => conditions.flatMap(({ parts, relations }) => relations.map((relation, i) => { const a = worked(parts[i], meanings), b = worked(parts[i + 1], meanings); return { relation, difference: (x: number) => a(x, NaN) - b(x, NaN) }; })));
  /** At a boundary, where what is compared is equal but for rounding. */
  const heldAt = (x: number) => any.some(conditions => conditions.every(({ parts, relations }) => relations.every((relation, i) => {
    const a = worked(parts[i], meanings)(x, NaN), b = worked(parts[i + 1], meanings)(x, NaN), difference = a - b, equal = Math.abs(difference) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
    if (!Number.isFinite(difference)) return false;
    switch (relation) { case "<": return !equal && difference < 0; case "<=": return equal || difference < 0; case ">": return !equal && difference > 0; case ">=": return equal || difference > 0; case "!=": return !equal; }
  })));
  const near = (to - from) * 1e-9, breaks: number[] = [], add = (x: number) => { if (!breaks.some(other => Math.abs(other - x) < near)) breaks.push(x); };
  for (const { difference } of sides) rootsOf(difference, from, to, 4000).forEach(add);
  // Where a formula stops being defined or jumps, nothing is equal and yet the answer changes.
  const count = 4001, step = (to - from) / count;
  for (let i = 0; i < count; i++) {
    let low = from + i * step, high = low + step;
    if (held(low) === held(high) || breaks.some(x => x >= low - near && x <= high + near)) continue;
    const start = held(low);
    for (let n = 0; n < 50; n++) { const middle = (low + high) / 2; if (held(middle) === start) low = middle; else high = middle; }
    const x = (low + high) / 2, round = Math.round(x * 1e6) / 1e6;
    add(Math.abs(round - x) < 1e-8 ? round : x);
  }
  breaks.sort((a, b) => a - b);
  const found: Stretch[] = [], edges = [-Infinity, ...breaks, Infinity];
  let open: Stretch | null = null;
  for (let i = 0; i < edges.length - 1; i++) {
    const a = edges[i], b = edges[i + 1], inside = held(a === -Infinity ? (b === Infinity ? 0.1234 : b - Math.max(1e-6, step)) : b === Infinity ? a + Math.max(1e-6, step) : (a + b) / 2), atA = a !== -Infinity && heldAt(a);
    if (open && !(atA && inside)) { found.push({ ...open, to: a, closedTo: atA }); open = null; if (inside) open = { from: a, to: b, closedFrom: atA, closedTo: false }; continue; }
    if (open) continue;
    if (inside) open = { from: a, to: b, closedFrom: atA, closedTo: false };
    else if (atA) found.push({ from: a, to: a, closedFrom: true, closedTo: true });
  }
  if (open) found.push({ ...open, to: Infinity, closedTo: false });
  return found;
}

export interface Tick { at: number; latex: string; over?: number }

const niceSteps = (least: number): number => { const power = 10 ** Math.floor(Math.log10(least)), part = least / power; return (part <= 1 ? 1 : part <= 2 ? 2 : part <= 5 ? 5 : 10) * power; };

/** The numbers written along an axis, at least `room` apart on the board. */
export function ticksOf(from: number, to: number, perUnit: number, room: number, pi = false): { step: number; ticks: Tick[] } {
  if (pi) {
    const step = [1 / 6, 1 / 4, 1 / 2, 1, 2, 5, 10, 20, 50].find(part => part * Math.PI * perUnit >= room) ?? 100, over = Math.round(1 / Math.min(1, step)), ticks: Tick[] = [];
    for (let i = Math.ceil(from / (step * Math.PI) - 1e-9); i <= to / (step * Math.PI) + 1e-9; i++) if (i) {
      const parts = Math.round(i * step * over), by = [6, 4, 3, 2].find(n => over % n === 0 && parts % n === 0) ?? 1, above = parts / by, below = over / by;
      ticks.push({ at: i * step * Math.PI, latex: `${above === 1 ? "" : above === -1 ? "−" : String(above).replace("-", "−")}π`, ...(below > 1 ? { over: below } : {}) });
    }
    return { step: step * Math.PI, ticks };
  }
  const step = niceSteps(room / perUnit), digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9)), ticks: Tick[] = [];
  for (let i = Math.ceil(from / step - 1e-9); i <= to / step + 1e-9; i++) ticks.push({ at: i * step, latex: (i * step).toFixed(digits).replace("-", "−") });
  return { step, ticks };
}

/** The places a coordinate system should show: the special points of its curves, its points and the origin. */
function placesToShow(item: WhiteboardAxesItem): Spot[] {
  const places: Spot[] = [[0, 0]], wide = { ...item, xMin: -60, xMax: 60, yMin: -60, yMax: 60, pi: undefined, rows: item.rows.map(row => ({ ...row, marks: [], spots: [] })) };
  for (const { curve, dots } of drawnScene(wide).rows) {
    places.push(...dots.map(({ at }) => at));
    if (!curve) continue;
    const { conic, as } = curve;
    if (conic && (conic.kind === "circle" || conic.kind === "ellipse" || conic.kind === "hyperbola")) {
      const { center: [x, y], a, b, along: [cos, sin] } = conic, reach = conic.kind === "hyperbola" ? 1.6 : 1;
      for (const [u, v] of [[a, 0], [-a, 0], [0, b], [0, -b]]) places.push([x + reach * (u * cos - v * sin), y + reach * (u * sin + v * cos)]);
    } else if (conic?.kind === "parabola") {
      const { vertex: [x, y], along: [dx, dy], p } = conic, on = Math.min(4 * p, 8);
      places.push([x, y], [x + dx * p, y + dy * p], [x + dx * on - dy * Math.sqrt(4 * p * on), y + dy * on + dx * Math.sqrt(4 * p * on)], [x + dx * on + dy * Math.sqrt(4 * p * on), y + dy * on - dx * Math.sqrt(4 * p * on)]);
    }
    if (as?.of === "x") {
      const turns = conic ? [] : turnsOf(as.at, -60, 60, 6000), roots = rootsOf(as.at, -60.003, 60.004, 6000), few = (spots: Spot[]) => spots.length > 6 ? spots.sort((a, b) => Math.abs(a[0]) - Math.abs(b[0])).slice(0, 4) : spots;
      places.push(...few(turns), ...few(roots.map((x): Spot => [x, 0])));
      if (Number.isFinite(as.at(0))) places.push([0, as.at(0)]);
    } else if (as) { if (Number.isFinite(as.at(0))) places.push([as.at(0), 0]); }
  }
  return places.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) < 1e6 && Math.abs(y) < 1e6);
}

const spread = (values: readonly number[]) => ({ low: Math.min(...values), high: Math.max(...values) });

/** The same coordinate system with its axes set so that everything on it can be seen. */
export function fitted(item: WhiteboardAxesItem): WhiteboardAxesItem {
  if (item.line) {
    const wide = drawnScene({ ...item, xMin: -300, xMax: 300 }), at = [0, ...wide.rows.flatMap(({ dots, stretches }) => [...dots.map(({ at: [x] }) => x), ...stretches.flatMap(({ from, to }) => [from, to])]).filter(Number.isFinite)];
    const { low, high } = spread(at), span = Math.max(8, (high - low) * 1.5), middle = (low + high) / 2;
    return { ...item, xMin: middle - span / 2, xMax: middle + span / 2 };
  }
  const places = placesToShow(item), x = spread(places.map(([x]) => x)), y = spread(places.map(([, y]) => y)), least = item.pi ? 13.2 : 8;
  const wide = Math.max(least, (x.high - x.low) * 1.4), tall = Math.max(item.pi ? 5 : 8, (y.high - y.low) * 1.4), middleX = (x.low + x.high) / 2, middleY = (y.low + y.high) / 2;
  let ux = item.width / wide, uy = item.height / tall;
  // One unit is as long on both axes unless that would leave the curve a mere line.
  if (Math.max(ux / uy, uy / ux) < 4.5) ux = uy = Math.min(ux, uy);
  return { ...item, xMin: middleX - item.width / ux / 2, xMax: middleX + item.width / ux / 2, yMin: middleY - item.height / uy / 2, yMax: middleY + item.height / uy / 2 };
}

/** Whether something worth seeing on it lies outside. */
export function showsAll(item: WhiteboardAxesItem): boolean {
  if (item.line) {
    const wide = drawnScene({ ...item, xMin: -300, xMax: 300 });
    return wide.rows.every(({ dots, stretches }) => [...dots.map(({ at }) => at[0]), ...stretches.flatMap(({ from, to }) => [from, to])].every(x => !Number.isFinite(x) || x > item.xMin && x < item.xMax));
  }
  // What lies on an axis is in sight where that axis runs along the edge.
  const inside = (at: number, low: number, high: number) => at > low && at < high || Math.abs(at) < 1e-9 && holdsZero(low, high);
  return placesToShow(item).every(([x, y]) => inside(x, item.xMin, item.xMax) && inside(y, item.yMin, item.yMax));
}
const holdsZero = (low: number, high: number) => { const slack = (high - low) * 1e-9; return low <= slack && high >= -slack; };

/** With the axes drawn closer together or further apart about the origin, or the middle where that is out of sight. */
export function zoomedAxes(item: WhiteboardAxesItem, factor: number): WhiteboardAxesItem {
  const about = (low: number, high: number) => { const middle = holdsZero(low, high) ? 0 : (low + high) / 2; return [middle + (low - middle) * factor, middle + (high - middle) * factor]; };
  const [xMin, xMax] = about(item.xMin, item.xMax), [yMin, yMax] = item.line ? [item.yMin, item.yMax] : about(item.yMin, item.yMax);
  if (xMax - xMin < 0.2 || xMax - xMin > 1e5 || !item.line && (yMax - yMin < 0.2 || yMax - yMin > 1e5)) return item;
  return { ...item, xMin, xMax, yMin, yMax };
}

/** With one side of its box moved to a place on the board. The units stay, so what was drawn on it stays right. */
export function extended(item: WhiteboardAxesItem, side: "left" | "right" | "top" | "bottom", to: number): WhiteboardAxesItem {
  const { ux, uy } = axesView(item), least = 80;
  switch (side) {
    case "left": { const x = Math.min(to, item.x + item.width - least); return { ...item, x, width: item.x + item.width - x, xMin: item.xMin + (x - item.x) / ux }; }
    case "right": { const width = Math.max(least, to - item.x); return { ...item, width, xMax: item.xMin + width / ux }; }
    case "top": { const y = Math.min(to, item.y + item.height - least); return { ...item, y, height: item.y + item.height - y, yMax: item.yMax - (y - item.y) / uy }; }
    case "bottom": { const height = Math.max(least, to - item.y); return { ...item, height, yMin: item.yMax - height / uy }; }
  }
}

/** What of a coordinate system is taken hold of to set where its axes run. */
export type HeldAxis = "x" | "y" | "origin";
export function axisNear(item: WhiteboardAxesItem, [x, y]: Spot, reach: number): HeldAxis | null {
  if (item.line || x < item.x - reach || x > item.x + item.width + reach || y < item.y - reach || y > item.y + item.height + reach) return null;
  const [ox, oy] = onBoard(item, [0, 0]);
  const across = holdsZero(item.yMin, item.yMax) && Math.abs(y - oy) <= reach, up = holdsZero(item.xMin, item.xMax) && Math.abs(x - ox) <= reach;
  return across && up ? "origin" : across ? "x" : up ? "y" : null;
}

/** How close to a whole number, or to the edge, an axis is before it goes there. */
const SETTLES = 5;
/** Where a range starts once zero has moved so far along it, no further than its ends with `kept`. */
function slidStart(start: number, span: number, size: number, by: number, whole: boolean, kept: boolean): number {
  if (!by) return start;
  const unit = size / span, to = kept ? Math.max(0, Math.min(size, by - start * unit)) : by - start * unit;
  if (Math.abs(to) <= SETTLES) return 0;
  if (Math.abs(to - size) <= SETTLES) return -span;
  const next = -to / unit, near = Math.round(next);
  return whole && unit >= 16 && Math.abs(near - next) * unit <= SETTLES ? near : next;
}

/**
 * With its axes moved by so much on the board while its box stays. An axis goes across itself at once, up to the edge, where
 * it can still be taken hold of. Along itself it goes only after `slack`, so that a hand that is not quite steady moves the
 * one axis alone, and then as far as one likes.
 */
export function slidAxes(item: WhiteboardAxesItem, held: HeldAxis, [dx, dy]: Spot, slack: number): WhiteboardAxesItem {
  const eased = (by: number) => Math.sign(by) * Math.max(0, Math.abs(by) - slack), wide = item.xMax - item.xMin, tall = item.yMax - item.yMin;
  const xMin = slidStart(item.xMin, wide, item.width, held === "x" ? eased(dx) : dx, !item.pi, held !== "x"), yMin = slidStart(item.yMin, tall, item.height, -(held === "y" ? eased(dy) : dy), true, held !== "y");
  return { ...item, xMin, xMax: xMin + wide, yMin, yMax: yMin + tall };
}

const LINE_UNIT = 48;

/** A new coordinate system or number line in a box drawn on the board. */
export function newAxes(id: string, line: boolean, box: { x: number; y: number; width: number; height: number }, look: { color: string; grid: boolean; numbers: boolean }): WhiteboardAxesItem {
  const unit = line ? Math.max(28, Math.min(LINE_UNIT, box.width / 10)) : Math.max(18, Math.min(40, Math.min(box.width, box.height) / 10));
  const x = box.width / unit / 2, y = box.height / unit / 2;
  return { id, kind: "axes", ...(line ? { line: true as const } : {}), ...box, xMin: -x, xMax: x, yMin: line ? 0 : -y, yMax: line ? 1 : y, color: look.color, grid: !line && look.grid, numbers: look.numbers, labels: true, rows: [], params: {} };
}

export function nextHue(rows: readonly WhiteboardAxesRow[]): WhiteboardHue {
  const usable = WHITEBOARD_HUES.filter(hue => hue !== "ink");
  return usable.find(hue => rows.every(row => row.hue !== hue)) ?? usable[rows.length % usable.length];
}

/** Whether any row uses sine and the like of x itself, so that parts of π suit the axis. */
export function countsInPi(item: WhiteboardAxesItem): boolean {
  let found = false;
  for (const { statement } of axesScene(item).rows) if (statement?.kind === "function" && statement.of === "x") for (const { body } of statement.pieces) eachPart(body, part => {
    if (part.op === "call" && ["sin", "cos", "tan", "cot"].includes(part.run) && namesIn(part.a).has("x")) found = true;
  });
  return found;
}

export interface SliderRange { min: number; max: number; step: number }
export function sliderRange(value: number): SliderRange {
  const size = Math.max(5, niceSteps(Math.abs(value) || 1) >= Math.abs(value) && Math.abs(value) > 5 ? niceSteps(Math.abs(value)) : 5);
  return { min: -size, max: size, step: size > 20 ? size / 100 : 0.1 };
}

export interface CurveSpot { row: number; /** In the coordinate system's own numbers. */ spot: Spot; /** On the board. */ at: Spot; /** The mark already there. */ marked?: number }

/** With one coordinate kept, the place on the curve right by a spot. */
function onCurve(curve: Curve, [x, y]: Spot, keep: "x" | "y"): Spot | null {
  if (curve.as && curve.as.of === keep) { const v = curve.as.at(keep === "x" ? x : y); return Number.isFinite(v) ? keep === "x" ? [x, v] : [v, y] : null; }
  let v = keep === "x" ? y : x;
  const f = (v: number) => keep === "x" ? curve.zero(x, v) : curve.zero(v, y);
  for (let i = 0; i < 30; i++) {
    const value = f(v), steep = (f(v + 1e-6) - f(v - 1e-6)) / 2e-6;
    if (!Number.isFinite(value + steep) || Math.abs(steep) < 1e-12) return null;
    v -= value / steep;
    if (Math.abs(value / steep) < 1e-12) return keep === "x" ? [x, v] : [v, y];
  }
  return Math.abs(f(v)) < 1e-7 ? keep === "x" ? [x, v] : [v, y] : null;
}

/**
 * The place on a curve closest to one on the board: a special point of the curve or one with a whole coordinate when that
 * is as near. `only` keeps to one curve however far away it is.
 */
export function curveSpotNear(item: WhiteboardAxesItem, place: Spot, reach: number, only?: number): CurveSpot | null {
  if (item.line) return null;
  const scene = axesScene(item), view = axesView(item), away = (spot: Spot) => { const [x, y] = onBoard(item, spot); return Math.hypot(x - place[0], y - place[1]); };
  let best: { row: number; spot: Spot; far: number } | null = null;
  scene.rows.forEach(({ dots, lines, row }, index) => {
    if (only !== undefined && index !== only) return;
    if (only === undefined) for (const { at, spot } of dots) if (spot !== undefined && away(at) <= reach && (!best || away(at) < best.far)) best = { row: index, spot: at, far: -1 };
    if (!row.latex) return;
    for (const line of lines) for (let i = 1; i < line.length; i++) {
      const [ax, ay] = onBoard(item, line[i - 1]), [bx, by] = onBoard(item, line[i]), dx = bx - ax, dy = by - ay, long = dx * dx + dy * dy, t = long ? Math.max(0, Math.min(1, ((place[0] - ax) * dx + (place[1] - ay) * dy) / long)) : 0, far = Math.hypot(ax + t * dx - place[0], ay + t * dy - place[1]);
      if (far < (best?.far ?? (only === undefined ? reach : Infinity))) best = { row: index, spot: [line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])], far };
    }
  });
  const found = best as { row: number; spot: Spot; far: number } | null;
  if (!found) return null;
  const { curve, row, dots } = scene.rows[found.row], result = (spot: Spot): CurveSpot => {
    const marked = dots.find(dot => dot.spot !== undefined && Math.hypot((dot.at[0] - spot[0]) * view.ux, (dot.at[1] - spot[1]) * view.uy) < 5)?.spot;
    return { row: found.row, spot, at: onBoard(item, spot), ...(marked !== undefined ? { marked } : {}) };
  };
  if (found.far === -1 || !curve) return result(found.spot);
  const near = Math.min(reach, 8), others = scene.rows.filter((_, i) => i !== found.row).flatMap(({ curve }) => curve ? [curve] : []);
  const isNear = (spot: Spot | null): spot is Spot => Boolean(spot) && Math.hypot((spot![0] - found.spot[0]) * view.ux, (spot![1] - found.spot[1]) * view.uy) <= near;
  const special = scene.rows[found.row].offered.flatMap(mark => specialOf(curve, mark, others, view).points.map(({ at }) => at)).filter(at => isOn(curve, at)).filter(isNear).sort((a, b) => away(a) - away(b))[0];
  if (special) return result(special);
  const step = item.pi ? Math.PI / 12 : 1, exact = [onCurve(curve, [Math.round(found.spot[0] / step) * step, found.spot[1]], "x"), onCurve(curve, [found.spot[0], Math.round(found.spot[1])], "y")].filter(isNear).sort((a, b) => away(a) - away(b))[0];
  if (exact) return result(exact);
  const fine = Math.abs(view.ux) > 60 ? 100 : 10, plain = item.pi ? null : onCurve(curve, [Math.round(found.spot[0] * fine) / fine, found.spot[1]], "x");
  return result(isNear(plain) ? plain : heldOn(curve, found.spot) ?? found.spot);
}
/** A focus or center belongs to a curve and does not lie on it. */
const isOn = (curve: Curve, [x, y]: Spot) => Math.abs(curve.zero(x, y)) < 1e-6;
