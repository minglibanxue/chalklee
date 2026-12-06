import { compileChalkLeeBoxStyleCss, type ChalkLeeBoxStyle } from "@chalklee/format";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import { createContext, useContext } from "react";
import { chalkLeeBoxLabel, chalkLeeBoxStyle, type ChalkLeeEditorLayout } from "./layoutAppearance";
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
    if (!style.css) return [];
    try { return [compileChalkLeeBoxStyleCss(style.css, name, root, options)]; }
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
function withStyle(layout: ChalkLeeEditorLayout, choice: ChalkLeeBoxStyleChoice) {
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

function withoutUnusedPresetCopies(layout: ChalkLeeEditorLayout, used: Set<string>) {
  const unused = Object.keys(layout.boxStyles).filter(name => PRESET_COPY.test(name) && !used.has(name) && name !== layout.boxStyleRef);
  if (!unused.length) return layout;
  const boxStyles = { ...layout.boxStyles };
  for (const name of unused) delete boxStyles[name];
  return { ...layout, boxStyles };
}

/**
 * The box takes the chosen style, copied into the document if it is not there yet, in one undoable step. Its own
 * title stays, and it stays selected.
 */
export function chalkLeeApplyBoxStyleTransaction(state: EditorState, boxId: string, choice: ChalkLeeBoxStyleChoice) {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const boxes = boxPositions(state);
  const box = boxes.find(item => item.id === boxId);
  if (!current || !box) return null;
  const node = state.doc.nodeAt(box.position)!;
  const kept = restyled(current, node.attrs, choice);
  const { name, layout: added } = withStyle(current, kept.choice);
  if (box.styleRef === name && added === current) return null;
  const used = new Set(boxes.map(item => item.id === boxId ? name : String(item.styleRef ?? "")));
  const layout = withoutUnusedPresetCopies(added, used);
  const transaction = state.tr.setNodeMarkup(box.position, undefined, { ...node.attrs, styleRef: name, label: kept.label ?? null });
  if (layout !== current) transaction.setDocAttribute("runtimeLayout", layout);
  return transaction.setSelection(NodeSelection.create(transaction.doc, box.position));
}

/** 全部盒子使用: every box takes the style, and so do boxes added later. */
export function chalkLeeApplyBoxStyleToAllTransaction(state: EditorState, choice: ChalkLeeBoxStyleChoice) {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const boxes = boxPositions(state);
  if (!current || !boxes.length) return null;
  let { name, layout: added } = withStyle(current, choice);
  const used = new Set([name]);
  const transaction = state.tr;
  for (const box of boxes) {
    const node = transaction.doc.nodeAt(box.position)!;
    const kept = restyled(current, node.attrs, choice);
    let ref = name;
    if (kept.choice !== choice) ({ name: ref, layout: added } = withStyle(added, kept.choice));
    used.add(ref);
    if (node.attrs.styleRef !== ref || node.attrs.label !== kept.label) transaction.setNodeMarkup(box.position, undefined, { ...node.attrs, styleRef: ref, label: kept.label ?? null });
  }
  const layout = withoutUnusedPresetCopies({ ...added, boxStyleRef: name }, used);
  transaction.setDocAttribute("runtimeLayout", layout);
  const selected = state.selection instanceof NodeSelection && state.selection.node.type.name === "box" ? state.selection.from : null;
  return selected === null ? transaction : transaction.setSelection(NodeSelection.create(transaction.doc, selected));
}

/**
 * Styles shown on boxes while the pointer is on a thumbnail, by box id: one box's style, or every box's under a
 * previewed layout. `name` is the style's name in the previewed CSS; `label`, when given, is the title shown.
 * Nothing is written.
 */
export type ChalkLeeBoxStylePreview = Record<string, { name: string; style: ChalkLeeBoxStyle; label?: string }>;
export const ChalkLeeBoxStylePreviewContext = createContext<ChalkLeeBoxStylePreview | null>(null);
export const useChalkLeeBoxStylePreview = () => useContext(ChalkLeeBoxStylePreviewContext);
