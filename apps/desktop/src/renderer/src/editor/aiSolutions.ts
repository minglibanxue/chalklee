import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { chalkLeeSolutionLabel } from "./solutionLabel";

const SOLUTION_TYPES = ["questionAnswer", "questionAnalysis"];

/** The question and the subquestions inside it. */
function questionIds(doc: ProseMirrorNode, questionId: string) {
  const ids = new Set([questionId]);
  doc.descendants(node => {
    if (node.attrs.id !== questionId || !["question", "questionGroup"].includes(node.type.name)) return !node.isTextblock;
    node.descendants(child => { if (child.type.name === "question") ids.add(String(child.attrs.id)); return !child.isTextblock; });
    return false;
  });
  return ids;
}

/**
 * Where a question's answers and analyses written by ChalkLee AI and not yet checked are: its own, its subquestions',
 * and those shown in a group's summary.
 */
export function chalkLeeAiSolutionPositions(doc: ProseMirrorNode, questionId: string): number[] {
  const ids = questionIds(doc, questionId), positions: number[] = [];
  doc.descendants((node, position, parent) => {
    if (node.isTextblock) return false;
    if (!SOLUTION_TYPES.includes(node.type.name) || node.attrs.origin !== "ai") return true;
    const owner = parent?.type.name === "questionSolution" ? parent.attrs.questionId : parent?.attrs.id;
    if (ids.has(String(owner))) positions.push(position);
    return false;
  });
  return positions;
}

/** The teacher has checked them: the labels go back to “答案” and “解析”, in a group's summary too. */
export function chalkLeeConfirmAiSolutionsTransaction(state: EditorState, questionId: string): Transaction | null {
  const positions = chalkLeeAiSolutionPositions(state.doc, questionId);
  if (!positions.length) return null;
  const transaction = state.tr;
  for (const position of positions) {
    const node = transaction.doc.nodeAt(position)!;
    transaction.setNodeMarkup(position, undefined, { ...node.attrs, origin: null }, node.marks);
  }
  // A summary heading says AI only while every item of its kind is ChalkLee AI's.
  transaction.doc.descendants((node, position) => {
    if (node.type.name !== "questionGroup") return !node.isTextblock;
    const summaries: Array<{ node: ProseMirrorNode; position: number }> = [];
    node.forEach((child, offset) => { if (child.type.name === "questionSolution") summaries.push({ node: child, position: position + 1 + offset }); });
    for (const type of SOLUTION_TYPES) {
      const items = summaries.filter(item => (item.node.attrs.regionType || item.node.firstChild?.type.name) === type);
      const first = items[0];
      const base = String(first?.node.attrs.heading ?? "").replace(/（AI）$/, "");
      if (!first || !base) continue;
      const heading = chalkLeeSolutionLabel(base, items.every(item => item.node.firstChild?.attrs.origin === "ai") ? "ai" : null);
      if (heading !== first.node.attrs.heading) transaction.setNodeMarkup(first.position, undefined, { ...first.node.attrs, heading }, first.node.marks);
    }
    return false;
  });
  return transaction;
}
