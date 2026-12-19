import { chalkLeeCategoryNumberingWith, compileChalkLeeBoxStyleCss, type ChalkLeeBoxStyle, type ChalkLeeQuestionOwnLook } from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import { createContext, useContext } from "react";
import { chalkLeeBoxKindReader, chalkLeeIsKnowledgeBlock, chalkLeeStyleForBoxKind } from "./boxKinds";
import { chalkLeeBoxLabel, chalkLeeBoxStyle, chalkLeeBoxStyleName, type ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeBoxStyleShows } from "../../../shared/document/blockKinds";
import { chalkLeeBlockTextCss } from "../../../shared/document/blockText";
import { chalkLeeFrameNumbering, chalkLeeFrameWithNumbering } from "../../../shared/document/numbering";

/** A style offered for a box: the name it has, or will have, in the document, and the style itself. */
export interface ChalkLeeBoxStyleChoice { name: string; style: ChalkLeeBoxStyle }

/**
 * Box styles copied in from the presets or 我的样式; one no box uses any more is dropped again, as the original
 * stays where it came from.
 */
const PRESET_COPY = /^box\.(preset|mine)-/;
export const CHALKLEE_BOX_STYLE_PREVIEW_NAME = "chalklee-preview";

/** Decoration CSS for each style, applied to its boxes under `root`. A style whose CSS fails the checks shows without it. */
export function chalkLeeBoxStylesCss(styles: Record<string, ChalkLeeBoxStyle>, root: string, options?: { keepControls?: boolean }) {
  return Object.entries(styles).flatMap(([name, style]) => {
    const css = [style.css, chalkLeeBlockTextCss(style.text)].filter(Boolean).join("\n");
    if (!css) return [];
    try { return [compileChalkLeeBoxStyleCss(css, name, root, options)]; }
    catch { return []; }
  }).join("\n");
}

const sameStyle = (left: ChalkLeeBoxStyle | undefined, right: ChalkLeeBoxStyle) => JSON.stringify(left) === JSON.stringify(right);

function boxPositions(state: EditorState) {
  const boxes: Array<{ position: number; id: string; styleRef: unknown }> = [];
  state.doc.forEach((node, position) => { if (node.type.name === "box") boxes.push({ position, id: String(node.attrs.id), styleRef: node.attrs.styleRef }); });
  return boxes;
}

/** Adds the style under its name, or a free variant of it when the document has a different style of that name. */
export function withStyle(layout: ChalkLeeEditorLayout, choice: ChalkLeeBoxStyleChoice) {
  let name = choice.name;
  for (let index = 2; layout.boxStyles[name] && !sameStyle(layout.boxStyles[name], choice.style); index++) name = `${choice.name}-${index}`;
  return { name, layout: layout.boxStyles[name] ? layout : { ...layout, boxStyles: { ...layout.boxStyles, [name]: structuredClone(choice.style) } } };
}

/**
 * What a box takes from the chosen style. A box numbered by its title (例1) stays numbered in the new look, written
 * as before (变式1-1, 【例1】), and keeps the title it counts by, as numbering belongs to the boxes as much as to the look.
 */
function restyled(layout: ChalkLeeEditorLayout, attrs: Record<string, unknown>, choice: ChalkLeeBoxStyleChoice) {
  const numbering = chalkLeeFrameNumbering(chalkLeeBoxStyle(layout, attrs.styleRef).frame);
  if (!numbering?.numbered || choice.style.frame?.numbered) return { choice, label: attrs.label };
  const frame = chalkLeeFrameWithNumbering(choice.style.frame, numbering);
  const title = chalkLeeBoxLabel(layout, attrs);
  const label = typeof attrs.label === "string" || title.trim() === frame.label.trim() ? attrs.label : title;
  return { choice: { name: `${choice.name}.numbered`, style: { ...structuredClone(choice.style), frame } }, label };
}

/** The frames questions draw on their own, over their class's. */
export function chalkLeeOwnQuestionFrames(doc: ProseMirrorNode): Set<string> {
  const refs = new Set<string>();
  doc.forEach(node => { const ref = (node.attrs.ownLook as ChalkLeeQuestionOwnLook | null | undefined)?.boxStyleRef; if (ref) refs.add(ref); });
  return refs;
}

export function withoutUnusedPresetCopies(layout: ChalkLeeEditorLayout, used: ReadonlySet<string>, doc: ProseMirrorNode) {
  // The frames of the classes of questions are used too, whether a question of them is on the paper yet or not.
  const framed = new Set([...Object.values(layout.styles?.categories ?? {}).flatMap(item => item?.boxStyleRef ? [item.boxStyleRef] : []), ...chalkLeeOwnQuestionFrames(doc)]);
  const unused = Object.keys(layout.boxStyles).filter(name => (PRESET_COPY.test(name) || layout.boxStyles[name].basedOn) && !used.has(name) && !framed.has(name) && name !== layout.boxStyleRef);
  if (!unused.length) return layout;
  const boxStyles = { ...layout.boxStyles };
  for (const name of unused) delete boxStyles[name];
  return { ...layout, boxStyles };
}

