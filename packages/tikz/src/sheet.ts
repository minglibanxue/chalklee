import { point, type Point, type Segment } from "./geometry";
import type { Element, Picture, Stroke } from "./picture";
import { hex, type Rgb } from "./color";
import { changed, sheetOf, type Change, type TikzDash, type TikzFill, type TikzLook } from "./edit";
import { outlinesOfPiece, type Piece } from "./pieces";
import { MARGIN } from "./svg";
import type { TikzArrows } from "./write";

/** A place on the drawing in pt, with y pointing down. It stays the same when the drawing grows, unlike one in the `viewBox`. */
export interface TikzPlace { x: number; y: number }
export type TikzSegment =
  | { type: "M" | "L" | "Z"; to: TikzPlace }
  | { type: "C"; c1: TikzPlace; c2: TikzPlace; to: TikzPlace };

export interface TikzPart {
  /** Finds the part in the source it was read from. */
  key: string;
  kind: "path" | "label";
  /** What parts of one shape have in common, such as the sides of a triangle. */
  shape: string;
  /** Where a line runs, up to the tip of its arrow heads; empty for a label. */
  path: TikzSegment[];
  dashed: boolean;
  dash: TikzDash | "other";
  /** Arrow heads, or nothing for what has no ends. */
  arrows: TikzArrows | null;
  /** How wide its line is in pt, 0 without one, and how it is filled. */
  width: number;
  fill: TikzFill | "other";
  /** The color of its line or its words, and of its fill, as `#rrggbb`; nothing without one, or with several. */
  color: string | null;
  fillColor: string | null;
  /** What a label says, as written in the source. */
  words: string | null;
  /** Outlines to point at and to light up. */
  outlines: { spots: TikzPlace[]; filled: boolean }[];
}

export type TikzChange =
  | { kind: "remove"; key: string }
  | { kind: "path"; key: string; path: TikzSegment[] }
  | { kind: "look"; key: string; look: TikzLook }
  | { kind: "move" | "copy"; key: string; by: TikzPlace }
  | { kind: "words"; key: string; words: string }
  /** Words `by` times as large. */
  | { kind: "size"; key: string; by: number }
  /** `behind` puts it below everything else, as an area that must not cover lines. */
  | { kind: "add"; path: TikzSegment[]; look?: TikzLook; behind?: boolean }
  | { kind: "label"; at: TikzPlace; words: string; color?: string }
  | { kind: "dot"; at: TikzPlace; color?: string };

export interface TikzChanged {
  source: string;
  /** What was changed or added, in the new source. */
  keys: string[];
}

const turned = ({ x, y }: Point): Point => point(x, -y || 0);
export const turnedPath = (path: readonly (Segment | TikzSegment)[]): Segment[] => path.map(segment => segment.type === "C" ? { type: "C", c1: turned(segment.c1), c2: turned(segment.c2), to: turned(segment.to) } : { type: segment.type, to: turned(segment.to) });

/** Where the `viewBox` of a drawing starts on it. */
export const originOf = ({ bounds }: Picture): TikzPlace => point(bounds.minX - MARGIN, -(bounds.maxY + MARGIN));

function fillOf(elements: readonly Element[]): Pick<TikzPart, "fill" | "fillColor"> {
  for (const element of elements) {
    if (element.type !== "path" || element.tip || !element.fill?.opacity) continue;
    const { color, pattern, shading } = element.fill;
    if (shading) return { fill: "other", fillColor: null };
    return { fill: !pattern ? "solid" : ["north east lines", "north west lines", "horizontal lines", "vertical lines", "crosshatch", "dots"].includes(pattern) ? pattern as TikzFill : "other", fillColor: hex(color) };
  }
  return { fill: "none", fillColor: null };
}
function dashOf({ dash, width }: Stroke, spacing: number): TikzPart["dash"] {
  const is = (length: number, other: number) => Math.abs(length - other) < 1e-6;
  // A dot is as long as the line is wide. So is a dash of a line that wide, which leaves larger gaps.
  if (dash.length === 2) return is(dash[0], width) && !(is(dash[0], 3 * spacing) && dash[1] > 2.5 * spacing && !is(dash[1], 4 * spacing)) ? "dotted" : "dashed";
  return !dash.length ? "solid" : dash.length === 4 ? "dash dot" : "other";
}
const only = (colors: readonly Rgb[]) => { const all = new Set(colors.map(hex)); return all.size === 1 ? [...all][0] : null; };

function partOf(piece: Piece, spacing: number): TikzPart {
  const lines = piece.elements.flatMap(element => element.type === "path" && !element.tip && element.stroke ? [element.stroke] : []);
  return {
    key: piece.key, kind: piece.kind, shape: piece.statement.key + (piece.kind === "path" ? `-${piece.statement.groups.indexOf(piece.group)}` : ""),
    path: piece.kind === "path" ? turnedPath(piece.path) as TikzSegment[] : [], dashed: lines.some(({ dash }) => dash.length > 0), arrows: piece.kind === "path" ? piece.arrows : null,
    dash: lines[0] ? dashOf(lines[0], spacing) : "solid", width: lines[0]?.width ?? 0, ...fillOf(piece.elements),
    color: only(piece.kind === "label" ? piece.elements.flatMap(element => element.type === "label" ? element.inks.map(ink => ink.color) : []) : lines.slice(0, 1).map(line => line.color)), words: piece.kind === "label" ? piece.label?.text ?? null : null,
    outlines: outlinesOfPiece(piece).map(({ spots, filled }) => ({ spots: spots.map(turned), filled }))
  };
}

export function partsIn(source: string, draw: (text: string) => Picture): TikzPart[] {
  const { pieces, picture } = sheetOf(source, draw);
  return pieces.map(piece => partOf(piece, picture.spacingScale));
}

export function changedSource(source: string, changes: readonly TikzChange[], draw: (text: string) => Picture): TikzChanged | null {
  return changed(source, changes.map((change): Change => {
    switch (change.kind) {
      case "path": return { ...change, path: turnedPath(change.path) };
      case "add": return { ...change, path: turnedPath(change.path) };
      case "move": case "copy": return { ...change, by: turned(change.by) };
      case "label": case "dot": return { ...change, at: turned(change.at) };
      default: return change;
    }
  }), draw);
}
