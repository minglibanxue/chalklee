import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import { chalkLeeNumberingFrame, chalkLeeQuestionCounter, type ChalkLeeBoxFrame, type ChalkLeeBoxStyle } from "@chalklee/format";
import { chalkLeeStyleCopy } from "../../../shared/document/numbering";
import { chalkLeeBoxCssWithSolutionPreset, type ChalkLeeSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeBoxLabel, chalkLeeBoxStyle, chalkLeeBoxStyleAppearance, chalkLeeBoxStyleName, type ChalkLeeEditorLayout } from "./layoutAppearance";

const NUMBERED_TITLE = /^(.*?[^\d\s-])\s*\d{1,3}(?:\s*-\s*\d{1,3})?$/;
const isQuestion = (node: ProseMirrorNode) => node.type.name === "question" || node.type.name === "questionGroup";
const counted = (node: ProseMirrorNode, attrs: Record<string, unknown> = node.attrs) => ({ type: node.type.name, attrs });
const contentOf = (node: ProseMirrorNode) => { const content: Array<ReturnType<typeof counted>> = []; node.forEach(child => { content.push(counted(child)); }); return content; };
/** A title without the number written after it or the brackets around: 例3, 【例3】 and 变式1-2 are the titles 例 and 变式. */
export const chalkLeeBoxTitleWord = (title: string) => {
  const bare = title.trim().replace(/^【(.*)】$/, "$1").trim();
  return (NUMBERED_TITLE.exec(bare)?.[1] ?? bare).trim();
};

/** Ids of the questions a box numbered by its title holds alone (例1): they take no place among the paper's numbers. */
export function chalkLeeBoxNamedQuestionIds(doc: ProseMirrorNode): Set<string> {
  const ids = new Set<string>();
  doc.forEach(node => {
    if (node.type.name !== "box" || !chalkLeeNumberingFrame(counted(node))) return;
    const questions: ProseMirrorNode[] = [];
    node.forEach(child => { if (isQuestion(child)) questions.push(child); });
    if (questions.length === 1) ids.add(String(questions[0].attrs.id));
  });
  return ids;
}

/** Whether the box's style numbers it by its title (例1, 例2), and whether that can be offered: it holds questions or is numbered. */
export function chalkLeeBoxNumbering(state: EditorState, boxId: string): { on: boolean; questions: number } | null {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  let found: ProseMirrorNode | null = null;
  state.doc.forEach(node => { if (node.type.name === "box" && node.attrs.id === boxId) found = node; });
  const box = found as ProseMirrorNode | null;
  if (!box) return null;
  const on = Boolean(chalkLeeBoxStyle(layout, box.attrs.styleRef).frame?.numbered);
  let questions = 0;
  box.forEach(child => { if (isQuestion(child)) questions++; });
  return on || questions ? { on, questions } : null;
}

type PlacedBox = { node: ProseMirrorNode; position: number };
/** The names these changes give the copies they make of a style: box.example.numbered, box.example.solutions.2. */
const DERIVED = /(\.(un)?numbered|\.numbers|\.solutions)(\.\d+)*$/;

/**
 * The boxes a change to one box's style is for: those of its style with the same title (例题 and 例3 both being 例),
 * and where the changed style goes. The style itself changes when only these boxes use it; otherwise it is copied
 * with the change, so boxes of that style with other titles (注意) keep theirs, and so does the default style of boxes
 * added later.
 */
