import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { chalkLeeNumberKeepingStart } from "../../../shared/document/numbering";
import { chalkLeeBoxNamedQuestionIds } from "./boxNumbering";
import { forEachTopQuestion } from "./questionCategories";
import { setQuestionNumbers, type QuestionNumberChange } from "./questionNumberStep";

export type PickedNumberMode = "auto" | "none";
export type PickedNumbers = Record<PickedNumberMode, number>;

/** Switching a whole paper between shown and hidden must not discard written labels,
 * change a passage's numbering, or give a question a second number beside its box's. */
function visitPickedNumbers(doc: ProseMirrorNode, ids: readonly string[], visit: (mode: PickedNumberMode, node: ProseMirrorNode, pos: number) => void) {
  const picked = new Set(ids), named = chalkLeeBoxNamedQuestionIds(doc);
  forEachTopQuestion(doc, (node, pos) => {
    const id = String(node.attrs.id);
    if (!picked.has(id) || named.has(id)) return;
    const mode = node.attrs.number?.mode ?? "auto";
    if (mode === "auto" || mode === "none") visit(mode, node, pos);
  });
}

export function chalkLeePickedNumbers(doc: ProseMirrorNode, ids: readonly string[]): PickedNumbers | null {
  const counts = { auto: 0, none: 0 };
  visitPickedNumbers(doc, ids, mode => { counts[mode]++; });
  return counts.auto + counts.none ? counts : null;
}

export function chalkLeeSetPickedNumbersTransaction(state: EditorState, ids: readonly string[], mode: PickedNumberMode) {
  const changes: QuestionNumberChange[] = [];
  visitPickedNumbers(state.doc, ids, (current, node, pos) => {
    if (current !== mode) changes.push({ pos, number: chalkLeeNumberKeepingStart({ mode }, node.attrs.number) });
  });
  if (!changes.length) return null;
  const transaction = closeHistory(state.tr);
  setQuestionNumbers(transaction, changes);
  return { transaction, changed: changes.length };
}
