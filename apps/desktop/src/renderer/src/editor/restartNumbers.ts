import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { chalkLeeGroupContinuesNumbers, chalkLeeNumberStart, chalkLeeQuestionCounter, chalkLeeQuestionLabelValue, isChalkLeeNumberedCategory, type ChalkLeeStyleTable } from "@chalklee/format";
import { chalkLeeNumberWithStart } from "../../../shared/document/numbering";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { syncChalkLeeFixedQuestionBlankLabels } from "./fixedNumberRuns";
import { setQuestionNumbers, type QuestionNumberChange } from "./questionNumberStep";

type QuestionNumber = { mode?: string; label?: unknown } | null | undefined;
const numberOf = (node: ProseMirrorNode) => node.attrs.number as QuestionNumber;

/** A question of the paper with what it counts among: the paper's questions, or those of its 题类 (例1). */
interface CountedQuestion {
  node: ProseMirrorNode;
  position: number;
  sequence: number;
  /** Its place in that sequence; for a group that leaves its numbers to its subquestions, the first one's. */
  place: number;
  /** The questions that print a number of the sequence: itself, or such a group's subquestions. */
  numbered: Array<{ node: ProseMirrorNode; position: number }>;
}

/** The paper's questions in order, but for those with no place of their own: one its box names, or 变式1-1. */
function countedQuestions(doc: ProseMirrorNode): CountedQuestion[] {
  const styles = (doc.attrs.runtimeLayout as { styles?: ChalkLeeStyleTable } | null)?.styles;
  const counter = chalkLeeQuestionCounter({ styles }), found: CountedQuestion[] = [];
  const visit = (parent: ProseMirrorNode, start: number) => parent.forEach((node, offset) => {
    const position = start + offset, counted = { type: node.type.name, attrs: node.attrs };
    if (node.type.name === "box") {
      counter.box(counted, node.content.content.map(child => ({ type: child.type.name, attrs: child.attrs })));
      visit(node, position + 1);
      return;
    }
    if (node.type.name !== "question" && node.type.name !== "questionGroup") return;
    const place = counter.next(counted), category = counter.category(counted), framed = counter.frame(counted);
    const sequence = isChalkLeeNumberedCategory(node.attrs.category) ? node.attrs.category : 1;
    if (sequence === 1 && chalkLeeGroupContinuesNumbers(counted)) {
      const next = counter.group(counted), subquestions: CountedQuestion["numbered"] = [];
      let first: number | null = null;
      node.forEach((part, partOffset) => {
        if (part.type.name === "subQuestionList") part.forEach((child, childOffset) => {
          if (child.type.name !== "question") return;
          first ??= next();
          if (subquestions.length) next();
          subquestions.push({ node: child, position: position + 1 + partOffset + 1 + childOffset });
        });
      });
      if (first !== null) found.push({ node, position, sequence, place: first, numbered: subquestions });
      return;
    }
    const own = sequence === 1 ? place : styles?.categories?.[String(sequence)]?.numberStyle === "sub" ? null : category?.count ?? null;
    if (own !== null && !framed) found.push({ node, position, sequence, place: own, numbered: [{ node, position }] });
  });
  visit(doc, 0);
  return found;
}

/**
 * What a question's numbers can do here: begin again from 1 (`restart`), or, where they already do, count on from the
 * questions before it (`continue`). Null for the first of its sequence, one shown without a number, and one that takes
 * no place of its own.
 */
export function chalkLeeNumberRestartOffer(doc: ProseMirrorNode, position: number): "restart" | "continue" | null {
  const node = doc.nodeAt(position);
  if (!node) return null;
  if (chalkLeeNumberStart(numberOf(node)) !== null) return "continue";
  const question = numberOf(node)?.mode === "none" ? null : countedQuestions(doc).find(item => item.position === position);
  return question && question.place > 1 ? "restart" : null;
}

/**
 * 从 1 重新编号: the question is 1, and those after it of its sequence count on, until the next that begins again. Numbers
 * written by hand that ran on from its own (5, 6, 7 of an excerpt) are counted from then on, so the section reads 1, 2, 3;
 * one that breaks off from them stays as written.
 */
export function chalkLeeRestartNumbersTransaction(state: EditorState, position: number): Transaction | null {
  if (chalkLeeNumberRestartOffer(state.doc, position) !== "restart") return null;
  const questions = countedQuestions(state.doc), index = questions.findIndex(item => item.position === position);
  const first = questions[index], changes: QuestionNumberChange[] = [];
  const written = (node: ProseMirrorNode) => numberOf(node)?.mode === "fixed" ? chalkLeeQuestionLabelValue(String(numberOf(node)!.label ?? "")) : null;
  const counted = (node: ProseMirrorNode) => chalkLeeNumberWithStart({ mode: "auto" }, chalkLeeNumberStart(numberOf(node)));
  let expected = written(first.numbered[0].node) ?? first.place, running = true;
  for (const question of questions.slice(index)) {
    if (question.sequence !== first.sequence) continue;
    if (question !== first && chalkLeeNumberStart(numberOf(question.node)) !== null) break;
    const group = question.numbered[0].node !== question.node;
    if (question === first) changes.push({ pos: position, number: chalkLeeNumberWithStart(group ? numberOf(question.node) : { mode: "auto" }, 1) });
    for (const { node, position: at } of question.numbered) {
      const fixed = numberOf(node)?.mode === "fixed";
      running &&= !fixed || at === position || node === first.numbered[0].node || written(node) === expected;
      if (running && fixed && at !== position) changes.push({ pos: at, number: counted(node) });
      expected += 1;
    }
    if (!running) break;
  }
  const transaction = closeHistory(state.tr);
  setQuestionNumbers(transaction, changes);
  syncChalkLeeFixedQuestionBlankLabels(transaction);
  return transaction;
}

/** 接着前面编号: takes that back, the question counting on from those before it. */
export function chalkLeeContinueNumbersTransaction(state: EditorState, position: number): Transaction | null {
  const node = state.doc.nodeAt(position);
  if (!node || chalkLeeNumberStart(numberOf(node)) === null) return null;
  return closeHistory(state.tr).setNodeAttribute(position, "number", chalkLeeNumberWithStart(numberOf(node), null));
}

/** Begins the numbers again at the question, or takes that back, as one step to undo, and says so. */
export function setChalkLeeNumberRestart(view: EditorView, position: number, restart: boolean): boolean {
  const transaction = (restart ? chalkLeeRestartNumbersTransaction : chalkLeeContinueNumbersTransaction)(view.state, position);
  if (!transaction) return false;
  view.dispatch(transaction);
  view.dispatch(closeHistory(view.state.tr));
  dispatchChalkLeeFreeAuthoringStatus(view, restart ? "numbers-restarted" : "numbers-continued");
  return true;
}
