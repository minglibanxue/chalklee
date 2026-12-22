import { readArrows } from "./arrows";
import { difference } from "./changes";
import { hullOf, outlinesOf } from "./clear";
import { TikzError } from "./error";
import { Bounds, distance, point, type Point } from "./geometry";
import { pageOf, type TikzSpot } from "./guides";
import { mainLineWidth } from "./lines";
import { environmentEnd, type Element, type Picture } from "./picture";
import { readGroup, splitTop } from "./read";
import { circleOf, flatten } from "./trace";
import { labelHabits, labelSource } from "./wording";

type Draw = (source: string) => Picture;

/** Something to add to a drawing, with places in the units of its `viewBox`. */
export type TikzAddition =
  | { kind: "line"; from: TikzSpot; to: TikzSpot }
  /** A smooth line through every place, back to the first one when it is `closed`. */
  | { kind: "curve"; through: readonly TikzSpot[]; closed?: boolean }
  | { kind: "circle"; center: TikzSpot; radius: number }
  | { kind: "dot"; at: TikzSpot }
  /** Words as a teacher types them, such as `A1` or `30°`. */
  | { kind: "label"; at: TikzSpot; words: string };

/** A changed source, and the `key` of what was added or changed among its parts. */
export interface TikzEdit { source: string; key: string }

/** Comments as spaces, so places stay the same. */
export const blanked = (source: string) => source.replace(/(\\[\s\S])|%[^\n]*/g, (found, escaped?: string) => escaped ?? " ".repeat(found.length));

/** A line much wider than most of what is drawn, such as a pipe, says nothing about how wide lines are here. */
const MUCH_WIDER = 3;
/** The radius of a dot in pt when the drawing has none, and the largest one that counts as such. */
const DOT = 1.2, LARGEST_DOT = 3;

/** How wide a line added to the drawing should be, 0 when it has none to go by. */
function lineWidth(elements: readonly Element[]): number {
  const lengths = new Map<number, number>();
  for (const element of elements) if (element.type === "path" && !element.tip && element.stroke?.opacity && element.stroke.color.some(part => part < 1)) {
    const length = flatten(element.path).reduce((sum, spots) => spots.reduce((whole, spot, i) => whole + (i ? distance(spots[i - 1], spot) : 0), sum), 0);
    lengths.set(element.stroke.width, (lengths.get(element.stroke.width) ?? 0) + length);
  }
  const main = mainLineWidth(elements), most = [...lengths].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  return main > MUCH_WIDER * most ? most : main;
}

const typeSize = (element: Element) => element.type === "label"
  ? Math.sqrt(Math.abs(element.matrix[0] * element.matrix[3] - element.matrix[1] * element.matrix[2])) * Math.max(0, ...element.inks.map(ink => ink.type === "glyph" || ink.type === "han" ? ink.size : 0)) : 0;
const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
const plain = (value: number) => String(Number(value.toFixed(2)));

