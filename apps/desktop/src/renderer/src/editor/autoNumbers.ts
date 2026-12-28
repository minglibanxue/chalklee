import { Extension } from "@tiptap/core";
import { removedPaperQuestions } from "./questionNumberStep";
import { changesOnlyPictures } from "./blockContent";
import { reuseQuestionNumbers } from "./questionNames";
import { blockDecorationSet, blockDecorationView } from "./blockDecorations";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { paperRangeOrigin } from "./paperRange";
import { chalkLeeQuestionBodyEdit, placedPictureLine } from "./paragraphEdits";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { CHALKLEE_BADGE_GAP, CHALKLEE_CIRCLED_NUMBER_MAX, chalkLeeQuestionCategoryOf, isChalkLeeNumberedCategory, chalkLeeCategoryBadgeIsTwoPart, chalkLeeCategoryBadgeSplit, chalkLeeCategoryFixedName, chalkLeeCategoryNumberParts, chalkLeeCategoryNumberWrapper, chalkLeeQuestionNumbering, chalkLeeGroupContinuesNumbers, chalkLeeQuestionCounter, chalkLeeQuestionNumberColumnPt, chalkLeeQuestionNumberLook, type ChalkLeeCategoryCount, type ChalkLeeFrameNumber, type ChalkLeeQuestionNumbering, type ChalkLeeQuestionOwnLook } from "@chalklee/format";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { isChalkLeeColumnStart } from "./columnStart";
import { chalkLeeQuestionRoomStyle } from "./questionRoomStyle";

const NUMBERED_NODES = new Set(["question", "questionGroup"]);

type NumberMark = Parameters<typeof Decoration.node>;
const paperNumbers = new WeakMap<ProseMirrorNode, NumberMark[]>();

/**
 * question-numbers.css reads the counts from their attributes with a typed attr(), which Safari does not have: every
 * question there would be 0. Where it is missing, the counts are written on the question as well.
 */
function chalkLeeNumberStyles(count: number | undefined, category: ChalkLeeCategoryCount | null): string[] {
  return [
    count === undefined ? "" : `--chalklee-number-value: ${count}`,
    category ? `--chalklee-category-value: ${category.count}` : "",
    category && category.lead !== null ? `--chalklee-category-lead: ${category.lead}` : ""
  ].filter(Boolean);
}

/**
 * Automatic question numbers, computed from each question's position among its
 * siblings (top level with boxes counted through, or within a group's subquestions) the same way the CSS
 * counter counts them. Each number is exposed as `--chalklee-number-value` on the
 * question's outer element; the paper's numbering decides how it is written.
 */
export function chalkLeeAutoNumberDecorations(doc: ProseMirrorNode) {
  const decorations: Decoration[] = [];
  const origin = paperRangeOrigin(doc);
  if (!origin) {
    collectNumbers(doc, (from, to, attrs, spec) => decorations.push(Decoration.node(from, to, attrs, spec)));
  } else {
    // Keep full counter semantics for numbered boxes and groups. Reuse the
    // paper index when moving the view. An edited range only needs its
    // unchanged prefix and the first successor for inter-block spacing.
    const { paper, initial, offset, from, to } = origin;
    const end = offset + doc.content.size;
    const add = (start: number, stop: number, attrs: NumberMark[2], spec?: NumberMark[3]) => {
      if (start >= offset && stop <= end) decorations.push(Decoration.node(start - offset, stop - offset, attrs, spec));
    };
    if (doc === initial) {
      let marks = paperNumbers.get(paper);
      if (!marks) {
        const index: NumberMark[] = [];
        collectNumbers(paper, (...args) => index.push(args));
        paperNumbers.set(paper, marks = index);
      }
      // The traversal finishes each root block before visiting the next.
      // Both boundaries are between blocks, including for nested marks.
      let low = 0, high = marks.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (marks[mid][0] < offset) low = mid + 1;
        else high = mid;
      }
      for (let i = low; i < marks.length && marks[i][0] < end; i++) add(...marks[i]);
    } else {
      const blocks = paper.content.content;
      collectNumbers(doc.copy(Fragment.fromArray([
        ...blocks.slice(0, from), ...doc.content.content, ...blocks.slice(to, to + 1)
      ])), add);
    }
  }
  return blockDecorationSet(doc, decorations);
}

