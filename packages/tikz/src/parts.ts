import { apart, chainOf, separateSides, sidesOf, type Chain, type Side } from "./chains";
import { difference, round, tinted } from "./changes";
import { hullOf, nudged, nudgedFirst, onlyMoved, outlinesOf, tried } from "./clear";
import { TikzError } from "./error";
import { Bounds, distance, point, toLine, type Point } from "./geometry";
import { pageOf } from "./guides";
import { arrowHead, arrowOption, blanked, isArrow, labelCenter, withOptions, type TikzEdit } from "./hand";
import { readNode, type Element, type Label, type Picture } from "./picture";
import { groupEnd, readCommand, readGroup, skipSpace } from "./read";
import { MARGIN, writeSvg } from "./svg";
import { flatten, subpaths } from "./trace";
import { labelHabits, labelSource, labelWords } from "./wording";

/** An outline in the units of the drawing's `viewBox`, to tell what is pointed at. */
export interface TikzShape { points: [number, number][]; filled: boolean }
/** At which ends a line has an arrow head. */
export interface TikzArrows { start: boolean; end: boolean }

/** What can be taken out or changed on its own: what one statement draws, one side of it or one label on it. */
export interface TikzPart {
  /** Tells it apart from the other parts of the same source. */
  key: string;
  /** Where the statement is in the source, with its semicolon. */
  from: number;
  to: number;
  /** What its label says, as a teacher would type it, and where the middle of that is. */
  words: string | null;
  center: [number, number] | null;
  /** Whether it is a label that can be put elsewhere. */
  movable: boolean;
  /** Whether the rest can do without it. */
  removable: boolean;
  /** Whether its lines are dashed, or nothing when that cannot be switched. */
  dashed: boolean | null;
  /** Its arrow heads, or nothing when it is not a line that could have some. */
  arrows: TikzArrows | null;
  shapes: TikzShape[];
  /** Only this part, in one color and in the frame of the whole drawing, to show which one it is. */
  svg: string;
}

type Draw = (source: string) => Picture;
interface Statement { from: number; to: number; name: string }
/** A node with text in a statement: where its options start, where all of it is and where its text is. */
interface Occurrence { head: number; from: number; to: number; textFrom: number; textTo: number }
/** What a part is made of, as far as changing it needs to know. */
type Piece = { key: string; statement: Statement; elements: Element[]; removable: boolean } & (
  /** All a statement draws; with `label`, a node. */
  | { kind: "whole"; label?: Label; node?: Occurrence }
  /** The line of a statement with labels on it, or with places the rest needs. */
  | { kind: "line" }
  | { kind: "side"; chain: Chain; line: Element; index: number; side: Side }
  | { kind: "label"; label: Label; node: Occurrence }
);

