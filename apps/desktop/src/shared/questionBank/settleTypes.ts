import { canonicalChalkLeeKind, setChalkLeeDocumentUpgrade, type ChalkLeeDocument } from "@chalklee/format";
import { carryQuestionSource } from "./regions";
import { questionOriginIn } from "./questionCopy";
import { carryBlankPaperContext, questionPaperSource, questionPaperTypeCourse } from "./search";
import { chalkLeeQuestionNumbers } from "../document/numbering";
import type { QuestionNumber } from "./choiceCount";
import {
  courseQuestionTypeName, enterSection, isChoiceTypeName, isOpenChoiceType, isQuestionTypeName, nearestSections, questionRoleName, questionShapeOf, questionTypeChoices,
  questionTypeFromHeading, questionTypeOf, questionTypeRole, readSectionLine, structuralQuestionType, toldQuestionType, type QuestionShape, type QuestionTypeInput, type QuestionTypeRole
} from "./questionTypes";

interface JsonNode { type?: string; text?: string; attrs?: Record<string, unknown>; content?: JsonNode[] }

const ownType = (attrs: Record<string, unknown>) => typeof attrs.typeName === "string" && attrs.typeName.trim() !== "";
const isQuestion = (node: JsonNode) => node.type === "question" || node.type === "questionGroup";
const textOf = (node: JsonNode): string => typeof node.text === "string" ? node.text : (node.content ?? []).map(textOf).join("");
const hasKind = (nodes: readonly JsonNode[]): boolean => nodes.some(node => node.attrs && "kind" in node.attrs || hasKind(node.content ?? []));

/** Each paper question as its type is read, with the sections over it, nearest first, as the question bank reads them. */
function eachPaperQuestion(document: ChalkLeeDocument, visit: (node: JsonNode, sections: string[], question: QuestionTypeInput) => void) {
  const sections: string[] = [];
  let numbers: ReturnType<typeof chalkLeeQuestionNumbers> | undefined;
  // Counted only where a section tells its questions apart by number.
  const numberOf = (node: JsonNode): QuestionNumber => () => {
    numbers ??= chalkLeeQuestionNumbers(document.content.content, document.appearance);
    const id = String(node.attrs?.id ?? ""), own = node.attrs?.number as { mode?: string; label?: unknown } | undefined;
    return numbers.names.get(id) ?? (own?.mode === "fixed" ? String(own.label ?? "") : own?.mode === "none" ? "" : String(numbers.places.get(id) ?? ""));
  };
  const walk = (nodes: JsonNode[], text = true) => {
    for (const node of nodes) {
      if (node.type === "heading") enterSection(sections, node.attrs?.level, textOf(node));
      else if (node.type === "paragraph") { if (text) readSectionLine(sections, textOf(node)); }
      else if (isQuestion(node)) visit(node, nearestSections(sections), { ...questionShapeOf(node), typeName: node.attrs?.typeName, number: numberOf(node) });
      // A table of marks over the paper names its sections in its cells.
      else if (node.content) walk(node.content, text && node.type === "box");
    }
  };
  walk(document.content.content as JsonNode[]);
}

/**
 * `kind` is how converters, and documents written before ChalkLee 0.4, say a question is answered. Only
 * these functions read it: the type it names, and what that type means for answering.
 */
const KIND_TYPES: Record<string, string> = {
  "choice": "选择题", "single-choice": "单选题", "multiple-choice": "多选题", "true-false": "判断题", "fill-blank": "填空题", "free-response": "解答题", "writing": "作文",
  "composite": "综合题", "reading": "阅读理解", "cloze": "完形填空", "grammar-fill": "语法填空", "sentence-restoration": "句子还原", "matching": "信息匹配"
};
const KIND_ROLES: Record<string, QuestionTypeRole> = { "writing": "writing", "multiple-choice": "multiple-answer", "matching": "matching" };
const knownKind = (kind: unknown) => kind != null && String(kind).trim() !== "";
const kindType = (kind: unknown, shape: QuestionShape, course: string | null) =>
  courseQuestionTypeName(KIND_TYPES[canonicalChalkLeeKind(kind, shape.group, shape)] ?? "解答题", course);
const kindRole = (kind: unknown, group: boolean) => knownKind(kind) ? KIND_ROLES[canonicalChalkLeeKind(kind, group)] ?? null : null;

/**
 * Turns each question's `kind` into its type. What a kind adds to the section headings and the question's
 * shape is kept as the question's type, and the kind goes: an essay under no heading naming a type, a 单选题 or
 * 多选题 under a heading of 选择题. A heading naming another type outweighs an essay's kind. Under no heading the
 * paper's subject may go unrecognized later, so a type the subject alone would infer is kept too, as an English
 * 阅读理解. A subquestion keeps only what changes how it is answered. A document without kinds is returned as it is.
 */
