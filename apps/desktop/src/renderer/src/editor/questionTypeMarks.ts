import { Extension } from "@tiptap/core";
import { changesOnlyPictures } from "./blockContent";
import { blockDecorationSet, blockDecorationView } from "./blockDecorations";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import { chalkLeeQuestionBodyEdit } from "./paragraphEdits";
import { onlyQuestionNumbersChanged, removedPaperQuestions } from "./questionNumberStep";
import { paperRangeOrigin } from "./paperRange";
import type { EditorView } from "@tiptap/pm/view";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ownChoiceCount, sectionChoiceCounts, sectionLine } from "../../../shared/questionBank/choiceCount";
import { enterSection, nearestSections, questionRoleOf, questionTypeFromHeading, questionTypeOf, readSectionLine, subQuestionRoleOf, type QuestionShape, type QuestionTypeInput, type QuestionTypeRole } from "../../../shared/questionBank/questionTypes";
import { chalkLeeQuestionShownLabels } from "./questionNames";

/** What a question's type means on the page: the type teachers see (null for a subquestion without its own, which shows its group's) and its role. */
export interface ChalkLeeQuestionTypeMark { type: string | null; role: QuestionTypeRole | null }

/** `numbered`: a section tells its questions apart by their numbers (第1～7题单选), so types follow those too. */
interface QuestionTypeState { course: string | null; marks: Map<string, ChalkLeeQuestionTypeMark>; numbered: boolean; decorations: DecorationSet }

const QUESTION_NODES = new Set(["question", "questionGroup"]);
const questionTypesKey = new PluginKey<QuestionTypeState>("chalkLeeQuestionTypes");
const shapes = new WeakMap<ProseMirrorNode, QuestionShape>();
const hasOptions = (part: ProseMirrorNode) => part.type.name === "optionGroup" && part.childCount > 0;

/** A question's shape, as the question bank reads it from the saved document. Unchanged questions keep theirs. */
export function chalkLeeQuestionShape(node: ProseMirrorNode): QuestionShape {
  const cached = shapes.get(node);
  if (cached) return cached;
  const group = node.type.name === "questionGroup";
  let options = false, blanks = false, subOptions = false;
  node.forEach(part => {
    if (hasOptions(part)) options = true;
    if (group && part.type.name === "subQuestionList") part.forEach(sub => sub.forEach(region => { if (hasOptions(region)) subOptions = true; }));
    // A group's blanks are those in its passage, as in a cloze.
    if (!blanks && (!group || part.type.name === "questionMaterial")) part.descendants(child => { if (child.type.name === "blank") blanks = true; return !blanks; });
  });
  const choice = !group && options ? choiceCount(node) : null;
  const shape = group ? { group, options, blanks, subOptions } : { group, options, blanks, ...(choice ? { choice } : {}) };
  shapes.set(node, shape);
  return shape;
}

function choiceCount(question: ProseMirrorNode) {
  let stem = "", answer = "", blanks = 0;
  const labels: string[] = [];
  const words = (part: ProseMirrorNode) => part.textBetween(0, part.content.size, "\n", leaf => leaf.type.name === "mathInline" || leaf.type.name === "blockMath" ? String(leaf.attrs.latex ?? "") : "");
  question.forEach(part => {
    if (part.type.name === "questionStem") {
      stem = words(part);
      part.descendants(child => { if (child.type.name === "blank") blanks++; });
    } else if (part.type.name === "optionGroup") part.forEach(option => { labels.push(String(option.attrs.label ?? "")); });
    else if (part.type.name === "questionAnswer") answer = words(part);
  });
  return ownChoiceCount({ stem, answer, labels, blanks });
}

/** A question that is still just a numbered line, without options or blanks. Typing shortcuts that turn it back into text leave alone anything more. */
export function chalkLeeIsPlainQuestion(question: ProseMirrorNode) {
  const shape = chalkLeeQuestionShape(question);
  return !shape.options && !shape.blanks;
}

const ownType = (node: ProseMirrorNode) => typeof node.attrs.typeName === "string" && node.attrs.typeName.trim() ? node.attrs.typeName.trim() : null;

/** A question of `doc` as its type is read; its number is counted only where a section asks for it. */
export const chalkLeeQuestionTypeInput = (node: ProseMirrorNode, doc: ProseMirrorNode, counted?: () => void): QuestionTypeInput => ({
  ...chalkLeeQuestionShape(node), typeName: node.attrs.typeName,
  number: () => { counted?.(); return chalkLeeQuestionShownLabels(wholePaper(doc)).get(String(node.attrs.id)); }
});

