import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { chalkLeeCategoryEnsured, chalkLeeCategoryName, chalkLeeCategoryNamed, chalkLeeCategoryNumberingWith, type ChalkLeeQuestionCategory } from "@chalklee/format";
import { markerExample, markerRuleFromExample, type MarkerRule } from "../../../shared/conversion/markerRules";
import { importPrintedCategory, importPrintedExampleLabel } from "../../../shared/conversion/questionAnchors";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeDocumentCategories } from "./questionCategories";
import { chalkLeeCleanupScan, type ChalkLeeCleanupKind } from "./cleanup";
import { chalkLeeBasisCandidates, chalkLeeBasisMatches } from "./formatBases";
import { chalkLeeCategoryFromHeading, chalkLeePrintedCategories } from "./questionCategoryCursor";
import { chalkLeeTypeCoverage } from "./typeCoverage";

/**
 * 整理：手打或粘贴来的文档留下的几类毛病，各自落在纸上的一处——多余的空格、多余的空行、像标题却还是正文的段落、
 * 题前印着“例1．”却还没定题类的题。整理模式把它们标在卷面上，可以一处一处改，也可以一次全改。
 */
export type ChalkLeeTidyGroup = "space" | "blank" | "heading" | "kind";

export const CHALKLEE_TIDY_GROUPS: readonly ChalkLeeTidyGroup[] = ["space", "blank", "heading", "kind"];

const GROUP_NAMES: Readonly<Record<ChalkLeeTidyGroup, string>> = { space: "空格", blank: "空行", heading: "标题", kind: "分类" };
export const chalkLeeTidyGroupName = (group: ChalkLeeTidyGroup) => GROUP_NAMES[group];

/** A run of spaces to clear, or to fold into one. */
export type ChalkLeeTidySpace = {
  group: "space"; kind: Exclude<ChalkLeeCleanupKind, "blank">;
  from: number; to: number; keep: number; before: string; after: string;
};
/** A blank paragraph after another one. */
export type ChalkLeeTidyBlank = { group: "blank"; from: number; to: number };
/** A body paragraph that reads like a head: `from` is where it starts, `to` where it ends. */
export type ChalkLeeTidyHeading = {
  group: "heading"; from: number; to: number;
  /** The paragraph's own id, which a review by ChalkLee AI is keyed by. */
  id: string; words: string; level: number; reason: string;
};
/** A question printed with a writing such as 例1．: `from`/`to` are the question's. */
export type ChalkLeeTidyKind = {
  group: "kind"; from: number; to: number;
  /** The writing, the same for every question printed alike (例1． and 例2． are 例1．). */
  writing: string;
  /**
   * The 题类 the writing stands for, by name (例题, 跟踪训练): the document's kind of that name, or a new one, once
   * tidied. Null until the teacher says, for a writing that names none.
   */
  category: string | null;
  /** The printed words to leave the text with the writing; null when the typed number is the writing. */
  remove: { from: number; to: number } | null;
  autoNumber: boolean;
  words: string;
};
export type ChalkLeeTidyItem = ChalkLeeTidySpace | ChalkLeeTidyBlank | ChalkLeeTidyHeading | ChalkLeeTidyKind;

/** What the paper is tidied by: each writing's kind, as the teacher or the workspace says it, before any guess. */
export type ChalkLeeTidyChoices = { categories?: ReadonlyMap<string, string | null> };

/** The writing a printed marker or typed number belongs to: 例2． is the writing 例1．. */
export function chalkLeeTidyWriting(marker: string): string | null {
  const rule = markerRuleFromExample("question", marker.trim(), "tidy");
  return rule ? markerExample(rule) : null;
}

/** The 题目 marker rule a writing set to a kind makes: conversion follows it from then on. */
export function chalkLeeTidyRule(writing: string, category: string): MarkerRule | null {
  const rule = markerRuleFromExample("question", writing);
  return rule ? { ...rule, category } : null;
}

