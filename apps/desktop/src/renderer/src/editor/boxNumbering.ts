import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import { chalkLeeFrameTitleHasNumber, chalkLeeNumberingFrame, chalkLeeQuestionCounter, type ChalkLeeBoxStyle } from "@chalklee/format";
import { chalkLeeStyleCopy } from "../../../shared/document/numbering";
import { chalkLeeBoxLabel, chalkLeeBoxStyle, chalkLeeBoxStyleAppearance, chalkLeeBoxStyleName, type ChalkLeeEditorLayout } from "./layoutAppearance";

const NUMBERED_TITLE = /^(.*?\D)\s*\d{1,3}$/;
const isQuestion = (node: ProseMirrorNode) => node.type.name === "question" || node.type.name === "questionGroup";
const counted = (node: ProseMirrorNode, attrs: Record<string, unknown> = node.attrs) => ({ type: node.type.name, attrs });
const contentOf = (node: ProseMirrorNode) => { const content: Array<ReturnType<typeof counted>> = []; node.forEach(child => { content.push(counted(child)); }); return content; };
/** A title without the number written after it: 例3 is the title 例. */
const titleWord = (title: string) => (NUMBERED_TITLE.exec(title.trim())?.[1] ?? title).trim();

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
export function chalkLeeBoxNumbering(state: EditorState, boxId: string): { on: boolean } | null {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  let found: ProseMirrorNode | null = null;
  state.doc.forEach(node => { if (node.type.name === "box" && node.attrs.id === boxId) found = node; });
  const box = found as ProseMirrorNode | null;
  if (!box) return null;
  const on = Boolean(chalkLeeBoxStyle(layout, box.attrs.styleRef).frame?.numbered);
  let questions = 0;
  box.forEach(child => { if (isQuestion(child)) questions++; });
  return on || questions ? { on } : null;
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
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const boxes: Array<{ node: ProseMirrorNode; position: number }> = [];
  state.doc.forEach((node, position) => { if (node.type.name === "box") boxes.push({ node, position }); });
  const target = boxes.find(({ node }) => node.attrs.id === boxId);
  if (!target) return null;
  const ref = chalkLeeBoxStyleName(layout, target.node.attrs.styleRef);
  const style = chalkLeeBoxStyle(layout, target.node.attrs.styleRef);
  if (Boolean(style.frame?.numbered) === numbered) return null;
  const word = titleWord(chalkLeeBoxLabel(layout, target.node.attrs));
  const members = boxes.filter(({ node }) => chalkLeeBoxStyleName(layout, node.attrs.styleRef) === ref && titleWord(chalkLeeBoxLabel(layout, node.attrs)) === word);
  const memberSet = new Set(members.map(member => member.node));
  // Off is kept as `false`, so the titles it leaves (例1, 例2) are not taken for numbering again when the document opens.
  const next: ChalkLeeBoxStyle = { ...structuredClone(style), frame: { ...(style.frame ?? { label: "" }), label: numbered ? word : style.frame?.label ?? "", numbered } };
  const own = ref !== null && ref !== layout.boxStyleRef
    && boxes.every(({ node }) => memberSet.has(node) || chalkLeeBoxStyleName(layout, node.attrs.styleRef) !== ref);
  const base = (ref ?? "box.default").replace(/\.(un)?numbered(\.\d+)?$/, "");
  const copy = own ? { ref: ref!, added: true } : chalkLeeStyleCopy(layout.boxStyles, base, next, numbered ? "numbered" : "unnumbered");
  const titles = new Map<ProseMirrorNode, string | null>();
  if (numbered) {
    // A title that is the style's own word, or that word with its number, now comes from the style.
    for (const { node } of members) {
      const own = typeof node.attrs.label === "string" ? node.attrs.label.trim() : null;
      if (own !== null && (own === word || chalkLeeFrameTitleHasNumber(own) && titleWord(own) === word)) titles.set(node, null);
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
  for (const { node, position } of members) {
    const label = titles.has(node) ? titles.get(node) : node.attrs.label;
    transaction.setNodeMarkup(position, undefined, { ...transaction.doc.nodeAt(position)!.attrs, styleRef: copy.ref, label: label ?? null });
  }
  if (copy.added) transaction.setDocAttribute("runtimeLayout", { ...layout, boxStyles: { ...layout.boxStyles, [copy.ref]: next } });
  return transaction.setSelection(NodeSelection.create(transaction.doc, target.position));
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
