import { difference, round, tinted } from "./changes";
import { hullOf, onlyMoved, outlinesOf, tried, written } from "./clear";
import { TikzError } from "./error";
import { apply, point, type Point } from "./geometry";
import type { Element, Picture } from "./picture";
import { groupEnd, readCommand, readGroup, skipSpace } from "./read";
import { MARGIN, writeSvg } from "./svg";
import { flatten } from "./trace";

/** An outline in the units of the drawing's `viewBox`, to tell what is pointed at. */
export interface TikzShape { points: [number, number][]; filled: boolean }

/** What one statement alone draws, so it can be taken out or changed and nothing else with it. */
export interface TikzPart {
  /** Where the statement is in the source, with its semicolon. */
  from: number;
  to: number;
  /** The label as written, when that is all it draws. Only then can it be moved. */
  label: string | null;
  /** Whether its lines are dashed, or nothing when that cannot be switched. */
  dashed: boolean | null;
  shapes: TikzShape[];
  /** Only this part, in one color and in the frame of the whole drawing, to show which one it is. */
  svg: string;
}

type Draw = (source: string) => Picture;

const DRAWING = new Set(["draw", "fill", "filldraw", "shade", "shadedraw", "node", "path", "pic"]);
/** Every part is found by drawing the picture without it. */
const MOST_STATEMENTS = 300, MOST_ELEMENTS = 1_000;
const MARKED: [number, number, number] = [0, 0x90 / 255, 1];

/** Comments as spaces, so places stay the same. */
const blanked = (source: string) => source.replace(/(\\[\s\S])|%[^\n]*/g, (found, escaped?: string) => escaped ?? " ".repeat(found.length));

/** Just past the next semicolon outside braces. */
function statementEnd(text: string, at: number): number {
  for (let i = at; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") i = groupEnd(text, i) - 1;
    else if (text[i] === ";") return i + 1;
  }
  throw new TikzError("缺少分号。");
}

/** Past a loop and what it repeats, which is never one thing. */
function loopEnd(text: string, at: number): number {
  const list = /^[^{};]*?\bin\s*/.exec(text.slice(at));
  if (!list) return statementEnd(text, at);
  const values = readGroup(text, at + list[0].length, "{");
  if (!values) return statementEnd(text, at);
  const start = skipSpace(text, values.end), command = readCommand(text, start);
  return command?.name === "foreach" ? loopEnd(text, command.end) : text[start] === "{" ? groupEnd(text, start) : statementEnd(text, start);
}

/** The statements that draw something, up to the first thing that cannot be told apart. */
function statementsOf(source: string): { from: number; to: number; name: string }[] {
  const text = blanked(source), found: { from: number; to: number; name: string }[] = [], begin = /\\begin\s*\{tikzpicture\}/.exec(text);
  if (!begin) return found;
  const past = (at: number, ...open: ("{" | "[")[]) => open.reduce((end, bracket) => readGroup(text, end, bracket)?.end ?? end, at);
  try {
    for (let at = past(begin.index + begin[0].length, "["); ;) {
      at = skipSpace(text, at);
      const command = readCommand(text, at);
      if (!command) return found;
      const { name, end } = command;
      if (name === "end" && readGroup(text, end, "{")?.body === "tikzpicture") return found;
      if (name === "begin" || name === "end") at = past(end, "{", "[");
      else if (name === "foreach") at = loopEnd(text, end);
      else if (name === "definecolor" || name === "colorlet" || name === "tikzset") at = past(end, "{", "{", "{");
      else {
        const to = statementEnd(text, end);
        if (DRAWING.has(name)) found.push({ from: at, to, name });
        at = to;
      }
    }
  } catch (error) { if (error instanceof TikzError) return found; throw error; }
}

const without = (source: string, { from, to }: { from: number; to: number }) => source.slice(0, from) + source.slice(to);

/** What only the statement draws, or nothing when the rest needs it or changes with it. */
function drawnAlone(source: string, statement: { from: number; to: number }, whole: Picture, draw: Draw): Element[] | null {
  const rest = tried(() => draw(without(source, statement)));
  const { gone, added } = rest ? difference(whole, rest) : { gone: [], added: [] };
  return gone.length && !added.length ? gone : null;
}

const strokes = (elements: readonly Element[]) => elements.flatMap(element => element.type === "path" && element.stroke?.opacity ? [element.stroke] : []);

