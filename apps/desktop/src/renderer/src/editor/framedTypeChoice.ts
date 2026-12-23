import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import { CHALKLEE_TYPE_JOIN, CHALKLEE_TYPE_LOOK_RESTORE, CHALKLEE_TYPE_LOOK_SPREAD, CHALKLEE_TYPE_MORE, chalkLeeParagraphTypeOptions, type ChalkLeeTypesetOffer } from "./blockTypeMenu";
import { chalkLeeBoxKindChoices, chalkLeeBoxKindReader } from "./boxKinds";
import { chalkLeeUnwrapBoxTransaction } from "./extensions/boxNodes";
import type { ChalkLeeRememberedKinds } from "./kindMemory";
import { chalkLeeSetBlockStyleTransaction } from "./numberedBlocks";
import { chalkLeeQuestionKindChoiceTransaction, chalkLeeSetCategoryTransaction } from "./questionCategories";
import { CHALKLEE_QUESTION_KIND_CHOSEN } from "./questionCategoryCursor";
import { CHALKLEE_PRINTED_NUMBERS_KEPT } from "./fixedNumberRuns";
import { chalkLeeQuestionMarkOffer } from "./questionMarking";
import { chalkLeeWordsToQuestionsTransaction } from "./wordsToQuestions";

/**
 * A framed block (知识要点, 方法, 学习目标) is one of the paragraph types, so its tag lists every type as any paragraph's
 * does. Another framed kind changes it; 正文 takes the frame off; a list stays in the frame, as lists are ways of
 * writing 正文; anything else (a 标题, 副标题, a kind of question) is what everything in the frame becomes, the frame
 * going.
 */
const LISTS = new Set(["ordered", "bullet"]);

/** The frame at `at` taken off, what it held selected where it was. */
function unwrapped(state: EditorState, at: number): Transaction | null {
  const box = state.doc.nodeAt(at);
  const transaction = box ? chalkLeeUnwrapBoxTransaction(state, at) : null;
  if (!box || !transaction) return null;
  return transaction.setSelection(TextSelection.between(transaction.doc.resolve(at), transaction.doc.resolve(at + box.content.size)));
}

/** Everything a framed block holds selected, the frame kept. */
function heldSelected(state: EditorState, at: number): EditorState | null {
  const box = state.doc.nodeAt(at);
  if (box?.type.name !== "box") return null;
  return state.apply(state.tr.setSelection(TextSelection.between(state.doc.resolve(at + 1), state.doc.resolve(at + box.nodeSize - 1))));
}

/** The menu of a framed block's tag: every paragraph type, its own kind chosen. */
export function chalkLeeFramedTypeOptions(state: EditorState, at: number, { remembered, more = false, shortcut, typeset }: {
  remembered?: ChalkLeeRememberedKinds; more?: boolean; shortcut?(level: number): string; typeset?: ChalkLeeTypesetOffer | null;
} = {}): AppSelectOption[] {
  const box = state.doc.nodeAt(at);
  const probe = unwrapped(state, at);
  if (!box || !probe) return [];
  const after = state.apply(probe);
  // Its own kind is always listed, one of an older document that has no name too.
  const current = chalkLeeBoxKindReader(state.doc)(box.attrs);
  const choices = chalkLeeBoxKindChoices(state.doc, remembered?.knowledge).map(kind => kind.key === current.key ? { ...kind, common: true } : kind);
  const frames = choices.some(kind => kind.key === current.key) ? choices : [...choices, { ...current, common: true }];
  const offer = chalkLeeQuestionMarkOffer(after);
  return chalkLeeParagraphTypeOptions(after, {
    question: offer?.kind === "make" ? { kind: "make", name: null } : null, frames, questionKinds: remembered?.question, more, shortcut, typeset
  }).filter(option => ![CHALKLEE_TYPE_JOIN, CHALKLEE_TYPE_LOOK_SPREAD, CHALKLEE_TYPE_LOOK_RESTORE].includes(option.value))
    .map(option => option.value === "paragraph" ? { ...option, title: "去掉外框，内容留在原处" } : option);
}

/**
 * A paragraph type other than a framed one, 正文 or 更多 chosen for a framed block, as one undo step: a list for
 * what it holds, in the frame; anything else for what it holds, out of the frame.
 */
export function chalkLeeFramedChoiceTransaction(state: EditorState, at: number, choice: string): { transaction: Transaction; notice?: string } | null {
  if ([CHALKLEE_TYPE_MORE, "paragraph"].includes(choice)) return null;
  if (LISTS.has(choice)) {
    const held = heldSelected(state, at);
    const transaction = held ? chalkLeeSetBlockStyleTransaction(held, choice) : null;
    return transaction ? { transaction: joined(state.tr.setSelection(held!.selection), transaction) } : null;
  }
  const probe = unwrapped(state, at);
  if (!probe) return null;
  const after = state.apply(probe);
  let result: { transaction: Transaction; notice?: string } | null = chalkLeeWordsToQuestionsTransaction(after, choice);
  if (!result) {
    const transaction = chalkLeeQuestionKindChoiceTransaction(after, choice, (next, category) => chalkLeeSetCategoryTransaction(next, category)) ?? chalkLeeSetBlockStyleTransaction(after, choice);
    result = transaction ? { transaction } : null;
  }
  if (!result) return null;
  return { transaction: joined(unwrapped(state, at)!, result.transaction), notice: result.notice };
}

/** `first`, then the steps of `next` (made on the document `first` gives), as one transaction ending where `next` does. */
function joined(first: Transaction, next: Transaction): Transaction {
  for (const step of next.steps) first.step(step);
  for (const meta of [CHALKLEE_PRINTED_NUMBERS_KEPT, CHALKLEE_QUESTION_KIND_CHOSEN]) if (next.getMeta(meta)) first.setMeta(meta, true);
  return first.setSelection(Selection.fromJSON(first.doc, next.selection.toJSON()));
}