export function settleQuestionKinds(document: ChalkLeeDocument, relativePath = ""): ChalkLeeDocument {
  if (!hasKind(document.content.content as JsonNode[])) return document;
  const settled = structuredClone(document);
  const course = questionPaperTypeCourse(settled, relativePath);
  eachPaperQuestion(settled, (node, sections, question) => {
    const attrs = node.attrs;
    if (attrs && "kind" in attrs) {
      const kind = attrs.kind;
      delete attrs.kind;
      if (knownKind(kind) && !ownType(attrs)) {
        // What the kind says is kept even where the answer shows the same, since an answer can be taken out.
        const { choice, ...shape } = questionShapeOf(node), role = kindRole(kind, shape.group);
        const heading = sections.map(each => questionTypeFromHeading(each, course)).find(Boolean) ?? null;
        const named = kindType(kind, shape, course);
        if (shape.options && named === courseQuestionTypeName("单选题", course)) {
          // Said only where a 选择题 is left open, and not against what else the paper says.
          if (choice?.count !== "many" && isOpenChoiceType(questionTypeOf({ ...question, choice: undefined }, sections, course), course) && (heading || course)) attrs.typeName = named;
        } else if (shape.options && named === "选择题") { /* Its choices show as much. */ }
        else if (!heading && [course, null].some(each => kindType(kind, shape, each) !== structuralQuestionType(shape, each))) attrs.typeName = named;
        // A 多选题 or 信息匹配 is a narrower kind of the type its heading names. Writing under a heading that names
        // another type, as 句子翻译, was only room to write in: the heading's type stands.
        else if (role && role !== "writing" && role !== questionTypeRole(heading ?? structuralQuestionType(shape, course))) attrs.typeName = questionRoleName(role, course);
      }
    }
    settleSubQuestions(node, course);
  });
  return settled;
}

function settleSubQuestions(group: JsonNode, course: string | null) {
  if (group.type !== "questionGroup") return;
  for (const list of group.content ?? []) {
    if (list.type !== "subQuestionList") continue;
    for (const question of (list.content ?? []).filter(isQuestion)) {
      const attrs = question.attrs;
      if (attrs && "kind" in attrs) {
        const role = kindRole(attrs.kind, question.type === "questionGroup");
        delete attrs.kind;
        if (role && !ownType(attrs)) attrs.typeName = questionRoleName(role, course);
      }
      settleSubQuestions(question, course);
    }
  }
}

/** Every document read from a file has its kinds turned into types, so nothing else in the application meets one. */
export function installQuestionKindUpgrade() {
  setChalkLeeDocumentUpgrade(document => settleQuestionKinds(document));
}

/** By question id, the paper questions whose type the paper already tells, set on them or named by a heading. */
export function toldQuestionTypes(document: ChalkLeeDocument, relativePath: string): Map<string, string> {
  const course = questionPaperTypeCourse(document, relativePath);
  const told = new Map<string, string>();
  eachPaperQuestion(document, (node, sections, question) => {
    const type = typeof node.attrs?.id === "string" ? toldQuestionType(question, sections, course) : null;
    if (type) told.set(node.attrs!.id as string, type);
  });
  return told;
}

/**
 * Writes the types ChalkLee AI chose, by question id, on questions whose type the paper does not tell: a type set
 * on a question or named by its heading stays, except a 选择题 left open, which takes 单选题 or 多选题. A choice must
 * be a type the paper's subject shows. It is written even where the shape suggests the same, so the question counts
 * as typed rather than guessed. Returns how many were written.
 */
export function applyQuestionTypes(document: ChalkLeeDocument, relativePath: string, types: ReadonlyMap<string, string>): number {
  if (!types.size) return 0;
  const course = questionPaperTypeCourse(document, relativePath);
  const choices = new Set(questionTypeChoices(course));
  let written = 0;
  eachPaperQuestion(document, (node, sections, question) => {
    const attrs = node.attrs, chosen = typeof attrs?.id === "string" ? types.get(attrs.id)?.trim() : undefined;
    if (!attrs || !chosen) return;
    const told = toldQuestionType(question, sections, course);
    if (told && !isOpenChoiceType(told, course)) return;
    let name = courseQuestionTypeName(chosen, course);
    if (course ? !choices.has(name) : !isQuestionTypeName(name)) return;
    if (told && !isChoiceTypeName(name)) return;
    // The letters of its answer tell one correct choice from several better than a guess.
    if (isChoiceTypeName(name) && question.choice && isOpenChoiceType("选择题", course)) name = questionTypeOf({ ...question, typeName: "选择题" }, sections, course);
    if (isOpenChoiceType(name, course)) return;
    attrs.typeName = name;
    written++;
  });
  return written;
}

/**
 * The question `questionId` of a paper as it goes into another document: the type its section heading gives
 * is written on it, so it keeps it there, as a question of 三、实验探究题 stays an 实验探究题 under another
 * heading. A type its shape alone tells stays unwritten. The paper's citation goes with a question without its own.
 */
export function standaloneQuestion(document: ChalkLeeDocument, relativePath: string, questionId: string): JsonNode | null {
  const course = questionPaperTypeCourse(document, relativePath);
  let found: JsonNode | null = null;
  eachPaperQuestion(document, (node, sections, question) => {
    if (found || node.attrs?.id !== questionId) return;
    const copy = structuredClone(node), attrs = copy.attrs ??= {};
    if (!ownType(attrs) || isOpenChoiceType(String(attrs.typeName).trim(), course)) {
      const told = questionTypeOf(question, sections, course), shape = questionShapeOf(copy);
      const shown = (each: string | null) => structuralQuestionType(shape, each);
      if (!(told === "选择题" && shape.options) && [course, null].some(each => shown(each) !== told)) attrs.typeName = told;
    }
    carryBlankPaperContext(attrs, document.metadata);
    carryQuestionSource(attrs, questionPaperSource(document, relativePath), questionOriginIn(document.provenance, questionId)?.relativePath);
    found = copy;
  });
  return found;
}
