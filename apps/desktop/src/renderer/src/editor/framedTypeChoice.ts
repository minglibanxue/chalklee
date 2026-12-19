import { NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import {
  CHALKLEE_TYPE_JOIN, CHALKLEE_TYPE_KNOWLEDGE, CHALKLEE_TYPE_LOOK_RESTORE, CHALKLEE_TYPE_LOOK_SPREAD, CHALKLEE_TYPE_MORE, chalkLeeParagraphTypeOptions, type ChalkLeeTypesetOffer
} from "./blockTypeMenu";
import { chalkLeeBoxKindChoices, chalkLeeBoxKindReader } from "./boxKinds";
import { chalkLeeUnwrapBoxTransaction } from "./extensions/boxNodes";
import { chalkLeeKnowledgeSelection } from "./knowledgePieces";
import { chalkLeeSetBlockStyleTransaction } from "./numberedBlocks";
import { CHALKLEE_CATEGORY_VALUE, chalkLeeCategoryOfChoice, chalkLeeSetCategoryTransaction } from "./questionCategories";
import { chalkLeeMarkQuestionsTransaction, chalkLeeQuestionMarkOffer } from "./questionMarking";

/**
 * A 栏目 (知识, 注意, 方法) is one of the paragraph types, so its tag lists every type as any paragraph's does. Another
 * 栏目 changes it, 知识 making it knowledge too; 正文 takes the 栏目 off; a list stays in the frame, as lists are ways of writing 正文;
 * anything else (a 标题, 副标题, a class of question) is what everything in the frame becomes, the frame going.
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

/** Whether the framed block at `at` may be made 知识 as a whole. */
export function chalkLeeFramedKnowledgeOffer(state: EditorState, at: number): boolean {
  return Boolean(chalkLeeKnowledgeSelection(state.apply(state.tr.setSelection(NodeSelection.create(state.doc, at)))));
}

/** The menu of a framed block's tag: every paragraph type, its own framed type chosen. */
export function chalkLeeFramedTypeOptions(state: EditorState, at: number, { knowledge = false, inKnowledge = false, more = false, shortcut, typeset }: {
  knowledge?: boolean; inKnowledge?: boolean; more?: boolean; shortcut?(level: number): string; typeset?: ChalkLeeTypesetOffer | null;
} = {}): AppSelectOption[] {
  const box = state.doc.nodeAt(at);
  const probe = unwrapped(state, at);
  if (!box || !probe) return [];
  const after = state.apply(probe);
  const current = chalkLeeBoxKindReader(state.doc)(box.attrs).key;
  const frames = chalkLeeBoxKindChoices(state.doc).map(kind => kind.key === current ? { ...kind, common: true } : kind);
  const offer = chalkLeeQuestionMarkOffer(after);
  return chalkLeeParagraphTypeOptions(after, {
    question: offer?.kind === "make" ? { kind: "make", name: null } : null, knowledge, inKnowledge, frames, frameKept: current, more, shortcut, typeset
  }).filter(option => ![CHALKLEE_TYPE_JOIN, CHALKLEE_TYPE_LOOK_SPREAD, CHALKLEE_TYPE_LOOK_RESTORE].includes(option.value))
    .map(option => option.value === "paragraph" ? { ...option, label: "正文", title: "去掉栏目，内容留在原处" } : option);
}

/**
 * A paragraph type other than a framed one, 正文, 知识 or 更多 chosen for a framed block, as one undo step: a list for
 * what it holds, in the frame; anything else for what it holds, out of the frame.
 */
export function chalkLeeFramedChoiceTransaction(state: EditorState, at: number, choice: string): { transaction: Transaction; notice?: string } | null {
  if ([CHALKLEE_TYPE_KNOWLEDGE, CHALKLEE_TYPE_MORE, "paragraph"].includes(choice)) return null;
  if (LISTS.has(choice)) {
    const held = heldSelected(state, at);
    const transaction = held ? chalkLeeSetBlockStyleTransaction(held, choice) : null;
    return transaction ? { transaction: joined(state.tr.setSelection(held!.selection), transaction) } : null;
  }
  const probe = unwrapped(state, at);
  if (!probe) return null;
  const after = state.apply(probe);
  let result: { transaction: Transaction; notice?: string } | null = null;
  if (choice === "question" && chalkLeeQuestionMarkOffer(after)?.kind === "make") result = chalkLeeMarkQuestionsTransaction(after);
  else if (choice.startsWith(CHALKLEE_CATEGORY_VALUE)) {
    const transaction = chalkLeeSetCategoryTransaction(after, chalkLeeCategoryOfChoice(choice));
    result = transaction ? { transaction } : null;
  } else {
    const transaction = chalkLeeSetBlockStyleTransaction(after, choice);
    result = transaction ? { transaction } : null;
  }
  if (!result) return null;
  return { transaction: joined(unwrapped(state, at)!, result.transaction), notice: result.notice };
}

/** `first`, then the steps of `next` (made on the document `first` gives), as one transaction ending where `next` does. */
function joined(first: Transaction, next: Transaction): Transaction {
  for (const step of next.steps) first.step(step);
  return first.setSelection(Selection.fromJSON(first.doc, next.selection.toJSON()));
}
