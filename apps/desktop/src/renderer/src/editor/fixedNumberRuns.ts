import { isChalkLeeColumnStart } from "./columnStart";
import { Extension } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { BLANK, blockContentKinds, LINKED_QUESTION } from "./blockContent";
import { chalkLeeQuestionBodyEdit } from "./paragraphEdits";
import { removedPaperQuestions, setQuestionNumbers, type QuestionNumberChange } from "./questionNumberStep";
import { chalkLeeBoxNamedQuestionIds } from "./boxNumbering";
import { chalkLeeNumberStart } from "@chalklee/format";
import { chalkLeeFixedNumberRunChanges, chalkLeeNumberStartChanges, chalkLeeNumberWithStart } from "../../../shared/document/numbering";
import { recordFixedBlankLabel } from "./editing";

/**
 * Keeps a section's numbers beginning again at its first question after `transaction` changed the questions of
 * `previousDoc`: see chalkLeeNumberStartChanges. Changing only starts leaves every position in place.
 */
function applyChalkLeeNumberStarts(transaction: Transaction, before: readonly ListedQuestion[], after: readonly ListedQuestion[], moved?: ReadonlySet<string>) {
  const changes = chalkLeeNumberStartChanges(before, after, moved);
  if (changes.length) setQuestionNumbers(transaction, changes.map(({ index, start }) => ({ pos: after[index].position, number: chalkLeeNumberWithStart(after[index].number, start) })));
  return changes.length > 0;
}

/**
 * Keeps each run of fixed question numbers (an excerpt numbered 4, 5, 6, 7)
 * continuous after `transaction` changed `previousDoc`: see
 * chalkLeeFixedNumberRunChanges. The paper's questions and each group's
 * subquestions are numbered separately. A section whose numbers begin again goes on doing so. Returns whether any
 * number changed.
 */
export function applyChalkLeeFixedNumberRuns(transaction: Transaction, previousDoc: ProseMirrorNode, moved: ReadonlySet<string> = new Set(), rootDeletion = false, pasted = false) {
  const before = questionLists(previousDoc, rootDeletion);
  const changes: QuestionNumberChange[] = [];
  let continuing: Set<string> | null = null, lists = questionLists(transaction.doc, rootDeletion);
  const started = applyChalkLeeNumberStarts(transaction, before.get("doc")!, lists.get("doc")!, moved);
  if (started) lists = questionLists(transaction.doc, rootDeletion);
  for (const [container, questions] of lists) {
    const previous = before.get(container) ?? [];
    if (!moved.size && previous.length === questions.length && previous.every((question, index) => question.id === questions[index].id)) continue;
    continuing ??= rootDeletion ? new Set() : continuingQuestionIds(transaction.doc);
    for (const { index, label } of chalkLeeFixedNumberRunChanges(previous, questions, moved, continuing, pasted)) {
      const { node, position } = questions[index];
      changes.push({ pos: position, number: { ...node.attrs.number, mode: "fixed", label } });
    }
  }
  if (!changes.length) return started;
  setQuestionNumbers(transaction, changes);
  syncChalkLeeFixedQuestionBlankLabels(transaction);
  return true;
}

/** Blanks in a passage show the fixed number of the question that answers them. */
export function syncChalkLeeFixedQuestionBlankLabels(transaction: Transaction) {
  const kinds = blockContentKinds(transaction.doc);
  if (!(kinds & LINKED_QUESTION) || !(kinds & BLANK)) return;
  const blankLabels = new Map<string, string>();
  const blanks: Array<{ node: ProseMirrorNode; position: number }> = [];
  transaction.doc.descendants((node, position) => {
    if (node.type.name === "question") recordFixedBlankLabel(blankLabels, node.attrs);
    if (node.type.name === "blank") blanks.push({ node, position });
    return Boolean(blockContentKinds(node) & (BLANK | LINKED_QUESTION));
  });
  if (!blankLabels.size) return;
  blanks.forEach(({ node, position }) => {
    const label = blankLabels.get(String(node.attrs.id ?? ""));
    if (label && node.attrs.label !== label) {
      transaction.setNodeMarkup(position, undefined, { ...node.attrs, label }, node.marks);
    }
  });
}

/** The subquestions of groups that continue the paper's numbers, which take the paper's numbers. */
function continuingQuestionIds(doc: ProseMirrorNode) {
  const ids = new Set<string>();
  doc.descendants(node => {
    if (node.type.name === "questionGroup" && node.attrs.number?.mode === "continue") {
      node.forEach(part => { if (part.type.name === "subQuestionList") part.forEach(question => { ids.add(String(question.attrs.id ?? "")); }); });
    }
    return node.type.name === "box";
  });
  return ids;
}

type ListedQuestion = { id: string; number: unknown; category: unknown; adjacentToPrevious: boolean; node: ProseMirrorNode; position: number };

