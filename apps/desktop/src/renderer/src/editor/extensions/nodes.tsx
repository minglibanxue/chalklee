import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { chalkLeeFirstLineIndentCss, editableBlockView } from "./editableBlockView";
import { ChalkLeeNodeViewContent } from "../ChalkLeeNodeViewContent";
import { changesOnlyPictures } from "../blockContent";
import { placedPictureLine } from "../paragraphEdits";
import { Fragment } from "@tiptap/pm/model";
import { Decoration as PaperDecoration, DecorationSet, type Decoration } from "@tiptap/pm/view";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  CHALKLEE_HEADING_NUMBERS, chalkLeeHeadingNumberMark, chalkLeeHeadingNumberPart, chalkLeeHeadingTextOffset, chalkLeeHeadingTextPosition,
  type ChalkLeeHeadingSplitPreview
} from "../headingNumberSplit";
import { Minus, Plus, Trash2 } from "lucide-react";
import { afterPaperScroll, usePaperToolScale } from "../viewport";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { chalkLeeRedrawFields, chalkLeeRedrawIssues, chalkLeeStyleKeyFor, isChalkLeeSvgText, type ChalkLeeImageRedraw, type ChalkLeeSvgLabel } from "@chalklee/format";
import { ChalkLeeImageView } from "../ChalkLeeImageView";
import { chalkLeeImageHolderAttributes } from "../imagePlacement";
import { chalkLeeNudgeSelectedImage } from "../imageDrag";
import { ChalkLeeGraphicView } from "../ChalkLeeGraphicView";
import { enterAdjacentChalkLeeInlineMath, requestChalkLeeMathEdit, requestSelectedChalkLeeMathEdit } from "../mathEditing";
import { chalkLeeMathNodeView } from "../mathNodeView";
import { formulaPlainText } from "../../../../shared/document/mathLatex";
import { chalkLeeBlankNodeView } from "../blankTyping";
import { chalkLeeIsInSelection } from "../selectedObjects";
import { imageTextFind } from "../imageText";
import { CHALKLEE_MAX_ANSWER_LINES, chalkLeeAnswerLinesAdjustRowsTransaction, chalkLeeAnswerLinesRemoveTransaction } from "../answerLineKeys";
import { dispatchChalkLeeFreeAuthoringStatus } from "./authoringShared";
import { chalkLeeAutoAnswerSpaceStyleTransaction, isChalkLeeTransientRoom } from "../transientAnswerSpace";

export const commonIdAttribute = {
  id: { default: null },
  runtimeStyle: { default: null, rendered: false }
};

export const ChalkLeeDocumentNode = Node.create({
  name: "doc",
  topNode: true,
  content: "block*",
  addAttributes: () => ({
    runtimePage: { default: null, rendered: false },
    /** The body text's fonts, size, line height and paragraph spacing (ChalkLeeTextAppearance). */
    runtimeBody: { default: null, rendered: false },
    runtimeDesign: { default: null, rendered: false },
    runtimeRegionStyles: { default: null, rendered: false },
    /** The paper's year and grade from document properties (ChalkLeePaperSettings). */
    runtimeMetadata: { default: null, rendered: false },
    /** Box styles, header and footer, heading numbers (ChalkLeeEditorLayout). */
    runtimeLayout: { default: null, rendered: false }
  }),
  allowGapCursor: true
});

/** Where a piece of knowledge starts (`ChalkLeeKnowledgeMark`): a line split off or pasted is not one. */
export const knowledgeAttribute = { default: null, rendered: false, keepOnSplit: false };

export const ChalkLeeParagraphNode = Node.create({
  name: "paragraph",
  group: "block questionBlock cellBlock",
  content: "inline*",
  addAttributes: () => ({
    ...commonIdAttribute,
    textAlign: { default: null },
    indentLeftPt: { default: null },
    indentRightPt: { default: null },
    firstLineIndentPt: { default: null },
    firstLineIndentChars: { default: null },
    listType: { default: null, rendered: false },
    listStart: { default: null, rendered: false, keepOnSplit: false },
    separateFromQuestion: {
      default: null,
      parseHTML: element => element.hasAttribute("data-separate-from-question") || null,
      renderHTML: attrs => attrs.separateFromQuestion ? { "data-separate-from-question": "true" } : {}
    },
    role: { default: null, keepOnSplit: false, parseHTML: element => element.getAttribute("data-role"), renderHTML: attrs => attrs.role ? { "data-role": attrs.role } : {} },
    runtimeAuthoringSource: { default: null, rendered: false, keepOnSplit: false },
    lineHeight: { default: null },
    spaceBeforePt: { default: null },
    spaceAfterPt: { default: null },
    knowledge: knowledgeAttribute
  }),
  parseHTML: () => [{ tag: "p" }],
  addNodeView: () => editableBlockView,
  renderHTML: ({ node, HTMLAttributes }) => ["p", mergeAttributes(HTMLAttributes, {
    "data-node-id": HTMLAttributes.id,
    "data-pstyle": chalkLeeStyleKeyFor(node),
    "data-chalklee-list": node.attrs.listType,
    "data-chalklee-list-start": node.attrs.listStart,
    style: paragraphStyle(node.attrs, chalkLeeFirstLineIndentCss(node))
  }), 0]
});

