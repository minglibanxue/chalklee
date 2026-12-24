import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { isChalkLeeNumberedCategory } from "@chalklee/format";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { chalkLeeSetBlockStyleTransaction } from "./numberedBlocks";
import {
  CHALKLEE_QUESTION_KIND_VALUE, chalkLeeCategoryNameIn, chalkLeeCategoryOfChoice, chalkLeeQuestionKindChoiceTransaction, chalkLeeSelectedTopQuestions, chalkLeeSetCategoryTransaction,
  chalkLeeSetQuestionsCategoryTransaction, forEachTopQuestion
} from "./questionCategories";
import { CHALKLEE_QUESTION_KIND_CHOSEN } from "./questionCategoryCursor";
import {
  chalkLeeJoinQuestionTransaction, chalkLeeMakeMissedQuestions, chalkLeeMakeQuestionsTransaction, chalkLeeMissedQuestions, chalkLeeQuestionMarkOffer, chalkLeeWordsAt
} from "./questionMarking";
import { chalkLeePlaceAnswersOfMade } from "./answerPlacing";
import { chalkLeeQuestionNames } from "./questionNames";
import { chalkLeeTidyKinds, chalkLeeTidyTransaction, chalkLeeWritingKinds, chalkLeeWritingWordLines, type ChalkLeeTidyKind } from "./tidyFindings";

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
export function followedBy(transaction: Transaction, next: Transaction | null) {
  if (!next) return transaction;
  for (const step of next.steps) transaction.step(step);
  return transaction.setSelection(Selection.fromJSON(transaction.doc, next.selection.toJSON()));
}

/** In a document whose questions have kinds, those of these made of 【变式17】 set to the kind it names; else null. */
export function kindsNamed(before: ProseMirrorNode, after: EditorState, ids: ReadonlySet<string>) {
  const named = usesKinds(before) ? chalkLeeTidyKinds(after.doc).filter(item => item.printed && ids.has(String(after.doc.nodeAt(item.from)?.attrs.id))) : [];
  return named.length ? chalkLeeTidyTransaction(after, named) : null;
}

type MadeQuestions = { transaction: Transaction; notice: string };

/** What was made, and that the answers a conversion left waiting for them went in with them. */
const madeNotice = (doc: ProseMirrorNode, made: readonly string[], answered: number) =>
  `已设为${made.length > 1 ? " " : ""}${madeWords(doc, made)}${answered ? "，答案也已放进去" : ""}，可撤销`;

/** These places made questions, as printed, in one undoable step; null where none of them can be. */
function placesToQuestions(state: EditorState, places: readonly { from: number; to: number }[]): MadeQuestions | null {
  const transaction = state.tr, made = chalkLeeMakeMissedQuestions(transaction, places);
  if (!made.length) return null;
  const answered = chalkLeePlaceAnswersOfMade(transaction, made);
  const after = EditorState.create({ doc: transaction.doc, selection: transaction.selection });
  followedBy(transaction, kindsNamed(state.doc, after, new Set(made))).setMeta(CHALKLEE_QUESTION_KIND_CHOSEN, true);
  return { transaction, notice: madeNotice(transaction.doc, made, answered) };
}

/** Every question printed in the document that is still words, made one: the rest, once the teacher has made one. */
export const chalkLeeMissedToQuestions = (state: EditorState): MadeQuestions | null => placesToQuestions(state, chalkLeeMissedQuestions(state.doc));

/**
 * What one press makes of words a conversion left out of any question, at the block `position` is before: the question,
 * or the run of them through number `through`, or, printed right after a question, more of that one. Null where the
 * place is in a question already, or is a table or a title.
 */
export function chalkLeePlaceToQuestion(state: EditorState, position: number, through?: number): MadeQuestions & { label: string } | null {
  const words = chalkLeeWordsAt(state, position, through);
  if (!words) return null;
  if ("join" in words) {
    const { doc } = state;
    const covering = EditorState.create({ doc, selection: TextSelection.between(doc.resolve(position - words.join.nodeSize), doc.resolve(words.to)) });
    const offer = chalkLeeQuestionMarkOffer(covering), joined = offer?.kind === "join" ? chalkLeeJoinQuestionTransaction(covering) : null;
    return offer?.kind === "join" && joined ? { ...joined, label: `并入${offer.name}` } : null;
  }
  const made = placesToQuestions(state, words.places);
  return made && { ...made, label: "设为题目" };
}