/** The visible blocks with the ones before them, which their numbers continue. */
function wholePaper(doc: ProseMirrorNode) {
  const origin = paperRangeOrigin(doc);
  if (!origin) return doc;
  let paper = wholePapers.get(doc);
  if (!paper) wholePapers.set(doc, paper = origin.paper.copy(Fragment.fromArray([...origin.paper.content.content.slice(0, origin.from), ...doc.content.content])));
  return paper;
}
const wholePapers = new WeakMap<ProseMirrorNode, ProseMirrorNode>();

const lines = new WeakMap<ProseMirrorNode, string | null>();
function sectionLineOf(paragraph: ProseMirrorNode) {
  let line = lines.get(paragraph);
  if (line === undefined) lines.set(paragraph, line = sectionLine(paragraph.textContent));
  return line;
}

/** Reads a block between the questions into the sections over the next ones. */
export function readChalkLeeSection(sections: string[], node: ProseMirrorNode) {
  if (node.type.name === "heading") enterSection(sections, node.attrs.level, node.textContent);
  else if (node.type.name === "paragraph") readSectionLine(sections, "", sectionLineOf(node));
}

// A section can begin many pages above the first visible question. Share
// each unchanged heading path between all blocks in that section.
const outlines = new WeakMap<ProseMirrorNode, string[][]>();
function precedingHeadings(doc: ProseMirrorNode): string[] {
  const origin = paperRangeOrigin(doc);
  if (!origin?.from) return [];
  const { paper, from } = origin;
  let paths = outlines.get(paper);
  if (!paths) {
    const index: string[][] = [];
    let path: string[] = [];
    const advance = (node: ProseMirrorNode) => {
      if (node.type.name === "heading" || node.type.name === "paragraph" && sectionLineOf(node) !== null) {
        path = path.slice();
        readChalkLeeSection(path, node);
      } else if (node.type.name === "box") node.forEach(advance);
    };
    paper.forEach(node => { index.push(path); advance(node); });
    outlines.set(paper, paths = index);
  }
  return paths[from].slice();
}

function questionTypeMarks(doc: ProseMirrorNode, course: string | null) {
  const marks = new Map<string, ChalkLeeQuestionTypeMark>();
  const decorations: Decoration[] = [];
  const mark = (node: ProseMirrorNode, position: number, value: ChalkLeeQuestionTypeMark) => {
    marks.set(String(node.attrs.id), value);
    // Plain values, so a decoration compares equal while the question's type stays the same.
    decorations.push(Decoration.node(position, position + node.nodeSize, {}, { questionType: value.type ?? "", questionRole: value.role ?? "" }));
  };
  const subQuestions = (group: ProseMirrorNode, position: number) => group.forEach((part, offset) => {
    if (part.type.name !== "subQuestionList") return;
    part.forEach((sub, subOffset) => {
      if (!QUESTION_NODES.has(sub.type.name)) return;
      const at = position + 1 + offset + 1 + subOffset;
      mark(sub, at, { type: ownType(sub), role: subQuestionRoleOf(sub.attrs) });
      if (sub.type.name === "questionGroup") subQuestions(sub, at);
    });
  });
  const sections = precedingHeadings(doc);
  let numbered = false;
  const visit = (parent: ProseMirrorNode, start: number) => parent.forEach((child, offset) => {
    const at = start + offset;
    if (child.type.name === "heading" || child.type.name === "paragraph") readChalkLeeSection(sections, child);
    else if (child.type.name === "box") visit(child, at + 1);
    else if (QUESTION_NODES.has(child.type.name)) {
      const input = chalkLeeQuestionTypeInput(child, doc, () => { numbered = true; }), nearest = nearestSections(sections);
      mark(child, at, { type: questionTypeOf(input, nearest, course), role: questionRoleOf(input, nearest, course) });
      if (child.type.name === "questionGroup") subQuestions(child, at);
    }
  });
  visit(doc, 0);
  return { marks, numbered, decorations: blockDecorationSet(doc, decorations) };
}

/** Whether two titles or instructions say the same of the questions under them. */
const sameSection = (before: string, after: string, course: string | null) =>
  questionTypeFromHeading(before, course) === questionTypeFromHeading(after, course) && sectionChoiceCounts(before) === sectionChoiceCounts(after);

