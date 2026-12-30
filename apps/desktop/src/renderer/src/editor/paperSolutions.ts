import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { chalkLeeQuestionStats, type ChalkLeeQuestionStats } from "../../../shared/document/questionStats";
import { AI_SOLUTION, ANSWER_SPACE, blockContentKinds, QUESTION } from "./blockContent";
import { isChalkLeeTransientRoom } from "./transientAnswerSpace";

const statsByBlock = new WeakMap<ProseMirrorNode, ChalkLeeQuestionStats>();

/** A group owns its summaries. Reuse the complete group or box when it
 * survives an edit, but always concatenate its IDs in current paper order. */
export function editorQuestionStats(doc: ProseMirrorNode): ChalkLeeQuestionStats {
  if (doc.childCount < 128) return chalkLeeQuestionStats(doc);
  const total = chalkLeeQuestionStats(null);
  doc.forEach(block => {
    if (!(blockContentKinds(block) & QUESTION)) return;
    let stats = statsByBlock.get(block);
    if (!stats) statsByBlock.set(block, stats = chalkLeeQuestionStats(block));
    total.total += stats.total;
    total.withAnswer += stats.withAnswer;
    total.withAnalysis += stats.withAnalysis;
    total.withoutAnswer += stats.withoutAnswer;
    total.withoutAnalysis += stats.withoutAnalysis;
    for (const id of stats.ids) total.ids.push(id);
    for (const id of stats.withoutAnswerIds) total.withoutAnswerIds.push(id);
    for (const id of stats.withoutAnalysisIds) total.withoutAnalysisIds.push(id);
  });
  return total;
}

const SOLUTION_ATOMS = new Set(["image", "imageInline", "graphic", "blockMath", "mathInline", "blank", "answerLines"]);

export function hasSolutionContent(region: ProseMirrorNode): boolean {
  if (region.textContent.trim()) return true;
  let found = false;
  region.descendants(node => {
    if (found) return false;
    if (SOLUTION_ATOMS.has(node.type.name)) found = true;
    return !found;
  });
  return found;
}

/** A common explanation for the whole group stays at its end in either layout.
 * Only solutions owned by a subquestion make the extra placement choice useful. */
export function hasSubquestionSolutions(doc: ProseMirrorNode): boolean {
  let found = false;
  doc.descendants(node => {
    if (found || !(blockContentKinds(node) & QUESTION)) return false;
    if (node.type.name !== "questionGroup") return node.type.name !== "question";
    found = node.children.some(part => {
      if (part.type.name === "questionSolution") return part.attrs.questionId !== node.attrs.id && part.children.some(hasSolutionContent);
      return part.type.name === "subQuestionList" && part.children.some(question => question.children.some(region =>
        (region.type.name === "questionAnswer" || region.type.name === "questionAnalysis") && hasSolutionContent(region)));
    });
    return false;
  });
  return found;
}

const answeredLines = new WeakMap<ProseMirrorNode, boolean>();
/** Whether a line of text holds a fill-in line keeping its answer; an unchanged line is the same node, read once. */
function linesWithAnswers(line: ProseMirrorNode) {
  let found = answeredLines.get(line);
  if (found === undefined) {
    found = false;
    line.forEach(child => { if (child.type.name === "blank" && typeof child.attrs.answer === "string" && child.attrs.answer.trim()) found = true; });
    answeredLines.set(line, found);
  }
  return found;
}

/**
 * Which of answers and analysis some question in the editor has written, in boxes, groups and subquestions too, as
 * outputSolutionsPresent reads them from a saved document, and whether a line of the explanation keeps its answer.
 * Questions stand between blocks and each line is read once, so a long paper is read in a moment.
 */
export function chalkLeeSolutionsPresent(doc: ProseMirrorNode): { answers: boolean; analysis: boolean } {
  const found = { answers: false, analysis: false };
  doc.descendants(node => {
    if (found.answers && found.analysis) return false;
    const name = node.type.name;
    if (name === "questionAnswer" || name === "questionAnalysis") {
      const kind = name === "questionAnswer" ? "answers" : "analysis";
      if (!found[kind] && hasSolutionContent(node)) found[kind] = true;
      return false;
    }
    // A fill-in line in the explanation that keeps its answer is one too; a question's lines are filled from its answer.
    if (node.isTextblock) {
      if (!found.answers && linesWithAnswers(node)) found.answers = true;
      return false;
    }
    return !(name === "questionStem" || name === "optionGroup" || found.answers && name === "table");
  });
  return found;
}

/** Whether some answer or analysis ChalkLee AI wrote waits for the teacher to check it, so its label says “（AI）”. */
export function chalkLeeAiSolutionsPresent(doc: ProseMirrorNode): boolean {
  if (!(blockContentKinds(doc) & AI_SOLUTION)) return false;
  let found = false;
  doc.descendants(node => {
    if (found) return false;
    const name = node.type.name;
    if (name === "questionAnswer" || name === "questionAnalysis") {
      if (node.attrs.origin === "ai" && hasSolutionContent(node)) found = true;
      return false;
    }
    return !(node.isTextblock || name === "table" || name === "questionStem" || name === "optionGroup" || name === "outputAppendix");
  });
  return found;
}

/** Whether the document itself holds any answer space (excluding transient rooms added for the current view). */
export function chalkLeeOwnAnswerSpacePresent(doc: ProseMirrorNode): boolean {
  if (!(blockContentKinds(doc) & ANSWER_SPACE)) return false;
  let found = false;
  doc.descendants(node => {
    if (found) return false;
    const name = node.type.name;
    if (name === "answerLines") {
      if (!isChalkLeeTransientRoom(node)) found = true;
      return false;
    }
    if (node.attrs.roomPt) found = true;
    return !(node.isTextblock || name === "table" || name === "optionGroup" || name === "outputAppendix");
  });
  return found;
}
