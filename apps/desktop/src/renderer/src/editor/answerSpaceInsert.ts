import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { findChalkLeeQuestionContext } from "./editorContext";
import { chalkLeeAutoAnswerSpaceStyle } from "./transientAnswerSpace";

/** Asks the paper to show its answer areas again, so one just added is seen as it is written in. */
export const CHALKLEE_ANSWER_SPACE_SHOW_EVENT = "chalklee-answer-space-show";

/** Rows a new answer area starts with: Enter adds one and Backspace takes one back. */
const NEW_ANSWER_SPACE_ROWS = 4;

/**
 * A new answer area looks like the nearest one on the paper, the last before `position` or else the first after it:
 * ruled or blank, at its spacing, so it matches the questions around it. A paper without any looks like the room the
 * paper gives (see `chalkLeeAutoAnswerSpaceStyle`).
 */
export function chalkLeeNewAnswerSpace(state: EditorState, position: number): JSONContent {
  const { doc } = state;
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
  const blank = like ? like.attrs.style === "blank" : chalkLeeAutoAnswerSpaceStyle(state) === "blank";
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
 * Where a question's new answer area goes, as a position in the question (`offset` counted from its start): after its
 * options, where students work a choice out, or else at the end of its stem. Null when it takes none: a group's room is
 * its subquestions', and a question with lines or room already has its own.
 */
function chalkLeeAnswerSpacePlace(question: ProseMirrorNode): { offset: number } | null {
  if (question.type.name !== "question") return null;
  let stemEnd = -1, optionsEnd = -1, room = false;
  question.forEach((child, offset) => {
    if (child.type.name === "questionStem") {
      stemEnd = offset + child.nodeSize - 1;
      child.descendants(node => {
        if (node.type.name === "answerLines") room = true;
        return !room;
      });
    }
    if (child.type.name === "optionGroup" && child.childCount) optionsEnd = offset + child.nodeSize;
    if (child.type.name === "answerLines") room = true;
  });
  if (stemEnd < 0 || room) return null;
  return { offset: optionsEnd >= 0 ? optionsEnd : stemEnd };
}

/** Whether a question takes a new answer area from its margin. */
export function chalkLeeQuestionOffersAnswerSpace(question: ProseMirrorNode): boolean {
  return chalkLeeAnswerSpacePlace(question) !== null;
}

/** A new answer area for a question (see `chalkLeeAnswerSpacePlace`), with the caret on its first row; null when it takes none. */
export function chalkLeeAddAnswerSpaceTransaction(state: EditorState, id: string): Transaction | null {
  const context = findChalkLeeQuestionContext(state.doc, id);
  const place = context && chalkLeeAnswerSpacePlace(context.node);
  if (!context || !place) return null;
  const position = context.position + 1 + place.offset;
  const transaction = state.tr.insert(position, state.schema.nodeFromJSON(chalkLeeNewAnswerSpace(state, position)));
  if (context.node.attrs.answerSpace === "none") transaction.setNodeAttribute(context.position, "answerSpace", null);
  return transaction.setSelection(TextSelection.create(transaction.doc, position + 2)).scrollIntoView();
}
