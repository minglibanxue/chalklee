import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { findChalkLeeQuestionContext } from "./editorContext";

/** Asks the paper to show its answer areas again, so one just added is seen as it is written in. */
export const CHALKLEE_ANSWER_SPACE_SHOW_EVENT = "chalklee-answer-space-show";

/** Rows a new answer area starts with: one, and Enter adds one more where more room is needed. */
const NEW_ANSWER_SPACE_ROWS = 1;

/**
 * A new answer area looks like the nearest one on the paper, the last before `position` or else the first after it:
 * ruled or blank, at its spacing, so it matches the questions around it. A paper without any follows the document's
 * default answer space style (blank by default, or ruled lines when set on the document).
 */
export function chalkLeeNewAnswerSpace(doc: ProseMirrorNode, position: number): JSONContent {
  let before: ProseMirrorNode | null = null;
  let after: ProseMirrorNode | null = null;
  doc.descendants((node, from) => {
    if (after) return false;
    if (node.type.name !== "answerLines") return true;
    if (from < position) before = node;
    else after = node;
    return false;
  });
  const like = (before ?? after) as ProseMirrorNode | null;
  const docLines = (doc.attrs.runtimeLayout as { answerSpaceStyle?: string } | null)?.answerSpaceStyle === "lines";
  const blank = like ? like.attrs.style === "blank" : !docLines;
  return {
    type: "answerLines",
    attrs: {
      id: `node_${crypto.randomUUID()}`,
      ...(blank ? { style: "blank" } : {}),
      ...(like?.attrs.spacingPt != null ? { spacingPt: like.attrs.spacingPt } : {})
    },
    content: Array.from({ length: NEW_ANSWER_SPACE_ROWS }, () => ({ type: "answerLine" }))
  };
}

/**
 * Whether a question takes a new answer area from its margin: one written out, without options to choose from, whose
 * stem has no lines or room yet. A group's room is its subquestions'.
 */
export function chalkLeeQuestionOffersAnswerSpace(question: ProseMirrorNode): boolean {
  if (question.type.name !== "question") return false;
  let stem: ProseMirrorNode | null = null;
  let options = false;
  question.forEach(child => {
    if (child.type.name === "questionStem") stem = child;
    if (child.type.name === "optionGroup" && child.childCount) options = true;
  });
  if (!stem || options) return false;
  let room = false;
  (stem as ProseMirrorNode).descendants(node => {
    if (node.type.name === "answerLines") room = true;
    return !room;
  });
  return !room;
}

/** A new answer area at the end of the question's stem, with the caret on its first row; null when it takes none. */
export function chalkLeeAddAnswerSpaceTransaction(state: EditorState, id: string): Transaction | null {
  const context = findChalkLeeQuestionContext(state.doc, id);
  if (!context || !chalkLeeQuestionOffersAnswerSpace(context.node)) return null;
  let position = -1;
  context.node.forEach((child, offset) => {
    if (child.type.name === "questionStem") position = context.position + 1 + offset + child.nodeSize - 1;
  });
  if (position < 0) return null;
  const transaction = state.tr.insert(position, state.schema.nodeFromJSON(chalkLeeNewAnswerSpace(state.doc, position)));
  if (context.node.attrs.answerSpace === "none") transaction.setNodeAttribute(context.position, "answerSpace", null);
  return transaction.setSelection(TextSelection.create(transaction.doc, position + 2)).scrollIntoView();
}
