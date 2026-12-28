import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import {
  chalkLeeCategoryName, chalkLeeCategoryNamed, chalkLeeCategoryNumbering, chalkLeeCategoryNumberingWith, chalkLeeCategoryNumberText, isChalkLeeCategory,
  type ChalkLeeDesign, type ChalkLeeQuestionCategory, type ChalkLeeStyleTable
} from "@chalklee/format";
import { markerExample, markerMatch, markerRuleFromExample, type MarkerRule } from "../../../shared/conversion/markerRules";
import { importPrintedCategory, importPrintedExampleLabel, importQuestionLabel, importWrittenExampleLabel, type ImportPrintedLabel } from "../../../shared/conversion/questionAnchors";
import { chalkLeeQuestionKindEnsured } from "../../../shared/document/classLooks";
import { chalkLeeNumberKeepingStart, chalkLeeQuestionNumbers } from "../../../shared/document/numbering";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeDocumentCategories } from "./questionCategories";
import { unalignedCalculations, type EqualsFinding } from "./equalsAlignment";
import { chalkLeeCleanupScan, type ChalkLeeCleanupKind } from "./cleanup";
import { chalkLeeBasisCandidates, chalkLeeBasisReader } from "./formatBases";
import { chalkLeeCategoryFromHeading, chalkLeePrintedCategories } from "./questionCategoryCursor";
import { chalkLeeTypeCoverage } from "./typeCoverage";
import { chalkLeePlaceAnswersOfMade, chalkLeePlaceWaitingIn, chalkLeeWaitingAnswers, chalkLeeWaitingIsSure, chalkLeeWaitingPlace, chalkLeeWaitingWords } from "./answerPlacing";
import { chalkLeeMakeMissedQuestions, chalkLeeMissedQuestions, type ChalkLeeMissedQuestion, type ChalkLeeOpensQuestion } from "./questionMarking";

/**
 * 整理：手打、粘贴或转换来的文档留下的几类毛病，各自落在纸上的一处——印着题号却还是正文的题、没放进题目的答案、像标题却还是正文的
 * 段落、题前印着“例1．”却还没定题类的题、多余的空格、多余的空行。整理模式把它们标在卷面上，可以一处一处改，也可以一次全改。
 */
export type ChalkLeeTidyGroup = "question" | "answer" | "equals" | "space" | "blank" | "heading" | "kind";

export const CHALKLEE_TIDY_GROUPS: readonly ChalkLeeTidyGroup[] = ["question", "answer", "equals", "space", "blank", "heading", "kind"];

const GROUP_NAMES: Readonly<Record<ChalkLeeTidyGroup, string>> = { question: "题目", answer: "答案", equals: "等号", space: "空格", blank: "空行", heading: "标题", kind: "分类" };
export const chalkLeeTidyGroupName = (group: ChalkLeeTidyGroup) => GROUP_NAMES[group];

