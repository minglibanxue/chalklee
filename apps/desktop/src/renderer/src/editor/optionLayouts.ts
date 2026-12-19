import type { ChalkLeeQuestionCategory } from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { chalkLeeQuestionCategoryOf } from "@chalklee/format";
import { forEachTopQuestion } from "./questionCategories";

/** How a question's options are laid out, by the names its properties and 排版 give them. */
export const CHALKLEE_OPTION_LAYOUTS = [
  { value: "auto", label: "自动排列" }, { value: "inline", label: "行内排列" }, { value: "one-column", label: "一行一项" }, { value: "two-column", label: "一行两项" }, { value: "four-column", label: "一行四项" }
] as const;

/** Whose options: every question's, or those of one kind or of one question, its subquestions with it. */
export type ChalkLeeOptionScope = { category?: ChalkLeeQuestionCategory; id?: string };

function forEachOptionGroup(doc: ProseMirrorNode, { category, id }: ChalkLeeOptionScope, visit: (group: ProseMirrorNode, position: number) => void) {
  forEachTopQuestion(doc, (question, position) => {
    if (category !== undefined && chalkLeeQuestionCategoryOf(question.attrs.category) !== category || id !== undefined && String(question.attrs.id) !== id) return;
    question.descendants((node, offset) => {
      if (node.type.name === "optionGroup") visit(node, position + 1 + offset);
      return !node.isTextblock;
    });
  });
}

const layoutOf = (group: ProseMirrorNode) => String(group.attrs.layout ?? "auto");

/** How they are laid out now: all alike, `mixed`, or null with no options at all. */
export function chalkLeeOptionLayoutIn(doc: ProseMirrorNode, scope: ChalkLeeOptionScope): string | null {
  const found = new Set<string>();
  forEachOptionGroup(doc, scope, group => found.add(layoutOf(group)));
  return found.size > 1 ? "mixed" : [...found][0] ?? null;
}

/** All of them laid out alike, as one undoable step; null when they already are. */
export function chalkLeeOptionLayoutTransaction(state: EditorState, scope: ChalkLeeOptionScope, layout: string): Transaction | null {
  if (!CHALKLEE_OPTION_LAYOUTS.some(item => item.value === layout)) return null;
  const transaction = state.tr;
  forEachOptionGroup(state.doc, scope, (group, position) => { if (layoutOf(group) !== layout) transaction.setNodeAttribute(position, "layout", layout); });
  return transaction.docChanged ? transaction : null;
}
