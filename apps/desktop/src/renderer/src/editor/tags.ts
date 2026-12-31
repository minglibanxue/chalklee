import type { EditorState } from "@tiptap/pm/state";
import { inlineMath } from "../../../shared/markdown/math";
import { questionGradeLabel, questionTagContext, questionContextChanges, type QuestionContextValue } from "../../../shared/questionBank/search";
import { findChalkLeeQuestionContext } from "./editorContext";

export type ChalkLeeTagChange = { add: string } | { remove: string };

export interface ChalkLeeTagSuggestion { tag: string; meta: string }

/**
 * Tags the workspace already uses that contain the draft, exact and prefix
 * matches first, then the most used. A question's year and grade have rows of
 * their own, so their names are not offered.
 */
export function chalkLeeTagSuggestions(draft: string, workspace: readonly { value: string; count: number }[], current: readonly string[], limit = 8,
  /** Each tag's group in the library, named beside it. */
  groups?: ReadonlyMap<string, string>): ChalkLeeTagSuggestion[] {
  const needle = draft.trim().toLocaleLowerCase();
  if (!needle) return [];
  const taken = new Set(current);
  const candidates = [
    ...workspace.filter(entry => !taken.has(entry.value) && entry.value.toLocaleLowerCase().includes(needle)).map(entry => ({ tag: entry.value, meta: `${groups?.get(entry.value) ? `${groups.get(entry.value)} · ` : ""}${entry.count} 题` }))
  ];
  const rank = (tag: string) => tag.toLocaleLowerCase() === needle ? 0 : tag.toLocaleLowerCase().startsWith(needle) ? 1 : 2;
  return candidates.map((candidate, order) => ({ candidate, order }))
    .sort((left, right) => rank(left.candidate.tag) - rank(right.candidate.tag) || left.order - right.order)
    .slice(0, limit).map(({ candidate }) => candidate);
}

export function normalizeChalkLeeTags(tags: readonly string[]) {
  return [...new Set(tags.map(tag => tag.trim()).filter(Boolean))];
}

/** Split a pasted list only between formulas. Keep the original spelling as the tag key. */
export function changedChalkLeeTags(current: readonly string[], change: ChalkLeeTagChange) {
  if ("remove" in change) return normalizeChalkLeeTags(current.filter(tag => tag !== change.remove));
  const tags = [...current];
  for (const line of change.add.split("\n")) {
    let start = 0;
    const formulas = inlineMath(line);
    let index = 0;
    for (const match of line.matchAll(/[,，;；]+/g)) {
      while (index < formulas.length && formulas[index].to <= match.index) index++;
      if (index < formulas.length && formulas[index].from <= match.index) continue;
      tags.push(line.slice(start, match.index));
      start = match.index + match[0].length;
    }
    tags.push(line.slice(start));
  }
  return normalizeChalkLeeTags(tags);
}

/** Resolve the owner again at commit time, including after a draft loses focus. */
export function chalkLeeQuestionTagsTransaction(state: EditorState, questionId: string, change: ChalkLeeTagChange) {
  const context = findChalkLeeQuestionContext(state.doc, questionId);
  if (!context) return null;
  const current: string[] = Array.isArray(context.node.attrs.tags) ? context.node.attrs.tags : [];
  const tags = changedChalkLeeTags(current, change);
  if (JSON.stringify(current) === JSON.stringify(tags) && (tags.length || context.node.attrs.tags == null)) return null;
  return state.tr.setNodeMarkup(context.position, undefined, { ...context.node.attrs, ...questionContextChanges(context.node.attrs, { tags }), tags: tags.length ? tags : null });
}

/**
 * The question's tags with its year or grade set to `value`, as a tag the library's filters read (2024年, 九年级), or
 * left to its citation and paper for null. Other tags keep their order.
 */
export function chalkLeeContextTags(tags: readonly string[], kind: "year" | "grade", value: QuestionContextValue): string[] {
  const kept = tags.filter(tag => questionTagContext(tag)[kind] == null);
  return value == null || value === "" ? kept : [...kept, kind === "year" ? `${value}年` : questionGradeLabel(value)];
}

export function chalkLeeQuestionContextTransaction(state: EditorState, questionId: string, kind: "year" | "grade", value: QuestionContextValue) {
  const context = findChalkLeeQuestionContext(state.doc, questionId);
  if (!context) return null;
  const current: string[] = Array.isArray(context.node.attrs.tags) ? context.node.attrs.tags : [];
  const tags = chalkLeeContextTags(current, kind, value);
  const key = kind === "year" ? "yearUnset" : "gradeUnset";
  const unset = value === "" ? true : null;
  if (JSON.stringify(current) === JSON.stringify(tags) && (context.node.attrs[key] ?? null) === unset) return null;
  return state.tr.setNodeMarkup(context.position, undefined, { ...context.node.attrs, [key]: unset, tags: tags.length ? tags : null });
}