/** Everything there is to tidy on the paper, in reading order. Reads only; nothing is changed. */
export function chalkLeeTidyFindings(doc: ProseMirrorNode, choices: ChalkLeeTidyChoices = {}): ChalkLeeTidyItem[] {
  const items: ChalkLeeTidyItem[] = [];
  for (const item of chalkLeeCleanupScan(doc).items) {
    if (item.kind === "blank") items.push({ group: "blank", from: item.from, to: item.to });
    else items.push({ group: "space", kind: item.kind, from: item.from, to: item.to, keep: item.keep, before: item.before, after: item.after });
  }
  for (const suggestion of chalkLeeTypeCoverage(doc).suggestions) {
    const node = doc.nodeAt(suggestion.position);
    const level = Number(/^heading-([1-6])$/.exec(suggestion.value)?.[1]);
    if (!node || !level) continue;
    items.push({
      group: "heading", from: suggestion.position, to: suggestion.position + node.nodeSize,
      id: suggestion.id, words: suggestion.words, level, reason: suggestion.reason
    });
  }
  items.push(...kindsOf(doc, choices.categories));
  return items.sort((left, right) => left.from - right.from || left.to - right.to);
}

/**
 * The class a writing stands for, by name: 例1． is 二类题 (it prints 例), 练1． 三类题, as conversion reads them;
 * 练习1． or 跟踪训练1． the class printing that, or a usual word for it. A writing of a class the document does not
 * have yet (辨1．) says what the new class prints (辨析). Null for one that names none (A1．).
 */