export function partsOf(source: string, draw: Draw, spacing: number): TikzPart[] {
  const statements = statementsOf(source), whole = draw(source);
  if (statements.length > MOST_STATEMENTS || whole.elements.length > MOST_ELEMENTS) return [];
  const { bounds } = whole, place = ({ x, y }: Point): [number, number] => [x + MARGIN - bounds.minX, MARGIN + bounds.maxY - y];
  return statements.flatMap(({ from, to, name }) => {
    const elements = drawnAlone(source, { from, to }, whole, draw);
    if (!elements) return [];
    const own = elements.length === 1 ? whole.labels.find(label => label.element === elements[0]) : undefined;
    const shapes = elements.flatMap((element): TikzShape[] => element.type === "label"
      ? [{ points: hullOf(outlinesOf(element).flat()).map(place), filled: true }]
      : element.type === "path" ? flatten(element.path).map(outline => ({ points: outline.map(place), filled: Boolean(element.fill?.opacity) })) : []);
    return [{
      from, to, label: own?.text ?? null, dashed: name === "draw" && strokes(elements).length ? strokes(elements).some(({ dash }) => dash.length) : null,
      shapes: shapes.filter(({ points }) => points.length), svg: writeSvg(elements.map(element => tinted(element, MARKED)), bounds, "part-", spacing).svg
    }];
  });
}

/** The source without the part, when nothing else changes. */
export function withoutPart(source: string, part: TikzPart, draw: Draw): string | null {
  const whole = draw(source);
  return drawnAlone(source, part, whole, draw) ? without(source, part) : null;
}

/** The source with dashed lines solid and solid ones dashed, when that is all that changes. */
export function dashedPart(source: string, part: TikzPart, draw: Draw): string | null {
  if (part.dashed === null) return null;
  const text = blanked(source), command = readCommand(text, part.from), wanted = part.dashed ? "solid" : "dashed", before = draw(source);
  if (!command) return null;
  const options = readGroup(text, command.end, "["), end = command.end, close = (options?.end ?? 0) - 1;
  // Switched back, what was added before is taken out again.
  const last = options && /(?:^|,)\s*(?:solid|dashed)\s*$/.exec(options.body)?.[0].length;
  const look = (element: Element) => JSON.stringify(element.type === "path" && element.stroke ? { ...element, stroke: { ...element.stroke, dash: [] } } : element, round);
  return [
    ...(last ? [source.slice(0, close - last) + source.slice(close)] : []),
    options ? `${source.slice(0, close)}${/[[,]\s*$/.test(text.slice(0, close)) ? "" : ","}${wanted}${source.slice(close)}` : `${source.slice(0, end)}[${wanted}]${source.slice(end)}`
  ].find(changed => {
    const after = tried(() => draw(changed));
    if (!after) return false;
    const { gone, added } = difference(before, after);
    return added.length > 0 && JSON.stringify(gone.map(look).sort()) === JSON.stringify(added.map(look).sort())
      && strokes(added).some(({ dash }) => dash.length) !== part.dashed;
  }) ?? null;
}

/** The source with the part's label moved, right and down in the units of the `viewBox`, when nothing else moves. */
export function movedPart(source: string, part: TikzPart, right: number, down: number, draw: Draw): string | null {
  const before = draw(source), elements = part.label === null ? null : drawnAlone(source, part, before, draw);
  const label = elements && before.labels.find(({ element }) => element === elements[0]), by = point(Math.round(right * 10) / 10, -Math.round(down * 10) / 10);
  if (!label || !Number.isFinite(by.x) || !Number.isFinite(by.y) || !by.x && !by.y) return null;
  const changed = tried(() => written(source, before.labels, label, by)), after = changed ? tried(() => draw(changed)) : undefined;
  return changed && after && onlyMoved(before, after, label, by) ? changed : null;
}

/** The part at a place of the drawing: the nearest within `reach`, and of those in filled areas the smallest. */
export function partAt(parts: readonly TikzPart[], x: number, y: number, reach: number): TikzPart | null {
  let best: { part: TikzPart; away: number; size: number } | null = null;
  for (const part of parts) for (const { points, filled } of part.shapes) {
    let away = Infinity, inside = false, size = 0;
    for (let i = 0; i < points.length; i++) {
      const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length], dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
      size += ax * by - bx * ay;
      if (ay > y !== by > y && x < ax + dx * (y - ay) / dy) inside = !inside;
      // Only a filled shape is closed for sure.
      if (i === points.length - 1 && !filled) continue;
      const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
      away = Math.min(away, Math.hypot(ax + t * dx - x, ay + t * dy - y));
    }
    const area = Math.abs(size) / 2, distance = filled && inside ? 0 : away;
    if (distance > reach) continue;
    const found = { part, away: distance, size: filled && inside ? area : 0 };
    if (!best || found.size < best.size || found.size === best.size && found.away <= best.away) best = found;
  }
  return best?.part ?? null;
}
