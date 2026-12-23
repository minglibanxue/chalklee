import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, Selection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { isChalkLeeNumberedCategory } from "@chalklee/format";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { chalkLeeSetBlockStyleTransaction } from "./numberedBlocks";
import {
  CHALKLEE_QUESTION_KIND_VALUE, chalkLeeCategoryNameIn, chalkLeeCategoryOfChoice, chalkLeeQuestionKindChoiceTransaction, chalkLeeSelectedTopQuestions, chalkLeeSetCategoryTransaction,
  chalkLeeSetQuestionsCategoryTransaction, forEachTopQuestion
} from "./questionCategories";
import { CHALKLEE_QUESTION_KIND_CHOSEN } from "./questionCategoryCursor";
import { chalkLeeMakeQuestionsTransaction } from "./questionMarking";
import { chalkLeeQuestionNames } from "./questionNames";
import { chalkLeeTidyKinds, chalkLeeTidyTransaction } from "./tidyFindings";

/**
 * Words made questions of a kind, by the tag's menu and by Alt and a digit alike: the words selected, read the way a
 * pasted paper is, or with only the caret there, the question it is in. A line no number is printed on becomes a
 * question by itself.
 */

/** Whether a choice of the menu is a kind of question: 普通题, one of the document's, or one by its name. */
export const chalkLeeIsQuestionChoice = (choice: string) =>
  choice === "question" || chalkLeeCategoryOfChoice(choice) !== null || choice.startsWith(CHALKLEE_QUESTION_KIND_VALUE);

/** The questions with these ids, by what they are called: 变式2, or 3 道变式 where there are more. */
function madeWords(doc: ProseMirrorNode, ids: readonly string[]) {
  if (ids.length === 1) {
    const name = chalkLeeQuestionNames(doc).get(ids[0]);
    return !name || name === "题目" ? "一道题" : name;
  }
  const wanted = new Set(ids), kinds = new Set<string>();
  forEachTopQuestion(doc, node => {
    if (wanted.has(String(node.attrs.id))) kinds.add(isChalkLeeNumberedCategory(node.attrs.category) ? chalkLeeCategoryNameIn(doc, node.attrs.category) : "题");
  });
  return `${ids.length} 道${kinds.size === 1 ? [...kinds][0] : "题"}`;
}

/** Whether any question of the document is of a kind numbered apart, as 例题 and 变式 are. */
function usesKinds(doc: ProseMirrorNode) {
  let used = false;
  forEachTopQuestion(doc, node => { used ||= isChalkLeeNumberedCategory(node.attrs.category); });
  return used;
}

/** `transaction`, then the steps of `next`, made on the document it gives. */
function followedBy(transaction: Transaction, next: Transaction | null) {
  if (!next) return transaction;
  for (const step of next.steps) transaction.step(step);
  return transaction.setSelection(Selection.fromJSON(transaction.doc, next.selection.toJSON()));
}

/**
 * One undoable step, or null where there are no words to make a question of: the selection holds only questions, or a
 * table. 普通题 keeps each number as printed, and in a document whose questions have kinds, one printed 【变式17】 is of
 * the kind it names, as converting reads it; another kind numbers them all its own way.
 */
export function chalkLeeWordsToQuestionsTransaction(state: EditorState, choice: string): { transaction: Transaction; notice: string } | null {
  if (!chalkLeeIsQuestionChoice(choice)) return null;
  const read = chalkLeeMakeQuestionsTransaction(state);
  if (read) {
    const ids = new Set(read.made);
    const after = EditorState.create({ doc: read.transaction.doc, selection: read.transaction.selection });
    let next: Transaction | null;
    if (choice === "question") {
      const named = usesKinds(state.doc) ? chalkLeeTidyKinds(after.doc).filter(item => item.printed && ids.has(String(after.doc.nodeAt(item.from)?.attrs.id))) : [];
      next = named.length ? chalkLeeTidyTransaction(after, named) : null;
    } else {
      next = chalkLeeQuestionKindChoiceTransaction(after, choice, (current, category) => chalkLeeSetQuestionsCategoryTransaction(current, ids, category)?.transaction);
      if (!next) return null;
    }
    const transaction = followedBy(read.transaction, next).setMeta(CHALKLEE_QUESTION_KIND_CHOSEN, true).scrollIntoView();
    return { transaction, notice: `已设为${read.made.length > 1 ? " " : ""}${madeWords(transaction.doc, read.made)}；可撤销` };
  }
  if (chalkLeeSelectedTopQuestions(state).length) return null;
  const line = choice === "question" ? chalkLeeSetBlockStyleTransaction(state, choice)
    : chalkLeeQuestionKindChoiceTransaction(state, choice, (current, category) => chalkLeeSetCategoryTransaction(current, category));
  if (!line) return null;
  const made = chalkLeeSelectedTopQuestions(EditorState.create({ doc: line.doc, selection: line.selection })).map(({ node }) => String(node.attrs.id));
  return { transaction: line.setMeta(CHALKLEE_QUESTION_KIND_CHOSEN, true), notice: `已设为${madeWords(line.doc, made)}；可撤销` };
}

/** Makes the words a kind of question as one step to undo, and says what they are now; false where there are none. */
export function chalkLeeMakeWordsQuestions(view: EditorView, choice: string): boolean {
  const result = chalkLeeWordsToQuestionsTransaction(view.state, choice);
  if (!result) return false;
  view.dispatch(closeHistory(result.transaction));
  view.dispatch(closeHistory(view.state.tr));
  dispatchChalkLeeFreeAuthoringStatus(view, "words-to-questions", result.notice);
  return true;
}