/** A question printed on the paper that is still words: `from`/`to` are its blocks'. */
export type ChalkLeeTidyQuestion = { group: "question" } & ChalkLeeMissedQuestion;
/** Manual answers are reviewable alongside the others, but never part of a batch. */
export type ChalkLeeTidyAnswer = { group: "answer"; from: number; to: number; id: string; name: string; words: string; manual: boolean };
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
  /** The words stay in the question, which they are part of (解方程), so they are no label for its kind to print. */
  keepWords?: true;
  /**
   * The label the question is printed with (【例1】, 变式1-2), read whole: the class is written to print the same, and a
   * question it would number otherwise keeps this as its own number, so tidying never changes a number on the paper.
   */
  printed?: ImportPrintedLabel;
};
export type ChalkLeeTidyItem = ChalkLeeTidyQuestion | ChalkLeeTidyAnswer | EqualsFinding | ChalkLeeTidySpace | ChalkLeeTidyBlank | ChalkLeeTidyHeading | ChalkLeeTidyKind;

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
  const questions = chalkLeeMissedQuestions(doc);
  const items: ChalkLeeTidyItem[] = questions.map(item => ({ group: "question", ...item }));
  const waiting = chalkLeeWaitingAnswers(doc);
  // One whose question is still words goes in with that question, listed above.
  for (const answer of waiting) {
    const place = chalkLeeWaitingPlace(doc, answer);
    if (place?.words) continue;
    const manual = !place || !chalkLeeWaitingIsSure(doc, answer);
    const name = manual ? doc.nodeAt(answer.from)!.textContent : place.name;
    items.push({ group: "answer", from: answer.from, to: answer.to, id: answer.id, name, words: chalkLeeWaitingWords(answer), manual });
  }
  items.push(...unalignedCalculations(doc));
  for (const item of chalkLeeCleanupScan(doc).items) {
    if (item.kind === "blank") items.push({ group: "blank", from: item.from, to: item.to });
    else items.push({ group: "space", kind: item.kind, from: item.from, to: item.to, keep: item.keep, before: item.before, after: item.after });
  }
  for (const suggestion of chalkLeeTypeCoverage(doc).suggestions) {
    const node = doc.nodeAt(suggestion.position);
    const level = Number(/^heading-([1-6])$/.exec(suggestion.value)?.[1]);
    // A line that opens a question is no heading.
    if (!node || !level || [...questions, ...waiting].some(({ from, to }) => suggestion.position >= from && suggestion.position < to)) continue;
    items.push({
      group: "heading", from: suggestion.position, to: suggestion.position + node.nodeSize,
      id: suggestion.id, words: suggestion.words, level, reason: suggestion.reason
    });
  }
  items.push(...kindsOf(doc, choices.categories));
  return items.sort((left, right) => left.from - right.from || left.to - right.to);
}

/**
 * The kind a writing stands for, by name: 例1． is 例题 (it prints 例), 练1． 练习, as conversion reads them;
 * 练习1． or 跟踪训练1． the class printing that, or a usual word for it. A writing of a class the document does not
 * have yet (辨1．) says what the new class prints (辨析). Null for one that names none (A1．).
 */
