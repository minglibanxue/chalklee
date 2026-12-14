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

function hasContent(region: ProseMirrorNode): boolean {
  if (region.textContent.trim()) return true;
  let found = false;
  region.descendants(node => {
    if (found) return false;
    if (SOLUTION_ATOMS.has(node.type.name)) found = true;
    return !found;
  });
  return found;
}

/**
 * Which of answers and analysis some question in the editor has written, in boxes, groups and subquestions too, as
 * outputSolutionsPresent reads them from a saved document. Questions stand between blocks, so lines of text are passed
 * over: a long paper is read in a moment.
 */
export function chalkLeeSolutionsPresent(doc: ProseMirrorNode): { answers: boolean; analysis: boolean } {
  const found = { answers: false, analysis: false };
  doc.descendants(node => {
    if (found.answers && found.analysis) return false;
    const name = node.type.name;
    if (name === "questionAnswer" || name === "questionAnalysis") {
      const kind = name === "questionAnswer" ? "answers" : "analysis";
      if (!found[kind] && hasContent(node)) found[kind] = true;
      return false;
    }
    return !(node.isTextblock || name === "table" || name === "questionStem" || name === "optionGroup");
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
      if (node.attrs.origin === "ai" && hasContent(node)) found = true;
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
    return !(node.isTextblock || name === "table" || name === "optionGroup" || name === "outputAppendix");
  });
  return found;
}
