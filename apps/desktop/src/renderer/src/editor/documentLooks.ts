import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { ChalkLeeDesign, ChalkLeeDocument, ChalkLeePageAppearance, ChalkLeeTextAppearance } from "@chalklee/format";
import { applyChalkLeeLayout, CHALKLEE_NO_LAYOUT, CHALKLEE_RESERVED_LAYOUT_NAMES, chalkLeeDocumentBoxStyle, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeeDesignWithHeadingLevelLook, chalkLeeDesignWithHeadingPreset, type ChalkLeeHeadingLevelLook, type ChalkLeeHeadingPreset } from "../../../shared/document/headingPresets";
import { chalkLeeDesignWithClassSolutionPreset, chalkLeeDesignWithSolutionPreset, type ChalkLeeSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeAgentDocumentTransaction } from "./agentTransaction";
import type { ChalkLeeBoxStylePreview } from "./boxStyles";
import { chalkLeeEditorLayout, type ChalkLeeEditorLayout } from "./layoutAppearance";

/** A whole look shown on the paper while its thumbnail is pointed at: the CSS, the paper parts, every box and the body text. */
export interface ChalkLeeLookPreview {
  css: string;
  body?: ChalkLeeTextAppearance;
  layout?: ChalkLeeEditorLayout;
  boxes?: ChalkLeeBoxStylePreview;
}

/** How the document would look with the layout, drawn without writing anything; `previous` is the layout it is in. */
export function chalkLeeLayoutLookPreview(document: ChalkLeeDocument, layout: ChalkLeeLayout, previous?: ChalkLeeLayout): ChalkLeeLookPreview {
  const applied = applyChalkLeeLayout(document, layout, previous);
  const boxes: ChalkLeeBoxStylePreview = {};
  let index = 0;
  for (const node of applied.content.content) {
    if (node.type !== "box") continue;
    const style = chalkLeeDocumentBoxStyle(applied.appearance, node.attrs.styleRef);
    boxes[String(node.attrs.id)] = { name: `chalklee-preview-${index++}`, style, label: typeof node.attrs.label === "string" ? node.attrs.label : style.frame?.label ?? "" };
  }
  return { css: applied.appearance.design?.css ?? "", layout: chalkLeeEditorLayout(applied), boxes,
    ...(JSON.stringify(applied.appearance.body) !== JSON.stringify(document.appearance.body) ? { body: applied.appearance.body } : {}) };
}

/** JSON with its keys in order, so two looks written in a different order still compare equal. */
function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

const lookOf = (document: ChalkLeeDocument) => sortedJson({
  appearance: document.appearance,
  boxes: document.content.content.filter(node => node.type === "box").map(node => node.attrs)
});

/**
 * Whether the document still looks the way the template makes it, its boxes included: taking the template again
 * would change nothing. A document changed since, by a heading or answer style or a box, no longer does.
 */
export function chalkLeeLooksLike(document: ChalkLeeDocument, layout: ChalkLeeLayout): boolean {
  return lookOf(applyChalkLeeLayout(document, layout)) === lookOf(document);
}