export const ChalkLeeHeadingNode = Node.create({
  name: "heading",
  group: "block",
  content: "inline*",
  defining: true,
  addAttributes: () => ({
    ...commonIdAttribute,
    level: { default: 1 },
    role: { default: null, keepOnSplit: false, parseHTML: element => element.getAttribute("data-role"), renderHTML: attrs => attrs.role ? { "data-role": attrs.role } : {} },
    textAlign: { default: null },
    indentLeftPt: { default: null },
    indentRightPt: { default: null },
    firstLineIndentPt: { default: null },
    firstLineIndentChars: { default: null },
    lineHeight: { default: null },
    spaceBeforePt: { default: null },
    spaceAfterPt: { default: null },
    knowledge: knowledgeAttribute,
    // Where the part drawn as its number ends, set by the teacher; 0 for none. See headingNumberSplit.
    numberLength: { default: null, rendered: false },
  }),
  parseHTML: () => [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
  // The words sit in their own span, so a heading look can draw a tag around just them, as with a line under the whole heading.
  renderHTML: ({ node, HTMLAttributes }) => [`h${node.attrs.level}`, mergeAttributes(HTMLAttributes, {
    "data-node-id": node.attrs.id,
    "data-pstyle": chalkLeeStyleKeyFor(node),
    style: paragraphStyle(node.attrs, chalkLeeFirstLineIndentCss(node))
  }), ["span", { class: "chalklee-heading-text" }, 0]],
  // A number typed at the start of a heading (第1讲, 一、) is a part of its own on the paper, which a look can draw apart.
  addProseMirrorPlugins: () => [new Plugin({
    key: HEADING_NUMBERS,
    state: {
      init: (_, state): { preview: ChalkLeeHeadingSplitPreview | null; set: DecorationSet } => ({ preview: null, set: headingNumbers(state.doc, null) }),
      apply: (transaction, before) => {
        const meta = transaction.getMeta(HEADING_NUMBERS) as ChalkLeeHeadingSplitPreview | null | undefined;
        if (meta === undefined && !(before.preview && (transaction.selectionSet || transaction.docChanged))) {
          if (changesOnlyPictures(transaction)) return before;
          if (placedPictureLine(transaction)) return { preview: null, set: before.set.map(transaction.mapping, transaction.doc) };
        }
        // A preview lasts while its menu is open, on the paper as it was.
        const preview = meta !== undefined ? meta : null;
        return { preview, set: headingNumbers(transaction.doc, preview) };
      }
    },
    props: { decorations: state => HEADING_NUMBERS.getState(state)?.set },
    // Where the teacher split a heading moves with what is typed or taken away before it, as the words do.
    appendTransaction: (transactions, before, after) => {
      if (transactions.every(tr => changesOnlyPictures(tr) || placedPictureLine(tr))) return null;
      const splits: { id: unknown; at: number; length: number }[] = [];
      before.doc.forEach((node, offset) => {
        const length = node.type.name === "heading" ? node.attrs.numberLength : null;
        const at = typeof length === "number" && length > 0 ? chalkLeeHeadingTextPosition(node, length) : null;
        if (at !== null) splits.push({ id: node.attrs.id, at: offset + 1 + at, length });
      });
      if (!splits.length) return null;
      const headings = new Map<unknown, number>();
      after.doc.forEach((node, offset) => { if (node.type.name === "heading" && !headings.has(node.attrs.id)) headings.set(node.attrs.id, offset); });
      const transaction = after.tr;
      for (const split of splits) {
        const offset = headings.get(split.id);
        const heading = offset === undefined ? null : after.doc.nodeAt(offset);
        // A split the step itself set or took away is the teacher's, as it is.
        if (offset === undefined || !heading || heading.attrs.numberLength !== split.length) continue;
        const moved = transactions.reduce((at, step) => step.mapping.map(at, 1), split.at) - offset - 1;
        const length = moved > 0 && moved < heading.content.size ? chalkLeeHeadingTextOffset(heading, moved) : 0;
        const next = length > 0 && length < heading.textContent.length ? length : null;
        if (next !== heading.attrs.numberLength) transaction.setNodeAttribute(offset, "numberLength", next);
      }
      return transaction.docChanged ? transaction : null;
    }
  })]
});

const HEADING_NUMBERS = CHALKLEE_HEADING_NUMBERS as unknown as PluginKey<{ preview: ChalkLeeHeadingSplitPreview | null; set: DecorationSet }>;

function headingNumbers(doc: ProseMirrorNode, preview: ChalkLeeHeadingSplitPreview | null): DecorationSet {
  const found: Decoration[] = [];
  doc.forEach((node, offset) => {
    if (node.type.name !== "heading") return;
    const part = chalkLeeHeadingNumberPart(node, preview?.at === offset ? preview.length : node.attrs.numberLength);
    if (!part) return;
    const mark = chalkLeeHeadingNumberMark(node.textContent, part);
    const draw = (from: number, to: number, attrs: Record<string, string>) => {
      const start = chalkLeeHeadingTextPosition(node, from), end = chalkLeeHeadingTextPosition(node, to);
      if (start !== null && end !== null && end > start) found.push(PaperDecoration.inline(offset + 1 + start, offset + 1 + end, attrs));
    };
    draw(part.from, mark?.from ?? part.to, { class: "chalklee-heading-number", "data-chalklee-heading-number": "" });
    if (mark) draw(mark.from, mark.to, { class: "chalklee-heading-number-mark" });
  });
  return found.length ? DecorationSet.create(doc, found) : DecorationSet.empty;
}

export const ChalkLeeImageNode = Node.create({
  name: "image",
  group: "block questionBlock cellBlock",
  atom: true,
  addAttributes: () => ({
    ...commonIdAttribute,
    id: { default: null, parseHTML: element => element.getAttribute("data-node-id") },
    assetId: { default: null, parseHTML: element => element.getAttribute("data-asset-id") },
    src: { default: null, rendered: false, parseHTML: element => element.getAttribute("data-image-original") ?? element.querySelector("img")?.getAttribute("src") ?? null },
    alt: { default: null, parseHTML: element => element.getAttribute("data-image-alt") },
    caption: { default: null, parseHTML: element => element.getAttribute("data-image-caption") },
    layout: { default: null, parseHTML: element => { const value = element.getAttribute("data-image-layout"); return value === "auto" ? null : value === "wrap-left" || value === "wrap-right" ? value : "block"; } },
    insetPt: { default: null, parseHTML: element => imageDistance(element, "data-image-inset") },
    offsetYPt: { default: null, parseHTML: element => imageDistance(element, "data-image-offset-y") },
    freeFloat: { default: null, parseHTML: element => element.getAttribute("data-image-free") === "true" ? true : null },
    pictureAnchor: { default: null, parseHTML: element => pastedAnchor(element.getAttribute("data-picture-anchor")) },
    studentAnchor: { default: null, parseHTML: element => pastedAnchor(element.getAttribute("data-student-anchor")) },
    besideQuestionId: { default: null, parseHTML: element => element.getAttribute("data-image-beside") },
    imagePairId: { default: null },
    svgText: { default: null, parseHTML: element => pastedImageText(element.getAttribute("data-image-text")) },
    redraw: { default: null, parseHTML: element => pastedRedraw(element.getAttribute("data-image-redraw")) },
    widthPt: { default: null, parseHTML: element => element.hasAttribute("data-image-width") ? Number(element.getAttribute("data-image-width")) : null },
    heightPt: { default: null, parseHTML: element => element.hasAttribute("data-image-height") ? Number(element.getAttribute("data-image-height")) : null },
    textAlign: { default: "center", parseHTML: element => element.getAttribute("data-image-align") },
    spaceBeforePt: { default: null, parseHTML: element => element.hasAttribute("data-image-before") ? Number(element.getAttribute("data-image-before")) : null },
    spaceAfterPt: { default: null, parseHTML: element => element.hasAttribute("data-image-after") ? Number(element.getAttribute("data-image-after")) : null }
  }),
  parseHTML: () => [{ tag: "figure[data-chalklee-image]" }],
  renderHTML: ({ node }) => ["figure", { ...chalkLeeImageHTMLAttributes(node.attrs), "data-image-layout": node.attrs.layout ?? "auto", style: imageContainerStyle(node.attrs) },
    ["img", { src: node.attrs.src, alt: node.attrs.alt ?? "", style: imageStyle(node.attrs) }],
    ...(node.attrs.caption ? [["figcaption", {}, node.attrs.caption]] : [])
  ],
  addKeyboardShortcuts() {
    const nudge = (dx: number, dy: number) => () => chalkLeeNudgeSelectedImage(this.editor, dx, dy);
    return {
      ArrowLeft: nudge(-1, 0), ArrowRight: nudge(1, 0), ArrowUp: nudge(0, -1), ArrowDown: nudge(0, 1),
      "Shift-ArrowLeft": nudge(-10, 0), "Shift-ArrowRight": nudge(10, 0), "Shift-ArrowUp": nudge(0, -10), "Shift-ArrowDown": nudge(0, 10)
    };
  },
  addNodeView: () => ReactNodeViewRenderer(ChalkLeeImageView, {
    // A picture placed beyond its region is held down by an empty float before it, which narrows nothing above it.
    attrs: ({ node }) => chalkLeeImageHolderAttributes(node.attrs),
    // The renderer leaves out a change of decorations alone. A picture shown beside another one is drawn away from its
    // place in the text, so it has to be told that it is selected.
    update: ({ oldNode, newNode, oldDecorations, newDecorations, updateProps }) => {
      if (oldNode !== newNode || newNode.attrs.imagePairId && chalkLeeIsInSelection(oldDecorations) !== chalkLeeIsInSelection(newDecorations)
        || newNode.attrs.svgText && imageTextFind(oldDecorations) !== imageTextFind(newDecorations)) updateProps();
      return true;
    }
  })
});

export const ChalkLeeInlineImageNode = ChalkLeeImageNode.extend({
  name: "imageInline",
  group: "inline",
  inline: true,
  marks: "",
  parseHTML: () => [{ tag: "span[data-chalklee-image]" }],
  renderHTML: ({ node }) => ["span", { ...chalkLeeImageHTMLAttributes(node.attrs), "data-image-layout": "inline", style: "display:inline-block;max-width:100%;vertical-align:middle" },
    ["img", { src: node.attrs.src, alt: node.attrs.alt ?? "", style: imageStyle(node.attrs) }],
    ...(node.attrs.caption ? [["span", { class: "chalklee-image-caption", "data-chalklee-image-caption": "" }, node.attrs.caption]] : [])
  ]
});

/** An SVG drawing in the flow; the SVG lives in the node, so copies and the question bank carry it along. */
export const ChalkLeeGraphicNode = Node.create({
  name: "graphic",
  group: "block questionBlock",
  atom: true,
  selectable: true,
  addAttributes: () => ({
    ...commonIdAttribute,
    id: { default: null, parseHTML: element => element.getAttribute("data-node-id") },
    svg: { default: "", parseHTML: element => element.getAttribute("data-graphic-svg") ?? "" },
    printSvg: { default: null, parseHTML: element => element.getAttribute("data-graphic-print-svg") },
    widthPercent: { default: null, parseHTML: element => element.hasAttribute("data-graphic-width") ? Number(element.getAttribute("data-graphic-width")) : null },
    textAlign: { default: null, parseHTML: element => element.getAttribute("data-graphic-align") },
    alt: { default: null, parseHTML: element => element.getAttribute("data-graphic-alt") },
    caption: { default: null, parseHTML: element => element.getAttribute("data-graphic-caption") },
    layout: { default: null, parseHTML: element => /^wrap-(left|right)$/.test(element.getAttribute("data-graphic-layout") ?? "") ? element.getAttribute("data-graphic-layout") : null }
  }),
  parseHTML: () => [{ tag: "figure[data-chalklee-graphic]" }],
  renderHTML: ({ node }) => ["figure", {
    "data-chalklee-graphic": "", "data-node-id": node.attrs.id, "data-graphic-svg": node.attrs.svg,
    ...(node.attrs.printSvg ? { "data-graphic-print-svg": node.attrs.printSvg } : {}),
    ...(node.attrs.widthPercent ? { "data-graphic-width": String(node.attrs.widthPercent) } : {}),
    ...(node.attrs.textAlign ? { "data-graphic-align": node.attrs.textAlign } : {}),
    ...(node.attrs.alt ? { "data-graphic-alt": node.attrs.alt } : {}),
    ...(node.attrs.caption ? { "data-graphic-caption": node.attrs.caption } : {}),
    ...(node.attrs.layout ? { "data-graphic-layout": node.attrs.layout } : {})
  }],
  // The outer element floats when the drawing stands beside the text; the node view never removes an attribute it set,
  // so the layout is always written, empty for none.
  addNodeView: () => ReactNodeViewRenderer(ChalkLeeGraphicView, { attrs: ({ node }) => ({ "data-graphic-layout": typeof node.attrs.layout === "string" ? node.attrs.layout : "", style: node.attrs.layout ? `--chalklee-graphic-width: ${Number(node.attrs.widthPercent ?? 100)}%` : "" }) })
});

/** A copied formula carries its LaTeX as the text of its element; rendered Markdown has it in an attribute too. */
const formulaLatex = { default: "", parseHTML: (element: HTMLElement) => element.getAttribute("latex") ?? element.textContent ?? "" };

export const ChalkLeeBlockMathNode = Node.create({
  name: "blockMath",
  priority: 1_100,
  group: "block questionBlock cellBlock",
  atom: true,
  addAttributes: () => ({ ...commonIdAttribute, latex: formulaLatex,
    textAlign: { default: "center", parseHTML: element => element.style.textAlign || "center" } }),
  parseHTML: () => [{ tag: "div[data-chalklee-block-math]" }],
  renderHTML: ({ node }) => ["div", {
    "data-chalklee-block-math": "",
    "data-node-id": node.attrs.id,
    role: "math",
    "aria-label": `公式：${String(node.attrs.latex ?? "") || "空公式"}`,
    title: "双击编辑公式",
    style: `text-align:${node.attrs.textAlign ?? "center"}`
  }, node.attrs.latex],
  renderText: ({ node }) => formulaPlainText(String(node.attrs.latex ?? "")),
  addNodeView: () => chalkLeeMathNodeView,
  addKeyboardShortcuts() {
    return {
      Enter: () => requestSelectedChalkLeeMathEdit(this.editor),
      F2: () => requestSelectedChalkLeeMathEdit(this.editor)
    };
  }
});

export const ChalkLeeInlineMathNode = Node.create({
  name: "mathInline",
  priority: 1_100,
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({ latex: formulaLatex }),
  parseHTML: () => [{ tag: "span[data-chalklee-inline-math]" }],
  renderHTML: ({ node }) => ["span", {
    "data-chalklee-inline-math": "",
    role: "math",
    "aria-label": `公式：${String(node.attrs.latex ?? "") || "空公式"}`,
    title: "点击编辑公式"
  }, node.attrs.latex],
  renderText: ({ node }) => formulaPlainText(String(node.attrs.latex ?? "")),
  addNodeView: () => chalkLeeMathNodeView,
  addKeyboardShortcuts() {
    return {
      "Mod-Shift-m": () => { requestChalkLeeMathEdit(this.editor, { kind: "insert-inline" }); return true; },
      Enter: () => requestSelectedChalkLeeMathEdit(this.editor),
      F2: () => requestSelectedChalkLeeMathEdit(this.editor),
      ArrowRight: () => enterAdjacentChalkLeeInlineMath(this.editor, "forward"),
      ArrowLeft: () => enterAdjacentChalkLeeInlineMath(this.editor, "backward"),
      Backspace: () => enterAdjacentChalkLeeInlineMath(this.editor, "backward", "Backspace"),
      Delete: () => enterAdjacentChalkLeeInlineMath(this.editor, "forward", "Delete")
    };
  }
});

/** What a screen reader says for a blank: its shape, then what is written in it. */
export const blankAriaLabel = (attrs: { label?: unknown; shape?: unknown }) => {
  const name = attrs.shape === "box" ? "方框" : attrs.shape === "circle" ? "圆圈" : "填空线";
  return attrs.label ? `${name}：${String(attrs.label)}` : name;
};

export const ChalkLeeBlankNode = Node.create({
  name: "blank",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({ id: { default: null }, label: { default: null, parseHTML: element => element.textContent || null },
    widthPt: { default: 72, parseHTML: element => Number(/^([\d.]+)pt$/.exec(element.style.width)?.[1]) || 72 }, answer: { default: null },
    shape: { default: null, parseHTML: element => ["box", "circle"].includes(element.getAttribute("data-shape") ?? "") ? element.getAttribute("data-shape") : null } }),
  parseHTML: () => [{ tag: "span[data-chalklee-blank]" }],
  renderHTML: ({ node }) => ["span", {
    "data-chalklee-blank": "",
    "data-node-id": node.attrs.id,
    ...(node.attrs.shape ? { "data-shape": node.attrs.shape } : {}),
    role: "img",
    "aria-label": blankAriaLabel(node.attrs),
    ...(node.attrs.shape ? {} : { style: `width:${node.attrs.widthPt ?? 72}pt` })
  }, node.attrs.label ?? ""],
  renderText: ({ node }) => node.attrs.shape === "box" ? "□" : node.attrs.shape === "circle" ? "○" : node.attrs.label ? `____${node.attrs.label}____` : "____",
  addNodeView: () => ({ node, decorations }) => chalkLeeBlankNodeView(node, decorations)
});

export const ChalkLeePageBreakNode = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  addAttributes: () => ({
    id: { default: null },
    // The break the solutions collected at the end of the paper start after: the editor's alone (see solutionsAppendix.ts).
    runtimeAuto: { default: null, rendered: false, parseHTML: () => null }
  }),
  parseHTML: () => [{ tag: "div[data-chalklee-page-break]" }, { tag: "hr[data-chalklee-page-break]" }],
  renderHTML: ({ node }) => ["div", { "data-chalklee-page-break": "", "data-node-id": node.attrs.id, ...(node.attrs.runtimeAuto ? { "data-output": "" } : {}) }, ["span", {}, "分页符 · 下一页"]]
});