export function chalkLeeTidyWritingCategory(writing: string, doc?: ProseMirrorNode): string | null {
  const styles = doc ? (doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles : undefined;
  const printed = importPrintedExampleLabel(writing);
  if (printed) {
    const word = importPrintedCategory(printed).category;
    const found = chalkLeeCategoryNamed(styles, word, doc ? chalkLeeDocumentCategories(doc) : []);
    return found === null ? word : chalkLeeCategoryName(styles, found);
  }
  const found = chalkLeeCategoryFromHeading(writing, doc ? chalkLeePrintedCategories(doc) : undefined);
  return found === null ? null : chalkLeeCategoryName(styles, found);
}

/** A word that names a class by itself, with no number after it: 【例题】, 练习：. 解方程： and 已知： open the words. */
const CLASS_WORD = /^[【\[〔]?(?:典型例题|典例|例题?|变式(?:训练|练习|演练|题)?|(?:跟踪|对点|针对|即时|巩固|课堂|随堂|当堂|拓展|迁移)(?:训练|练习|检测|演练|应用)|举一反三|练习?|作业|辨析?|拓展?)[】\]〕]?[:：]?$/u;

/** The words a question opens with, up to its first formula or picture, and where they start in the document. */
function openingOf(question: ProseMirrorNode, position: number): { text: string; from: number } | null {
  const region = question.firstChild, paragraph = region?.firstChild;
  if (region?.type.name !== "questionStem" && region?.type.name !== "questionMaterial" || paragraph?.type.name !== "paragraph") return null;
  let text = "", words = true;
  paragraph.forEach(child => { if (words && child.isText) text += child.text ?? ""; else words = false; });
  return { text, from: position + 3 };
}

/** The label a question is printed with, at the start of its words or as its own number: 例1, 【变式1-1】. */
function printedLabelOf(question: ProseMirrorNode, position: number): { printed: ImportPrintedLabel; marker: string; remove: { from: number; to: number } | null } | null {
  const opening = openingOf(question, position);
  const shown = opening ? importQuestionLabel(opening.text) : undefined, printed = shown && importPrintedExampleLabel(shown.label);
  if (opening && shown && printed) {
    const start = opening.text.indexOf(shown.label), end = start + shown.label.length;
    const spaces = /^[ \t\u3000]*/.exec(opening.text.slice(end))![0].length;
    return { printed, marker: shown.label, remove: { from: opening.from, to: opening.from + end + spaces } };
  }
  const number = question.attrs.number as { mode?: string; label?: string } | null;
  const label = number?.mode === "fixed" ? String(number.label ?? "").trim() : "", fixed = label ? importPrintedExampleLabel(label) : undefined;
  return fixed ? { printed: fixed, marker: label, remove: null } : null;
}

/**
 * The questions each writing marks: first those printed with a label that names their kind (例1, 【例1】, 变式1-1), then
 * those opening with another numbered writing or a word that names a kind. A numbered writing that names none (A1．) is
 * found once it runs on over several questions, so the teacher can say what it is; a word such as 解方程： is the
 * question's own and no writing at all.
 */
function kindsOf(doc: ProseMirrorNode, categories?: ReadonlyMap<string, string | null>): ChalkLeeTidyKind[] {
  const kinds: ChalkLeeTidyKind[] = [];
  const classOf = (writing: string) => categories?.has(writing) ? categories.get(writing) ?? null : chalkLeeTidyWritingCategory(writing, doc);
  const rules: MarkerRule[] = [];
  const writings = new Map<MarkerRule, { writing: string; category: string | null }>();
  for (const { marker: writing, count } of chalkLeeBasisCandidates(doc)) {
    const category = classOf(writing);
    const rule = chalkLeeTidyRule(writing, category ?? "例题");
    if (!rule || !categories?.get(writing) && (rule.number !== "none" ? !category && count < 2 : !category || !CLASS_WORD.test(writing))) continue;
    rules.push(rule);
    writings.set(rule, { writing, category });
  }
  const read = chalkLeeBasisReader(rules);
  const visit = (parent: ProseMirrorNode, start: number) => parent.forEach((node, offset) => {
    const position = start + offset;
    if (node.type.name === "box") { visit(node, position + 1); return; }
    if (node.type.name !== "question" && node.type.name !== "questionGroup") return;
    const label = isChalkLeeCategory(node.attrs.category) ? null : printedLabelOf(node, position);
    if (!label) {
      read(node, position, (match, rule) => {
        const { writing, category } = writings.get(rule)!;
        if (chalkLeeTidyWriting(match.marker) !== writing) return;
        kinds.push({
          group: "kind", from: position, to: position + node.nodeSize, writing, category,
          remove: match.remove, autoNumber: match.autoNumber, words: match.words
        });
      });
      return;
    }
    // 【变式1-1】 and 【变式2】 are one writing, as 例1 and 例2 are.
    const writing = (label.printed.sub === undefined ? chalkLeeTidyWriting(label.marker) : null) ?? importWrittenExampleLabel({ ...label.printed, number: 1, sub: undefined });
    const opening = openingOf(node, position);
    kinds.push({
      group: "kind", from: position, to: position + node.nodeSize, writing, category: classOf(writing), remove: label.remove,
      autoNumber: true, printed: label.printed,
      words: (opening && label.remove ? opening.text.slice(label.remove.to - opening.from) : opening?.text ?? "").trim().slice(0, 24)
    });
  });
  visit(doc, 0);
  return kinds;
}

/** The questions printed with a writing that names their kind, or might, on their own: what 整理 lists as 分类. */
export const chalkLeeTidyKinds = (doc: ProseMirrorNode): ChalkLeeTidyKind[] => kindsOf(doc);

/** A number after a writing, ended by its punctuation, a space or the words' end: 真题2． but not 解方程2x. */
const WRITTEN_NUMBER = /^(?:\d{1,3}|[一二三四五六七八九十]{1,3})(?=[.．、:：)）\]】〕]|[ \t\u3000]|$)/;
/** What closes a writing on the paper, whether or not the teacher typed it: 【真题再现】, 真题再现：. */
const WRITING_END = /^[ \t]*[】\]〕）)]?[ \t]*[.．、:：]?/;

