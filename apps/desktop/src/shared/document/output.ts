import { chalkLeeGroupContinuesNumbers, type ChalkLeeDocument, type ChalkLeeQuestionNode, type ChalkLeeQuestionGroupNode } from "@chalklee/format";
import { chalkLeeQuestionNumbers } from "./numbering";

export interface DocumentOutputOptions {
  answers?: boolean;
  analysis?: boolean;
  solutionPlacement?: "after-question" | "end";
  /** Room left to write in, as blank rows and the empty rows of ruled lines; shown unless false. */
  answerSpace?: boolean;
  /** The teacher's notes under questions; included unless false, and never in a student version. */
  notes?: boolean;
  /** The paper chosen in the output dialog, which an exported file's default name tells. */
  version?: "student" | "teacher";
  /** Exporting only: a student version without answers and analysis, with room to write in, is saved beside this one. */
  studentCopy?: boolean;
  /** Exporting only: whether the student version saved beside this one leaves room to write in; it does unless false. */
  studentAnswerSpace?: boolean;
}

export const outputSolutionsTitle = (options: DocumentOutputOptions) => options.answers === false ? "参考解析" : options.analysis === false ? "参考答案" : "参考答案与解析";

export function outputSolutionHasContent(node: { type: string; text?: string; content?: readonly unknown[] }): boolean {
  if (node.type === "text") return Boolean(node.text?.trim());
  if (["image", "imageInline", "graphic", "blockMath", "mathInline", "blank", "answerLines"].includes(node.type)) return true;
  return Boolean(node.content?.some(child => outputSolutionHasContent(child as typeof node)));
}

type OutputNode = { type: string; attrs?: Record<string, unknown>; text?: string; content?: readonly unknown[] };

/** Which of answers and analysis some question has written, in boxes, groups and subquestions too. */
export function outputSolutionsPresent(root: OutputNode): { answers: boolean; analysis: boolean } {
  const found = { answers: false, analysis: false };
  const visit = (node: OutputNode) => {
    if (found.answers && found.analysis) return;
    if (node.type === "questionAnswer" || node.type === "questionAnalysis") {
      const kind = node.type === "questionAnswer" ? "answers" : "analysis";
      if (!found[kind] && outputSolutionHasContent(node)) found[kind] = true;
      return;
    }
    // Questions stand between blocks, never inside a line of text.
    if (node.type === "text" || node.type === "paragraph" || node.type === "heading") return;
    node.content?.forEach(child => visit(child as OutputNode));
  };
  visit(root);
  return found;
}

/** Whether any question or question group in a saved document carries a teacher note. */
export function outputNotesPresent(root: OutputNode): boolean {
  let found = false;
  const visit = (node: OutputNode) => {
    if (found) return;
    if ((node.type === "question" || node.type === "questionGroup") && typeof node.attrs?.note === "string" && node.attrs.note.length > 0) {
      found = true;
      return;
    }
    if (node.type === "text" || node.type === "paragraph" || node.type === "heading") return;
    node.content?.forEach(child => visit(child as OutputNode));
  };
  visit(root);
  return found;
}

/**
 * Room to write in starts shown only on the student's paper. Answers or analysis under the questions take the place
 * a student would write in, and blanks would only stand between each question and its answer; collected at the end
 * of the document, they leave the questions their room.
 */
export function outputAnswerSpaceByDefault(present: { answers: boolean; analysis: boolean }, options: DocumentOutputOptions) {
  if (options.solutionPlacement === "end") return true;
  return !(options.answers !== false && present.answers || options.analysis !== false && present.analysis);
}

/** The same section and question labels accompany the appendix in PDF, Word and print. */
export function outputSolutionEntries(document: ChalkLeeDocument, options: DocumentOutputOptions) {
  type Question = ChalkLeeQuestionNode | ChalkLeeQuestionGroupNode;
  const result: Array<{ question: Question; label: string; section?: { id: string; title: string } }> = [];
  let section: { id: string; title: string } | undefined;
  const { places, frames } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
  const hasSolution = (question: Question): boolean => question.content.some(part =>
    part.type === "questionAnswer" ? options.answers !== false && outputSolutionHasContent(part)
      : part.type === "questionAnalysis" ? options.analysis !== false && outputSolutionHasContent(part)
        : part.type === "subQuestionList" && part.content.some(hasSolution));
  // Questions in a box count where they stand.
  for (const block of document.content.content.flatMap(node => node.type === "box" ? node.content : [node])) {
    if (block.type === "heading" && block.attrs.level > 1) {
      section = { id: block.attrs.id, title: (block.content ?? []).map(node => node.type === "text" ? node.text : "").join("") };
    }
    if (block.type !== "question" && block.type !== "questionGroup") continue;
    if (!hasSolution(block)) continue;
    const number = block.attrs.number;
    // A group whose subquestions take the paper's numbers is named by them, as "第 33–36 题".
    const continued = chalkLeeGroupContinuesNumbers(block) ? block.content.flatMap(part => part.type === "subQuestionList" ? part.content.map(child => places.get(child.attrs.id)) : []).filter(place => place !== undefined) : null;
    const framed = frames.get(block.attrs.id)?.name;
    const label = framed ? framed : continued ? continued.length ? `第 ${continued[0]}${continued.length > 1 ? `–${continued[continued.length - 1]}` : ""} 题` : "题组"
      : number.mode === "none" ? block.type === "questionGroup" ? "题组" : "题目"
      // A number written with a word, as 例1 or A1, names the question as printed: not 第 例1 题.
      : number.mode === "fixed" && /\p{L}/u.test(number.label) ? number.label
      : `${block.type === "questionGroup" ? "题组 " : "第 "}${number.mode === "fixed" ? number.label : places.get(block.attrs.id) ?? ""}${block.type === "questionGroup" ? "" : " 题"}`;
    result.push({ question: block, label, section });
  }
  return result;
}
