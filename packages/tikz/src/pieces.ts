import { hullOf, outlinesOf } from "./clear";
import { TikzError } from "./error";
import { apply, Bounds, distance, point, type Point, type Segment } from "./geometry";
import { readNode, type Base, type Element, type Label, type Origin, type Picture } from "./picture";
import { groupEnd } from "./read";
import { flatten, subpaths } from "./trace";
import type { TikzArrows } from "./write";

/** A node in a statement that may draw something: where its name ends, where all of it is, and what it says. */
export interface Occurrence { head: number; from: number; to: number; text: string; draws: boolean }
/** All one path of a statement draws, however often it is drawn, and the lines it can be taken apart into. */
export interface Group { base: Base; elements: Element[]; units: Segment[][] }
/** One run of a statement. */
export interface Statement { key: string; origin: Origin; groups: Group[]; labels: { label?: Label; elements: Element[]; node?: Occurrence }[] }
/** What can be changed on its own: a line, or a node, which is a label with its frame or only a mark. */
export type Piece = { key: string; statement: Statement; elements: Element[] } & (
  | { kind: "path"; group: Group; unit: number; path: Segment[]; arrows: TikzArrows | null }
  | { kind: "label"; label?: Label; node?: Occurrence }
);

/** Shorter sides, in pt, are parts of a sign such as a right angle, and more of them mean a curve. */
const SHORTEST = 12, MOST_SIDES = 24;
/** The farthest, in pt, a head is from the end it is on. */
const TIP = 3;

const visible = (element: Element) => element.type === "label" ? element.opacity > 0 && element.inks.length > 0
  : element.type === "path" && ((element.stroke?.opacity ?? 0) > 0 && element.stroke!.width > 0 || (element.fill?.opacity ?? 0) > 0);
export const seen = (elements: readonly Element[]) => elements.filter(visible);

/** A path as lines that can each do without the others: sides that are long enough, and curves between them. */
export function unitsOf({ path, decorated }: Base, filled: boolean): Segment[][] {
  if (filled || decorated) return [[...path]];
  return subpaths(path).flatMap(part => {
    const sides = part.slice(1).flatMap((segment, i) => segment.type !== "C" && distance(part[i].to, segment.to) < 1e-3 ? [] : [{ segment, from: part[i].to }]);
    const straight = sides.filter(({ segment }) => segment.type !== "C");
    if (sides.length < 2 || !straight.length || sides.length > MOST_SIDES || straight.some(({ segment, from }) => distance(from, segment.to) < SHORTEST || (segment as { round?: number }).round)) return [part];
    const runs: (typeof sides)[] = [];
    for (const side of sides) if (side.segment.type === "C" && runs[runs.length - 1]?.[0].segment.type === "C") runs[runs.length - 1].push(side); else runs.push([side]);
    const [first] = runs, last = runs[runs.length - 1];
    if (runs.length > 2 && part[part.length - 1].type === "Z" && first[0].segment.type === "C" && last[0].segment.type === "C") { runs.shift(); last.push(...first); }
    return runs.map((run): Segment[] => [{ type: "M", to: run[0].from }, ...run.map(({ segment }): Segment => segment.type === "C" ? segment : { type: "L", to: segment.to })]);
  });
}

