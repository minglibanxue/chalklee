import { Extension } from "@tiptap/core";
import { removedPaperQuestions } from "./questionNumberStep";
import { blockDecorationSet, blockDecorationView } from "./blockDecorations";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { paperRangeOrigin } from "./paperRange";
import { chalkLeeQuestionBodyEdit } from "./paragraphEdits";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { CHALKLEE_CIRCLED_NUMBER_MAX, chalkLeeCategoryFixedName, chalkLeeCategoryNumberText, chalkLeeCategoryNumberWrapper, chalkLeeCategoryNumbering, chalkLeeGroupContinuesNumbers, chalkLeeQuestionCounter, chalkLeeQuestionNumberLook, type ChalkLeeCategoryCount, type ChalkLeeFrameNumber, type ChalkLeeQuestionNumbering } from "@chalklee/format";
import { chalkLeeClassFrameName, type ChalkLeeEditorLayout } from "./layoutAppearance";

const NUMBERED_NODES = new Set(["question", "questionGroup"]);

type NumberMark = Parameters<typeof Decoration.node>;
const paperNumbers = new WeakMap<ProseMirrorNode, NumberMark[]>();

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
  const visit = (parent: ProseMirrorNode, contentStart: number, next: (node: ProseMirrorNode) => number | null, paper: boolean) => {
    parent.forEach((child, offset, index) => {
      const position = contentStart + offset;
      if (NUMBERED_NODES.has(child.type.name)) {
        const handle = counted(child);
        const count = next(child);
        // 题类自带编号：例题数例1、例2，练习从练习1重数；题类由文档的样式表决定怎么写。
        const categoryCount = counter.category(handle);
        // The question a numbered box names (例1) shows no number of the paper's: the box's title says it. A question
        // of a class with a frame prints its number on its frame's title the same way.
        const framed = paper ? counter.frame(handle) ?? (parent.type.name === "doc" ? classFrameNumber(doc, child, categoryCount) : null) : null;
        if (framed) add(position, position + child.nodeSize, { "data-frame-number": String(framed.count) }, { frameNumber: framed });
        // A teacher's own number on a question of a class without a frame, before its stem as the class writes it.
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
        // Page spacers and the gap cursor can come and go between siblings without changing their spacing.
        const following = paper ? parent.maybeChild(index + 1) : null;
        if (following && NUMBERED_NODES.has(following.type.name)) attrs["data-following-block"] = "question";
        if (parent.type.name === "doc" && following?.type.name === "heading" && following.attrs.level <= 3) attrs["data-following-block"] = "heading";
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
        const sub = counter.group(counted(child)), places = new Map<string, number>();
        child.forEach((part, partOffset) => {
          if (part.type.name === "subQuestionList") visit(part, position + 1 + partOffset + 1, question => {
            const place = sub();
            if ((question.attrs.number?.mode ?? "auto") === "auto") places.set(String(question.attrs.id), place);
            return place;
          }, false);
        });
        // Answers under a group that continues the paper's numbers are named by those numbers, as "33)".
        if (chalkLeeGroupContinuesNumbers(counted(child))) child.forEach((part, partOffset) => {
          const place = part.type.name === "questionSolution" ? places.get(String(part.attrs.questionId)) : undefined;
          const at = position + 1 + partOffset;
          // The label is drawn by a pseudo-element of the answer's first line, which reads it as an inherited variable.
          if (place !== undefined) add(at, at + part.nodeSize, { "data-solution-place": String(place), style: `--chalklee-solution-place: "${place})"` });
        });
      }
    });
  };
  visit(doc, 0, child => counter.next(counted(child)), true);
}

/** The number a question of a framed class prints on its frame's title (例1, 【变式1-1】), as its class writes it. */
function classFrameNumber(doc: ProseMirrorNode, question: ProseMirrorNode, counted: ChalkLeeCategoryCount | null): ChalkLeeFrameNumber | null {
  const layout = doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!counted || !chalkLeeClassFrameName(layout, question.attrs.category)) return null;
  const look = chalkLeeCategoryNumbering(layout?.styles, question.attrs.category);
  if (!look) return null;
  // A number the question keeps (例1 where it came from) is printed as its class writes it; one it hides is not printed.
  const kept = question.attrs.number as { mode?: string; label?: unknown } | null;
  const written = kept?.mode === "fixed" && String(kept.label ?? "").trim() ? String(kept.label).trim() : null;
  const name = written ? chalkLeeCategoryFixedName(look, written, counted.lead) : chalkLeeCategoryNumberText({ ...look, brackets: false }, counted.count, counted.lead);
  const prefix = name.startsWith(look.label) ? look.label : "";
  return {
    count: counted.count, title: kept?.mode === "none" ? "" : look.brackets ? `【${name}】` : name,
    name, number: name.slice(prefix.length), brackets: look.brackets, label: prefix
  };
}

/** The number a question of a class without a frame prints for a number of its own, with its class's 【】. */
function classFixedNumber(doc: ProseMirrorNode, question: ProseMirrorNode, counted: ChalkLeeCategoryCount): string | null {
  const kept = question.attrs.number as { mode?: string; label?: unknown } | null;
  const written = kept?.mode === "fixed" ? String(kept.label ?? "").trim() : "";
  const look = written ? chalkLeeCategoryNumbering((doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles, question.attrs.category) : null;
  if (!look) return null;
  const { open, close } = chalkLeeCategoryNumberWrapper(look);
  return `${open}${chalkLeeCategoryFixedName(look, written, counted.lead)}${close}`;
}

/** For a question of a class without a frame, the number it prints for a number of its own (例5); undefined for others. */
export function chalkLeeCategoryFixedOf(decorations: readonly Decoration[]): string | undefined {
  return decorations.find(decoration => decoration.spec.categoryFixed)?.spec.categoryFixed as string | undefined;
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
  if (preceding?.type.name !== "question" || next?.type.name === "question") return mapped;
  const end = deletion.from, start = end - preceding.nodeSize;
  const spacing = mapped.find(start, end).filter(mark => mark.from === start && mark.to === end);
  const updated = mapped.remove(spacing);
  return next?.type.name === "heading" && next.attrs.level <= 3
    ? updated.add(doc, [Decoration.node(start, end, { "data-following-block": "heading" }, { autoNumber: undefined })])
    : updated;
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
  const look = chalkLeeQuestionNumberLook(numbering);
  return {
    attributes: {
      "data-question-number-style": look.style,
      "data-sub-number-style": look.subStyle,
      "data-question-number-weight": look.fontWeight,
      "data-question-number-frame": look.frame ? "true" : undefined
    },
    style: { "--chalklee-number-color-setting": look.color }
  };
}