function collectNumbers(doc: ProseMirrorNode, add: (...args: NumberMark) => void) {
  // 变式1-1 counts after the question it follows: the 题类 that do are in the document's style sheet.
  const counter = chalkLeeQuestionCounter({ styles: doc.attrs.runtimeLayout?.styles });
  const counted = (node: ProseMirrorNode) => ({ type: node.type.name, attrs: node.attrs });
  const countsRead = globalThis.CSS?.supports?.("width", "attr(data-width type(<length>))") ?? true;
  // The number each subquestion takes that goes on with the paper's, which its answers open with: "33." under 33.
  const continued = new Map<string, number>();
  const numberSolutions = (parent: ProseMirrorNode, contentStart: number) => parent.forEach((part, offset) => {
    const place = part.type.name === "questionSolution" ? continued.get(String(part.attrs.questionId)) : undefined;
    const at = contentStart + offset;
    if (place !== undefined) add(at, at + part.nodeSize, { "data-solution-place": String(place), style: `--chalklee-solution-place: ${place}` });
  });
  const visit = (parent: ProseMirrorNode, contentStart: number, next: (node: ProseMirrorNode) => number | null, paper: boolean) => {
    parent.forEach((child, offset, index) => {
      const position = contentStart + offset;
      if (NUMBERED_NODES.has(child.type.name)) {
        const handle = counted(child);
        const count = next(child);
        // 题类自带编号：例题数例1、例2，练习从练习1重数；题类由文档的样式表决定怎么写。
        const categoryCount = counter.category(handle);
        // The question a numbered box names (例1) shows no number of the paper's: the box's title says it. A question
        // of a class is numbered before its stem, framed or not: its frame's title is the question's own.
        const framed = paper ? counter.frame(handle) : null;
        if (framed) add(position, position + child.nodeSize, { "data-frame-number": String(framed.count) }, { frameNumber: framed });
        // A teacher's own number on a question of a class, before its stem as the class writes it.
        const categoryFixed = framed || !categoryCount ? null : classFixedNumber(doc, child, categoryCount);
        if (categoryFixed) add(position, position + child.nodeSize, {}, { categoryFixed });
        const autoNumber = count !== null && ["auto", "continue"].includes(child.attrs.number?.mode ?? "auto") ? count : undefined;
        const attrs: Record<string, string> = {};
        if (autoNumber !== undefined) {
          attrs["data-chalklee-auto-number"] = String(autoNumber);
          if (autoNumber > CHALKLEE_CIRCLED_NUMBER_MAX) attrs["data-number-large"] = "true";
        }
        if (categoryCount) {
          attrs["data-chalklee-category-count"] = String(categoryCount.count);
          if (categoryCount.lead !== null) attrs["data-chalklee-category-lead"] = String(categoryCount.lead);
        }
        const styles = countsRead ? [] : chalkLeeNumberStyles(autoNumber, categoryCount);
        // Page spacers and the gap cursor can come and go between siblings without changing their spacing.
        const beside = paper ? parent.maybeChild(index + 1) : null;
        // Nor does a later column's start, which what follows can have passed.
        const following = isChalkLeeColumnStart(beside) ? parent.maybeChild(index + 2) : beside;
        if (following && NUMBERED_NODES.has(following.type.name)) {
          attrs["data-following-block"] = "question";
          // A class with a 题间距 of its own has it here, before its questions.
          const followingClass = chalkLeeQuestionCategoryOf(following.attrs.category);
          if (isChalkLeeNumberedCategory(followingClass)) attrs["data-following-category"] = String(followingClass);
          const space = (following.attrs.ownLook as ChalkLeeQuestionOwnLook | null)?.spaceBeforePt;
          if (space !== undefined) styles.push(`--chalklee-following-space: ${space}pt`);
        }
        if (parent.type.name === "doc" && following?.type.name === "heading" && following.attrs.level <= 3) attrs["data-following-block"] = "heading";
        const room = chalkLeeQuestionRoomStyle(child);
        if (room) { attrs["data-question-room"] = child.attrs.runtimeClassFrame ? "framed" : ""; styles.push(room); }
        if (styles.length) attrs.style = styles.join("; ");
        if (Object.keys(attrs).length) add(position, position + child.nodeSize, attrs, { autoNumber });
      }
      // Questions in a box continue the numbers around it; a group's subquestions count from 1, or on from the paper's.
      if (child.type.name === "box") {
        const children: Array<ReturnType<typeof counted>> = [];
        child.forEach(inner => { children.push(counted(inner)); });
        // A box its title numbers shows its count after the title, as 例1.
        const numbered = paper ? counter.box(counted(child), children) : null;
        if (numbered) add(position, position + child.nodeSize, { "data-frame-number": String(numbered.count) }, { boxNumber: numbered });
        visit(child, position + 1, next, paper);
      }
      if (child.type.name === "questionGroup") {
        const sub = counter.group(counted(child)), continues = chalkLeeGroupContinuesNumbers(counted(child));
        child.forEach((part, partOffset) => {
          if (part.type.name === "subQuestionList") visit(part, position + 1 + partOffset + 1, question => {
            const place = sub();
            if (continues && (question.attrs.number?.mode ?? "auto") === "auto") continued.set(String(question.attrs.id), place);
            return place;
          }, false);
        });
        if (continues) numberSolutions(child, position + 1);
      }
      // So are their copies collected at the end of the paper.
      if (child.type.name === "outputAppendix" && continued.size) child.forEach((entry, entryOffset) => numberSolutions(entry, position + 1 + entryOffset + 1));
    });
  };
  visit(doc, 0, child => counter.next(counted(child)), true);
}

