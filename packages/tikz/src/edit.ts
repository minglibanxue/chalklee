import { hex, parseHex } from "./color";
import { nudged, nudgedFirst, outlinesOf, tried } from "./clear";
import { Bounds, distance, point, type Point, type Segment } from "./geometry";
import { TikzError } from "./error";
import { mainLineWidth } from "./lines";
import { environmentEnd, type Element, type Picture, type Stroke } from "./picture";
import { atomsOf, centerOf, piecesOf, sameAtoms, sameIn, seen, shapeOf, statementsOf, type Group, type Piece, type Statement } from "./pieces";
import { readGroup } from "./read";
import { circleOf, flatten, subpaths } from "./trace";
import { arrowHead, arrowOption, blanked, bracketed, color, fillOptions, isArrow, isDash, isFill, isPaint, isTransform, isWidth, optionsAt, pathText, plain, SAME, strokeOptions, type TikzArrows } from "./write";
import { labelHabits, labelSource } from "./wording";

/** What an area is filled with. */
export type TikzFill = "none" | "solid" | "north east lines" | "north west lines" | "horizontal lines" | "vertical lines" | "crosshatch" | "dots";
export type TikzDash = "solid" | "dashed" | "dotted" | "dash dot";
/**
 * What is not given stays as it is, or looks like the rest of the drawing when it is new. `width` is in pt, as drawn, and
 * colors are written `#rrggbb`. `color` is that of a line with its heads, or of words; `fillColor` goes with `fill`, which
 * without it is light gray, or black for a pattern.
 */
export interface TikzLook { dash?: TikzDash; arrows?: TikzArrows; width?: number; color?: string; fill?: TikzFill; fillColor?: string }

/** One change to a drawing. Paths and places are on the picture, with y pointing up. */
export type Change =
  | { kind: "remove"; key: string }
  /** A path of several parts leaves a gap between them. */
  | { kind: "path"; key: string; path: Segment[] }
  | { kind: "look"; key: string; look: TikzLook }
  | { kind: "move"; key: string; by: Point }
  | { kind: "copy"; key: string; by: Point }
  | { kind: "words"; key: string; words: string }
  | { kind: "size"; key: string; by: number }
  | { kind: "add"; path: Segment[]; look?: TikzLook; behind?: boolean }
  | { kind: "label"; at: Point; words: string; color?: string }
  | { kind: "dot"; at: Point; color?: string };

type Draw = (source: string) => Picture;
/** A source, and which stretches of it say what was changed or added. */
interface Edit { source: string; own: [number, number][] }
interface Sheet { source: string; text: string; picture: Picture; statements: Statement[]; pieces: Piece[] }

/** A line much wider than most of what is drawn, such as a pipe, says nothing about how wide lines are here. */
const MUCH_WIDER = 3;
/** The radius of a dot in pt when the drawing has none, and the largest one that counts as such. */
const DOT = 1.2, LARGEST_DOT = 3;

const strokeOf = (elements: readonly Element[]): Stroke | undefined => { for (const element of elements) if (element.type === "path" && !element.tip && element.stroke) return element.stroke; return undefined; };
const lengthOf = (path: readonly Segment[]) => flatten(path).reduce((sum, spots) => spots.reduce((whole, spot, i) => whole + (i ? distance(spots[i - 1], spot) : 0), sum), 0);

/** How wide the lines of the drawing are, 0 when it has none to go by. */
export function usualWidth(elements: readonly Element[]): number {
  const lengths = new Map<number, number>();
  for (const element of elements) if (element.type === "path" && !element.tip && element.stroke?.opacity && element.stroke.color.some(part => part < 1)) lengths.set(element.stroke.width, (lengths.get(element.stroke.width) ?? 0) + lengthOf(element.path));
  const main = mainLineWidth(elements), most = [...lengths].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  return main > MUCH_WIDER * most ? most : main;
}

export function sheetOf(source: string, draw: Draw): Sheet {
  const text = blanked(source), picture = draw(text), statements = statementsOf(text, picture);
  return { source, text, picture, statements, pieces: statements.flatMap(piecesOf) };
}

/** Whether something lies outside of a frame that does not grow with it. */
function cutOff(picture: Picture, elements: readonly Element[], slack = 1): boolean {
  const box = new Bounds(), { bounds } = picture;
  for (const element of elements) if (element.type === "label") for (const spot of outlinesOf(element).flat()) box.add(spot); else if (element.type === "path") box.addPath(element.path);
  return !box.empty && (box.minX < bounds.minX - slack || box.maxX > bounds.maxX + slack || box.minY < bounds.minY - slack || box.maxY > bounds.maxY + slack);
}

const LIGHT = "#cccccc", BLACK = "#000000";
/** A color as an option says it. */
const inkOf = (text: string) => { const parts = parseHex(text); if (!parts) throw new TikzError(`没有颜色“${text}”。`); return text.toLowerCase() === LIGHT ? "black!20" : color(parts); };
const isInk = (parts: Stroke["color"], text: string) => hex(parts) === text.toLowerCase();
function fillsOf({ fill = "none", fillColor }: TikzLook): string[] {
  if (fill === "none") return [];
  if (fill === "solid") return [`fill=${inkOf(fillColor ?? LIGHT)}`];
  return [`pattern=${fill}`, ...(fillColor && fillColor !== BLACK ? [`pattern color=${inkOf(fillColor)}`] : [])];
}

/** Ways to give something a color: in place of the one its options name, which may color more than that, or over it. */
type Coloring = "plain" | "named" | "over";
const coloringsOf = (color: string | undefined): readonly Coloring[] => color === undefined ? ["over"] : color === BLACK ? ["plain", "named", "over"] : ["named", "over"];