export function chalkLeeTidyWritingCategory(writing: string, doc?: ProseMirrorNode): string | null {
  const styles = doc ? (doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles : undefined;
  const printed = importPrintedExampleLabel(writing);
  if (printed) {
    const word = importPrintedCategory(printed.name).category;
    const found = chalkLeeCategoryNamed(styles, word, doc ? chalkLeeDocumentCategories(doc) : []);
    return found === null ? word : chalkLeeCategoryName(styles, found);
  }
  const found = chalkLeeCategoryFromHeading(writing, doc ? chalkLeePrintedCategories(doc) : undefined);
  return found === null ? null : chalkLeeCategoryName(styles, found);
}

/** Whether a word a writing is set to is one of the document's classes (二类题), not the prefix of a new one. */
export const chalkLeeTidyIsClassName = (word: string) => /^.+类题$/u.test(word);

/**
 * The questions each writing marks. A writing that names no kind (A1．) is still found, so the teacher can say what it
 * is; until then it marks questions under a stand-in kind that is never written.
 */
function kindsOf(doc: ProseMirrorNode, categories?: ReadonlyMap<string, string | null>): ChalkLeeTidyKind[] {
  const writings = chalkLeeBasisCandidates(doc).map(candidate => {
    const category = categories?.has(candidate.marker) ? categories.get(candidate.marker) ?? null : chalkLeeTidyWritingCategory(candidate.marker, doc);
    return { writing: candidate.marker, category };
  });
  const kinds: ChalkLeeTidyKind[] = [];
  for (const { writing, category } of writings) {
    const rule = chalkLeeTidyRule(writing, category ?? "二类题");
    if (!rule) continue;
    for (const match of chalkLeeBasisMatches(doc, [rule])) {
      const node = doc.nodeAt(match.position);
      // Another writing that fits the same question longer has it already (【例题】 over 【例】).
      if (!node || chalkLeeTidyWriting(match.marker) !== writing) continue;
      kinds.push({
        group: "kind", from: match.position, to: match.position + node.nodeSize, writing, category,
        remove: match.remove, autoNumber: match.autoNumber, words: match.words
      });
    }
  }
  return kinds;
}

/**
 * The paper tidied as these items say, in one undoable step: edits run from the end of the document back, and every
 * position is carried through the edits made so far, so an item inside another (spaces after a printed 例1．) and the
 * item around it both land where they should. An item the paper no longer has is left out.
 */
export function chalkLeeTidyTransaction(state: EditorState, items: readonly ChalkLeeTidyItem[]): Transaction | null {
  const transaction = state.tr;
  const { schema } = state;
  const ordered = [...items].sort((left, right) => right.from - left.from || right.to - left.to);
  // Each 题类 a writing is set to, with the prefix and brackets the original prints it with: 练1． makes 练习 print 练1.
  const printedAs = new Map<ChalkLeeQuestionCategory, { name: string; label: string; brackets: boolean }>();
  // A name is the document's kind of that name, or takes a kind of its own (变式 the fourth) written into the sheet.
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const before = layout?.styles;
  let styles = before;
  const taken = chalkLeeDocumentCategories(state.doc);
  const kinds = new Map<string, ChalkLeeQuestionCategory | null>();
  const kindOf = (name: string) => {
    if (!kinds.has(name)) {
      const ensured = chalkLeeCategoryEnsured(styles, name, [...taken, ...[...kinds.values()].filter(kind => kind !== null)]);
      if (ensured) styles = ensured.table;
      kinds.set(name, ensured?.category ?? null);
    }
    return kinds.get(name) ?? null;
  };
  for (const item of ordered) {
    const map = transaction.mapping;
    if (item.group === "space" || item.group === "blank") {
      const from = map.mapResult(item.from, 1), to = map.mapResult(item.to, -1);
      if (from.deleted && to.deleted || to.pos <= from.pos) continue;
      if (item.group === "blank") {
        const node = transaction.doc.nodeAt(from.pos);
        if (!node || node.type.name !== "paragraph" || node.textContent.trim()) continue;
        transaction.delete(from.pos, from.pos + node.nodeSize);
      } else if (item.keep) transaction.insertText(" ", from.pos, to.pos);
      else transaction.delete(from.pos, to.pos);
      continue;
    }
    if (item.group === "heading") {
      const position = map.map(item.from);
      const node = transaction.doc.nodeAt(position);
      if (node?.type.name !== "paragraph") continue;
      transaction.setNodeMarkup(position, schema.nodes.heading, { ...node.attrs, level: item.level, listType: null, listStart: null }, node.marks);
      continue;
    }
    const category = item.category ? kindOf(item.category) : null;
    if (!item.category || category === null) continue;
    const rule = markerRuleFromExample("question", item.writing);
    if (rule && !printedAs.has(category)) printedAs.set(category, { name: item.category, label: rule.prefix.replace(/^[【\[〔]/, "").trim(), brackets: /^[【\[〔]/.test(rule.prefix) });
    if (item.remove) {
      const from = map.map(item.remove.from, 1), to = map.map(item.remove.to, -1);
      if (to > from) transaction.delete(from, to);
    }
    const position = transaction.mapping.map(item.from);
    const question = transaction.doc.nodeAt(position);
    if (!question || (question.type.name !== "question" && question.type.name !== "questionGroup")) continue;
    transaction.setNodeMarkup(position, undefined, {
      ...question.attrs,
      category,
      // 纸上的编号交给题类自己数；原本不显示题号的仍然不显示。
      number: item.autoNumber && question.attrs.number?.mode !== "none" ? { mode: "auto" } : question.attrs.number
    });
  }
  // A 题类 new to the document is written into its style sheet as printed; one it has keeps what the teacher set.
  if (layout && printedAs.size) {
    for (const [category, printed] of printedAs) {
      if (before?.categories?.[String(category)]) continue;
      styles = chalkLeeCategoryNumberingWith(styles, category, {
        ...(printed.label ? { label: printed.label } : {}),
        ...(printed.brackets ? { brackets: true } : {})
      });
    }
    const current = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
    if (current && styles !== before) transaction.setDocAttribute("runtimeLayout", { ...current, ...(styles ? { styles } : {}) });
  }
  if (!transaction.docChanged) return null;
  if (state.selection.from <= transaction.doc.content.size) transaction.setSelection(state.selection.map(transaction.doc, transaction.mapping));
  // Its own step: undo takes back this tidying alone, never the typing just before it.
  return closeHistory(transaction);
}
