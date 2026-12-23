import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { isChalkLeeCategory, isChalkLeeCategoryName } from "@chalklee/format";
import { markerExample, markerFromLine, markerRegExp, markerRuleFromExample, type MarkerRule } from "../../../shared/conversion/markerRules";

/** 一条依据落在哪道题上：原稿是怎么写的，整理后是哪一类题、纸上的编号怎么来。 */
export type ChalkLeeBasisMatch = {
  /** The question it marks. */
  id: string;
  /** Where the question starts in the document. */
  position: number;
  /** The 题类 the marker stands for, by name: conversion marks are kept by the names teachers give them. */
  category: string;
  /** The marker as printed, such as 例题1．. */
  marker: string;
  /** Where the marker is written in the text, so it can be deleted; null when only the typed number names it. */
  remove: { from: number; to: number } | null;
  /** Whether the paper numbers the question itself afterwards — the printed number leaves with the marker. */
  autoNumber: boolean;
  /** The words after the marker, for the preview. */
  words: string;
};

/** 依据只按题目匹配：标了题类的规则才算得上一条依据。 */
function usableRules(rules: readonly MarkerRule[]) {
  return rules.filter(rule => rule.kind === "question" && isChalkLeeCategoryName(rule.category));
}

/**
 * The marker of a question, read where the question's own words begin: the first paragraph of its stem. A document
 * converted with typed numbers ("例1" as the question's number, no such words) is named by its number instead.
 */
function firstParagraphOf(question: ProseMirrorNode): { node: ProseMirrorNode; from: number } | null {
  const stem = question.firstChild;
  if (stem?.type.name !== "questionStem") return null;
  const paragraph = stem.firstChild;
  if (paragraph?.type.name !== "paragraph") return null;
  return { node: paragraph, from: 3 };
}

/** The spaces after a marker, which leave with it: 例题1． 解方程 reads 解方程 once the marker goes. */
const TRAILING_SPACE = /^[ \t\u3000]*/;

/** Compile the rules once per scan and read each question's first paragraph
 * only once. Different spellings can match the same opening. */
export function chalkLeeBasisReader(rules: readonly MarkerRule[]) {
  const usable = usableRules(rules).map(rule => ({ rule, text: markerRegExp(rule), number: markerRegExp(rule, false) }));
  return (question: ProseMirrorNode, position: number, accept: (match: ChalkLeeBasisMatch, rule: MarkerRule, length: number) => void) => {
    if (!usable.length || question.type.name !== "question") return;
    const paragraph = firstParagraphOf(question);
    const text = paragraph?.node.textContent ?? "";
    const number = question.attrs.number as { mode?: string; label?: string } | null;
    const label = number?.mode === "fixed" ? String(number.label ?? "").trim() : "";
    for (const pattern of usable) {
      const { rule } = pattern;
      const printed = pattern.text?.exec(text)?.[0] ?? "";
      const marker = printed.trim();
      // A number typed as it prints, 例1, has no text to delete.
      if (!marker && (!label || pattern.number?.exec(label)?.[0].trim() !== label)) continue;
      const from = position + (paragraph?.from ?? 0);
      const length = marker ? printed.length : 0;
      const rest = text.slice(length);
      accept({
        id: String(question.attrs.id ?? ""), position, category: rule.category!,
        marker: marker || label, autoNumber: rule.number !== "none",
        remove: !marker || rule.removeText === false ? null : { from, to: from + length + TRAILING_SPACE.exec(rest)![0].length },
        words: rest.trim().slice(0, 24)
      }, rule, length);
    }
  };
}

/**
 * Every question the basis table would mark, in reading order, before anything is changed: a question whose stem
 * opens with a marker set to a 题类, or one whose typed number is that marker. Among markers that both fit, the
 * longest one wins, so 【例题】 is not read as 【例】.
 */
export function chalkLeeBasisMatches(doc: ProseMirrorNode, rules: readonly MarkerRule[]): ChalkLeeBasisMatch[] {
  const read = chalkLeeBasisReader(rules);
  const matches: ChalkLeeBasisMatch[] = [];
  const consider = (question: ProseMirrorNode, position: number) => {
    let best: ChalkLeeBasisMatch | undefined, longest = -1;
    read(question, position, (match, _rule, length) => {
      if (length <= longest) return;
      longest = length;
      best = match;
    });
    if (best) matches.push(best);
  };
  // Top-level questions, and those a box holds: a group's subquestions are numbered by their group, not by a marker.
  const visit = (parent: ProseMirrorNode, start: number) => {
    parent.forEach((child, offset) => {
      const position = start + offset;
      if (child.type.name === "question") consider(child, position);
      else if (child.type.name === "box") visit(child, position + 1);
    });
  };
  visit(doc, 0);
  return matches;
}

/** 原稿上一再出现的开头写法，老师写依据时不用照着抄一遍。 */
export type ChalkLeeBasisCandidate = { marker: string; count: number };

/**
 * 原稿的题前面反复印着什么：每道题开头那几字里认一个标记，把题号归一后数一数哪种最多（例1．和例2．算同一种）。
 * 只有题号的“1.”不算——它说的是任何一道编号的题，不该拿来当一类题的依据。
 */
export function chalkLeeBasisCandidates(doc: ProseMirrorNode, known: readonly string[] = []): ChalkLeeBasisCandidate[] {
  const seen = new Set(known.map(marker => marker.trim()).filter(Boolean));
  const counts = new Map<string, number>();
  const take = (question: ProseMirrorNode) => {
    // A question that already says its kind has nothing left to tidy.
    if (isChalkLeeCategory(question.attrs.category)) return;
    // A number typed as it prints (例1, 练1), as conversion writes a printed label, names the question just as well.
    const number = question.attrs.number as { mode?: string; label?: string } | null;
    const label = number?.mode === "fixed" ? String(number.label ?? "").trim() : "";
    const marker = markerFromLine(firstParagraphOf(question)?.node.textContent ?? "") || (/^[^\d\s]+\d+$/.test(label) ? label : "");
    const rule = marker && markerRuleFromExample("question", marker);
    if (!rule) return;
    const example = markerExample(rule);
    if (seen.has(example)) return;
    counts.set(example, (counts.get(example) ?? 0) + 1);
  };
  const visit = (parent: ProseMirrorNode) => parent.forEach(child => {
    if (child.type.name === "question" || child.type.name === "questionGroup") take(child);
    else if (child.type.name === "box") visit(child);
  });
  visit(doc);
  return [...counts].map(([marker, count]) => ({ marker, count }))
    .sort((left, right) => right.count - left.count || left.marker.localeCompare(right.marker, "zh-CN"));
}