/**
 * The box takes the chosen style, copied into the document if it is not there yet, in one undoable step. Its own
 * title stays, and it stays selected. `alone`, the look is this one's and stays when its kind's changes.
 */
export function chalkLeeApplyBoxStyleTransaction(state: EditorState, boxId: string, choice: ChalkLeeBoxStyleChoice, alone = false) {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const boxes = boxPositions(state);
  const box = boxes.find(item => item.id === boxId);
  if (!current || !box) return null;
  const node = state.doc.nodeAt(box.position)!;
  const kept = restyled(current, node.attrs, choice);
  const { name, layout: added } = withStyle(current, kept.choice);
  if (box.styleRef === name && added === current && (!alone || node.attrs.ownStyle)) return null;
  const used = new Set(boxes.map(item => item.id === boxId ? name : String(item.styleRef ?? "")));
  const layout = withoutUnusedPresetCopies(added, used, state.doc);
  const transaction = state.tr.setNodeMarkup(box.position, undefined, { ...node.attrs, styleRef: name, label: shownTitle(state.doc, node, kept.choice.style, keptTitle(current, node.attrs, kept)), ...(alone ? { ownStyle: true } : {}) });
  if (layout !== current) transaction.setDocAttribute("runtimeLayout", layout);
  return transaction.setSelection(NodeSelection.create(transaction.doc, box.position));
}

/** The blocks of a block's kind, 例题 and 例3 both being 例, as numbering and answers go; not those with a look of their own. */
function kindOf(state: EditorState, attrs: Record<string, unknown>) {
  const read = chalkLeeBoxKindReader(state.doc);
  const own = read(attrs);
  const sole = attrs.ownStyle === true && !some(state, other => other.ownStyle !== true && read(other).key === own.key);
  // With no other to speak for it, one with a look of its own is its kind.
  return { has: (other: Record<string, unknown>) => read(other).key === own.key && (other.ownStyle !== true || sole && other === attrs) };
}
function some(state: EditorState, test: (attrs: Record<string, unknown>) => boolean) {
  let found = false;
  state.doc.forEach(node => { if (node.type.name === "box" && test(node.attrs)) found = true; });
  return found;
}

/** Knowledge can be told from 正文: in a look that draws no line and no fill, one whose title was cleared prints its kind's name again. */
function shownTitle(doc: ProseMirrorNode, node: ProseMirrorNode, style: ChalkLeeBoxStyle, label: string | null) {
  if (label === null || label.trim() || chalkLeeBoxStyleShows(style) || !chalkLeeIsKnowledgeBlock(doc, node)) return label;
  return chalkLeeBoxKindReader(doc)(node.attrs).word || label;
}

/** 排版 changes how a kind of box looks, not what it is called: a title the old look gave it stays its own. */
function keptTitle(layout: ChalkLeeEditorLayout, attrs: Record<string, unknown>, kept: ReturnType<typeof restyled>) {
  if (typeof kept.label === "string") return kept.label;
  const title = chalkLeeBoxLabel(layout, attrs).trim();
  return title && title !== (kept.choice.style.frame?.label ?? "").trim() ? title : null;
}

/**
 * 排版: every box of the kind takes the style in one undoable step, keeping its title; those with a look of their own
 * keep it, and so do the template's styles and the other kinds.
 */
export function chalkLeeApplyBoxStyleToKindTransaction(state: EditorState, boxId: string, choice: ChalkLeeBoxStyleChoice) {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const boxes = boxPositions(state);
  const target = boxes.find(item => item.id === boxId);
  if (!current || !target) return null;
  const kind = kindOf(state, state.doc.nodeAt(target.position)!.attrs);
  let added = current;
  const used = new Set<string>();
  const transaction = state.tr;
  for (const box of boxes) {
    const node = transaction.doc.nodeAt(box.position)!;
    if (!kind.has(node.attrs)) { used.add(chalkLeeBoxStyleName(current, node.attrs.styleRef) ?? ""); continue; }
    const kept = restyled(current, node.attrs, choice);
    const result = withStyle(added, kept.choice);
    added = result.layout;
    used.add(result.name);
    const label = shownTitle(state.doc, node, kept.choice.style, keptTitle(current, node.attrs, kept));
    if (node.attrs.styleRef !== result.name || node.attrs.label !== label || node.attrs.ownStyle) {
      transaction.setNodeMarkup(box.position, undefined, { ...node.attrs, styleRef: result.name, label, ownStyle: null });
    }
  }
  const layout = withoutUnusedPresetCopies(added, used, transaction.doc);
  if (layout !== current) transaction.setDocAttribute("runtimeLayout", layout);
  return transaction.docChanged ? transaction : null;
}