/**
 * The questions opening with a writing the teacher typed set to a kind, those still words made questions first, in one
 * undoable step. The words go where the kind's number says them, or by `remove`.
 */
export function chalkLeeSetWritingKind(state: EditorState, writing: string, category: string, remove: boolean): { transaction: Transaction; items: ChalkLeeTidyKind[] } | null {
  const { opens, places } = chalkLeeWritingWordLines(state.doc, writing);
  const transaction = state.tr, made = chalkLeeMakeMissedQuestions(transaction, places, opens);
  const after = made.length ? EditorState.create({ doc: transaction.doc, selection: transaction.selection }) : state;
  const items = chalkLeeWritingKinds(after.doc, writing, category).map(item => item.autoNumber || remove ? item : { ...item, remove: null, keepWords: true as const });
  const kinds = chalkLeeTidyTransaction(after, items);
  if (!kinds) return null;
  return { transaction: made.length ? followedBy(transaction, kinds) : kinds, items };
}

/** Makes a change to the words as one step to undo, and says what they are now. */
function dispatchMade(view: EditorView, { transaction, notice }: MadeQuestions) {
  view.dispatch(closeHistory(transaction));
  view.dispatch(closeHistory(view.state.tr));
  dispatchChalkLeeFreeAuthoringStatus(view, "words-to-questions", notice);
}

export function chalkLeeMakeMissedWords(view: EditorView): boolean {
  const made = chalkLeeMissedToQuestions(view.state);
  if (made) dispatchMade(view, made);
  return Boolean(made);
}

export function chalkLeeMakePlaceQuestion(view: EditorView, position: number, through?: number): boolean {
  const made = chalkLeePlaceToQuestion(view.state, position, through);
  if (made) dispatchMade(view, made);
  return Boolean(made);
}

/**
 * One undoable step, or null where there are no words to make a question of: the selection holds only questions, or a
 * table. 普通题 keeps each number as printed, and in a document whose questions have kinds, one printed 【变式17】 is of
 * the kind it names, as converting reads it; another kind numbers them all its own way.
 */
export function chalkLeeWordsToQuestionsTransaction(state: EditorState, choice: string): MadeQuestions | null {
  if (!chalkLeeIsQuestionChoice(choice)) return null;
  const read = chalkLeeMakeQuestionsTransaction(state);
  if (read) {
    const ids = new Set(read.made), answered = chalkLeePlaceAnswersOfMade(read.transaction, read.made);
    const after = EditorState.create({ doc: read.transaction.doc, selection: read.transaction.selection });
    let next: Transaction | null;
    if (choice === "question") {
      next = kindsNamed(state.doc, after, ids);
    } else {
      next = chalkLeeQuestionKindChoiceTransaction(after, choice, (current, category) => chalkLeeSetQuestionsCategoryTransaction(current, ids, category)?.transaction);
      if (!next) return null;
    }
    const transaction = followedBy(read.transaction, next).setMeta(CHALKLEE_QUESTION_KIND_CHOSEN, true).scrollIntoView();
    return { transaction, notice: madeNotice(transaction.doc, read.made, answered) };
  }
  if (chalkLeeSelectedTopQuestions(state).length) return null;
  const line = choice === "question" ? chalkLeeSetBlockStyleTransaction(state, choice)
    : chalkLeeQuestionKindChoiceTransaction(state, choice, (current, category) => chalkLeeSetCategoryTransaction(current, category));
  if (!line) return null;
  const made = chalkLeeSelectedTopQuestions(EditorState.create({ doc: line.doc, selection: line.selection })).map(({ node }) => String(node.attrs.id));
  const answered = chalkLeePlaceAnswersOfMade(line, made);
  return { transaction: line.setMeta(CHALKLEE_QUESTION_KIND_CHOSEN, true), notice: madeNotice(line.doc, made, answered) };
}

/** Makes the words a kind of question as one step to undo, and says what they are now; false where there are none. */
export function chalkLeeMakeWordsQuestions(view: EditorView, choice: string): boolean {
  const result = chalkLeeWordsToQuestionsTransaction(view.state, choice);
  if (!result) return false;
  dispatchMade(view, result);
  return true;
}