/** A thin rule across the text width; a pasted `<hr>` becomes one unless it marks a page break. */
export const ChalkLeeDividerNode = Node.create({
  name: "divider",
  group: "block",
  atom: true,
  addAttributes: () => ({ id: { default: null } }),
  parseHTML: () => [{ tag: "div[data-chalklee-divider]" }, { tag: "hr", priority: 40 }],
  renderHTML: ({ node }) => ["div", { "data-chalklee-divider": "", "data-node-id": node.attrs.id }, ["hr"]]
});

/** How many lines a file or copied page from before 2026-10-24 gave as a count. */
const answerLineCount = (value: unknown) => Math.max(1, Math.min(40, Math.round(Number(value)) || 3));
/** Spacing between answer lines in points, 24 unless the teacher changed it, in steps of 4 from 16 to 40. */
const ANSWER_LINE_SPACING = 24;
const answerLineSpacing = (value: unknown) => value == null ? ANSWER_LINE_SPACING : Math.max(16, Math.min(40, Math.round(Number(value) / 4) * 4 || ANSWER_LINE_SPACING));
const answerLineStyle = (spacingPt: number) => spacingPt === ANSWER_LINE_SPACING ? undefined : { "--cm-answer-line-height": `${spacingPt}pt` } as CSSProperties;