/** The kind of arrow head the drawing uses, as an option names it. */
export function arrowHead(source: string): string {
  const text = blanked(source), found = [...text.matchAll(/[[,]\s*(?:-\s*(\{(?:Stealth|Latex|Triangle)(?:\[[^\]]*\])?\}|stealth'?|latex'?|Stealth|Latex|Triangle|>)|(stealth|latex|Stealth|Latex|Triangle)-)\s*(?=[,\]])/g)].map(match => match[1] ?? match[2]);
  const counts = new Map<string, number>();
  for (const head of found) if (readArrows(`-${head}`, 10)) counts.set(head, (counts.get(head) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (/[[,]\s*>\s*=/.test(text) ? ">" : "Stealth");
}

/** Puts a statement at the end of the picture, in front of all the rest and outside of what cuts the rest off. */
function appended(source: string, statement: string, picture: Picture): TikzEdit | null {
  const text = blanked(source), begin = /\\begin\s*\{tikzpicture\}/.exec(text);
  if (!begin) return null;
  const start = readGroup(text, begin.index + begin[0].length, "[")?.end ?? begin.index + begin[0].length, { start: end } = environmentEnd(text, start, "tikzpicture");
  const body = source.slice(start, end).replace(/[ \t]+$/, ""), ended = body.endsWith("\n") ? body : `${body}\n`;
  const before = `${source.slice(0, start)}${picture.clipped ? `\n\\begin{scope}${ended}\\end{scope}\n` : ended}`, indent = /\n([ \t]+)\\[a-z]+[^\n]*\n$/.exec(ended)?.[1] ?? "";
  return { source: `${before}${indent}${statement}\n${source.slice(end)}`, key: String(before.length + indent.length) };
}

/**
 * The source with something added that looks like the rest of the drawing: lines as wide, dots as big and letters as
 * large. Nothing when it cannot be added without changing the rest. A character that cannot be drawn throws.
 */
export function added(source: string, addition: TikzAddition, draw: Draw): TikzEdit | null {
  const before = draw(source), { into } = pageOf(before);
  const at = (spot: TikzSpot) => spot.name && before.namedPoints().some(({ name }) => name === spot.name) ? `(${spot.name})` : `(${before.coordinates(into(spot))})`;
  const attempt = (statement: string): { edit: TikzEdit; drawn: Element[] } | null => {
    const edit = appended(source, statement, before);
    if (!edit) return null;
    const after = draw(edit.source), { gone, added: drawn } = difference(before, after);
    if (gone.length || !drawn.length) return null;
    // A fixed frame would cut it off.
    const frame = new Bounds(), spots = drawn.flatMap(element => element.type === "label" ? outlinesOf(element).flat() : element.type === "path" ? flatten(element.path).flat() : []);
    for (const spot of spots) frame.add(spot);
    const { bounds } = after, slack = 1;
    return frame.minX < bounds.minX - slack || frame.maxX > bounds.maxX + slack || frame.minY < bounds.minY - slack || frame.maxY > bounds.maxY + slack ? null : { edit, drawn };
  };

  if (addition.kind === "label") {
    const habits = labelHabits(before.labels.map(({ text }) => text)), label = labelSource(addition.words, habits);
    const place = (options: string) => attempt(`\\node${options && `[${options}]`} at ${at(addition.at)} {${label}};`);
    const first = place("");
    const wanted = middle(before.labels.map(({ element }) => typeSize(element)).filter(Boolean)), own = first && first.drawn.length === 1 ? typeSize(first.drawn[0]) : 0;
    if (!first || !wanted || !own || Math.abs(wanted / own - 1) < 0.03) return first?.edit ?? null;
    // The size of a formula's indexes says nothing, so sizes are compared by the largest character.
    const size = wanted / own * nodeSize(first.drawn[0]);
    return (place(`font=\\fontsize{${plain(size)}}{${plain(size * 1.2)}}\\selectfont`) ?? first).edit;
  }

  if (addition.kind === "dot") {
    const sizes = [...blanked(source).matchAll(/\\(?:fill|filldraw)(?![A-Za-z])[^;]*?circle\s*(\([^()]*\)|\[radius\s*=[^\]]*\])/g)].map(match => match[1]);
    for (const size of [...new Set(sizes), `(${DOT}pt)`]) {
      let found: ReturnType<typeof attempt>;
      try { found = attempt(`\\fill ${at(addition.at)} circle ${size};`); } catch (error) { if (error instanceof TikzError) continue; throw error; }
      const [dot] = found?.drawn ?? [], circle = dot?.type === "path" ? circleOf(dot.path) : null;
      if (found && circle && (circle.radius <= LARGEST_DOT || size === `(${DOT}pt)`)) return found.edit;
    }
    return null;
  }

  let path: string;
  if (addition.kind === "line") path = `${at(addition.from)} -- ${at(addition.to)}`;
  else if (addition.kind === "curve") {
    if (addition.through.length < 2) return null;
    path = addition.through.length === 2 ? `${at(addition.through[0])} -- ${at(addition.through[1])}` : `plot[smooth${addition.closed ? " cycle" : ""}] coordinates {${addition.through.map(at).join(" ")}}`;
  } else {
    const k = before.magnification;
    if (!k || !(addition.radius > 0)) return null;
    path = `${at(addition.center)} circle (${plain(addition.radius / k)}pt)`;
  }
  const first = attempt(`\\draw ${path};`), [line] = first?.drawn ?? [];
  if (!first || line.type !== "path" || !line.stroke) return first?.edit ?? null;
  // What the whole picture is set to, such as dashed lines, is not meant here.
  const wanted = lineWidth(before.elements), options = [
    ...(wanted && Math.abs(wanted / line.stroke.width - 1) > 0.05 ? [`line width=${plain(wanted / before.lineScale)}pt`] : []),
    ...(line.stroke.dash.length ? ["solid"] : []), ...(first.drawn.length > 1 ? ["-"] : [])
  ];
  return (options.length ? attempt(`\\draw[${options.join(",")}] ${path};`) ?? first : first).edit;
}

/** The size a label's text was set in, before anything turned or scaled it. */
const nodeSize = (element: Element) => element.type === "label" ? Math.max(0, ...element.inks.map(ink => ink.type === "glyph" || ink.type === "han" ? ink.size : 0)) : 0;

/** The options of a command without those that `drop` is true for, and with others added at the end. */
export function withOptions(source: string, end: number, drop: (option: string) => boolean, more: readonly string[]): string {
  const text = blanked(source), group = readGroup(text, end, "[");
  if (!group) return more.length ? `${source.slice(0, end)}[${more.join(",")}]${source.slice(end)}` : source;
  let from = group.end - 1 - group.body.length;
  const kept = splitTop(group.body, ",").flatMap(option => {
    const own = source.slice(from, from + option.length);
    from += option.length + 1;
    return !option.trim() || drop(option.trim()) ? [] : [own];
  });
  const all = [...kept, ...more].join(",");
  return `${source.slice(0, end)}${all.trim() ? `[${all}]` : ""}${source.slice(group.end)}`;
}

export const isArrow = (option: string) => !option.includes("=") && readArrows(option, 10) !== undefined;

/** The option for arrow heads at these ends of a line. */
export function arrowOption(head: string, { start, end }: { start: boolean; end: boolean }): string {
  if (head === ">") return `${start ? "<" : ""}-${end ? ">" : ""}`;
  return `${start ? head : ""}-${end ? head : ""}`;
}

/** Where the middle of a label is on the picture. */
export function labelCenter(element: Extract<Element, { type: "label" }>): Point {
  const box = new Bounds();
  for (const spot of hullOf(outlinesOf(element).flat())) box.add(spot);
  return box.empty ? point(0, 0) : point((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
}