/** The nodes of a statement. */
export function nodesOf(text: string, { from, to, name }: Origin): Occurrence[] {
  const found: Occurrence[] = [];
  /** `start` is where the node starts and `at` where its name does, which in `\node` comes later. */
  const read = (start: number, at: number) => {
    const { spec, end } = readNode(text, at), options = spec.options.join();
    if (!spec.coordinate || /(?:^|,)\s*label\s*=/.test(options)) found.push({ head: at + (spec.coordinate ? "coordinate" : "node").length, from: start, to: end, text: spec.text.trim(), draws: /draw|fill|circle|rectangle|label|shade|pattern/.test(options) });
    return end;
  };
  try {
    let at = from + 1 + name.length;
    if (name === "node" || name === "coordinate") at = read(from, from + 1);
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

/** At which ends of an open line its arrow heads are, or nothing when it could have none. */
function arrowsOf(path: readonly Segment[], tips: readonly Element[]): TikzArrows | null {
  const last = path[path.length - 1];
  if (last.type === "Z" || subpaths(path).length > 1 || distance(path[0].to, last.to) < 1e-3) return null;
  // A head may be longer than its line, but it always points at the end it belongs to. One along the way is a mark.
  const away = (tip: Element, end: Point) => tip.type === "path" ? Math.min(...tip.path.map(({ to }) => distance(to, end))) : Infinity;
  const ends = tips.map(tip => { const start = away(tip, path[0].to), end = away(tip, last.to); return Math.min(start, end) > TIP ? null : start < end ? "start" : "end"; });
  if (ends.includes(null)) return null;
  return { start: ends.includes("start"), end: ends.includes("end") };
}

/** Every statement that draws something, in the order it is drawn, with what each of them draws. `text` is the source without comments. */
export function statementsOf(text: string, picture: Picture): Statement[] {
  const { provenance } = picture, found = new Map<Origin, Statement>(), runs = new Map<number, number>();
  if (!provenance) return [];
  const labels = new Map(picture.labels.map(label => [label.element as Element, label]));
  for (const element of picture.elements) {
    const origin = provenance.origins.get(element);
    if (!origin || element.type === "clip" || element.type === "unclip" || !visible(element)) continue;
    let statement = found.get(origin);
    if (!statement) {
      const run = runs.get(origin.from) ?? 0;
      runs.set(origin.from, run + 1);
      found.set(origin, statement = { key: origin.looped ? `${origin.from}~${run}` : String(origin.from), origin, groups: [], labels: [] });
    }
    const node = provenance.nodes.get(element), base = provenance.bases.get(element);
    if (node === undefined) {
      if (!base) continue;
      const group = statement.groups.find(other => other.base === base);
      if (group) group.elements.push(element); else statement.groups.push({ base, elements: [element], units: [] });
      continue;
    }
    const own = statement.labels.find(({ elements }) => provenance.nodes.get(elements[0]) === node), label = labels.get(element);
    if (own) { own.elements.push(element); if (label && !own.label) own.label = label; }
    else statement.labels.push({ label, elements: [element] });
  }
  for (const statement of found.values()) {
    for (const group of statement.groups) group.units = unitsOf(group.base, group.elements.some(element => element.type === "path" && !element.tip && element.fill !== undefined));
    if (statement.origin.looped || !statement.labels.length) continue;
    const nodes = nodesOf(text, statement.origin), all = statement.labels;
    const match = (own: typeof all, others: Occurrence[]) => { if (own.length === others.length) own.forEach((one, i) => { one.node = others[i]; }); };
    if (nodes.length === all.length) { match(all, nodes); continue; }
    for (const said of new Set(all.map(({ label }) => label?.text))) match(all.filter(({ label }) => label?.text === said), nodes.filter(node => said === undefined ? !node.text && node.draws : node.text === said));
  }
  return [...found.values()];
}

export function piecesOf(statement: Statement): Piece[] {
  const { key, groups, labels } = statement, units = groups.reduce((sum, group) => sum + group.units.length, 0), out: Piece[] = [];
  let n = 0;
  for (const group of groups) {
    const tips = group.elements.filter(element => element.type === "path" && element.tip), lines = group.elements.filter(element => !tips.includes(element));
    group.units.forEach((path, unit) => {
      // Only the last part of a path has arrow heads, at its two ends.
      const last = subpaths(group.base.path).at(-1)!, starts = distance(path[0].to, last[0].to) < 1e-3, ends = distance(path[path.length - 1].to, last[last.length - 1].to) < 1e-3;
      const whole = arrowsOf(last, tips), own = arrowsOf(path, []);
      const arrows = own && (group.units.length === 1 ? arrowsOf(path, tips) : { start: starts && !!whole?.start, end: ends && !!whole?.end });
      out.push({ kind: "path", key: units > 1 ? `${key}:${n}` : key, statement, elements: group.units.length === 1 ? group.elements : lines, group, unit, path, arrows });
      n++;
    });
  }
  // The label of a node on its own is all the statement draws.
  const alone = !units && labels.length === 1;
  labels.forEach(({ label, elements, node }, i) => out.push({ kind: "label", key: alone ? key : `${key}/${i}`, statement, elements, label, node }));
  return out;
}

/** All of the shape a line is a side of, as one piece. */
export function shapeOf(piece: Extract<Piece, { kind: "path" }>): Extract<Piece, { kind: "path" }> {
  const { base, elements } = piece.group, group: Group = { ...piece.group, units: [[...base.path]] };
  const arrows = arrowsOf(subpaths(base.path).at(-1)!, elements.filter(element => element.type === "path" && element.tip));
  return { ...piece, statement: { ...piece.statement, groups: piece.statement.groups.map(one => one === piece.group ? group : one) }, elements, group, unit: 0, path: group.units[0], arrows };
}

/** Where the middle of a label is on the picture, or of a mark. */
export function centerOf(piece: { label?: Label; elements: readonly Element[] }): Point {
  const box = new Bounds();
  if (piece.label) for (const spot of outlinesOf(piece.label.element).flat()) box.add(spot);
  else for (const element of piece.elements) if (element.type === "path") box.addPath(element.path);
  return box.empty ? point(0, 0) : point((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
}

/** Something drawn, in as small pieces as can be compared one by one: how it looks, and the places that say where it is. */
export interface Atom { look: string; spots: Point[]; turned: boolean }
/** `where` gives only what these draw; what cannot be seen does not count. */
export function atomsOf(elements: readonly Element[]): Atom[] {
  const out: Atom[] = [];
  for (const element of elements) {
    if (!visible(element)) continue;
    if (element.type === "label") { out.push({ look: JSON.stringify([element.inks, element.opacity]), spots: [[0, 0], [10, 0], [0, 10]].map(([x, y]) => apply(element.matrix, point(x, y))), turned: false }); continue; }
    if (element.type !== "path") continue;
    if (element.fill || element.tip) {
      out.push({ look: JSON.stringify([element.fill, element.stroke, element.path.map(({ type }) => type).join("")]), spots: element.path.flatMap(segment => segment.type === "C" ? [segment.c1, segment.c2, segment.to] : [segment.to]), turned: false });
      continue;
    }
    const look = JSON.stringify(element.stroke);
    let from = element.path[0]?.to;
    for (const segment of element.path) {
      if (segment.type === "C") out.push({ look: `C${look}`, spots: [from, segment.c1, segment.c2, segment.to], turned: true });
      else if (segment.type !== "M" && distance(from, segment.to) > 1e-3) out.push({ look: `L${look}`, spots: [from, segment.to], turned: true });
      from = segment.to;
    }
  }
  return out;
}

/** Whether both draw the same, whatever the order; places may be off by as much as writing them down rounds them. */
export function sameAtoms(one: readonly Atom[], other: readonly Atom[]): boolean {
  if (one.length !== other.length) return false;
  const left = new Map<string, Atom[]>(), key = ({ look, spots }: Atom) => `${look}${spots.length}`, NEAR = 0.08;
  for (const atom of other) { const all = left.get(key(atom)); if (all) all.push(atom); else left.set(key(atom), [atom]); }
  return one.every(atom => {
    const all = left.get(key(atom)), at = all?.findIndex(({ spots }) => spots.every((spot, i) => distance(spot, atom.spots[i]) < NEAR) || atom.turned && spots.every((spot, i) => distance(spot, atom.spots[spots.length - 1 - i]) < NEAR)) ?? -1;
    if (at < 0) return false;
    // The order rarely changes, so the next one is most likely first.
    all!.splice(at, 1);
    return true;
  });
}

/** What a piece is made of, to find it again in a source where other things have changed. */
export function sameIn(piece: Piece, pieces: readonly Piece[]): Piece | undefined {
  const spots = (one: Piece) => one.kind === "path" ? one.path.flatMap(segment => segment.type === "C" ? [segment.c1, segment.c2, segment.to] : [segment.to]) : atomsOf(one.elements).flatMap(atom => atom.spots);
  const look = (one: Piece) => one.kind === "label" ? one.label?.text ?? "" : JSON.stringify([one.arrows, one.elements.map(element => element.type === "path" && !element.tip ? [element.stroke, element.fill] : 0).filter(Boolean)]), own = spots(piece), wanted = look(piece);
  return pieces.find(other => {
    if (other.kind !== piece.kind || look(other) !== wanted) return false;
    const theirs = spots(other);
    return theirs.length === own.length && (own.every((spot, i) => distance(spot, theirs[i]) < 0.1) || piece.kind === "path" && own.every((spot, i) => distance(spot, theirs[own.length - 1 - i]) < 0.1));
  });
}

/** The outlines of a piece, to tell what is pointed at. */
export function outlinesOfPiece(piece: Piece): { spots: Point[]; filled: boolean }[] {
  if (piece.kind === "path" && piece.group.units.length > 1) return flatten(piece.path).map(spots => ({ spots, filled: false }));
  return piece.elements.flatMap(element => element.type === "label" ? [{ spots: hullOf(outlinesOf(element).flat()), filled: true }] : element.type === "path" && !element.tip
    ? flatten(element.path).map(spots => ({ spots, filled: Boolean(element.fill?.opacity) && (element.fill!.color.some(part => part < 1) || Boolean(element.fill!.pattern)) })) : []).filter(({ spots }) => spots.length > 0);
}
