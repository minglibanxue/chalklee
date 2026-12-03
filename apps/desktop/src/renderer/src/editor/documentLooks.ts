import type { JSONContent } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import type { ChalkLeeDesign, ChalkLeeDocument, ChalkLeePageAppearance } from "@chalklee/format";
import { applyChalkLeeLayout, chalkLeeDocumentBoxStyle, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeeDesignWithHeadingPreset, type ChalkLeeHeadingPreset } from "../../../shared/document/headingPresets";
import { chalkLeeAgentDocumentTransaction } from "./agentTransaction";
import type { ChalkLeeBoxStylePreview } from "./boxStyles";
import { chalkLeeEditorLayout, type ChalkLeeEditorLayout } from "./layoutAppearance";

/** A whole look shown on the paper while its thumbnail is pointed at: the CSS, the paper parts and every box. */
export interface ChalkLeeLookPreview {
  css: string;
  layout?: ChalkLeeEditorLayout;
  boxes?: ChalkLeeBoxStylePreview;
}

/** How the document would look with the layout, drawn without writing anything. */
export function chalkLeeLayoutLookPreview(document: ChalkLeeDocument, layout: ChalkLeeLayout): ChalkLeeLookPreview {
  const applied = applyChalkLeeLayout(document, layout);
  const boxes: ChalkLeeBoxStylePreview = {};
  let index = 0;
  for (const node of applied.content.content) {
    if (node.type !== "box") continue;
    const style = chalkLeeDocumentBoxStyle(applied.appearance, node.attrs.styleRef);
    boxes[String(node.attrs.id)] = { name: `chalklee-preview-${index++}`, style, label: typeof node.attrs.label === "string" ? node.attrs.label : style.frame?.label ?? "" };
  }
  return { css: applied.appearance.design?.css ?? "", layout: chalkLeeEditorLayout(applied), boxes };
}

/** The layout given to the open document as one undoable step, with the document it makes. */
export function chalkLeeLayoutTransaction(state: EditorState, document: ChalkLeeDocument, layout: ChalkLeeLayout, prepare: (nodes: JSONContent[], document: ChalkLeeDocument) => JSONContent[]) {
  const next = applyChalkLeeLayout(document, layout);
  return { document: next, transaction: chalkLeeAgentDocumentTransaction(state, next, nodes => prepare(nodes, next)) };
}

/** The document's CSS with a heading preset. */
export function chalkLeeHeadingLookCss(design: ChalkLeeDesign | null | undefined, preset: ChalkLeeHeadingPreset) {
  return chalkLeeDesignWithHeadingPreset(design?.css, preset);
}

/**
 * One undoable step that gives every heading the preset's look. A look drawn on a coloured background also prints
 * the paper's backgrounds, or its white words would print on nothing.
 */
export function chalkLeeHeadingPresetTransaction(state: EditorState, preset: ChalkLeeHeadingPreset) {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const css = chalkLeeHeadingLookCss(design, preset);
  if (css === (design?.css ?? "")) return null;
  const transaction = state.tr.setDocAttribute("runtimeDesign", css || design?.name ? { ...(design?.name ? { name: design.name } : {}), css } : null);
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  if (preset.needsBackground && page && !page.printBackground) transaction.setDocAttribute("runtimePage", { ...page, printBackground: true });
  return transaction;
}

/** The layout a document is in, by its name; a document that never took a look is in 标准. */
export function chalkLeeCurrentLayoutName(document: Pick<ChalkLeeDocument, "appearance">): string | null {
  const { appearance } = document;
  const named = appearance.design?.name?.trim();
  if (named) return named;
  const plain = !appearance.design?.css?.trim() && !Object.keys(appearance.boxStyles ?? {}).length && !appearance.headerFooter
    && !appearance.questionNumbering && !appearance.pageDecorations?.length;
  return plain ? "标准" : null;
}