/** The options that `look` asks for, over the ones a line has already. What the command itself shades would lie over another fill. */
function dressed(options: readonly string[], look: TikzLook, { picture, source }: Sheet, coloring: Coloring, command = "path"): string[] {
  const drop = (option: string) => look.dash !== undefined && isDash(option) || look.arrows !== undefined && isArrow(option) || look.width !== undefined && isWidth(option) || look.fill !== undefined && isFill(option)
    || look.color !== undefined && (/^draw\s*=/.test(option) || coloring !== "over" && namesColor(option, picture));
  return [
    ...options.filter(option => !drop(option)), ...(look.dash === undefined ? [] : [look.dash]),
    ...(look.arrows === undefined ? [] : [arrowOption(arrowHead(source), look.arrows)]),
    ...(look.width === undefined ? [] : [`line width=${plain(look.width / picture.lineScale, 3)}pt`]), ...(look.color === undefined || coloring === "plain" ? [] : [`draw=${inkOf(look.color)}`]), ...fillsOf(look),
    ...(look.fill !== undefined && /^shade/.test(command) ? ["shade=none"] : [])
  ];
}
const namesColor = (option: string, picture: Picture) => /^color\s*=/.test(option) || picture.isColor(option);

/** The ways to write a line as a statement of its own, the plainest first. */
function* written(sheet: Sheet, statement: Statement, group: Group, path: readonly Segment[], look: TikzLook | null, arrows: TikzArrows | null): Generator<string> {
  const { source, picture } = sheet, { origin } = statement, name = `\\${origin.name}`, { options } = optionsAt(source, origin.from + name.length);
  const names = picture.namedPoints().filter(({ name: called }) => /^[\w\s']+$/.test(called)), whole = group.units.length === 1;
  const text = (named: boolean) => pathText(path, picture, origin.frame, named ? names : []);
  const wanted: TikzLook = { ...look, ...(look?.arrows || !arrows || whole ? {} : { arrows }) };
  const bare = wanted.arrows && !wanted.arrows.start && !wanted.arrows.end ? { ...wanted, arrows: undefined } : wanted;
  const colorings = coloringsOf(wanted.color);
  if (group.base.main && !["node", "coordinate", "pic"].includes(origin.name)) for (const own of [bare, wanted]) {
    for (const coloring of colorings) {
      const kept = dressed(options.filter(option => !isTransform(option) && !(bare !== wanted && isArrow(option))), own, sheet, coloring, origin.name).filter((option, _, all) => !(option === "solid" && !all.some(other => other !== option && isDash(other)) && !group.elements.some(element => element.type === "path" && element.stroke?.dash.length)));
      for (const named of names.length ? [true, false] : [false]) yield `${name}${bracketed(kept)} ${text(named)};`;
    }
    if (own === wanted && bare === wanted) break;
  }
  // Spelled out, it looks the same wherever its options came from.
  const line = group.elements.find((element): element is Extract<Element, { type: "path" }> => element.type === "path" && !element.tip);
  const fill = line && fillOptions(line), drawn = strokeOf(group.elements);
  if (!line || !fill || group.base.decorated) return;
  const heads = wanted.arrows ?? arrows, spelled = [...(drawn ? [...(drawn.color.some(Boolean) ? [] : ["draw"]), ...strokeOptions(drawn, picture.lineScale, picture.spacingScale)] : []), ...fill, ...(heads && (heads.start || heads.end) ? [arrowOption(arrowHead(source), heads)] : ["-"])];
  for (const coloring of colorings) yield `\\path${bracketed(dressed(spelled, wanted, sheet, coloring))} ${text(false)};`;
}

/** The statement without what its path draws, so the places and labels on it stay. */
function silent({ source, text }: Sheet, { origin: { from, to, name } }: Statement): string {
  const { options, end } = optionsAt(source, from + 1 + name.length);
  return `\\path${bracketed(options.filter(option => !isPaint(option) && !isArrow(option)))}${source.slice(end, to)}`.replace(/[ \t]+(?=\n)/g, "") || text.slice(from, to);
}
/** Whether something in the statement is there for more than its line. */
const holdsMore = (text: string) => /(?<![A-Za-z\\])(?:node|coordinate|pic)(?![A-Za-z])|name path/.test(text);

/** The lines of a statement that are left without one of them, as runs that go on where the last one ends. */
function remaining(group: Group, left: number): Segment[][] {
  const units = group.units.filter((_, i) => i !== left), runs: Segment[][] = [];
  for (const unit of units) {
    const last = runs[runs.length - 1], end = last?.[last.length - 1].to;
    if (end && distance(end, unit[0].to) < 1e-3 && unit[unit.length - 1].type !== "Z" && last[last.length - 1].type !== "Z") last.push(...unit.slice(1)); else runs.push([...unit]);
  }
  // Around the corner where the shape starts and ends.
  const first = runs[0], last = runs[runs.length - 1];
  if (runs.length > 1 && first !== last && distance(last[last.length - 1].to, first[0].to) < 1e-3 && last[last.length - 1].type !== "Z") { last.push(...first.slice(1)); runs.shift(); }
  return runs;
}

/** What a piece is replaced with: another path or look, itself and a copy, or nothing. */
interface Wanted { path?: Segment[]; look?: TikzLook; also?: boolean }

/** The source with a line changed, when nothing else changes. */
function rewritten(sheet: Sheet, piece: Extract<Piece, { kind: "path" }>, wanted: Wanted | null, draw: Draw): Edit | null {
  const { source, text, picture } = sheet, { statement, group, unit } = piece, { origin } = statement, { from, to } = origin, original = source.slice(from, to);
  const rest = wanted?.also ? atomsOf(picture.elements) : atomsWithout(picture, piece), wasCut = cutOff(picture, piece.elements);
  const others = statement.groups.filter(other => other !== group), holds = holdsMore(text.slice(from, to)), path = wanted?.path ?? piece.path;
  const check = (next: string, own: [number, number] | null): Edit | null => {
    const after = tried(() => sheetOf(next, draw));
    if (!after) return null;
    const mine = own ? after.statements.filter(({ origin: other }) => other.from >= own[0] && other.to <= own[1]).flatMap(({ groups }) => groups.flatMap(({ elements }) => elements)) : [], isMine = new Set(mine);
    if (own && !seen(mine).length || !wasCut && cutOff(after.picture, mine)) return null;
    if (!sameAtoms(rest, atomsOf(after.picture.elements.filter(element => !isMine.has(element))))) return null;
    if (own) {
      const drawn = after.pieces.filter((one): one is Extract<Piece, { kind: "path" }> => one.kind === "path" && isMine.has(one.elements[0]));
      if (!samePath(drawn.flatMap(one => one.path), path) || !looksLike(drawn, piece, wanted!.look)) return null;
    }
    return { source: next, own: own ? [own] : [] };
  };

  if (wanted?.also) {
    for (const own of written(sheet, statement, group, path, wanted.look ?? null, piece.arrows)) {
      const found = check(`${source.slice(0, to)}\n${own}${source.slice(to)}`, [to + 1, to + 1 + own.length]);
      if (found) return found;
    }
    return null;
  }
  // What the options say applies to all of the statement, so they can say it when there is nothing else.
  if (wanted?.look && !wanted.path && group.units.length === 1 && !others.length && group.base.main && origin.name !== "node") {
    const name = origin.from + 1 + origin.name.length, { options, end } = optionsAt(source, name);
    for (const own of coloringsOf(wanted.look.color).flatMap(coloring => { const dress = dressed(options, wanted.look!, sheet, coloring, origin.name); return [dress.filter(option => option !== "solid" && option !== "-"), dress]; })) {
      const next = `${source.slice(from, name)}${bracketed(own)}${source.slice(end, to)}`, found = check(source.slice(0, from) + next + source.slice(to), [from, from + next.length]);
      if (found) return found;
    }
  }
  const lines = remaining(group, unit), whole = group.units.length === 1, last = subpaths(group.base.path).at(-1)!, heads = piecesOf(statement).flatMap(one => one.kind === "path" && one.group === group && one !== piece ? [one] : []);
  const endsAt = (run: Segment[], which: "start" | "end") => heads.some(({ arrows, path: line }) => arrows?.[which] && distance(which === "start" ? line[0].to : line[line.length - 1].to, which === "start" ? run[0].to : run[run.length - 1].to) < 1e-3);
  const first = <T>(all: Generator<T>) => { const { value } = all.next(); return value as T | undefined; };
  const keeps: string[] = [];
  if (!whole) {
    const tipped = last.length > 1 && heads.some(({ arrows }) => arrows?.start || arrows?.end), loose = tipped ? lines.filter(run => !endsAt(run, "start") && !endsAt(run, "end")) : lines, tips = tipped ? lines.filter(run => !loose.includes(run)) : [];
    const some = loose.length ? first(written(sheet, statement, group, loose.flat(), null, { start: false, end: false })) : "", ends = tips.map(run => first(written(sheet, statement, group, run, null, { start: endsAt(run, "start"), end: endsAt(run, "end") })));
    if (some === undefined || ends.includes(undefined)) return null;
    keeps.push([some, ...ends].filter(Boolean).join("\n"));
  }
  // Marks and edges that come with the statement are written out as well.
  const beside = others.map(other => first(written(sheet, statement, { ...other, units: [[...other.base.path]] }, other.base.path, null, null)));
  if (beside.includes(undefined)) return null;
  const rests = [...keeps, ...beside].filter(Boolean).join("\n"), befores = holds || statement.labels.length ? [silent(sheet, statement)] : ["", silent(sheet, statement)];
  for (const before of befores) for (const own of wanted ? written(sheet, statement, group, path, wanted.look ?? null, piece.arrows) : [""]) {
    const lead = [before, rests].filter(Boolean).join("\n"), start = from + lead.length + (lead && own ? 1 : 0), next = `${lead}${lead && own ? "\n" : ""}${own}`;
    const found = next === original ? null : check(source.slice(0, from) + next + source.slice(to), own ? [start, start + own.length] : null);
    if (found) return found;
  }
  return null;
}

/** What is drawn without one piece. */
function atomsWithout(picture: Picture, piece: Piece) {
  if (piece.kind === "label" || piece.group.units.length === 1) { const own = new Set(piece.elements); return atomsOf(picture.elements.filter(element => !own.has(element))); }
  const { group } = piece, own = new Set(group.elements), rest = atomsOf(picture.elements.filter(element => !own.has(element)));
  // A line that ends in an arrow head is shorter than its path says, so what is drawn is told apart by where it runs.
  const lines = group.elements.filter(element => element.type === "path" && !element.tip), tips = group.elements.filter(element => element.type === "path" && element.tip);
  const pieces = lines.flatMap(line => atomsOf([line])), along = piece.path;
  const inPiece = (spots: readonly Point[]) => { const mine = flatten(along).flat(); return spots.every(spot => mine.some((a, i) => i && onLine(spot, mine[i - 1], a))); };
  const headsHere = tips.filter(tip => tip.type === "path" && (piece.arrows?.start && nearTo(tip.path, along[0].to, along[along.length - 1].to) || piece.arrows?.end && nearTo(tip.path, along[along.length - 1].to, along[0].to)));
  return [...rest, ...pieces.filter(({ spots }) => !inPiece([spots[0], spots[spots.length - 1]])), ...atomsOf(tips.filter(tip => !headsHere.includes(tip)))];
}
const onLine = (p: Point, a: Point, b: Point) => { const x = b.x - a.x, y = b.y - a.y, length = x * x + y * y, t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / length)) : 0; return Math.hypot(a.x + t * x - p.x, a.y + t * y - p.y) < SAME; };
const nearTo = (path: readonly Segment[], end: Point, other: Point) => { const box = new Bounds(); box.addPath(path); const middle = point((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2); return distance(middle, end) < distance(middle, other); };

/** Whether these lines, however they are taken apart, run where the path does. */
function samePath(drawn: readonly Segment[], path: readonly Segment[]): boolean {
  const one = drawn.flatMap(segment => segment.type === "C" ? [segment.c1, segment.c2, segment.to] : [segment.to]), other = path.flatMap(segment => segment.type === "C" ? [segment.c1, segment.c2, segment.to] : [segment.to]);
  return one.length > 0 && other.every(spot => one.some(near => distance(near, spot) < 2 * SAME)) && one.every(spot => other.some(near => distance(near, spot) < 2 * SAME));
}

/** Of how many dashes and gaps a kind of line is made. */
const PARTS: Record<TikzDash, number> = { solid: 0, dashed: 2, dotted: 2, "dash dot": 4 };
/** Whether what is drawn now looks as the piece did, but for what was asked for. */
function looksLike(drawn: readonly Extract<Piece, { kind: "path" }>[], before: Extract<Piece, { kind: "path" }>, look: TikzLook = {}): boolean {
  const now = drawn.flatMap(({ group }) => group.elements), stroke = strokeOf(now), old = strokeOf(before.elements);
  if (stroke && old) {
    const close = (a: number, b: number) => Math.abs(a - b) < 0.02 + 0.02 * b;
    if (look.width === undefined && !close(stroke.width, old.width) || (look.color ? !isInk(stroke.color, look.color) : JSON.stringify(stroke.color) !== JSON.stringify(old.color))) return false;
    if (look.dash && stroke.dash.length !== PARTS[look.dash]) return false;
    if (look.dash === undefined && (stroke.dash.length > 0) !== (old.dash.length > 0)) return false;
    if (look.dash === undefined && look.width === undefined && (stroke.dash.length !== old.dash.length || stroke.dash.some((part, i) => !close(part, old.dash[i])))) return false;
  } else if (!stroke !== !old) return false;
  const fill = (elements: readonly Element[]) => elements.flatMap(element => element.type === "path" && !element.tip && element.fill ? [element.fill] : []);
  if (look.fill === undefined ? JSON.stringify(fill(now)) !== JSON.stringify(fill(before.elements)) : look.fill === "none" ? fill(now).length > 0 : !fill(now).length || fill(now).some(({ shading, color: ink }) => shading || look.fillColor && !isInk(ink, look.fillColor))) return false;
  const wanted = look.arrows ?? before.arrows;
  if (!wanted) return true;
  return drawn.some(({ arrows }) => (arrows?.start ?? false) === wanted.start) && drawn.some(({ arrows }) => (arrows?.end ?? false) === wanted.end);
}

const HIDDEN = ["text opacity=0", "draw=none", "fill=none"];

/** The source with a node taken out, or kept without being seen when the rest needs it. */
function withoutLabel(sheet: Sheet, piece: Extract<Piece, { kind: "label" }>, draw: Draw, also: string[] = [""]): Edit | null {
  const { source, picture } = sheet, { statement: { origin }, node } = piece, rest = atomsWithout(picture, piece);
  const alone = origin.name === "node" || origin.name === "coordinate";
  const removed = [
    ...(alone ? [[origin.from, origin.to, ""] as const] : node ? [[node.from, node.to, ""] as const] : []),
    ...(node ? [[node.head, node.head, `[${HIDDEN.join(",")}]`] as const, [node.head, optionsAt(source, node.head).end, bracketed([...optionsAt(source, node.head).options.filter(option => !/^label\s*=/.test(option)), ...HIDDEN])] as const] : [])
  ];
  for (const [from, to, instead] of removed) for (const own of also) {
    const kept = source.slice(0, from) + instead + source.slice(to), at = origin.to + kept.length - source.length, next = own ? `${kept.slice(0, at)}${at && kept[at - 1] !== "\n" ? "\n" : ""}${own}${kept.slice(at)}` : kept;
    const after = tried(() => sheetOf(next, draw));
    if (!after) continue;
    const start = at + (at && kept[at - 1] !== "\n" ? 1 : 0), mine = own ? after.pieces.filter(({ statement }) => statement.origin.from === start).flatMap(({ elements }) => elements) : [], isMine = new Set(mine);
    if (own && (!seen(mine).length || cutOff(after.picture, mine))) continue;
    if (sameAtoms(rest, atomsOf(after.picture.elements.filter(element => !isMine.has(element))))) return { source: next, own: own ? [[start, start + own.length]] : [] };
  }
  return null;
}

/** The source with a label moved, or with a copy of it there. */
function movedLabel(sheet: Sheet, piece: Extract<Piece, { kind: "label" }>, by: Point, copy: boolean, draw: Draw): Edit | null {
  const { source, picture } = sheet, { node, statement: { origin } } = piece, rest = atomsWithout(picture, piece), center = centerOf(piece), wanted = point(center.x + by.x, center.y + by.y), wasCut = cutOff(picture, piece.elements);
  if (!node) return null;
  if (!copy) for (const write of [nudged, ...(source[node.head] === "[" ? [nudgedFirst] : [])]) {
    const next = write(source, node.head, by), after = tried(() => sheetOf(next, draw));
    if (!after) continue;
    const mine = after.pieces.find(one => one.kind === "label" && one.key === piece.key);
    if (!mine || distance(centerOf(mine as typeof piece), wanted) > 2 * SAME || !wasCut && cutOff(after.picture, mine.elements) || !sameAtoms(rest, atomsWithout(after.picture, mine))) continue;
    return { source: next, own: [[origin.from, origin.to + next.length - source.length]] };
  }
  // On its own, wherever it hung on something before.
  const options = optionsAt(source, node.head).options.filter(option => !/^(?:anchor|at|pos|sloped|name|midway|near start|near end|very near start|very near end|at start|at end|(?:above|below)(?: left| right)?|left|right|[xy]?shift|label distance)\s*(?:=|$)/.test(option));
  const said = source.slice(node.from, node.to), text = node.text ? said.slice(said.lastIndexOf(node.text, said.length)) : "{}", body = node.text ? `{${node.text}}` : text;
  const place = (at: Point) => `\\node${bracketed(options)} at (${picture.coordinates(at, 3, origin.frame)}) ${body};`;
  const attempt = (at: Point): { edit: Edit; center: Point } | null => {
    const own = place(at);
    let edit: Edit | null;
    if (copy) {
      const next = `${source.slice(0, origin.to)}\n${own}${source.slice(origin.to)}`, after = tried(() => sheetOf(next, draw)), mine = after?.pieces.filter(({ statement }) => statement.origin.from === origin.to + 1) ?? [], isMine = new Set(mine.flatMap(({ elements }) => elements));
      edit = after && mine.length && !cutOff(after.picture, [...isMine]) && sameAtoms(atomsOf(picture.elements), atomsOf(after.picture.elements.filter(element => !isMine.has(element)))) ? { source: next, own: [[origin.to + 1, origin.to + 1 + own.length]] } : null;
    } else edit = withoutLabel(sheet, piece, draw, [own]);
    if (!edit) return null;
    const mine = sheetOf(edit.source, draw).pieces.find((one): one is typeof piece => one.kind === "label" && one.statement.origin.from === edit!.own[0][0]);
    return mine ? { edit, center: centerOf(mine) } : null;
  };
  const first = attempt(wanted);
  if (!first || distance(first.center, wanted) < SAME) return first?.edit ?? null;
  // A node is placed by its middle, which is not quite that of what it says.
  return (attempt(point(2 * wanted.x - first.center.x, 2 * wanted.y - first.center.y)) ?? first).edit;
}

/** The source with the words of a label in another color, and all else about it as it was. */
function recolored(sheet: Sheet, piece: Extract<Piece, { kind: "label" }>, ink: string, draw: Draw): Edit | null {
  const { source, picture } = sheet, { node, statement: { origin } } = piece, rest = atomsWithout(picture, piece);
  if (!node || !piece.label) return null;
  const { options, end } = optionsAt(source, node.head), others = options.filter(option => !/^text\s*=/.test(option));
  const plainly = (elements: readonly Element[]) => atomsOf(elements.map(element => element.type === "label" ? { ...element, inks: element.inks.map(one => ({ ...one, color: [0, 0, 0] as const })) } : element));
  for (const coloring of coloringsOf(ink)) {
    const own = [...(coloring === "over" ? others : others.filter(option => !namesColor(option, picture))), ...(coloring === "plain" ? [] : [`text=${inkOf(ink)}`])];
    const next = source.slice(0, node.head) + bracketed(own) + source.slice(end), after = tried(() => sheetOf(next, draw)), mine = after?.pieces.find(one => one.kind === "label" && one.key === piece.key);
    if (!after || !mine || !sameAtoms(plainly(piece.elements), plainly(mine.elements)) || !sameAtoms(rest, atomsWithout(after.picture, mine))) continue;
    if (mine.elements.every(element => element.type !== "label" || element.inks.every(one => isInk(one.color, ink)))) return { source: next, own: [[origin.from, origin.to + next.length - source.length]] };
  }
  return null;
}

/** Anything in a `font=` option that sets a size. */
const SIZES = /\\(?:tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|selectfont)(?![A-Za-z])\s*|\\fontsize\s*\{[^{}]*\}\s*\{[^{}]*\}\s*/g;
/** The smallest and the largest words, in pt, that are any use in a drawing. */
const SMALLEST = 4, LARGEST = 60;

/** The source with the words of a label `by` times as large, and all else about it as it was. */
function resized(sheet: Sheet, piece: Extract<Piece, { kind: "label" }>, by: number, draw: Draw): Edit | null {
  const { source, picture } = sheet, { node, label, statement: { origin } } = piece, own = Math.max(...piece.elements.map(typeSize)), wanted = Math.max(SMALLEST, Math.min(LARGEST, own * by)), times = wanted / own;
  if (!node || !label || !own || !(by > 0)) return null;
  const { options, end } = optionsAt(source, node.head), rest = atomsWithout(picture, piece), wasCut = cutOff(picture, piece.elements), size = Math.max(...piece.elements.map(nodeSize)) * times;
  const without = (name: RegExp) => ({ others: options.filter(option => !name.test(option)), old: options.filter(option => name.test(option)).map(option => option.replace(/^[^=]*=\s*/, "").replace(/^\{([\s\S]*)\}$/, "$1")) });
  const font = without(/^font\s*=/), scale = without(/^scale\s*=/);
  // A size among the words themselves is stronger than the font of the node.
  const ways = [
    [...font.others, `font=${font.old.join("").replace(SIZES, "").trim()}\\fontsize{${plain(size)}}{${plain(size * 1.2)}}\\selectfont`],
    [...scale.others, `scale=${plain(scale.old.reduce((all, one) => all * Number(one), 1) * times, 3)}`]
  ];
  for (const way of ways) {
    const next = source.slice(0, node.head) + bracketed(way) + source.slice(end), after = tried(() => sheetOf(next, draw)), mine = after?.pieces.find((one): one is typeof piece => one.kind === "label" && one.key === piece.key);
    if (!after || !mine || mine.label?.text !== label.text || Math.abs(Math.max(...mine.elements.map(typeSize)) / wanted - 1) > 0.02) continue;
    // The empty half of a wide sign, such as a quotation mark, may lie outside.
    if ((wasCut || !cutOff(after.picture, mine.elements, 0.6 * wanted)) && sameAtoms(rest, atomsWithout(after.picture, mine))) return { source: next, own: [[origin.from, origin.to + next.length - source.length]] };
  }
  return null;
}

/** The source with other words in a label. Characters that cannot be drawn throw. */
function reworded(sheet: Sheet, piece: Extract<Piece, { kind: "label" }>, words: string, draw: Draw): Edit | null {
  const { source, text, picture } = sheet, { label, statement: { origin } } = piece;
  if (!label || !words.trim()) return null;
  const others = picture.labels.filter(other => other !== label).map(other => other.text), next = labelSource(words, labelHabits(others), label.text);
  // Where the node says it, or the only place of the statement that does.
  const range = piece.node ?? origin, said = text.slice(range.from, range.to), at = said.lastIndexOf(label.text);
  if (at < 0 || !piece.node && said.indexOf(label.text) !== at) return null;
  const changed = source.slice(0, range.from + at) + next + source.slice(range.from + at + label.text.length), after = sheetOf(changed, draw), rest = [...others];
  // Only this label says something else, wherever its frame and what ends there go.
  const now = after.picture.labels.filter(other => { const same = rest.indexOf(other.text); if (same >= 0) rest.splice(same, 1); return same < 0; });
  return !rest.length && now.length <= 1 && after.picture.labels.length === picture.labels.length ? { source: changed, own: [[origin.from, origin.to + changed.length - source.length]] } : null;
}

/** The source with a loop written out round by round, when that draws the same. */
function unrolled({ source, picture }: Sheet, from: number, draw: Draw): string | null {
  const round = picture.provenance?.rounds.get(from);
  if (!round) return null;
  const next = `${source.slice(0, from)}${round.texts.join("\n")}${source.slice(round.to)}`, after = tried(() => draw(blanked(next)));
  return after && sameAtoms(atomsOf(picture.elements), atomsOf(after.elements)) ? next : null;
}

const typeSize = (element: Element) => element.type === "label"
  ? Math.sqrt(Math.abs(element.matrix[0] * element.matrix[3] - element.matrix[1] * element.matrix[2])) * nodeSize(element) : 0;
/** The size a label's text was set in, before anything turned or scaled it. */
const nodeSize = (element: Element) => element.type === "label" ? Math.max(0, ...element.inks.map(ink => ink.type === "glyph" || ink.type === "han" ? ink.size : 0)) : 0;
const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** Puts a statement at the end of the picture, in front of all the rest and outside of what cuts the rest off, or behind all of it. */
function appended({ source, text, picture }: Sheet, statement: string, behind: boolean): Edit | null {
  const begin = /\\begin\s*\{tikzpicture\}/.exec(text);
  if (!begin) return null;
  const start = readGroup(text, begin.index + begin[0].length, "[")?.end ?? begin.index + begin[0].length, { start: end } = environmentEnd(text, start, "tikzpicture");
  if (behind) return { source: `${source.slice(0, start)}\n${statement}${source.slice(start)}`, own: [[start + 1, start + 1 + statement.length]] };
  const body = source.slice(start, end).replace(/[ \t]+$/, ""), ended = body.endsWith("\n") ? body : `${body}\n`;
  const before = `${source.slice(0, start)}${picture.clipped ? `\n\\begin{scope}${ended}\\end{scope}\n` : ended}`, indent = /\n([ \t]+)\\[a-z]+[^\n]*\n$/.exec(ended)?.[1] ?? "", from = before.length + indent.length;
  return { source: `${before}${indent}${statement}\n${source.slice(end)}`, own: [[from, from + statement.length]] };
}

/** The source with something added that looks like the rest of the drawing: lines as wide, dots as big and letters as large. */
function added(sheet: Sheet, change: Extract<Change, { kind: "add" | "label" | "dot" }>, draw: Draw, usual: number): Edit | null {
  const { picture, source, text } = sheet, names = picture.namedPoints().filter(({ name }) => /^[\w\s']+$/.test(name)), before = atomsOf(picture.elements), { frame } = picture;
  const at = (spot: Point) => pathText([{ type: "M", to: spot }], picture, frame, names);
  const attempt = (statement: string, behind = false): { edit: Edit; drawn: Element[] } | null => {
    const edit = appended(sheet, statement, behind);
    if (!edit) return null;
    const after = sheetOf(edit.source, draw), drawn = after.pieces.filter(({ statement: { origin } }) => origin.from === edit.own[0][0]).flatMap(({ statement: { groups, labels } }) => [...groups, ...labels].flatMap(({ elements }) => elements)), isNew = new Set(drawn);
    return isNew.size && !cutOff(after.picture, [...isNew]) && sameAtoms(before, atomsOf(after.picture.elements.filter(element => !isNew.has(element)))) ? { edit, drawn: [...isNew] } : null;
  };

  if (change.kind === "label") {
    const label = labelSource(change.words, labelHabits(picture.labels.map(one => one.text))), ink = change.color ? [`text=${inkOf(change.color)}`] : [];
    const place = (...options: string[]) => attempt(`\\node${bracketed([...ink, ...options])} at ${at(change.at)} {${label}};`);
    const first = place(), wanted = middle(picture.labels.map(({ element }) => typeSize(element)).filter(Boolean)), own = first?.drawn.length === 1 ? typeSize(first.drawn[0]) : 0;
    if (!first || !wanted || !own || Math.abs(wanted / own - 1) < 0.03) return first?.edit ?? null;
    // The size of a formula's indexes says nothing, so sizes are compared by the largest character.
    const size = wanted / own * nodeSize(first.drawn[0]);
    return (place(`font=\\fontsize{${plain(size)}}{${plain(size * 1.2)}}\\selectfont`) ?? first).edit;
  }

  if (change.kind === "dot") {
    const sizes = [...text.matchAll(/\\(?:fill|filldraw)(?![A-Za-z])[^;]*?circle\s*(\([^()]*\)|\[radius\s*=[^\]]*\])/g)].map(match => match[1]);
    for (const size of [...new Set(sizes), `(${DOT}pt)`]) {
      const found = tried(() => attempt(`\\fill${bracketed(change.color ? [`fill=${inkOf(change.color)}`] : [])} ${at(change.at)} circle ${size};`)), [dot] = found?.drawn ?? [], circle = dot?.type === "path" ? circleOf(dot.path) : null;
      if (found && circle && (circle.radius <= LARGEST_DOT || size === `(${DOT}pt)`)) return found.edit;
    }
    return null;
  }

  const { look = {}, behind = false } = change, path = pathText(change.path, picture, frame, names), fills = fillsOf(look);
  // An area has no border of its own, as the lines around it are there already.
  // Behind all of the rest, points have no names yet.
  if (fills.length) return ((behind ? attempt(`\\path${bracketed(fills)} ${pathText(change.path, picture, frame)};`, true) : null) ?? attempt(`\\path${bracketed(fills)} ${path};`))?.edit ?? null;
  const heads = look.arrows && (look.arrows.start || look.arrows.end) ? [arrowOption(arrowHead(source), look.arrows)] : [], own = [...(look.dash && look.dash !== "solid" ? [look.dash] : []), ...heads, ...(look.color ? [`draw=${inkOf(look.color)}`] : [])];
  const first = attempt(`\\draw${bracketed(own)} ${path};`), line = first && strokeOf(first.drawn);
  if (!first || !line) return first?.edit ?? null;
  // What the whole picture is set to, such as dashed lines, is not meant here.
  const wanted = look.width ?? (usual || line.width), tips = first.drawn.some(element => element.type === "path" && element.tip);
  const more = [...(Math.abs(wanted / line.width - 1) > 0.05 ? [`line width=${plain(wanted / picture.lineScale)}pt`] : []), ...(line.dash.length && (look.dash ?? "solid") === "solid" ? ["solid"] : []), ...(tips && !heads.length ? ["-"] : [])];
  return (more.length ? attempt(`\\draw${bracketed([...more, ...own])} ${path};`) ?? first : first).edit;
}

const shifted = (path: readonly Segment[], by: Point): Segment[] => { const move = (spot: Point) => point(spot.x + by.x, spot.y + by.y); return path.map(segment => segment.type === "C" ? { type: "C", c1: move(segment.c1), c2: move(segment.c2), to: move(segment.to) } : { ...segment, to: move(segment.to) }); };

/** What several changes to the sides of one shape come to for all of it. `paths` are the sides that change, when not all of them do. */
interface ShapeChange { of: number[]; wanted: Wanted; paths?: Segment[][] }
/** The farthest, in pt, ends are from each other that still meet. */
const MEETS = 0.05;

/** Changes that leave the sides of a shape joined are made to the shape, so that it does not come apart into lines. */
function shapesIn(changes: readonly Change[], targets: readonly (Piece | undefined)[]): ShapeChange[] {
  const sides = new Map<Group, { i: number; unit: number }[]>();
  targets.forEach((piece, i) => {
    if (piece?.kind !== "path" || piece.group.units.length < 2 || piece.statement.origin.looped || subpaths(piece.group.base.path).length > 1) return;
    sides.set(piece.group, [...(sides.get(piece.group) ?? []), { i, unit: piece.unit }]);
  });
  return [...sides].flatMap(([group, some]): ShapeChange[] => {
    const { units, base } = group, of = some.map(({ i }) => i), [first] = of.map(i => changes[i]), all = some.length === units.length, same = (what: (change: Change) => unknown) => of.every(i => changes[i].kind === first.kind && JSON.stringify(what(changes[i])) === JSON.stringify(what(first)));
    if (new Set(some.map(({ unit }) => unit)).size < some.length) return [];
    if (first.kind === "look") return all && !first.look.arrows && same(change => change.kind === "look" && change.look) ? [{ of, wanted: { look: first.look } }] : [];
    if (first.kind === "copy") return all && same(change => change.kind === "copy" && change.by) ? [{ of, wanted: { path: shifted(base.path, first.by), also: true } }] : [];
    const next = units.map(unit => [...unit]);
    for (const { i, unit } of some) {
      const change = changes[i];
      if (change.kind === "path") next[unit] = change.path; else if (change.kind === "move" && Number.isFinite(change.by.x + change.by.y)) next[unit] = shifted(units[unit], change.by); else return [];
    }
    const path = joined(next, base.path[base.path.length - 1].type === "Z");
    return path ? [{ of, wanted: { path }, paths: some.map(({ unit }) => next[unit]) }] : [];
  });
}
/** Lines that go on where the last one ends, as one path. */
function joined(lines: readonly Segment[][], closed: boolean): Segment[] | null {
  if (lines.some(path => path.length < 2 || path.some(({ type }, i) => type === "Z" || (type === "M") !== !i))) return null;
  const ends = lines.map(path => path[path.length - 1].to);
  if (lines.some((path, i) => (i || closed) && distance(path[0].to, ends[(i || lines.length) - 1]) > MEETS)) return null;
  const path = [...lines[0], ...lines.slice(1).flatMap(line => line.slice(1))], start = path[0].to;
  if (!closed) return path;
  if (path[path.length - 1].type === "L") path.pop();
  return [...path, { type: "Z", to: start }];
}

/**
 * The source after these changes, made one after the other, and the pieces they left, or nothing when one of them cannot be
 * made without changing anything else. Every key belongs to the source as it is given.
 */
export function changed(source: string, changes: readonly Change[], draw: Draw): { source: string; keys: string[] } | null {
  let sheet = sheetOf(source, draw);
  const usual = usualWidth(sheet.picture.elements), targets = changes.map(change => "key" in change ? sheet.pieces.find(({ key }) => key === change.key) : undefined), made: Piece[] = [];
  if (changes.some((change, i) => "key" in change && !targets[i])) return null;
  const shapes = shapesIn(changes, targets), inShape = new Set(shapes.flatMap(({ of }) => of)), left = changes.flatMap((_, i) => inShape.has(i) ? [] : [i]);
  for (const { of, wanted, paths } of shapes) {
    const sides = of.map(i => sameIn(targets[i]!, sheet.pieces)), [side] = sides, one = side?.kind === "path" && sides.every(other => other?.kind === "path" && other.group === side.group) ? side : null;
    const edit = one && rewritten(sheet, shapeOf(one), wanted, draw);
    if (!edit) { left.push(...of); continue; }
    sheet = sheetOf(edit.source, draw);
    made.push(...sheet.pieces.filter(piece => piece.kind === "path" && edit.own.some(([from, to]) => piece.statement.origin.from >= from && piece.statement.origin.to <= to) && (!paths || paths.some(path => samePath(piece.path, path)))));
  }
  for (const i of left) {
    const change = changes[i];
    let piece = targets[i] && sameIn(targets[i], sheet.pieces);
    if (targets[i] && !piece) return null;
    if (piece?.statement.origin.looped) {
      const next = unrolled(sheet, piece.statement.origin.from, draw);
      if (next === null) return null;
      sheet = sheetOf(next, draw);
      piece = sameIn(piece, sheet.pieces);
      // A loop in a loop.
      for (let depth = 0; piece?.statement.origin.looped && depth < 3; depth++) {
        const inner = unrolled(sheet, piece.statement.origin.from, draw);
        if (inner === null) return null;
        sheet = sheetOf(inner, draw);
        piece = sameIn(piece, sheet.pieces);
      }
      if (!piece || piece.statement.origin.looped) return null;
    }
    const edit = changeOne(sheet, change, piece, draw, usual);
    if (!edit) return null;
    sheet = sheetOf(edit.source, draw);
    made.push(...sheet.pieces.filter(({ statement: { origin }, kind }) => edit.own.some(([from, to]) => origin.from >= from && origin.to <= to) && (!piece || kind === piece.kind)));
  }
  return { source: sheet.source, keys: [...new Set(made.flatMap(piece => sameIn(piece, sheet.pieces)?.key ?? []))] };
}

function changeOne(sheet: Sheet, change: Change, piece: Piece | undefined, draw: Draw, usual: number): Edit | null {
  switch (change.kind) {
    case "add": case "label": case "dot": return added(sheet, change, draw, usual);
    case "remove": return piece!.kind === "label" ? withoutLabel(sheet, piece!, draw) : rewritten(sheet, piece!, null, draw);
    case "path": return piece!.kind === "path" ? rewritten(sheet, piece!, { path: change.path }, draw) : null;
    case "look": return piece!.kind === "path" ? rewritten(sheet, piece!, { look: change.look }, draw) : change.look.color ? recolored(sheet, piece!, change.look.color, draw) : null;
    case "move": case "copy": {
      if (!Number.isFinite(change.by.x) || !Number.isFinite(change.by.y)) return null;
      return piece!.kind === "label" ? movedLabel(sheet, piece!, change.by, change.kind === "copy", draw) : rewritten(sheet, piece!, { path: shifted(piece!.path, change.by), also: change.kind === "copy" }, draw);
    }
    case "words": return piece!.kind === "label" ? reworded(sheet, piece!, change.words, draw) : null;
    case "size": return piece!.kind === "label" ? resized(sheet, piece!, change.by, draw) : null;
  }
}
