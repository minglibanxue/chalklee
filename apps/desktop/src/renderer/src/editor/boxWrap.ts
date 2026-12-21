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