/** The paper's questions, boxes included (key "doc"), and each group's subquestions (key: the list's id). */
function questionLists(doc: ProseMirrorNode, rootOnly: boolean) {
  const lists = new Map<string, ListedQuestion[]>();
  const named = chalkLeeBoxNamedQuestionIds(doc);
  const collect = (container: ProseMirrorNode, key: string, contentStart: number) => {
    const questions: ListedQuestion[] = [];
    let onlyEmptyLines = true;
    const walk = (parent: ProseMirrorNode, start: number) => parent.forEach((node, offset) => {
      const position = start + offset;
      if (node.type.name === "question" || node.type.name === "questionGroup") {
        // The question a numbered box names (例1) stands between the paper's numbers without taking one.
        if (key === "doc" && named.has(String(node.attrs.id))) onlyEmptyLines = false;
        else {
          questions.push({ id: String(node.attrs.id ?? ""), number: node.attrs.number, category: node.attrs.category, adjacentToPrevious: questions.length > 0 && onlyEmptyLines, node, position });
          onlyEmptyLines = true;
        }
        if (!rootOnly) node.forEach((child, childOffset) => {
          if (child.type.name === "subQuestionList") collect(child, String(child.attrs.id ?? ""), position + 1 + childOffset + 1);
        });
      } else if (node.type.name === "box") {
        // A box's frame and title stand between its questions and those around it.
        onlyEmptyLines = false;
        walk(node, position + 1);
        onlyEmptyLines = false;
      } else if (!(node.type.name === "paragraph" && node.content.size === 0) && !isChalkLeeColumnStart(node)) {
        onlyEmptyLines = false;
      }
    });
    walk(container, contentStart);
    lists.set(key, questions);
  };
  collect(doc, "doc", 0);
  return lists;
}

/**
 * Set on a transaction that changes which blocks are questions while every number stays as printed, as 设为题目 and 不是题目
 * do: the number moves between the words and the question, so no run is renumbered.
 */
export const CHALKLEE_PRINTED_NUMBERS_KEPT = "chalkLeePrintedNumbersKept";

// A whole-paper command can finish numbering before plugins compute decorations
// and history. Only skip the append hook for that exact, unmodified revision.
const numberedDeletions = new WeakMap<Transaction, ProseMirrorNode>();

export function finishPaperQuestionDeletion(transaction: Transaction) {
  const deletion = removedPaperQuestions(transaction);
  if (deletion?.removed.childCount !== 1 || transaction.steps.length !== 1) return false;
  // Only a removed fixed number can leave a gap in an existing fixed run, and only the first question of a section
  // whose numbers begin again leaves that to the next.
  const { number } = deletion.removed.firstChild!.attrs;
  if (number?.mode !== "fixed" && chalkLeeNumberStart(number) === null ||
    !applyChalkLeeFixedNumberRuns(transaction, transaction.before, undefined, true)) {
    syncChalkLeeFixedQuestionBlankLabels(transaction);
  }
  numberedDeletions.set(transaction, transaction.doc);
  return true;
}

/** Inserting, pasting and deleting questions by any means; undo and redo restore numbers with the edit. */
export function chalkLeeFixedNumberRunsPlugin() {
  return new Plugin({
    key: new PluginKey("chalkLeeFixedNumberRuns"),
    appendTransaction: (transactions, oldState, state) => {
      if (!transactions.some(transaction => transaction.docChanged && !chalkLeeQuestionBodyEdit(transaction)) || transactions.some(isHistoryTransaction)) return null;
      const transaction = state.tr;
      if (transactions.some(tr => tr.getMeta(CHALKLEE_PRINTED_NUMBERS_KEPT))) {
        const [before, after] = [oldState.doc, state.doc].map(doc => questionLists(doc, true).get("doc")!);
        return applyChalkLeeNumberStarts(transaction, before, after) ? transaction.setStoredMarks(state.storedMarks) : null;
      }
      // Dropping whole root questions cannot move a surviving question into
      // another group or change the order of any remaining subquestion list.
      const changes = transactions.filter(tr => tr.docChanged);
      if (changes.length === 1 && numberedDeletions.get(changes[0]) === state.doc) return null;
      const rootDeletion = changes.length === 1 && Boolean(removedPaperQuestions(changes[0]));
      const pasted = transactions.some(tr => tr.getMeta("paste"));
      if (!applyChalkLeeFixedNumberRuns(transaction, oldState.doc, undefined, rootDeletion, pasted)) return null;
      if (state.storedMarks) transaction.setStoredMarks(state.storedMarks);
      return transaction;
    }
  });
}

export const ChalkLeeFixedNumberRunsExtension = Extension.create({
  name: "chalkLeeFixedNumberRuns",
  addProseMirrorPlugins: () => [chalkLeeFixedNumberRunsPlugin()]
});