function styleChange(state: EditorState, boxId: string, change: (style: ChalkLeeBoxStyle, word: string) => ChalkLeeBoxStyle | null, copyName: string) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const boxes: PlacedBox[] = [];
  state.doc.forEach((node, position) => { if (node.type.name === "box") boxes.push({ node, position }); });
  const target = boxes.find(({ node }) => node.attrs.id === boxId);
  if (!target) return null;
  const ref = chalkLeeBoxStyleName(layout, target.node.attrs.styleRef);
  const style = chalkLeeBoxStyle(layout, target.node.attrs.styleRef);
  const word = chalkLeeBoxTitleWord(chalkLeeBoxLabel(layout, target.node.attrs));
  const next = change(style, word);
  if (!next) return null;
  const members = boxes.filter(({ node }) => chalkLeeBoxStyleName(layout, node.attrs.styleRef) === ref && chalkLeeBoxTitleWord(chalkLeeBoxLabel(layout, node.attrs)) === word);
  const memberSet = new Set(members.map(member => member.node));
  const own = ref !== null && ref !== layout.boxStyleRef
    && boxes.every(({ node }) => memberSet.has(node) || chalkLeeBoxStyleName(layout, node.attrs.styleRef) !== ref);
  const base = (ref ?? "box.default").replace(DERIVED, "");
  // A copy made by these changes that comes back to a style the document has (例1 again) gives way to it.
  const same = own && DERIVED.test(ref!) ? Object.keys(layout.boxStyles).find(name => name !== ref && JSON.stringify(layout.boxStyles[name]) === JSON.stringify(next)) : undefined;
  const copy = same ? { ref: same, added: false } : own ? { ref: ref!, added: true } : chalkLeeStyleCopy(layout.boxStyles, base, next, copyName);
  return { layout, boxes, target, style, next, word, members, memberSet, copy, dropped: same ? ref : null };
}

/** Writes a style change: the boxes it is for take the changed style, and the box stays selected. */
function restyled(state: EditorState, change: NonNullable<ReturnType<typeof styleChange>>, labels = new Map<ProseMirrorNode, string | null>(), transaction = state.tr) {
  const { layout, members, copy, next, target, dropped } = change;
  for (const { node, position } of members) {
    const label = labels.has(node) ? labels.get(node) : node.attrs.label;
    transaction.setNodeMarkup(position, undefined, { ...transaction.doc.nodeAt(position)!.attrs, styleRef: copy.ref, label: label ?? null });
  }
  if (copy.added) transaction.setDocAttribute("runtimeLayout", { ...layout, boxStyles: { ...layout.boxStyles, [copy.ref]: next } });
  else if (dropped) transaction.setDocAttribute("runtimeLayout", { ...layout, boxStyles: Object.fromEntries(Object.entries(layout.boxStyles).filter(([name]) => name !== dropped)) });
  return transaction.setSelection(NodeSelection.create(transaction.doc, target.position));
}

/** How a numbered box writes its number: 例1, 【例1】, 例一 or 变式1-1. */
export type ChalkLeeBoxNumberFormat = Pick<ChalkLeeBoxFrame, "numberStyle" | "numberBrackets">;

/**
 * How the selected box's style writes its number, for boxes of the style with its title (see `styleChange`); the
 * style's numbering stays on. One undoable step.
 */
export function chalkLeeBoxNumberFormatTransaction(state: EditorState, boxId: string, format: ChalkLeeBoxNumberFormat) {
  const change = styleChange(state, boxId, style => {
    if (!style.frame?.numbered) return null;
    const { numberStyle: _style, numberBrackets: _brackets, ...frame } = style.frame;
    const next: ChalkLeeBoxStyle = { ...structuredClone(style), frame: {
      ...frame,
      ...(format.numberStyle && format.numberStyle !== "arabic" ? { numberStyle: format.numberStyle } : {}),
      ...(format.numberBrackets ? { numberBrackets: true } : {})
    } };
    return JSON.stringify(next) === JSON.stringify(style) ? null : next;
  }, "numbers");
  return change ? restyled(state, change) : null;
}

/**
 * The look of answers and analyses in the selected box's style, for boxes of the style with its title (see
 * `styleChange`): a preset, or null to follow the document. One undoable step.
 */
export function chalkLeeBoxSolutionsTransaction(state: EditorState, boxId: string, preset: ChalkLeeSolutionPreset | null) {
  const change = styleChange(state, boxId, style => {
    const css = chalkLeeBoxCssWithSolutionPreset(style.css, preset);
    if (css === (style.css ?? "")) return null;
    const { css: _css, ...rest } = structuredClone(style);
    return css ? { ...rest, css } : rest;
  }, "solutions");
  return change ? restyled(state, change) : null;
}

