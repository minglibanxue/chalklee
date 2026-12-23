import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { chalkLeeNumberKeepingStart } from "../../../shared/document/numbering";
import { chalkLeeBoxNamedQuestionIds } from "./boxNumbering";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { chalkLeeSelectedTopQuestions, type ChalkLeeTopQuestion } from "./questionCategories";

type QuestionNumber = { mode?: string; label?: unknown } | null | undefined;
const numberOf = (node: ProseMirrorNode) => node.attrs.number as QuestionNumber;
const isFixed = (node: ProseMirrorNode) => numberOf(node)?.mode === "fixed";
/** A number with nothing around it, 21 or 21., as the questions of a paper print theirs; (1) and ① are a question's parts. */
const plainNumber = (node: ProseMirrorNode) => isFixed(node) ? Number(/^\s*(\d{1,3})\s*[.．、]?\s*$/.exec(String(numberOf(node)!.label ?? ""))?.[1] ?? NaN) : NaN;

function subquestionsOf({ node, position }: ChalkLeeTopQuestion): ChalkLeeTopQuestion[] {
  const found: ChalkLeeTopQuestion[] = [];
  if (node.type.name === "questionGroup") node.forEach((part, partOffset) => {
    if (part.type.name === "subQuestionList") part.forEach((child, offset) => {
      if (child.type.name === "question") found.push({ node: child, position: position + 1 + partOffset + 1 + offset });
    });
  });
  return found;
}

/** Whether a group's subquestions print the paper's own numbers (21, 22 under a passage) rather than (1), (2) of their own. */
function runsOnFromPaper(group: ProseMirrorNode, subquestions: readonly ChalkLeeTopQuestion[]) {
  const numbers = subquestions.map(({ node }) => plainNumber(node));
  return numbers.length > 0 && numbers.every((value, index) => value === numbers[0] + index) && (numbers[0] > 1 || numberOf(group)?.mode === "none");
}

/** Whether the question, or one of its subquestions, has a number written by hand to give up. */
export const chalkLeeHasManualNumber = (node: ProseMirrorNode) => isFixed(node) || subquestionsOf({ node, position: 0 }).some(child => isFixed(child.node));

/**
 * Takes back the numbers written by hand on these questions, the ones the caret is in or the selection covers when none
 * are given, their subquestions with them: their place, or their kind (例1), numbers them from then on. Subquestions
 * that printed the paper's numbers go on doing so. A question its box names has no number of its own. Null when there
 * is none to take back.
 */
export function chalkLeeClearManualNumbersTransaction(state: EditorState, questions = chalkLeeSelectedTopQuestions(state)): { transaction: Transaction; count: number } | null {
  const named = chalkLeeBoxNamedQuestionIds(state.doc), transaction = closeHistory(state.tr);
  let count = 0;
  const set = ({ position, node }: ChalkLeeTopQuestion, number: { mode: string }) => transaction.setNodeMarkup(position, undefined, { ...node.attrs, number: chalkLeeNumberKeepingStart(number, node.attrs.number) }, node.marks);
  for (const question of questions) {
    if (named.has(String(question.node.attrs.id)) || !chalkLeeHasManualNumber(question.node)) continue;
    const subquestions = subquestionsOf(question);
    if (runsOnFromPaper(question.node, subquestions)) set(question, { mode: "continue" });
    else if (isFixed(question.node)) set(question, { mode: "auto" });
    for (const child of subquestions) if (isFixed(child.node)) set(child, { mode: "auto" });
    count += 1;
  }
  return count ? { transaction, count } : null;
}

/** Takes the numbers back as one step to undo and says so, as a number may print the same as before. */
export function clearChalkLeeManualNumbers(view: EditorView, questions = chalkLeeSelectedTopQuestions(view.state)): boolean {
  if (!questions.length) return false;
  const result = chalkLeeClearManualNumbersTransaction(view.state, questions);
  if (result) {
    view.dispatch(result.transaction);
    view.dispatch(closeHistory(view.state.tr));
  }
  dispatchChalkLeeFreeAuthoringStatus(view, result ? "manual-numbers-cleared" : "manual-numbers-none", String(result?.count ?? questions.length));
  return true;
}