/** The number a question of a framed class prints on its frame's title (例1, 【变式1-1】), as its class writes it. */
/**
 * A teacher's own number on a question of a class, as printed, and where a number drawn in two parts changes colour: its
 * words and the rest, written apart in two colours.
 */
export type ChalkLeeCategoryFixed = { text: string; split: string; words: string; rest: string };

/**
 * The number a question of a class prints for a number of its own, with its class's 【】; drawn in two parts (双色, 斜标),
 * with the gap between its words and its number where the colours meet.
 */
function classFixedNumber(doc: ProseMirrorNode, question: ProseMirrorNode, counted: ChalkLeeCategoryCount): ChalkLeeCategoryFixed | null {
  const kept = question.attrs.number as { mode?: string; label?: unknown } | null;
  const written = kept?.mode === "fixed" ? String(kept.label ?? "").trim() : "";
  const look = written ? chalkLeeQuestionNumbering((doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles, question.attrs) : null;
  if (!look) return null;
  const { open, close } = chalkLeeCategoryNumberWrapper(look);
  const { prefix, number } = chalkLeeCategoryNumberParts(look, chalkLeeCategoryFixedName(look, written, counted.lead));
  const gap = prefix && number && chalkLeeCategoryBadgeIsTwoPart(look) ? CHALKLEE_BADGE_GAP : "";
  return { text: `${open}${prefix}${gap}${number}${close}`, split: chalkLeeCategoryBadgeSplit(look, prefix), words: `${open}${prefix}${gap}`, rest: `${number}${close}` };
}

/** For a question of a class, the number it prints for a number of its own (例5); undefined for others. */
export function chalkLeeCategoryFixedOf(decorations: readonly Decoration[]): ChalkLeeCategoryFixed | undefined {
  return decorations.find(decoration => decoration.spec.categoryFixed)?.spec.categoryFixed as ChalkLeeCategoryFixed | undefined;
}

/** For the question a numbered box names, the box's count and name (例1). */
export function chalkLeeFrameNumberOf(decorations: readonly Decoration[]) {
  return decorations.find(decoration => decoration.spec.frameNumber)?.spec.frameNumber as ChalkLeeFrameNumber | undefined;
}

/** For a box its title numbers, its count and title (例1). */
export function chalkLeeBoxNumberOf(decorations: readonly Decoration[]) {
  return decorations.find(decoration => decoration.spec.boxNumber)?.spec.boxNumber as ChalkLeeFrameNumber | undefined;
}

/** In an excerpt with fixed numbers the view marks only the spacing to the
 * next question/heading. The preceding question is the only surviving block
 * that gains a different neighbour. Boxes and groups have their own counters. */
function mapFixedPaperSpacing(transaction: Transaction, previous: DecorationSet) {
  const deletion = removedPaperQuestions(transaction);
  if (!deletion) return;
  const fixedPaper = (doc: ProseMirrorNode) => doc.content.content.every(node =>
    node.type.name !== "box" && node.type.name !== "questionGroup" &&
    (node.type.name !== "question" || node.attrs.number?.mode === "fixed" || node.attrs.number?.mode === "none"));
  if (!fixedPaper(transaction.before) || !fixedPaper(transaction.doc)) return;
  const doc = transaction.doc, mapped = previous.map(transaction.mapping, doc);
  const preceding = deletion.index > 0 ? doc.child(deletion.index - 1) : null;
  const next = doc.maybeChild(deletion.index);
  if (isChalkLeeColumnStart(next)) return;
  if (preceding?.type.name !== "question" || next?.type.name === "question") return mapped;
  const end = deletion.from, start = end - preceding.nodeSize;
  const spacing = mapped.find(start, end).filter(mark => mark.from === start && mark.to === end);
  const updated = mapped.remove(spacing), room = chalkLeeQuestionRoomStyle(preceding);
  const attrs = {
    ...(next?.type.name === "heading" && next.attrs.level <= 3 ? { "data-following-block": "heading" } : {}),
    ...(room ? { "data-question-room": preceding.attrs.runtimeClassFrame ? "framed" : "", style: room } : {})
  };
  return Object.keys(attrs).length ? updated.add(doc, [Decoration.node(start, end, attrs, { autoNumber: undefined })]) : updated;
}

/**
 * Chromium can keep a CSS counter's old value after an earlier question is
 * deleted, so the paper would show stale numbers until something else re-renders.
 * A changed decoration updates exactly the questions whose number changed.
 */
export const ChalkLeeAutoNumberExtension = Extension.create({
  name: "chalkLeeAutoNumbers",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: new PluginKey("chalkLeeAutoNumbers"),
      state: {
        init: (_config, state) => chalkLeeAutoNumberDecorations(state.doc),
        apply: (transaction, decorations) => {
          if (!transaction.docChanged) return decorations;
          if (changesOnlyPictures(transaction)) {
            // Both the displayed labels and the marks for offscreen ranges
            // still refer to exactly the same questions and positions.
            reuseQuestionNumbers(transaction.before, transaction.doc);
            const marks = paperNumbers.get(transaction.before);
            if (marks) paperNumbers.set(transaction.doc, marks);
            return decorations;
          }
          // Removing a picture's paragraph shifts mark positions, but no question changes its number.
          if (placedPictureLine(transaction)) reuseQuestionNumbers(transaction.before, transaction.doc);
          if (chalkLeeQuestionBodyEdit(transaction)) return decorations.map(transaction.mapping, transaction.doc);
          if (paperRangeOrigin(transaction.doc)) return chalkLeeAutoNumberDecorations(transaction.doc);
          return mapFixedPaperSpacing(transaction, decorations) ?? chalkLeeAutoNumberDecorations(transaction.doc);
        }
      },
      props: {
        decorations(state) {
          const set = this.getState(state);
          return set && blockDecorationView(state.doc, set);
        }
      }
    })];
  }
});