/** Whether typing changed what a question says of its choices, as a second letter in its answer, or the instructions over some. */
function choiceCountsChanged(transaction: Transaction) {
  return transaction.steps.some((step, index) => {
    if (!(step instanceof ReplaceStep)) return false;
    const $before = transaction.docs[index].resolve(step.from), $after = (transaction.docs[index + 1] ?? transaction.doc).resolve(step.from);
    for (let depth = 1; depth <= $before.depth; depth++) {
      const before = $before.node(depth), after = $after.depth >= depth ? $after.node(depth) : null;
      if (before.type.name === "box") continue;
      if (!after) return true;
      if (before.type.name === "paragraph") {
        const line = sectionLineOf(before), next = sectionLineOf(after);
        return line === null || next === null ? line !== next : sectionChoiceCounts(line) !== sectionChoiceCounts(next);
      }
      if (before.type.name !== "question") return false;
      const own = chalkLeeQuestionShape(before).choice, next = chalkLeeQuestionShape(after).choice;
      return own?.count !== next?.count || own?.sure !== next?.sure;
    }
    return false;
  });
}

/**
 * Each question's type, from its own, its section heading or its shape, kept current as the paper changes.
 * The paper's stage and subject name the types; the editor sets them with `setChalkLeeQuestionTypeCourse`.
 */
export const chalkLeeQuestionTypePlugin = () => new Plugin<QuestionTypeState>({
  key: questionTypesKey,
  state: {
    init: (_config, state) => ({ course: null, ...questionTypeMarks(state.doc, null) }),
    apply: (transaction, value) => {
      const course = transaction.getMeta(questionTypesKey) as string | null | undefined;
      if (course !== undefined && course !== value.course) return { course, ...questionTypeMarks(transaction.doc, course) };
      if (changesOnlyPictures(transaction) || !value.numbered && onlyQuestionNumbersChanged(transaction)) return value;
      // Typing in a book would otherwise read all of its questions again on each key.
      if (chalkLeeQuestionBodyEdit(transaction, (before, after) => sameSection(before, after, value.course)) && !choiceCountsChanged(transaction)) {
        return { ...value, decorations: value.decorations.map(transaction.mapping, transaction.doc) };
      }
      const deletion = value.numbered ? undefined : removedPaperQuestions(transaction);
      if (deletion) {
        const marks = new Map(value.marks);
        deletion.removed.descendants(node => { if (QUESTION_NODES.has(node.type.name)) marks.delete(String(node.attrs.id)); });
        // At a nested boundary ordinary mapping rebuilds the root set by
        // scanning every mark for every block. Map the surviving nodes once.
        const next = transaction.doc.maybeChild(deletion.index);
        const nested = next?.type.name === "box" || next?.type.name === "questionGroup" ||
          deletion.removed.content.some(node => node.type.name === "questionGroup");
        const decorations = nested
          ? blockDecorationSet(transaction.doc, value.decorations.find().flatMap(mark => {
            if (mark.to <= deletion.from) return mark;
            const size = deletion.removed.size;
            return mark.from < deletion.from + size ? [] : Decoration.node(mark.from - size, mark.to - size, {}, mark.spec);
          }))
          : value.decorations.map(transaction.mapping, transaction.doc);
        return { ...value, marks, decorations };
      }
      return { course: value.course, ...questionTypeMarks(transaction.doc, value.course) };
    }
  },
  props: {
    decorations(state) {
      const set = this.getState(state)?.decorations;
      return set && blockDecorationView(state.doc, set);
    }
  }
});

export const ChalkLeeQuestionTypeExtension = Extension.create({
  name: "chalkLeeQuestionTypes",
  addProseMirrorPlugins: () => [chalkLeeQuestionTypePlugin()]
});

export function setChalkLeeQuestionTypeCourse(view: EditorView, course: string | null) {
  const current = questionTypesKey.getState(view.state);
  if (!current || current.course === course) return;
  view.dispatch(view.state.tr.setMeta(questionTypesKey, course).setMeta("addToHistory", false));
}

export const chalkLeeQuestionTypeMark = (state: EditorState, questionId: string) => questionTypesKey.getState(state)?.marks.get(questionId) ?? null;

/** Every question's type mark: the same map for as long as none changes. */
export const chalkLeeQuestionTypeMarks = (state: EditorState) => questionTypesKey.getState(state)?.marks ?? null;

/** A question's role; in an editor without the type marks, that of a type set on it. */
export function chalkLeeQuestionRole(state: EditorState, question: ProseMirrorNode): QuestionTypeRole | null {
  const marks = questionTypesKey.getState(state)?.marks;
  return marks ? marks.get(String(question.attrs.id))?.role ?? null : subQuestionRoleOf(question.attrs);
}

/** The type mark among a question view's decorations. */
export function chalkLeeQuestionTypeMarkOf(decorations: readonly Decoration[]): ChalkLeeQuestionTypeMark | null {
  const spec = decorations.find(decoration => typeof decoration.spec.questionRole === "string")?.spec;
  return spec ? { type: spec.questionType || null, role: (spec.questionRole || null) as QuestionTypeRole | null } : null;
}
