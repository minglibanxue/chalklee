import { importText } from "../../shared/conversion/importDocument";
import type { ChalkLeeDocument, ChalkLeeSourceAnchor } from "@chalklee/format";
import type { PreparedImport } from "../../shared/conversion/types";
import { applyImportLayoutRules } from "./importLayoutRules";
import { chalkLeeAnswerBracketRoomed, chalkLeeAnsweredInBracket } from "../../shared/document/answerBracket";
import { chalkLeeBracketAnswer } from "../../shared/document/answersInStem";
import { liftLeadingCitations } from "../../shared/document/citation";
import { walk } from "./replyBlocks";

/**
 * A formula the original sets on a line of its own becomes that line: a paragraph holding the formula, starting where
 * the text does unless the original was read as centered. Words can then be written before and after it as on any
 * line, as a teacher types a worked step; drawn the same size as before. It keeps the formula's id.
 */
function formulaLines(node: any): void {
  if (!Array.isArray(node?.content)) return;
  node.content = node.content.map((child: any) => child?.type !== "blockMath" ? child : {
    type: "paragraph",
    attrs: { id: child.attrs.id, ...(child.attrs.textAlign ? { textAlign: child.attrs.textAlign } : {}) },
    content: [{ type: "mathInline", attrs: { latex: String(child.attrs.latex ?? "") } }]
  });
  node.content.forEach(formulaLines);
}

/**
 * The bracket a question is answered in by a letter, √ or ×, given the room a teacher types in it where it was read with
 * none, as text read from a picture loses the spaces of （　　）: a student has somewhere to write. `shared`, the
 * question answers from choices its group gives.
 */
function answerBracketRoom(node: any, shared = false): void {
  if (!Array.isArray(node?.content)) return;
  const choices = (parent: any) => parent.content.some((region: any) => region.type === "optionGroup" && region.content?.length);
  if (node.type === "question") {
    const stem = node.content.find((region: any) => region.type === "questionStem");
    const answer = node.content.find((region: any) => region.type === "questionAnswer");
    if (stem && (shared || chalkLeeAnsweredInBracket(choices(node), node.attrs?.typeName) || chalkLeeBracketAnswer(answer))) {
      const roomed = chalkLeeAnswerBracketRoomed(stem.content ?? []);
      if (roomed) stem.content = roomed;
    }
    return;
  }
  if (node.type === "questionGroup") {
    const given = choices(node);
    for (const part of node.content) if (part.type === "subQuestionList") for (const sub of part.content ?? []) answerBracketRoom(sub, given);
    return;
  }
  node.content.forEach((child: any) => answerBracketRoom(child));
}

/** How a converted document is laid out: what its questions and pictures are kept together with, and the blanks its questions are for. */
export function normalizeImportLayout(document: ChalkLeeDocument, input: Pick<PreparedImport, "frameLooks">) {
  formulaLines(document.content);
  applyImportLayoutRules(document, input.frameLooks);
  // A collection's “（2018 蛟川二模）” before a question becomes its citation, still printed after the number.
  liftLeadingCitations(document);
  answerBracketRoom(document.content);
  const ids = new Set<string>();
  const usedAssets = new Set<string>();
  let questionCount = 0;
  walk(document.content, node => {
    if (node.attrs?.id) ids.add(node.attrs.id);
    if (node.attrs?.assetId) usedAssets.add(node.attrs.assetId);
    if (node.type === "question") {
      questionCount++;
      let hasFigure = false;
      walk(node, child => { if (child.type === "image" || child.type === "imageInline") hasFigure = true; });
      const hasAnswer = node.content.some((region: any) => region.type === "questionAnswer" || region.type === "questionAnalysis");
      let paragraphs = 0, hasTable = false;
      walk(node, child => { if (child.type === "paragraph" || child.type === "blockMath") paragraphs++; if (child.type === "table") hasTable = true; });
      const hasOptions = node.content.some((region: any) => region.type === "optionGroup");
      if ((hasAnswer || hasOptions) && !hasFigure && !hasTable && importText(node).length <= 750 && paragraphs <= 12) {
        const styleRef = node.attrs.styleRef ?? document.appearance.defaults.questionStyleRef;
        const answerStyleRef = styleRef.endsWith(".keep-together") ? styleRef : `${styleRef}.keep-together`;
        document.appearance.questionStyles[answerStyleRef] = { ...document.appearance.questionStyles[styleRef], breakInside: "avoid" };
        node.attrs.styleRef = answerStyleRef;
      }
      if (hasFigure) {
        const styleRef = node.attrs.styleRef ?? document.appearance.defaults.questionStyleRef;
        const figureStyleRef = styleRef.endsWith(".with-figure") ? styleRef : `${styleRef}.with-figure`;
        document.appearance.questionStyles[figureStyleRef] = { ...document.appearance.questionStyles[styleRef], breakInside: "avoid" };
        node.attrs.styleRef = figureStyleRef;
      }
    }
  });
  walk(document.content, group => {
    if (group.type !== "questionGroup") return;
    const blanks = new Map<string, string[]>();
    walk(group, node => {
      if (node.type === "blank" && node.attrs?.label) blanks.set(node.attrs.label, [...(blanks.get(node.attrs.label) ?? []), node.attrs.id]);
    });
    walk(group, node => {
      if (node.type !== "question" || node.attrs?.number?.mode !== "fixed") return;
      const matching = blanks.get(node.attrs.number.label);
      if (matching?.length === 1) node.attrs.sourceBlankId = matching[0];
    });
  });
  document.provenance!.anchors = document.provenance!.anchors!.filter((anchor: ChalkLeeSourceAnchor) => ids.has(anchor.nodeId));
  return { ids, usedAssets, questionCount };
}
