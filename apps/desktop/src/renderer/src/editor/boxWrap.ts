import type { EditorState } from "@tiptap/pm/state";
import { findChalkLeeBox } from "./extensions/boxNodes";
import { chalkLeeBoxColumns } from "./boxColumns";

export type ChalkLeeBoxWrapLayout = "wrap-left" | "wrap-right";

/** How a box is set beside the text after it; null for one on a line of its own, and for one in columns. */
export function chalkLeeBoxWrap(attrs: Record<string, unknown>): { layout: ChalkLeeBoxWrapLayout; widthPt?: number } | null {
  if (attrs.layout !== "wrap-left" && attrs.layout !== "wrap-right") return null;
  if (chalkLeeBoxColumns(attrs.columns)) return null;
  const width = Number(attrs.widthPt);
  return { layout: attrs.layout, ...(Number.isFinite(width) && width >= 36 ? { widthPt: width } : {}) };
}

/** Sets a box beside the text after it, on one side, or on a line of its own again (`null`), its width with it. */
export function chalkLeeBoxWrapTransaction(state: EditorState, id: string, layout: ChalkLeeBoxWrapLayout | null) {
  const box = findChalkLeeBox(state.doc, id);
  if (!box || (box.node.attrs.layout ?? null) === layout) return null;
  return state.tr.setNodeMarkup(box.position, undefined, { ...box.node.attrs, layout, ...(layout ? {} : { widthPt: null }) });
}

/** The narrowest a block beside the text is dragged: a few characters to a line. One already narrower goes no further. */
const DRAGGED_MIN_PT = 60;

/** How wide a block beside the text becomes with the pointer moved `dx` on the edge that faces the text, in points. */
export function chalkLeeBoxWrapDragWidth(layout: ChalkLeeBoxWrapLayout, widthPt: number, dxPt: number, maxPt: number): number {
  const next = widthPt + (layout === "wrap-right" ? -dxPt : dxPt);
  return Math.round(Math.max(Math.min(DRAGGED_MIN_PT, widthPt), Math.min(maxPt, next)) * 10) / 10;
}

/** Sets the width of a block beside the text, or gives it back to what its words need (`null`). */
export function chalkLeeBoxWrapWidthTransaction(state: EditorState, id: string, widthPt: number | null) {
  const box = findChalkLeeBox(state.doc, id);
  if (!box || !chalkLeeBoxWrap(box.node.attrs) || (box.node.attrs.widthPt ?? null) === widthPt) return null;
  return state.tr.setNodeMarkup(box.position, undefined, { ...box.node.attrs, widthPt });
}