/**
 * “单独编号” for a box: boxes of its style with the same title (例题 and 例3 both being 例) are numbered by that title
 * from 1 (例1, 例2), the single question each holds taking no place among the paper's numbers; or no longer are. The
 * style itself changes when only these boxes use it; otherwise it is copied with the change, so boxes of that style
 * with other titles (注意) keep theirs, and so does the default style of boxes added later. Turned on, titles
 * written with their number (例1, 例2) become the style's title 例; turned off, each box keeps the title it showed and
 * numbers the paper would move stay as printed, so nothing on the paper changes but the order no longer renumbers
 * them. One undoable step; the box stays selected.
 */
export function chalkLeeBoxNumberingTransaction(state: EditorState, boxId: string, numbered: boolean) {
  // Off is kept as `false`, so the titles it leaves (例1, 例2) are not taken for numbering again when the document opens.
  const change = styleChange(state, boxId, (style, word) => Boolean(style.frame?.numbered) === numbered ? null
    : { ...structuredClone(style), frame: { ...(style.frame ?? { label: "" }), label: numbered ? word : style.frame?.label ?? "", numbered } },
  numbered ? "numbered" : "unnumbered");
  if (!change) return null;
  const { boxes, members, memberSet, next, word } = change;
  const titles = new Map<ProseMirrorNode, string | null>();
  if (numbered) {
    // A title that is the style's own word, or that word with its number, now comes from the style.
    for (const { node } of members) {
      const own = typeof node.attrs.label === "string" ? node.attrs.label.trim() : null;
      if (own !== null && chalkLeeBoxTitleWord(own) === word) titles.set(node, null);
    }
  } else {
    const counter = chalkLeeQuestionCounter();
    for (const { node } of boxes) {
      const shown = counter.box(counted(node), contentOf(node));
      if (shown?.title && memberSet.has(node)) titles.set(node, shown.title);
    }
  }
  const transaction = state.tr;
  // Turned off, the questions take places among the paper's numbers again: automatic numbers they would move keep
  // the number they print, as a run the paper renumbers from then on.
  if (!numbered) {
    const freed = { ...chalkLeeBoxStyleAppearance(next).runtimeFrame };
    for (const { node, position, label } of shiftedNumbers(state.doc, memberSet, freed)) {
      transaction.setNodeMarkup(position, undefined, { ...node.attrs, number: { mode: "fixed", label } });
    }
  }
  return restyled(state, change, titles, transaction);
}

/**
 * Automatic numbers of the paper (questions in boxes and subquestions of a group that continues the paper's numbers
 * included) that would change once the boxes in `freed` no longer name their question.
 */
function shiftedNumbers(doc: ProseMirrorNode, freed: ReadonlySet<ProseMirrorNode>, frame: Record<string, unknown>) {
  const before = chalkLeeQuestionCounter(), after = chalkLeeQuestionCounter();
  const shifted: Array<{ node: ProseMirrorNode; position: number; label: string }> = [];
  const take = (node: ProseMirrorNode, position: number, was: number | null, will: number | null) => {
    if (was !== null && will !== null && was !== will && (node.attrs.number?.mode ?? "auto") === "auto") shifted.push({ node, position, label: String(was) });
  };
  const question = (node: ProseMirrorNode, position: number) => {
    take(node, position, before.next(counted(node)), after.next(counted(node)));
    if (node.type.name !== "questionGroup") return;
    const was = before.group(counted(node)), will = after.group(counted(node));
    node.forEach((part, partOffset) => {
      if (part.type.name === "subQuestionList") part.forEach((child, childOffset) => {
        const at = position + 1 + partOffset + 1 + childOffset;
        const [a, b] = [was(), will()];
        if (node.attrs.number?.mode === "continue") take(child, at, a, b);
      });
    });
  };
  doc.forEach((node, position) => {
    if (node.type.name === "box") {
      before.box(counted(node), contentOf(node));
      after.box(counted(node, freed.has(node) ? { ...node.attrs, runtimeFrame: frame } : node.attrs), contentOf(node));
      node.forEach((child, offset) => { if (isQuestion(child)) question(child, position + 1 + offset); });
    } else if (isQuestion(node)) question(node, position);
  });
  return shifted;
}