/** One ruled line, on which printed words such as a letter's greeting sit like handwriting. */
export const ChalkLeeAnswerLineNode = Node.create({
  name: "answerLine",
  content: "inline*",
  addAttributes: () => ({ id: { default: null, rendered: false } }),
  parseHTML: () => [{ tag: "p[data-chalklee-answer-line]", priority: 60 }],
  renderHTML: () => ["p", { "data-chalklee-answer-line": "", class: "chalklee-answer-line" }, 0]
});

/** `blank` rows are left unruled, the space under a question for working it out; other values are ruled lines. */
const answerLinesBlank = (value: unknown) => value === "blank";

/**
 * Room to write in, edited as lines of text: Enter adds one and Backspace on an empty one removes it. Ruled lines, or
 * blank rows for a worked answer.
 */
export const ChalkLeeAnswerLinesNode = Node.create({
  name: "answerLines",
  group: "block questionBlock",
  content: "answerLine+",
  isolating: true,
  addAttributes: () => ({
    ...commonIdAttribute,
    // Rows the paper gave a worked question while it shows no answers: the editor's alone (see transientAnswerSpace.ts).
    runtimeAuto: { default: null, rendered: false, parseHTML: () => null },
    spacingPt: { default: null, parseHTML: (element: HTMLElement) => element.hasAttribute("data-spacing") ? answerLineSpacing(element.getAttribute("data-spacing")) : null },
    style: { default: null, parseHTML: (element: HTMLElement) => answerLinesBlank(element.getAttribute("data-style")) ? "blank" : null }
  }),
  parseHTML: () => [
    { tag: "div[data-chalklee-answer-lines]", getAttrs: (element: HTMLElement) => element.querySelector("[data-chalklee-answer-line]") ? null : false },
    // Copied before the lines could carry words: only how many there were.
    { tag: "div[data-chalklee-answer-lines]", getContent: (element, schema) => Fragment.from(Array.from(
      { length: answerLineCount((element as HTMLElement).getAttribute("data-count")) }, () => schema.nodes.answerLine.create())) }
  ],
  renderHTML: ({ node }) => ["div", { "data-chalklee-answer-lines": "", "data-node-id": node.attrs.id,
    ...(answerLinesBlank(node.attrs.style) ? { "data-style": "blank" } : {}),
    ...(node.attrs.spacingPt == null ? {} : { "data-spacing": answerLineSpacing(node.attrs.spacingPt), style: `--cm-answer-line-height:${answerLineSpacing(node.attrs.spacingPt)}pt` }) }, 0],
  addNodeView: () => ReactNodeViewRenderer(AnswerLinesNodeView, {
    // The renderer leaves out a change of decorations alone, and the caret's mark is one.
    update: ({ oldNode, newNode, oldDecorations, newDecorations, updateProps }) => {
      if (oldNode !== newNode || answerLinesCaret(oldDecorations) !== answerLinesCaret(newDecorations)) updateProps();
      return true;
    }
  })
});

