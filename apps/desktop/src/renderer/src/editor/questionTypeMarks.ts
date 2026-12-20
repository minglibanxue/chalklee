import { Extension } from "@tiptap/core";
import { blockDecorationSet, blockDecorationView } from "./blockDecorations";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { chalkLeeQuestionBodyEdit } from "./paragraphEdits";
import { onlyQuestionNumbersChanged, removedPaperQuestions } from "./questionNumberStep";
import { paperRangeOrigin } from "./paperRange";
import type { EditorView } from "@tiptap/pm/view";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { questionRoleOf, questionTypeFromHeading, questionTypeOf, subQuestionRoleOf, type QuestionShape, type QuestionTypeInput, type QuestionTypeRole } from "../../../shared/questionBank/questionTypes";

/** What a question's type means on the page: the type teachers see (null for a subquestion without its own, which shows its group's) and its role. */
export interface ChalkLeeQuestionTypeMark { type: string | null; role: QuestionTypeRole | null }

interface QuestionTypeState { course: string | null; marks: Map<string, ChalkLeeQuestionTypeMark>; decorations: DecorationSet }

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
  const shape = group ? { group, options, blanks, subOptions } : { group, options, blanks };
  shapes.set(node, shape);
  return shape;
}

/** A question that is still just a numbered line, without options or blanks. Typing shortcuts that turn it back into text leave alone anything more. */
export function chalkLeeIsPlainQuestion(question: ProseMirrorNode) {
  const shape = chalkLeeQuestionShape(question);
  return !shape.options && !shape.blanks;
}

const ownType = (node: ProseMirrorNode) => typeof node.attrs.typeName === "string" && node.attrs.typeName.trim() ? node.attrs.typeName.trim() : null;
const headingText = (text: string) => text.replace(/\s+/g, " ").trim();
const typed = (node: ProseMirrorNode): QuestionTypeInput => ({ ...chalkLeeQuestionShape(node), typeName: node.attrs.typeName });

function enterHeading(headings: string[], node: ProseMirrorNode) {
  const level = Math.max(1, Math.min(6, Number(node.attrs.level) || 1));
  headings.length = level;
  headings[level - 1] = headingText(node.textContent);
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
      if (node.type.name === "heading") {
        path = path.slice();
        enterHeading(path, node);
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
  const headings = precedingHeadings(doc);
  const visit = (parent: ProseMirrorNode, start: number) => parent.forEach((child, offset) => {
    const at = start + offset;
    if (child.type.name === "heading") {
      enterHeading(headings, child);
    } else if (child.type.name === "box") visit(child, at + 1);
    else if (QUESTION_NODES.has(child.type.name)) {
      const input = typed(child), nearest = headings.filter(Boolean).reverse();
      mark(child, at, { type: questionTypeOf(input, nearest, course), role: questionRoleOf(input, nearest, course) });
      if (child.type.name === "questionGroup") subQuestions(child, at);
    }
  });
  visit(doc, 0);
  return { marks, decorations: blockDecorationSet(doc, decorations) };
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
      if (!transaction.docChanged || onlyQuestionNumbersChanged(transaction)) return value;
      // Typing in a book would otherwise read all of its questions again on each key.
      if (chalkLeeQuestionBodyEdit(transaction, (before, after) =>
        questionTypeFromHeading(headingText(before), value.course) === questionTypeFromHeading(headingText(after), value.course))) {
        return { ...value, decorations: value.decorations.map(transaction.mapping, transaction.doc) };
      }
      const deletion = removedPaperQuestions(transaction);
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