/** The layout given to the open document as one undoable step, with the document it makes. */
export function chalkLeeLayoutTransaction(state: EditorState, document: ChalkLeeDocument, layout: ChalkLeeLayout, prepare: (nodes: JSONContent[], document: ChalkLeeDocument) => JSONContent[], previous?: ChalkLeeLayout) {
  const next = applyChalkLeeLayout(document, layout, previous);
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

/** One undoable step that gives every answer and analysis the preset's look; a filled look also prints backgrounds. */
export function chalkLeeSolutionPresetTransaction(state: EditorState, preset: ChalkLeeSolutionPreset | null, category?: number) {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  // A class of its own (二类题): a preset for its questions' labels, or none to mark them as 一类题's.
  const css = category === undefined ? preset ? chalkLeeDesignWithSolutionPreset(design?.css, preset) : design?.css ?? ""
    : chalkLeeDesignWithClassSolutionPreset(design?.css, category, preset);
  if (css === (design?.css ?? "")) return null;
  const transaction = state.tr.setDocAttribute("runtimeDesign", css || design?.name ? { ...(design?.name ? { name: design.name } : {}), css } : null);
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  if (preset?.needsBackground && page && !page.printBackground) transaction.setDocAttribute("runtimePage", { ...page, printBackground: true });
  return transaction;
}

/**
 * The layout a document is in, by its name; a document that never took a look is in 无. One that took the plain look
 * before 2026-12-05 kept its name then, 标准, and is in 无 as long as it still looks plain.
 */
export function chalkLeeCurrentLayoutName(document: Pick<ChalkLeeDocument, "appearance">): string | null {
  const { appearance } = document;
  const named = appearance.design?.name?.trim();
  if (named && !CHALKLEE_RESERVED_LAYOUT_NAMES.includes(named)) return named;
  const plain = !appearance.design?.css?.trim() && !Object.keys(appearance.boxStyles ?? {}).length && !appearance.headerFooter
    && !appearance.questionNumbering && !appearance.pageDecorations?.length;
  return plain ? CHALKLEE_NO_LAYOUT : null;
}

const STYLE_KEYS = ["color", "fontFamily", "fontSizePt"] as const;

/** The formatting given to a whole heading by hand: what every piece of its text carries, and its alignment. */
export function chalkLeeHeadingLevelLookOf(heading: ProseMirrorNode): ChalkLeeHeadingLevelLook | null {
  const texts: ProseMirrorNode[] = [];
  heading.descendants(node => { if (node.isText && node.text?.trim()) texts.push(node); });
  if (!texts.length) return null;
  const style = (node: ProseMirrorNode): Record<string, unknown> => node.marks.find(mark => mark.type.name === "textStyle")?.attrs ?? {};
  const marked = (name: string) => texts.every(node => node.marks.some(mark => mark.type.name === name));
  const look: ChalkLeeHeadingLevelLook = {};
  for (const key of STYLE_KEYS) {
    const value = style(texts[0])[key];
    if (value != null && value !== "" && texts.every(node => style(node)[key] === value)) Object.assign(look, { [key]: value });
  }
  if (texts.every(node => style(node).fontWeight === "normal")) look.fontWeight = "normal";
  else if (marked("bold")) look.fontWeight = "bold";
  if (marked("italic")) look.italic = true;
  if (marked("underline")) look.underline = true;
  if (typeof heading.attrs.textAlign === "string" && heading.attrs.textAlign) look.textAlign = heading.attrs.textAlign;
  return Object.keys(look).length ? look : null;
}

/** Takes off a heading the formatting that covers all of it; a word set apart inside it keeps its own. */
function withoutHeadingHandLook(transaction: Transaction, heading: ProseMirrorNode, position: number) {
  const look = chalkLeeHeadingLevelLookOf(heading);
  if (!look) return;
  const { marks } = transaction.doc.type.schema;
  const dropped = [...STYLE_KEYS.filter(key => look[key] != null), ...(look.fontWeight === "normal" ? ["fontWeight"] : [])];
  heading.descendants((node, offset) => {
    if (!node.isText) return;
    const from = position + 1 + offset;
    const to = from + node.nodeSize;
    if (look.fontWeight === "bold" && marks.bold) transaction.removeMark(from, to, marks.bold);
    if (look.italic && marks.italic) transaction.removeMark(from, to, marks.italic);
    if (look.underline && marks.underline) transaction.removeMark(from, to, marks.underline);
    const textStyle = node.marks.find(mark => mark.type.name === "textStyle");
    if (!textStyle || !dropped.length) return;
    const kept = Object.fromEntries(Object.entries(textStyle.attrs).filter(([key, value]) => !dropped.includes(key) && value != null && value !== ""));
    transaction.removeMark(from, to, textStyle.type);
    if (Object.keys(kept).length) transaction.addMark(from, to, textStyle.type.create(kept));
  });
  if (look.textAlign) transaction.setNodeAttribute(position, "textAlign", null);
}

/**
 * One undoable step that makes one heading's hand formatting the look of every heading of its level: the look goes
 * into the document CSS, so headings added later have it too, and the same formatting comes off those headings.
 */
export function chalkLeeHeadingLevelLookTransaction(state: EditorState, level: number, look: ChalkLeeHeadingLevelLook) {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const css = chalkLeeDesignWithHeadingLevelLook(design?.css, level, look);
  const transaction = state.tr.setDocAttribute("runtimeDesign", { ...(design?.name ? { name: design.name } : {}), css });
  let headings = 0;
  state.doc.descendants((node, position) => {
    if (node.type.name !== "heading") return;
    if (Number(node.attrs.level) === level) {
      headings++;
      withoutHeadingHandLook(transaction, node, position);
    }
    return false;
  });
  return { transaction, headings };
}
