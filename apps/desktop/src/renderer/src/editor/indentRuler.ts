import type { EditorState } from "@tiptap/pm/state";
import { selectedTextBlocks } from "./textFormatting";

/**
 * Where a paragraph's indents sit on the screen, in client pixels: the line its indents count from on either
 * side (`zeroLeft`, `zeroRight`), where its later lines start (`left`), where its first line starts (`first`)
 * and where its lines end (`right`). `minLeft` keeps the text clear of a question number printed beside it.
 */
export type ChalkLeeRulerGeometry = {
  zeroLeft: number;
  zeroRight: number;
  left: number;
  first: number;
  right: number;
  minLeft: number;
  /** One character of the paragraph's text, the unit indents are told in and snap to by halves. */
  charPx: number;
  pxPerPt: number;
};

/**
 * The markers Word and other word processors put on their ruler: the first line's (`first`, on top), the later
 * lines' (`hanging`, the first line staying put), the whole paragraph's left indent (`indent`, both moving
 * together) and the right indent (`right`).
 */
export type ChalkLeeRulerMarker = "first" | "hanging" | "indent" | "right";

/** The positions an indent is still at its own default, where they are known: a paragraph that set none. */
export type ChalkLeeRulerDefaults = Partial<Record<"left" | "first" | "right", number>>;

export type ChalkLeeRulerPositions = Pick<ChalkLeeRulerGeometry, "left" | "first" | "right">;

const DEFAULT_SNAP_PX = 4;

const snap = (value: number, origin: number, step: number) => origin + Math.round((value - origin) / step) * step;
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/**
 * The indents while a marker is dragged to `x`: by half characters of the indent its label tells (the left and
 * right indents from the edges, the first line from the later lines and the later lines from the first), and back
 * onto a default position when within a few pixels of it. Moving
 * the hanging marker leaves the first line where it is; the indent marker takes it along. A paragraph keeps at
 * least two characters of room, and its first line stays clear of the left edge and a question number.
 */
export function chalkLeeRulerDrag(geometry: ChalkLeeRulerGeometry, marker: ChalkLeeRulerMarker, x: number, defaults: ChalkLeeRulerDefaults = {}): ChalkLeeRulerPositions {
  const { zeroLeft, zeroRight, left, first, right, minLeft, charPx } = geometry;
  const half = charPx / 2;
  const toDefault = (value: number, at: number | undefined) => at !== undefined && Math.abs(value - at) <= DEFAULT_SNAP_PX ? at : value;
  const low = Math.max(zeroLeft, minLeft);
  if (marker === "right") {
    const value = toDefault(zeroRight - Math.round((zeroRight - x) / half) * half, defaults.right);
    return { left, first, right: clamp(value, Math.max(left, first) + 2 * charPx, zeroRight) };
  }
  if (marker === "first") {
    const value = toDefault(snap(x, left, half), defaults.first);
    return { left, first: clamp(value, low, right - 2 * charPx), right };
  }
  if (marker === "hanging") return { left: clamp(toDefault(snap(x, first, half), defaults.left), low, right - 2 * charPx), first, right };
  const value = toDefault(snap(x, zeroLeft, half), defaults.left);
  // The first line moves by as much, and neither line goes past the left edge or the right one.
  const offset = first - left;
  const moved = clamp(value, Math.max(low, low - offset), Math.min(right, right - offset) - 2 * charPx);
  return { left: moved, first: moved + offset, right };
}

type IndentAttributes = { indentLeftPt?: number | null; firstLineIndentPt?: number | null; indentRightPt?: number | null };

const points = (pixels: number, geometry: ChalkLeeRulerGeometry) => Math.round(pixels / geometry.pxPerPt * 100) / 100;

/**
 * What a drag writes: only the indents the marker moved, in points. An indent left at the default it had is
 * written as none, so it keeps following the document (a later stem line stays lined up with the text above).
 */
export function chalkLeeRulerAttributes(geometry: ChalkLeeRulerGeometry, marker: ChalkLeeRulerMarker, next: ChalkLeeRulerPositions, defaults: ChalkLeeRulerDefaults = {}): IndentAttributes {
  if (marker === "right") return { indentRightPt: next.right === defaults.right ? null : points(geometry.zeroRight - next.right, geometry) };
  const firstLineIndentPt = next.first === defaults.first && next.left === geometry.left ? null : points(next.first - next.left, geometry);
  if (marker === "first") return { firstLineIndentPt };
  if (next.left === geometry.left) return {};
  const indentLeftPt = next.left === defaults.left ? null : points(next.left - geometry.zeroLeft, geometry);
  // The indent marker keeps the first line's own indent; only the hanging marker changes it.
  return marker === "indent" ? { indentLeftPt } : { indentLeftPt, firstLineIndentPt };
}

/** What a double click on a marker takes back to the document's default: the hanging marker sets both left indents. */
export function chalkLeeRulerReset(marker: ChalkLeeRulerMarker): IndentAttributes {
  if (marker === "right") return { indentRightPt: null };
  if (marker === "first") return { firstLineIndentPt: null };
  if (marker === "indent") return { indentLeftPt: null };
  return { indentLeftPt: null, firstLineIndentPt: null };
}

/** The indents set on every selected paragraph and heading, as the indent buttons do, in one undoable step. */
export function chalkLeeIndentRulerTransaction(state: EditorState, attributes: IndentAttributes) {
  const transaction = state.tr;
  const keys = Object.keys(attributes) as Array<keyof IndentAttributes>;
  if (!keys.length) return transaction;
  for (const { node, position } of selectedTextBlocks(state)) {
    if (keys.every(key => (node.attrs[key] ?? null) === attributes[key])) continue;
    transaction.setNodeMarkup(position, undefined, { ...node.attrs, ...attributes }, node.marks);
  }
  return transaction;
}

/** How a marker's indent reads while it is dragged, in characters of the paragraph's text. */
export function chalkLeeRulerLabel(geometry: ChalkLeeRulerGeometry, marker: ChalkLeeRulerMarker, next: ChalkLeeRulerPositions) {
  const characters = (pixels: number) => {
    const value = Math.round(pixels / geometry.charPx * 10) / 10;
    return `${Number.isInteger(value) ? value : value.toFixed(1)} 字符`;
  };
  if (marker === "right") return `右缩进 ${characters(geometry.zeroRight - next.right)}`;
  if (marker === "indent") return `左缩进 ${characters(next.left - geometry.zeroLeft)}`;
  const indent = next.first - next.left;
  return indent < 0 ? `悬挂缩进 ${characters(-indent)}` : `首行缩进 ${characters(indent)}`;
}