/** Set while the selection is in the lines (see `chalkLeeAnswerLinesCaretDecorations`), so their buttons show without the pointer. */
const answerLinesCaret = (decorations: readonly Decoration[]) =>
  decorations.some(decoration => (decoration.spec as { chalkLeeAnswerLinesCaret?: boolean }).chalkLeeAnswerLinesCaret === true);

function AnswerLinesNodeView({ editor, node, getPos, updateAttributes, decorations }: NodeViewProps) {
  const [deletePreview, setDeletePreview] = useState(false);
  const spacing = answerLineSpacing(node.attrs.spacingPt);
  const blank = answerLinesBlank(node.attrs.style);
  const caret = answerLinesCaret(decorations);
  const [hovered, setHovered] = useState(false);
  const cancelHover = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => cancelHover.current?.(), []);
  const tools = useRef<HTMLSpanElement>(null);
  const showTools = editor.isEditable && (caret || hovered);
  usePaperToolScale(editor, tools, showTools);
  const rowCount = node.childCount;
  const hasRemovableRow = rowCount > 1 && node.content.content.some(child => child.type.name === "answerLine" && child.content.size === 0);
  const space = (delta: number) => { const next = answerLineSpacing(spacing + delta); updateAttributes({ spacingPt: next === ANSWER_LINE_SPACING ? null : next }); };
  const adjustRows = (delta: -1 | 1) => {
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos !== "number") return;
    const transaction = chalkLeeAnswerLinesAdjustRowsTransaction(editor.state, pos, delta);
    if (transaction) editor.view.dispatch(transaction);
  };
  const removeLines = () => {
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos !== "number") return;
    const transaction = chalkLeeAnswerLinesRemoveTransaction(editor.state, pos);
    if (!transaction) return;
    editor.view.dispatch(transaction);
    dispatchChalkLeeFreeAuthoringStatus(editor.view, "part-deleted", "作答区");
  };
  const restyle = (style: "blank" | "lines") => {
    if (!isChalkLeeTransientRoom(node)) {
      updateAttributes({ style: style === "blank" ? "blank" : null });
      return;
    }
    // The room the paper gives looks the same throughout: chosen on one, it all follows.
    const transaction = chalkLeeAutoAnswerSpaceStyleTransaction(editor.state, style);
    if (!transaction) return;
    editor.view.dispatch(transaction);
    dispatchChalkLeeFreeAuthoringStatus(editor.view, "answer-space-styled", style === "lines" ? "横线" : "空白");
  };
  const keep = (event: ReactMouseEvent) => event.preventDefault();
  return (
    <NodeViewWrapper as="div" className={deletePreview ? "is-delete-preview" : undefined} data-chalklee-answer-lines="" data-node-id={node.attrs.id}
      onMouseEnter={(event: ReactMouseEvent<HTMLDivElement>) => {
        cancelHover.current?.();
        cancelHover.current = afterPaperScroll(event.currentTarget, () => setHovered(true));
      }}
      onMouseLeave={() => { cancelHover.current?.(); setHovered(false); }}
      data-spacing={node.attrs.spacingPt == null ? undefined : spacing}
      data-style={blank ? "blank" : undefined} data-caret={caret || undefined} style={answerLineStyle(spacing)}
      aria-label={`${blank ? "作答区，空白" : "作答区，横线"} ${rowCount} 行，行距 ${spacing} 磅`}>
      <ChalkLeeNodeViewContent nodeView={{ editor, node, getPos }} />
      {showTools ? (
        <span ref={tools} className="chalklee-answer-lines-controls" contentEditable={false}>
          <span className="chalklee-answer-lines-styles" role="group" aria-label="作答区样式">
            <button type="button" aria-pressed={!blank} onMouseDown={keep} onClick={() => restyle("lines")}>横线</button>
            <button type="button" aria-pressed={blank} onMouseDown={keep} onClick={() => restyle("blank")}>空白</button>
          </span>
          <i aria-hidden="true" />
          <button type="button" aria-label="减少一行" title="减少一行" disabled={!hasRemovableRow} onMouseDown={keep} onClick={() => adjustRows(-1)}><Minus size={15} strokeWidth={1.9} /></button>
          <span>{rowCount} 行</span>
          <button type="button" aria-label="增加一行" title="增加一行" disabled={rowCount >= CHALKLEE_MAX_ANSWER_LINES} onMouseDown={keep} onClick={() => adjustRows(1)}><Plus size={15} strokeWidth={1.9} /></button>
          <i aria-hidden="true" />
          <button type="button" aria-label="缩小行距" title="缩小行距" disabled={spacing <= 16} onMouseDown={keep} onClick={() => space(-4)}><Minus size={15} strokeWidth={1.9} /></button>
          <span title={`行距 ${spacing} 磅`}>行距 {spacing}</span>
          <button type="button" aria-label="加大行距" title="加大行距" disabled={spacing >= 40} onMouseDown={keep} onClick={() => space(4)}><Plus size={15} strokeWidth={1.9} /></button>
          <i aria-hidden="true" />
          <button type="button" className="chalklee-answer-lines-delete" aria-label="删除作答区" title="删除作答区（可撤销）" onMouseDown={keep}
            onMouseEnter={() => setDeletePreview(true)} onMouseLeave={() => setDeletePreview(false)}
            onFocus={() => setDeletePreview(true)} onBlur={() => setDeletePreview(false)}
            onClick={() => { setDeletePreview(false); removeLines(); }}><Trash2 size={15} strokeWidth={1.9} /></button>
        </span>
      ) : null}
    </NodeViewWrapper>
  );
}