/** 恢复成同种的样子: a block with a look of its own takes its kind's again. One undoable step. */
export function chalkLeeRestoreBoxLookTransaction(state: EditorState, boxId: string) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const box = boxPositions(state).find(item => item.id === boxId);
  const node = box && state.doc.nodeAt(box.position);
  if (!layout || !box || !node?.attrs.ownStyle) return null;
  const { word } = chalkLeeBoxKindReader(state.doc)(node.attrs);
  const styleRef = chalkLeeStyleForBoxKind(state.doc, word);
  const transaction = state.tr.setNodeMarkup(box.position, undefined, { ...node.attrs, styleRef, label: shownTitle(state.doc, node, chalkLeeBoxStyle(layout, styleRef), node.attrs.label), ownStyle: null });
  const used = new Set(boxPositions(state).map(item => item.id === boxId ? styleRef ?? "" : String(item.styleRef ?? "")));
  const next = withoutUnusedPresetCopies(layout, used, state.doc);
  if (next !== layout) transaction.setDocAttribute("runtimeLayout", next);
  return transaction.setSelection(NodeSelection.create(transaction.doc, box.position));
}

/** 所有…都改成这样: a block's own look is its whole kind's, those with a look of their own included. One undoable step. */
export function chalkLeeBoxLookForKindTransaction(state: EditorState, boxId: string) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const box = boxPositions(state).find(item => item.id === boxId);
  const node = box && state.doc.nodeAt(box.position);
  if (!layout || !box || !node?.attrs.ownStyle) return null;
  const read = chalkLeeBoxKindReader(state.doc), { key } = read(node.attrs);
  const styleRef = chalkLeeBoxStyleName(layout, node.attrs.styleRef);
  const transaction = state.tr, used = new Set<string>();
  state.doc.forEach((other, position) => {
    if (other.type.name !== "box") return;
    if (read(other.attrs).key === key) transaction.setNodeMarkup(position, undefined, { ...other.attrs, styleRef, label: shownTitle(state.doc, other, chalkLeeBoxStyle(layout, styleRef), other.attrs.label), ownStyle: null });
    else used.add(String(other.attrs.styleRef ?? ""));
  });
  used.add(styleRef ?? "");
  const next = withoutUnusedPresetCopies(layout, used, state.doc);
  if (next !== layout) transaction.setDocAttribute("runtimeLayout", next);
  return transaction.setSelection(NodeSelection.create(transaction.doc, box.position));
}

/** How the kind of a box would look in a style, shown on all its boxes while the pointer is on its thumbnail. */
export function chalkLeeBoxKindPreview(state: EditorState, boxId: string, style: ChalkLeeBoxStyle): ChalkLeeBoxStylePreview {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const target = boxPositions(state).find(item => item.id === boxId);
  if (!current || !target) return {};
  const kind = kindOf(state, state.doc.nodeAt(target.position)!.attrs);
  const preview: ChalkLeeBoxStylePreview = {};
  state.doc.forEach(node => {
    if (node.type.name !== "box" || !kind.has(node.attrs)) return;
    const label = keptTitle(current, node.attrs, restyled(current, node.attrs, { name: CHALKLEE_BOX_STYLE_PREVIEW_NAME, style }));
    preview[String(node.attrs.id)] = { name: CHALKLEE_BOX_STYLE_PREVIEW_NAME, style, ...label ? { label } : {} };
  });
  return preview;
}

/**
 * Styles shown on boxes while the pointer is on a thumbnail, by box id: one box's style, or every box's under a
 * previewed layout. `name` is the style's name in the previewed CSS; `label`, when given, is the title shown.
 * Nothing is written.
 */
export type ChalkLeeBoxStylePreview = Record<string, { name: string; style: ChalkLeeBoxStyle; label?: string }>;
export const ChalkLeeBoxStylePreviewContext = createContext<ChalkLeeBoxStylePreview | null>(null);
export const useChalkLeeBoxStylePreview = () => useContext(ChalkLeeBoxStylePreviewContext);

/**
 * A class of questions takes the chosen frame (例题 in a frame), copied into the document if it is not there yet, or
 * none; its questions draw it on the paper, their numbers on its title. Undone in one step.
 */
export function chalkLeeClassFrameTransaction(state: EditorState, category: number, choice: ChalkLeeBoxStyleChoice | null) {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!current) return null;
  const { name, layout: added } = choice ? withStyle(current, choice) : { name: null, layout: current };
  const styles = chalkLeeCategoryNumberingWith(added.styles, category, { boxStyleRef: name });
  const { styles: _styles, ...rest } = added;
  const next: ChalkLeeEditorLayout = styles ? { ...rest, styles } : rest;
  const layout = withoutUnusedPresetCopies(next, new Set(boxPositions(state).map(item => String(item.styleRef ?? ""))), state.doc);
  if (JSON.stringify(layout) === JSON.stringify(current)) return null;
  return state.tr.setDocAttribute("runtimeLayout", layout);
}
