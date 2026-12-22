import { point, type Point, type Segment } from "./geometry";
import type { Element, Picture } from "./picture";
import { changed, sheetOf, type Change, type TikzFill, type TikzLook } from "./edit";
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
  /** Arrow heads, or nothing for what has no ends. */
  arrows: TikzArrows | null;
  /** How wide its line is in pt, 0 without one, and how it is filled. */
  width: number;
  fill: TikzFill | "other";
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
  /** `behind` puts it below everything else, as an area that must not cover lines. */
  | { kind: "add"; path: TikzSegment[]; look?: TikzLook; behind?: boolean }
  | { kind: "label"; at: TikzPlace; words: string }
  | { kind: "dot"; at: TikzPlace };

export interface TikzChanged {
  source: string;
  /** What was changed or added, in the new source. */
  keys: string[];
}

const turned = ({ x, y }: Point): Point => point(x, -y || 0);
export const turnedPath = (path: readonly (Segment | TikzSegment)[]): Segment[] => path.map(segment => segment.type === "C" ? { type: "C", c1: turned(segment.c1), c2: turned(segment.c2), to: turned(segment.to) } : { type: segment.type, to: turned(segment.to) });

/** Where the `viewBox` of a drawing starts on it. */
export const originOf = ({ bounds }: Picture): TikzPlace => point(bounds.minX - MARGIN, -(bounds.maxY + MARGIN));

function fillOf(elements: readonly Element[]): TikzPart["fill"] {
  for (const element of elements) {
    if (element.type !== "path" || element.tip || !element.fill?.opacity) continue;
    const { color, pattern, shading } = element.fill;
    if (shading) return "other";
    if (pattern) return ["north east lines", "north west lines", "horizontal lines", "vertical lines", "crosshatch", "dots"].includes(pattern) ? pattern as TikzFill : "other";
    if (color.some(part => Math.abs(part - color[0]) > 1e-3)) return "other";
    return color[0] === 0 ? "black" : color[0] === 1 ? "white" : "gray";
  }
  return "none";
}

function partOf(piece: Piece): TikzPart {
  const lines = piece.elements.flatMap(element => element.type === "path" && !element.tip && element.stroke ? [element.stroke] : []);
  return {
    key: piece.key, kind: piece.kind, shape: piece.statement.key + (piece.kind === "path" ? `-${piece.statement.groups.indexOf(piece.group)}` : ""),
    path: piece.kind === "path" ? turnedPath(piece.path) as TikzSegment[] : [], dashed: lines.some(({ dash }) => dash.length > 0), arrows: piece.kind === "path" ? piece.arrows : null,
    width: lines[0]?.width ?? 0, fill: fillOf(piece.elements), words: piece.kind === "label" ? piece.label?.text ?? null : null,
    outlines: outlinesOfPiece(piece).map(({ spots, filled }) => ({ spots: spots.map(turned), filled }))
  };
}

export function partsIn(source: string, draw: (text: string) => Picture): TikzPart[] {
  return sheetOf(source, draw).pieces.map(partOf);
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