/** Where a writing the teacher typed ends in a question's opening words, with the brackets, number and marks printed round it. */
function writingEnd(rule: MarkerRule, text: string): { end: number; numbered: boolean } | null {
  for (const start of [0, /^[ \t\u3000]*[【\[〔（(]/.exec(text)?.[0].length ?? 0]) {
    const found = markerMatch(rule, text.slice(start));
    if (!found) continue;
    let end = start + found.length;
    const number = rule.number === "none" ? WRITTEN_NUMBER.exec(text.slice(end))?.[0].length ?? 0 : 0;
    end += number;
    if (!rule.suffix) end += WRITING_END.exec(text.slice(end))![0].length;
    return { end, numbered: rule.number !== "none" || number > 0 };
  }
  return null;
}

/**
 * The questions opening with a writing the teacher typed, each set to `category` once tidied: 真题再现 finds 【真题再现】
 * and 真题再现： as well, and 真题 finds 真题1．. Unlike the writings found on the paper, these are whatever the teacher
 * says they are, so any words will do, and a question of another kind is found too.
 */
export function chalkLeeWritingKinds(doc: ProseMirrorNode, writing: string, category: string | null): ChalkLeeTidyKind[] {
  const rule = markerRuleFromExample("question", writing);
  if (!rule) return [];
  const typed = chalkLeeWritingWords(writing);
  const kinds: ChalkLeeTidyKind[] = [];
  const visit = (parent: ProseMirrorNode, start: number) => parent.forEach((node, offset) => {
    const position = start + offset;
    if (node.type.name === "box") { visit(node, position + 1); return; }
    if (node.type.name !== "question" && node.type.name !== "questionGroup") return;
    const opening = openingOf(node, position), text = opening?.text ?? "";
    const place = { group: "kind" as const, from: position, to: position + node.nodeSize, category };
    // A label conversion reads by itself (例1, 变式1-1) is set as it is when found on the paper.
    const label = printedLabelOf(node, position);
    if (label && label.printed.name === typed) {
      const after = opening && label.remove ? text.slice(label.remove.to - opening.from) : text;
      kinds.push({ ...place, writing: chalkLeeTidyWriting(label.marker) ?? label.marker, remove: label.remove, autoNumber: true, printed: label.printed, words: after.trim().slice(0, 24) });
      return;
    }
    const found = writingEnd(rule, text);
    if (opening && found) {
      const marker = text.slice(0, found.end).trim(), spaces = /^[ \t\u3000]*/.exec(text.slice(found.end))![0].length;
      kinds.push({
        ...place, writing: chalkLeeTidyWriting(marker) ?? marker, remove: { from: opening.from, to: opening.from + found.end + spaces },
        autoNumber: found.numbered, words: text.slice(found.end).trim().slice(0, 24)
      });
      return;
    }
    const number = node.attrs.number as { mode?: string; label?: string } | null;
    const fixed = number?.mode === "fixed" ? String(number.label ?? "").trim() : "";
    const named = fixed ? writingEnd(rule, fixed) : null;
    if (named?.numbered && named.end === fixed.length) kinds.push({ ...place, writing: chalkLeeTidyWriting(fixed) ?? fixed, remove: null, autoNumber: true, words: text.trim().slice(0, 24) });
  });
  visit(doc, 0);
  return kinds;
}

/**
 * The lines opening with a writing the teacher typed that are still words: 巧练1 where conversion knows no such label. A
 * line of the writing alone is a title over questions, not one.
 */
export function chalkLeeWritingWordLines(doc: ProseMirrorNode, writing: string): { opens: ChalkLeeOpensQuestion; places: readonly ChalkLeeMissedQuestion[] } {
  const rule = markerRuleFromExample("question", writing);
  const opens = (text: string) => { const found = rule && writingEnd(rule, text); return Boolean(found && text.slice(found.end).trim()); };
  return { opens, places: rule ? chalkLeeMissedQuestions(doc, opens) : [] };
}

/** The words of a writing without the brackets, number and marks round them: 真题 of 【真题1】, 真题再现 of 真题再现：. */
export function chalkLeeWritingWords(writing: string): string {
  const rule = markerRuleFromExample("question", writing);
  return rule ? bareWords(rule.prefix) : "";
}

const bareWords = (prefix: string) => prefix.trim().replace(/^[【\[〔（(]/, "").replace(/[】\]〕）):：.．、]+$/, "").trim();

/** Whether the teacher said how a class numbers its questions, or numbers some with it already: then it stays so. */
function numbersItself(doc: ProseMirrorNode, styles: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory): boolean {
  const own = styles?.categories?.[String(category)];
  if (own && (own.label !== undefined || own.brackets !== undefined || own.numberStyle !== undefined)) return true;
  let used = false;
  doc.descendants(node => {
    if (used) return false;
    if ((node.type.name === "question" || node.type.name === "questionGroup") && node.attrs.category === category) used = true;
    return !used;
  });
  return used;
}

/**
 * The paper tidied as these items say, in one undoable step: edits run from the end of the document back, and every
 * position is carried through the edits made so far, so an item inside another (spaces after a printed 例1．) and the
 * item around it both land where they should. An item the paper no longer has is left out.
 */
export function chalkLeeTidyTransaction(state: EditorState, items: readonly ChalkLeeTidyItem[]): Transaction | null {
  const transaction = state.tr;
  const { schema } = state;
  const ordered = [...items].sort((left, right) => right.from - left.from || right.to - left.to).filter(item => item.group !== "question" && item.group !== "answer");
  // Each 题类 a writing is set to, with the prefix and brackets the original prints it with: 练1． makes 练习 print 练1.
  const printedAs = new Map<ChalkLeeQuestionCategory, Map<string, { count: number; brackets: number; sub: boolean }>>();
  // The questions printed with a label of their own, which stays theirs unless the class prints the same.
  const labelled: Array<{ id: string; category: ChalkLeeQuestionCategory; label: string }> = [];
  // A name is the document's kind of that name, or takes a kind of its own (变式 the fourth) written into the sheet.
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const before = layout?.styles;
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  let styles = before, css = design?.css ?? "";
  const taken = chalkLeeDocumentCategories(state.doc);
  const kinds = new Map<string, ChalkLeeQuestionCategory | null>();
  const kindOf = (name: string) => {
    if (!kinds.has(name)) {
      const ensured = chalkLeeQuestionKindEnsured({ table: styles, css }, name, [...taken, ...[...kinds.values()].filter(kind => kind !== null)]);
      if (ensured) ({ table: styles, css } = ensured);
      kinds.set(name, ensured?.category ?? null);
    }
    return kinds.get(name) ?? null;
  };
  for (const item of ordered) {
    const map = transaction.mapping;
    if (item.group === "equals") {
      const { pos, deleted } = map.mapResult(item.from);
      const node = transaction.doc.nodeAt(pos);
      if (!deleted && (node?.type.name === "paragraph" || node?.type.name === "blockMath")) transaction.setNodeAttribute(pos, "alignEquals", "start");
      continue;
    }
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
    const rule = item.printed ? undefined : markerRuleFromExample("question", item.writing);
    const prefix = item.printed ? importPrintedCategory(item.printed).label : rule && bareWords(rule.prefix);
    if (prefix !== undefined && !item.keepWords) {
      const ways = printedAs.get(category) ?? new Map<string, { count: number; brackets: number; sub: boolean }>();
      const way = ways.get(prefix) ?? { count: 0, brackets: 0, sub: false };
      const brackets = item.printed ? item.printed.brackets : /^[【\[〔]/.test(rule!.prefix);
      ways.set(prefix, { count: way.count + 1, brackets: way.brackets + (brackets ? 1 : 0), sub: way.sub || item.printed?.sub !== undefined });
      printedAs.set(category, ways);
    }
    if (item.remove) {
      const from = map.map(item.remove.from, 1), to = map.map(item.remove.to, -1);
      if (to > from) transaction.delete(from, to);
      // A label printed on a line of its own leaves no empty line behind.
      const $line = transaction.doc.resolve(transaction.mapping.map(item.remove.from, -1));
      if ($line.parent.type.name === "paragraph" && !$line.parent.content.size && $line.node(-1).childCount > 1) transaction.delete($line.before(), $line.after());
    }
    const position = transaction.mapping.map(item.from);
    const question = transaction.doc.nodeAt(position);
    if (!question || (question.type.name !== "question" && question.type.name !== "questionGroup")) continue;
    // A label written in the words of a question that shows no number (例1 in its text) was its number: taken out of the
    // words, it is shown as one, or the question would lose it.
    const shown = question.attrs.number?.mode !== "none" || Boolean(item.remove);
    const label = item.printed && shown ? importWrittenExampleLabel(item.printed) : null;
    if (label) labelled.push({ id: String(question.attrs.id ?? ""), category, label });
    transaction.setNodeMarkup(position, undefined, {
      ...question.attrs,
      category,
      // 纸上的编号交给题类自己数。
      number: label ? { mode: "fixed", label } : shown && (item.autoNumber || question.attrs.number?.mode === "none")
        ? chalkLeeNumberKeepingStart({ mode: "auto" }, question.attrs.number) : question.attrs.number
    });
  }
  // A 题类 new to the document is written into its style sheet as most of its questions print it; one the teacher numbers
  // some way already keeps it.
  for (const [category, ways] of printedAs) {
    if (numbersItself(state.doc, before, category)) continue;
    const [prefix, way] = [...ways].sort((left, right) => right[1].count - left[1].count)[0];
    styles = chalkLeeCategoryNumberingWith(styles, category, {
      ...(prefix ? { label: prefix } : {}),
      ...(way.brackets * 2 > way.count ? { brackets: true } : {}),
      ...([...ways.values()].some(item => item.sub) ? { numberStyle: "sub" as const } : {})
    });
    // 练1 is of 练习 whatever it prints.
    const name = [...kinds].find(([, kind]) => kind === category)?.[0];
    if (name && name !== chalkLeeCategoryName(styles, category) && !/^.+类题?$/u.test(name)) styles = chalkLeeCategoryNumberingWith(styles, category, { kind: name });
  }
  if (design && css !== (design.css ?? "")) transaction.setDocAttribute("runtimeDesign", { ...design, css });
  const current = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (current && styles !== before) transaction.setDocAttribute("runtimeLayout", { ...current, ...(styles ? { styles } : {}) });
  // A question its class numbers as printed leaves the number to it, so one added later is counted in.
  if (labelled.length) {
    const table = current ? styles : undefined;
    const counts = chalkLeeQuestionNumbers((transaction.doc.toJSON().content ?? []) as unknown[], { styles: table }).categories;
    const same = new Set(labelled.filter(({ id, category, label }) => {
      const count = counts.get(id), look = chalkLeeCategoryNumbering(table, category);
      return count && look && chalkLeeCategoryNumberText(look, count.count, count.lead) === label;
    }).map(({ id }) => id));
    const places: Array<{ position: number; node: ProseMirrorNode }> = [];
    transaction.doc.descendants((node, position) => {
      if (node.type.name === "question" || node.type.name === "questionGroup") {
        if (same.has(String(node.attrs.id ?? ""))) places.push({ position, node });
        return false;
      }
      return node.type.name === "box";
    });
    for (const { position, node } of places) transaction.setNodeMarkup(position, undefined, { ...node.attrs, number: { mode: "auto" } });
  }
  // What is still words becomes questions last, with the spaces in them tidied.
  // The answers a conversion left waiting for them go in with them, and those whose question is there already.
  const made = chalkLeeMakeMissedQuestions(transaction, items.filter(item => item.group === "question"));
  chalkLeePlaceAnswersOfMade(transaction, made);
  const answers = new Set(items.flatMap(item => item.group === "answer" && !item.manual ? [item.id] : []));
  if (answers.size) chalkLeePlaceWaitingIn(transaction, answers);
  if (!transaction.docChanged) return null;
  if (state.selection.from <= transaction.doc.content.size) transaction.setSelection(state.selection.map(transaction.doc, transaction.mapping));
  // Its own step: undo takes back this tidying alone, never the typing just before it.
  return closeHistory(transaction);
}
