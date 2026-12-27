import type { ChalkLeeTabStop } from "@chalklee/format";
import { closeHistory } from "@tiptap/pm/history";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useCallback, useSyncExternalStore } from "react";
import { chalkLeeFirstLines } from "./firstLineIndent";
import { selectedTextBlocks } from "./textFormatting";

/**
 * Where a paragraph's indents sit on the screen, in client pixels: the line its indents and tab stops count from on
 * either side (`zeroLeft`, `zeroRight`), where its later lines start (`left`), where its first line starts (`first`)
 * and where its lines end (`right`). `minLeft` keeps the text clear of a question number printed beside it.
 */
export type ChalkLeeRulerGeometry = {
  zeroLeft: number;
  zeroRight: number;
  left: number;
  first: number;
  right: number;
  minLeft: number;
  /** One character of the paragraph's text, the unit indents and tab stops are told in and snap to by halves. */
  charPx: number;
  pxPerPt: number;
};

/**
 * The indents on the ruler: the first line's (`first`, on top), the later lines' (`hanging`, the first line staying
 * put), the whole paragraph's left indent (`indent`, both moving together) and the right indent (`right`).
 */
export type ChalkLeeRulerMarker = "first" | "hanging" | "indent" | "right";

/** The positions an indent is still at its own default, where they are known: a paragraph that set none. */
export type ChalkLeeRulerDefaults = Partial<Record<"left" | "first" | "right", number>>;

export type ChalkLeeRulerPositions = Pick<ChalkLeeRulerGeometry, "left" | "first" | "right">;

const DEFAULT_SNAP_PX = 4;
const snapRadius = (charPx: number) => Math.min(DEFAULT_SNAP_PX, charPx / 4);

const snap = (value: number, origin: number, step: number) => origin + Math.round((value - origin) / step) * step;
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/**
 * The indents while a marker is dragged to `x`: by half characters of the indent its label tells (the left and right
 * indents from the edges, the first line from the later lines and the later lines from the first), and back onto a
 * default position when within a few pixels of it. Moving the hanging marker leaves the first line where it is; the
 * indent marker takes it along. A paragraph keeps at least two characters of room, and its first line stays clear of
 * the left edge and a question number.
 */
export function chalkLeeRulerDrag(geometry: ChalkLeeRulerGeometry, marker: ChalkLeeRulerMarker, x: number, defaults: ChalkLeeRulerDefaults = {}): ChalkLeeRulerPositions {
  const { zeroLeft, zeroRight, left, first, charPx } = geometry;
  const half = charPx / 2;
  const toDefault = (value: number, at: number | undefined) => at !== undefined && Math.abs(value - at) <= snapRadius(charPx) ? at : value;
  const value = marker === "right" ? toDefault(zeroRight - Math.round((zeroRight - x) / half) * half, defaults.right)
    : marker === "first" ? toDefault(snap(x, left, half), defaults.first)
    : toDefault(snap(x, marker === "hanging" ? first : zeroLeft, half), defaults.left);
  return withinLine(geometry, marker, value);
}

/** Apply the same limits to a dragged marker and to every other line in a selection, without snapping twice. */
function withinLine(geometry: ChalkLeeRulerGeometry, marker: ChalkLeeRulerMarker, value: number): ChalkLeeRulerPositions {
  const { zeroLeft, zeroRight, left, first, right, minLeft, charPx } = geometry;
  const low = Math.max(zeroLeft, minLeft);
  if (marker === "right") return { left, first, right: clamp(value, Math.min(zeroRight, Math.max(left, first) + 2 * charPx), zeroRight) };
  if (marker === "first") return { left, first: clamp(value, low, right - 2 * charPx), right };
  if (marker === "hanging") return { left: clamp(value, low, right - 2 * charPx), first, right };
  // The first line moves by as much, and neither line goes past the left edge or the right one.
  const offset = first - left;
  const moved = clamp(value, Math.max(low, low - offset), Math.min(right, right - offset) - 2 * charPx);
  return { left: moved, first: moved + offset, right };
}

type IndentAttributes = { indentLeftPt?: number | null; firstLineIndentPt?: number | null; firstLineIndentChars?: number | null; indentRightPt?: number | null };