function paragraphStyle(attrs: Record<string, unknown>, firstLine: string | null) {
  const styles: string[] = [];
  if (attrs.listType === "ordered" && Number.isInteger(attrs.listStart) && Number(attrs.listStart) > 0) {
    styles.push(`counter-reset:chalklee-list-item ${Number(attrs.listStart) - 1}`);
  }
  if (attrs.textAlign) styles.push(`text-align:${attrs.textAlign}`);
  if (attrs.indentLeftPt != null) styles.push(`padding-left:${attrs.indentLeftPt}pt`);
  if (attrs.indentRightPt != null) styles.push(`padding-right:${attrs.indentRightPt}pt`);
  if (firstLine) styles.push(`text-indent:${firstLine}`);
  if (attrs.lineHeight != null) styles.push(`line-height:${attrs.lineHeight}`);
  if (attrs.spaceBeforePt != null) styles.push(`margin-top:${attrs.spaceBeforePt}pt`);
  if (attrs.spaceAfterPt != null) styles.push(`margin-bottom:${attrs.spaceAfterPt}pt`);
  return styles.join(";") || undefined;
}

function pastedAnchor(value: string | null) {
  if (!value) return null;
  try {
    const { blockId, textOffset, offsetPt, side, insetPt } = JSON.parse(value);
    if (!Number.isFinite(offsetPt) || !Number.isFinite(insetPt) || insetPt < 0 || !["left", "right", "center"].includes(side)
      || blockId !== undefined && (typeof blockId !== "string" || !blockId)
      || textOffset !== undefined && (!Number.isSafeInteger(textOffset) || textOffset < 0)) return null;
    return { ...(blockId ? { blockId } : {}), ...(textOffset != null ? { textOffset } : {}), offsetPt, side, insetPt };
  } catch { return null; }
}