/**
 * How the paper writes its question numbers, as attributes the number styles read. A document's design CSS can
 * restyle the numbers further with the `--design-number-*` variables.
 */
export function chalkLeeQuestionNumberPaperAttributes(numbering: ChalkLeeQuestionNumbering | undefined) {
  const look = chalkLeeQuestionNumberLook(numbering), column = chalkLeeQuestionNumberColumnPt(numbering);
  return {
    attributes: {
      "data-question-number-style": look.style,
      "data-sub-number-style": look.subStyle,
      "data-sub-number-look": numbering?.subLook,
      "data-question-number-weight": look.fontWeight,
      "data-question-number-frame": look.frame ? "true" : undefined,
      "data-sub-indent": numbering?.subIndent ? "true" : undefined,
      "data-sub-number-weight": numbering?.subFontWeight,
      "data-sub-number-color": numbering?.subColor ? "own" : undefined,
      "data-sub-frame": numbering?.subFrame,
      "data-sub-gap": numbering?.subGapPt != null ? "true" : undefined
    },
    style: { "--chalklee-number-color-setting": look.color, ...numbering?.subColor ? { "--chalklee-sub-number-color": numbering.subColor } : {},
      ...numbering?.subGapPt != null ? { "--chalklee-sub-gap": `${numbering.subGapPt}pt` } : {},
      ...column !== null ? { "--chalklee-number-slot-setting": `${column}pt` } : {} }
  };
}