const hundredths = (value: number) => Math.round(value * 100) / 100;
const points = (pixels: number, geometry: ChalkLeeRulerGeometry) => hundredths(pixels / geometry.pxPerPt);
/** The first line's indent as 首行缩进 on the toolbar writes it: in characters, with the points beside them. */
function firstLine(pixels: number, geometry: ChalkLeeRulerGeometry) {
  const characters = hundredths(pixels / geometry.charPx);
  return { firstLineIndentPt: points(pixels, geometry), firstLineIndentChars: characters && Math.abs(characters) <= 20 ? characters : null };
}

/**
 * What a drag writes: only the indents the marker moved. An indent left at the default it had is written as none, so
 * it keeps following the document (a later stem line stays lined up with the text above).
 */
export function chalkLeeRulerAttributes(geometry: ChalkLeeRulerGeometry, marker: ChalkLeeRulerMarker, next: ChalkLeeRulerPositions, defaults: ChalkLeeRulerDefaults = {}): IndentAttributes {
  if (marker === "right") return { indentRightPt: next.right === defaults.right ? null : points(geometry.zeroRight - next.right, geometry) };
  const opening = next.first === defaults.first && next.left === geometry.left ? { firstLineIndentPt: null, firstLineIndentChars: null } : firstLine(next.first - next.left, geometry);
  if (marker === "first") return opening;
  if (next.left === geometry.left) return {};
  const indentLeftPt = next.left === defaults.left ? null : points(next.left - geometry.zeroLeft, geometry);
  // The indent marker keeps the first line's own indent; only the hanging marker changes it.
  return marker === "indent" ? { indentLeftPt } : { indentLeftPt, ...opening };
}

/** What a double click on a marker takes back to the document's default: the hanging marker sets both left indents. */
export function chalkLeeRulerReset(marker: ChalkLeeRulerMarker): IndentAttributes {
  if (marker === "right") return { indentRightPt: null };
  if (marker === "indent") return { indentLeftPt: null };
  const opening = { firstLineIndentPt: null, firstLineIndentChars: null };
  return marker === "first" ? opening : { indentLeftPt: null, ...opening };
}

/** A selection can cross a number column, different font sizes and narrower table cells. */
function fitIndents(attributes: IndentAttributes, line: ChalkLeeRulerGeometry): IndentAttributes {
  const { zeroLeft, zeroRight, left, charPx, pxPerPt } = line;
  if (attributes.indentRightPt != null) {
    const next = withinLine(line, "right", zeroRight - attributes.indentRightPt * pxPerPt);
    return { indentRightPt: points(zeroRight - next.right, line) };
  }
  if (attributes.indentLeftPt != null) {
    const marker = "firstLineIndentPt" in attributes ? "hanging" : "indent";
    const next = withinLine(line, marker, zeroLeft + attributes.indentLeftPt * pxPerPt);
    return chalkLeeRulerAttributes(line, marker, next);
  }
  if (!("indentLeftPt" in attributes) && attributes.firstLineIndentPt != null) {
    const offset = attributes.firstLineIndentChars == null ? attributes.firstLineIndentPt * pxPerPt : attributes.firstLineIndentChars * charPx;
    return firstLine(withinLine(line, "first", left + offset).first - left, line);
  }
  return attributes;
}

/**
 * The indents set in one undoable step on every selected paragraph and heading but a question's options, which line up
 * in their own grid; a first line's only where the toolbar's 首行缩进 would set one.
 */
export function chalkLeeRulerTransaction(state: EditorState, attributes: IndentAttributes, geometryAt?: (position: number) => ChalkLeeRulerGeometry | undefined) {
  const transaction = state.tr;
  if (!Object.keys(attributes).length) return transaction;
  const lines = "firstLineIndentPt" in attributes ? chalkLeeFirstLines(state)
    : selectedTextBlocks(state).filter(({ position }) => state.doc.resolve(position).parent.type.name !== "option");
  const fit = lines.length > 1 && Object.values(attributes).some(value => value != null);
  for (const { node, position } of lines) {
    const line = fit ? geometryAt?.(position) : undefined;
    let own = line ? fitIndents(attributes, line) : attributes;
    // Resetting the left edge also releases a first line hanging from it. A positive first-line indent is independent.
    if (attributes.indentLeftPt === null && !("firstLineIndentPt" in attributes) && (node.attrs.firstLineIndentChars ?? node.attrs.firstLineIndentPt) < 0) {
      own = chalkLeeRulerReset("hanging");
    }
    if (Object.entries(own).every(([key, value]) => (node.attrs[key] ?? null) === value)) continue;
    transaction.setNodeMarkup(position, undefined, { ...node.attrs, ...own }, node.marks);
  }
  return transaction;
}