function imageDistance(element: HTMLElement, name: string) {
  const value = Number(element.getAttribute(name));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function chalkLeeImageHTMLAttributes(attrs: Record<string, unknown>) {
  // Clipboard HTML carries image metadata; row membership stays in the source document.
  return { "data-chalklee-image": "", "data-node-id": attrs.id, "data-asset-id": attrs.assetId,
    "data-image-alt": attrs.alt, "data-image-caption": attrs.caption, "data-image-align": attrs.textAlign,
    "data-image-width": attrs.widthPt, "data-image-height": attrs.heightPt,
    "data-image-inset": attrs.insetPt, "data-image-offset-y": attrs.offsetYPt, "data-image-free": attrs.freeFloat ? "true" : null, "data-image-beside": attrs.besideQuestionId,
    "data-image-before": attrs.spaceBeforePt, "data-image-after": attrs.spaceAfterPt,
    "data-picture-anchor": attrs.pictureAnchor ? JSON.stringify(attrs.pictureAnchor) : null,
    "data-student-anchor": attrs.studentAnchor ? JSON.stringify(attrs.studentAnchor) : null,
    "data-image-text": attrs.svgText ? JSON.stringify(attrs.svgText) : null,
    "data-image-redraw": attrs.redraw ? JSON.stringify(attrs.redraw) : null };
}

function pastedImageText(value: string | null): ChalkLeeSvgLabel[] | null {
  if (!value) return null;
  try {
    const text: unknown = JSON.parse(value);
    return isChalkLeeSvgText(text) ? text : null;
  } catch { return null; }
}

/** Pasted HTML can come from anywhere, so a redrawing in it is kept only when it is one ChalkLee could have saved. */
function pastedRedraw(value: string | null): ChalkLeeImageRedraw | null {
  if (!value) return null;
  try {
    const redraw = chalkLeeRedrawFields(JSON.parse(value) as ChalkLeeImageRedraw);
    return chalkLeeRedrawIssues(redraw).length ? null : redraw;
  } catch { return null; }
}

function imageStyle(attrs: Record<string, unknown>) {
  const styles = ["max-width:100%"];
  if (attrs.widthPt != null) styles.push(`width:${attrs.widthPt}pt`);
  if (Number(attrs.widthPt) > 0 && Number(attrs.heightPt) > 0) {
    styles.push(`height:auto;aspect-ratio:${attrs.widthPt} / ${attrs.heightPt}`);
  } else if (attrs.heightPt != null) styles.push(`height:${attrs.heightPt}pt`);
  return styles.join(";");
}

function imageContainerStyle(attrs: Record<string, unknown>) {
  const alignment = attrs.textAlign === "right" ? "right" : attrs.textAlign === "left" ? "left" : "center";
  const styles = ["width:fit-content", "max-width:100%", `text-align:${alignment}`];
  if (alignment !== "left") styles.push("margin-left:auto");
  if (alignment !== "right") styles.push("margin-right:auto");
  if (attrs.spaceBeforePt != null) styles.push(`margin-top:${attrs.spaceBeforePt}pt`);
  if (attrs.spaceAfterPt != null) styles.push(`margin-bottom:${attrs.spaceAfterPt}pt`);
  return styles.join(";");
}