const DRAWING = new Set(["draw", "fill", "filldraw", "shade", "shadedraw", "node", "path", "pic"]);
/** Every part is found by drawing the picture without it. */
const MOST_STATEMENTS = 300, MOST_ELEMENTS = 1_000;
const MARKED: [number, number, number] = [0, 0x90 / 255, 1];
/** Places closer than this, in pt, are the same one written in two ways. */
const SAME = 0.05;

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
function statementsOf(source: string): Statement[] {
  const text = blanked(source), found: Statement[] = [], begin = /\\begin\s*\{tikzpicture\}/.exec(text);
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

/** The nodes of a statement that say something. */
function nodesOf(text: string, { from, to, name }: Statement): Occurrence[] {
  const found: Occurrence[] = [];
  /** `start` is where the node starts and `at` where its name does, which in `\node` comes later. */
  const read = (start: number, at: number) => {
    const { spec, end } = readNode(text, at);
    if (!spec.coordinate && spec.text.trim()) found.push({ head: at + "node".length, from: start, to: end, textFrom: end - 1 - spec.text.length, textTo: end - 1 });
    return end;
  };
  try {
    let at = from + 1 + name.length;
    if (name === "node") at = read(from, from + 1);
    while (at < to) {
      const c = text[at], word = /^(?:node|coordinate)(?![A-Za-z])/.exec(text.slice(at, at + 11))?.[0];
      if (c === "\\") at += 2;
      else if (c === "{" || c === "[" || c === "(") at = groupEnd(text, at);
      else if (word && !/[A-Za-z]/.test(text[at - 1])) at = read(at, at);
      else at++;
    }
    return found;
  } catch (error) { if (error instanceof TikzError) return []; throw error; }
}

const cut = (source: string, { from, to }: { from: number; to: number }) => source.slice(0, from) + source.slice(to);
/** The source with a `\draw` that no longer draws, so the places and labels on it stay. */
const undrawn = (source: string, { from, name }: Statement) => {
  const end = from + 1 + name.length, next = withOptions(source, end, option => /^draw\s*(?:=|$)/.test(option), []);
  return `${source.slice(0, from)}\\path${next.slice(end)}`;
};

/** What only `before` has when nothing else is different, or nothing. */
function missing(source: string, before: Picture, draw: Draw): Element[] | null {
  const after = tried(() => draw(source)), { gone, added } = after ? difference(before, after) : { gone: [], added: [] };
  return gone.length && !added.length ? gone : null;
}

const isLabel = (element: Element) => element.type === "label";
const strokes = (elements: readonly Element[]) => elements.flatMap(element => element.type === "path" && element.stroke?.opacity ? [element.stroke] : []);

/** What a statement draws, in as small pieces as can be changed on their own. */
function piecesOf(source: string, statement: Statement, whole: Picture, draw: Draw, everywhere: () => Occurrence[]): Piece[] {
  const text = blanked(source), nodes = nodesOf(text, statement), { from, name } = statement, key = String(from);
  const alone = missing(cut(source, statement), whole, draw);
  /** The label a node draws when the rest needs the node, if no other label can be meant. */
  const labelOf = (node: Occurrence): Label | undefined => {
    const said = (one: Occurrence) => text.slice(one.textFrom, one.textTo).trim(), same = everywhere().filter(other => said(other) === said(node));
    const labels = whole.labels.filter(label => label.text === said(node));
    return same.length === labels.length ? labels[same.findIndex(other => other.head === node.head)] : undefined;
  };
  const label = (node: Occurrence, index: number, of: Label | undefined): Piece[] => {
    if (!of) return [];
    const removable = name !== "node" && missing(cut(source, node), whole, draw) !== null;
    return [{ kind: "label", key: `${key}/${index}`, statement, elements: [of.element], removable, label: of, node }];
  };
  if (name === "node") {
    if (!alone) return nodes.slice(0, 1).flatMap((node, i) => label(node, i, labelOf(node)));
    const drawn = whole.labels.filter(({ element }) => alone.includes(element));
    return [{ kind: "whole", key, statement, elements: alone, removable: true, ...(nodes.length === 1 && drawn.length === 1 ? { label: drawn[0], node: nodes[0] } : {}) }];
  }

  const lines = name === "draw" ? (alone && !alone.some(isLabel) ? alone : missing(undrawn(source, statement), whole, draw)) : null;
  const labels = whole.labels.filter(({ element }) => alone?.includes(element));
  const own = nodes.flatMap((node, i) => label(node, i, alone && labels.length === nodes.length ? labels[i] : alone ? undefined : labelOf(node)));
  if (!lines) {
    // Only labels on a path that is not drawn, or something else that is one thing with them.
    if (!alone || own.length && alone.every(isLabel)) return own;
    return [{ kind: "whole", key, statement, elements: alone, removable: true }];
  }
  const start = readGroup(text, from + 1 + name.length, "[")?.end ?? from + 1 + name.length;
  const chain = lines.length === 1 ? chainOf(text, start, statement.to - 1) : null, sides = chain && separateSides(chain, lines[0]);
  if (sides) return [...sides.map((side, index): Piece => ({
    kind: "side", key: `${key}:${index}`, statement, elements: [{ ...lines[0], path: [{ type: "M", to: side.a }, { type: "L", to: side.b }] } as Element], removable: true, chain: chain!, line: lines[0], index, side
  })), ...own];
  return [alone && lines === alone ? { kind: "whole", key, statement, elements: alone, removable: true } : { kind: "line", key, statement, elements: lines, removable: whole.elements.length > lines.length }, ...own];
}

/** The line and the heads of an arrow, or of a line that could be one. */
function arrowsOf(piece: Piece): TikzArrows | null {
  if (piece.kind === "side") return { start: false, end: false };
  if (piece.statement.name !== "draw" || piece.kind === "label") return null;
  const [line, ...tips] = piece.elements;
  if (line.type !== "path" || line.tip || line.fill || !line.stroke || !tips.every(tip => tip.type === "path" && tip.tip)) return null;
  const { path } = line, last = path[path.length - 1];
  if (last.type === "Z" || subpaths(path).length > 1 || distance(path[0].to, last.to) < 1e-3) return null;
  const ends = tips.map(tip => {
    const box = new Bounds();
    if (tip.type === "path") box.addPath(tip.path);
    const middle = point((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
    return distance(middle, path[0].to) < distance(middle, last.to) ? "start" : "end";
  });
  return { start: ends.includes("start"), end: ends.includes("end") };
}

const wordsOf = (piece: Piece) => (piece.kind === "whole" || piece.kind === "label") && piece.label ? labelWords(piece.label.text) : null;

function* surveyed(source: string, draw: Draw, only?: string): Generator<{ piece: Piece; whole: Picture }> {
  const statements = statementsOf(source), whole = draw(source);
  if (statements.length > MOST_STATEMENTS || whole.elements.length > MOST_ELEMENTS) return;
  const text = blanked(source);
  let all: Occurrence[] | undefined;
  for (const statement of statements) if (only === undefined || parseInt(only) === statement.from) for (const piece of piecesOf(source, statement, whole, draw, () => all ??= statements.flatMap(each => nodesOf(text, each)))) if (only === undefined || piece.key === only) yield { piece, whole };
}

/** All parts, or only the one with this key. */
export function partsOf(source: string, draw: Draw, spacing: number, only?: string): TikzPart[] {
  return [...surveyed(source, draw, only)].map(({ piece, whole }) => {
    const { elements, key, statement: { from, to, name }, removable } = piece, { bounds } = whole, { out } = pageOf(whole);
    const place = (spot: Point): [number, number] => [spot.x + MARGIN - bounds.minX, MARGIN + bounds.maxY - spot.y];
    const shapes = elements.flatMap((element): TikzShape[] => element.type === "label"
      ? [{ points: hullOf(outlinesOf(element).flat()).map(place), filled: true }]
      : element.type === "path" ? flatten(element.path).map(outline => ({ points: outline.map(place), filled: Boolean(element.fill?.opacity) })) : []);
    const label = piece.kind === "whole" || piece.kind === "label" ? piece.label : undefined, center = label && out(labelCenter(label.element));
    return {
      key, from, to, words: wordsOf(piece), center: center ? [center.x, center.y] : null, removable,
      movable: label !== undefined && (piece.kind === "whole" ? elements.length === 1 : removable && label.bare),
      dashed: name === "draw" && piece.kind !== "label" && strokes(elements).length ? strokes(elements).some(({ dash }) => dash.length) : null, arrows: arrowsOf(piece),
      shapes: shapes.filter(({ points }) => points.length), svg: writeSvg(elements.map(element => tinted(element, MARKED)), bounds, "part-", spacing).svg
    };
  });
}

/** The piece a part stands for, when the source is still the one it was found in. */
function pieceOf(source: string, part: TikzPart, draw: Draw): { piece: Piece; whole: Picture } | null {
  const statements = statementsOf(source), statement = statements.find(({ from, to }) => from === part.from && to === part.to);
  if (!statement) return null;
  const whole = draw(source), text = blanked(source);
  const piece = piecesOf(source, statement, whole, draw, () => statements.flatMap(each => nodesOf(text, each))).find(({ key }) => key === part.key);
  return piece ? { piece, whole } : null;
}

/** The source without the part, when nothing else changes. */
export function withoutPart(source: string, part: TikzPart, draw: Draw): string | null {
  const found = pieceOf(source, part, draw);
  if (!found?.piece.removable) return null;
  const { piece, whole } = found;
  // It was found by taking it out.
  if (piece.kind === "whole") return cut(source, piece.statement);
  if (piece.kind === "label") return cut(source, piece.node);
  return piece.kind === "line" ? undrawn(source, piece.statement) : withoutSide(source, piece, whole, null, draw)?.source ?? null;
}

const sameLook = (one: Side, other: Side) => JSON.stringify(one.stroke, round) === JSON.stringify(other.stroke, round);
const sameEnds = (one: Side, other: Side) => distance(one.a, other.a) < SAME && distance(one.b, other.b) < SAME || distance(one.a, other.b) < SAME && distance(one.b, other.a) < SAME;

/** The source with one side of a shape taken out of it, and with `options` drawn as a line of its own again. */
function withoutSide(source: string, { statement, chain, line, index, side }: Extract<Piece, { kind: "side" }>, whole: Picture, options: { drop: (option: string) => boolean; more: string[] } | null, draw: Draw): TikzEdit | null {
  const { from, to } = statement, end = from + "\\draw".length, start = readGroup(blanked(source), end, "[")?.end ?? end, { rest, side: own } = apart(chain, index, line, whole);
  const kept = rest ? `${source.slice(from, start)} ${rest};` : "";
  let alone = "";
  if (options) {
    const statementAlone = `${source.slice(from, start)} ${own};`;
    alone = withOptions(statementAlone, "\\draw".length, options.drop, options.more);
  }
  const between = kept && alone ? "\n" : "", changed = source.slice(0, from) + kept + between + alone + source.slice(to), after = tried(() => draw(changed));
  if (!after) return null;
  const { gone, added } = difference(whole, after), before = gone.map(sidesOf), now = added.filter(element => !(element.type === "path" && element.tip)).map(sidesOf);
  if (before.some(sides => !sides) || now.some(sides => !sides)) return null;
  const left = now.flat() as Side[];
  // All other sides have to be where they were and look as they did.
  const lost = (before.flat() as Side[]).filter(old => {
    const same = left.findIndex(next => sameEnds(old, next) && sameLook(old, next));
    if (same >= 0) left.splice(same, 1);
    return same < 0;
  });
  if (lost.length !== 1 || !sameEnds(lost[0], side)) return null;
  if (!options) return left.length || now.length !== added.length ? null : { source: changed, key: "" };
  // An arrow head takes the place of the end of its line.
  if (left.length !== 1 || [left[0].a, left[0].b].some(spot => toLine(spot, side.a, side.b) > SAME)) return null;
  return { source: changed, key: String(from + kept.length + between.length) };
}

/** The source with dashed lines solid and solid ones dashed, when that is all that changes. */
export function dashedPart(source: string, part: TikzPart, draw: Draw): TikzEdit | null {
  const found = part.dashed === null ? null : pieceOf(source, part, draw);
  if (!found) return null;
  const { piece, whole: before } = found, wanted = part.dashed ? "solid" : "dashed";
  if (piece.kind === "side") return withoutSide(source, piece, before, { drop: option => option === "solid" || option === "dashed", more: part.dashed ? [] : ["dashed"] }, draw)
    ?? withoutSide(source, piece, before, { drop: () => false, more: [wanted] }, draw);
  const text = blanked(source), command = readCommand(text, part.from);
  if (!command) return null;
  const options = readGroup(text, command.end, "["), end = command.end, close = (options?.end ?? 0) - 1;
  // Switched back, what was added before is taken out again.
  const last = options && /(?:^|,)\s*(?:solid|dashed)\s*$/.exec(options.body)?.[0].length;
  const look = (element: Element) => JSON.stringify(element.type === "path" && element.stroke ? { ...element, stroke: { ...element.stroke, dash: [] } } : element, round);
  const changed = [
    ...(last ? [source.slice(0, close - last) + source.slice(close)] : []),
    options ? `${source.slice(0, close)}${/[[,]\s*$/.test(text.slice(0, close)) ? "" : ","}${wanted}${source.slice(close)}` : `${source.slice(0, end)}[${wanted}]${source.slice(end)}`
  ].find(next => {
    const after = tried(() => draw(next));
    if (!after) return false;
    const { gone, added } = difference(before, after);
    return added.length > 0 && JSON.stringify(gone.map(look).sort()) === JSON.stringify(added.map(look).sort())
      && strokes(added).some(({ dash }) => dash.length) !== part.dashed;
  });
  return changed ? { source: changed, key: part.key } : null;
}

/** The source with arrow heads at these ends of a line and no others, like those the drawing has. */
export function arrowedPart(source: string, part: TikzPart, arrows: TikzArrows, draw: Draw): TikzEdit | null {
  const found = part.arrows ? pieceOf(source, part, draw) : null;
  if (!found) return null;
  const { piece, whole } = found, count = Number(arrows.start) + Number(arrows.end), option = arrowOption(arrowHead(source), arrows);
  if (piece.kind === "side") return count ? withoutSide(source, piece, whole, { drop: isArrow, more: [option] }, draw) : null;
  const end = piece.statement.from + 1 + piece.statement.name.length;
  for (const more of count ? [[option]] : [[], ["-"]]) {
    const changed = withOptions(source, end, isArrow, more), after = tried(() => draw(changed));
    if (!after) continue;
    const { gone, added } = difference(whole, after), tips = added.filter(element => element.type === "path" && element.tip);
    if (gone.some(element => !piece.elements.includes(element)) || added.some(element => element.type !== "path")) continue;
    const now = pieceOf(changed, { ...part, to: part.to + changed.length - source.length }, draw)?.piece, has = now && arrowsOf(now);
    if (has && has.start === arrows.start && has.end === arrows.end && (count === 0) === (tips.length === 0 && now.elements.length === 1)) return { source: changed, key: part.key };
  }
  return null;
}

/** The source with the part's label moved, right and down in the units of the `viewBox`, when nothing else moves. */
export function movedPart(source: string, part: TikzPart, right: number, down: number, draw: Draw): TikzEdit | null {
  const found = part.movable ? pieceOf(source, part, draw) : null, by = point(Math.round(right * 10) / 10, -Math.round(down * 10) / 10);
  if (!found || !("label" in found.piece) || !found.piece.label || !found.piece.node || !Number.isFinite(by.x) || !Number.isFinite(by.y) || !by.x && !by.y) return null;
  const { piece: { label, node }, whole } = found;
  const changed = [nudged, ...(source[node.head] === "[" ? [nudgedFirst] : [])].map(write => write(source, node.head, by)).find(next => {
    const after = tried(() => draw(next));
    return after !== undefined && onlyMoved(whole, after, label, by);
  });
  return changed ? { source: changed, key: part.key } : null;
}

/** The source with other words in the part's label. Characters that cannot be drawn throw. */
export function rewordedPart(source: string, part: TikzPart, words: string, draw: Draw): TikzEdit | null {
  const found = part.words === null || !words.trim() ? null : pieceOf(source, part, draw);
  if (!found || !("label" in found.piece) || !found.piece.label || !found.piece.node) return null;
  const { piece: { label, node }, whole } = found, others = whole.labels.filter(other => other !== label).map(({ text }) => text);
  const text = labelSource(words, labelHabits(others), label.text), changed = source.slice(0, node.textFrom) + text + source.slice(node.textTo), after = draw(changed);
  // Only this label says something else, wherever its frame and what ends there go.
  const rest = [...others];
  const now = after.labels.filter(other => { const same = rest.indexOf(other.text); if (same >= 0) rest.splice(same, 1); return same < 0; });
  return !rest.length && now.length <= 1 && after.labels.length === whole.labels.length ? { source: changed, key: part.key } : null;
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