/** A ruler gesture is one undo step, even if it touches the paragraph just typed in. */
export function dispatchChalkLeeRulerChange(view: Pick<EditorView, "state" | "dispatch">, transaction: Transaction) {
  if (!transaction.docChanged) return;
  view.dispatch(closeHistory(transaction));
  view.dispatch(closeHistory(view.state.tr));
}

function characters(pixels: number, geometry: ChalkLeeRulerGeometry) {
  const value = Math.round(pixels / geometry.charPx * 10) / 10;
  return `${Number.isInteger(value) ? value : value.toFixed(1)} 字符`;
}

/** What a marker is and how much it indents, in characters of the paragraph's text. */
export function chalkLeeRulerLabel(geometry: ChalkLeeRulerGeometry, marker: ChalkLeeRulerMarker, next: ChalkLeeRulerPositions) {
  if (marker === "right") return `右缩进 ${characters(geometry.zeroRight - next.right, geometry)}`;
  if (marker === "indent") return `左缩进 ${characters(next.left - geometry.zeroLeft, geometry)}`;
  const indent = next.first - next.left;
  return indent < 0 || marker === "hanging" ? `悬挂缩进 ${characters(Math.max(0, -indent), geometry)}` : `首行缩进 ${characters(indent, geometry)}`;
}

export const CHALKLEE_TAB_STOP_ALIGNMENTS = [
  { align: undefined, label: "左对齐" }, { align: "center", label: "居中对齐" }, { align: "right", label: "右对齐" }
] as const satisfies ReadonlyArray<{ align: ChalkLeeTabStop["align"]; label: string }>;

/** Where a tab stop dragged to `x` goes, by half characters, inside the paragraph; null where it would not be of use. */
export function chalkLeeRulerTabStop(geometry: ChalkLeeRulerGeometry, x: number, align?: ChalkLeeTabStop["align"]): ChalkLeeTabStop | null {
  const { zeroLeft, right, charPx } = geometry;
  // The right edge is a place of its own: a date or a score lined up with the end of the lines.
  const at = Math.abs(x - right) <= snapRadius(charPx) ? right : clamp(snap(x, zeroLeft, charPx / 2), zeroLeft, right);
  const positionPt = points(at - zeroLeft, geometry);
  return positionPt > 0 ? { positionPt, ...align ? { align } : {} } : null;
}

export function chalkLeeRulerTabLabel(geometry: ChalkLeeRulerGeometry, stop: ChalkLeeTabStop) {
  return `制表位 ${characters(stop.positionPt * geometry.pxPerPt, geometry)}`;
}

/* One choice for every open paper, kept on this computer, as the shading of every second question is. */
const RULER_KEY = "chalklee.paper.ruler";
const listeners = new Set<() => void>();
const shown = () => { try { return localStorage.getItem(RULER_KEY) === "true"; } catch { return false; } };
function subscribe(listener: () => void) {
  listeners.add(listener);
  const fromOtherWindow = (event: StorageEvent) => { if (event.key === RULER_KEY) listener(); };
  window.addEventListener("storage", fromOtherWindow);
  return () => { listeners.delete(listener); window.removeEventListener("storage", fromOtherWindow); };
}

export function useRulerPreference(): [boolean, (visible: boolean) => void] {
  const visible = useSyncExternalStore(subscribe, shown, () => false);
  const setVisible = useCallback((next: boolean) => {
    try { localStorage.setItem(RULER_KEY, String(next)); } catch { /* Preference only. */ }
    listeners.forEach(listener => listener());
  }, []);
  return [visible, setVisible];
}
