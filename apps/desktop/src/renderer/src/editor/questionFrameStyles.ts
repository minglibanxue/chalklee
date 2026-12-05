import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { chalkLeeFrameTitleHasNumber, chalkLeeQuestionCounter, type ChalkLeeDocument, type ChalkLeeQuestionStyle } from "@chalklee/format";
import { chalkLeeQuestionStyleCopy } from "../../../shared/document/numbering";
import { findChalkLeeQuestionContext } from "./editorContext";
import { chalkLeeQuestionAppearance, resolveChalkLeeQuestionFrame } from "./questionAppearance";
import { chalkLeeFrameColors, chalkLeeFrameTint, customizeChalkLeeFrameStyle, recolorChalkLeeFrame, type ChalkLeeFramePatch } from "./frameCustomization";

export interface ChalkLeeQuestionFrameChoice {
  id: string;
  name: string;
  styleRef: string;
  style: ChalkLeeQuestionStyle;
  selected: boolean;
}

const handoutSpacing: ChalkLeeQuestionStyle = {
  paddingPt: { top: 16, right: 18, bottom: 16, left: 18 },
  gapPt: 9, breakInside: "avoid", spaceBeforePt: 18, spaceAfterPt: 22
};

const presetAccent = chalkLeeFrameColors[0].color;
const presetSurface = chalkLeeFrameTint(presetAccent);

/** Versioned definitions are copied into a document only when the teacher uses them. */
const presets: Array<{ id: string; name: string; style: ChalkLeeQuestionStyle }> = [
  { id: "none", name: "无边框", style: { gapPt: 0, breakInside: "auto" } },
  {
    id: "blue-line", name: "素线", style: {
      ...handoutSpacing,
      border: { style: "solid", widthPt: .75, color: presetAccent }, borderRadiusPt: 6,
      frame: { design: "line", label: "重点例题", labelPosition: "top-left", labelStyle: "plain", accentColor: presetAccent }
    }
  },
  {
    id: "green-fill", name: "书签", style: {
      ...handoutSpacing, backgroundColor: presetSurface,
      border: { style: "solid", widthPt: .75, color: presetAccent }, borderRadiusPt: 6,
      frame: { design: "ribbon", label: "随堂练习", labelPosition: "top-left", labelStyle: "filled", accentColor: presetAccent }
    }
  },
  {
    id: "orange-fill", name: "折角", style: {
      ...handoutSpacing, backgroundColor: presetSurface,
      paddingPt: { top: 24, right: 18, bottom: 16, left: 18 },
      border: { style: "solid", widthPt: .75, color: presetAccent }, borderRadiusPt: 6,
      frame: { design: "fold", label: "巩固加深", labelPosition: "top-left", labelStyle: "plain", accentColor: presetAccent }
    }
  },
  {
    id: "center-dashed", name: "信笺", style: {
      ...handoutSpacing, backgroundColor: presetSurface,
      border: { style: "dashed", widthPt: .75, color: presetAccent }, borderRadiusPt: 10,
      frame: { design: "dashed", label: "温故知新", labelPosition: "top-center", labelStyle: "filled", accentColor: presetAccent }
    }
  },
  {
    id: "header-band", name: "题头", style: {
      ...handoutSpacing, backgroundColor: presetSurface,
      paddingPt: { top: 24, right: 18, bottom: 16, left: 18 },
      border: { style: "solid", widthPt: .75, color: presetAccent }, borderRadiusPt: 6,
      frame: { design: "band", label: "举一反三", labelPosition: "top-left", labelStyle: "filled", accentColor: presetAccent }
    }
  },
  {
    id: "double-line", name: "双线", style: {
      ...handoutSpacing, paddingPt: { top: 19, right: 21, bottom: 19, left: 21 },
      border: { style: "solid", widthPt: .75, color: presetAccent }, borderRadiusPt: 6,
      frame: { design: "double", label: "典例精讲", labelPosition: "top-center", labelStyle: "plain", accentColor: presetAccent }
    }
  }
];

function hasDecoration(style: ChalkLeeQuestionStyle | undefined) {
  return Boolean(style?.frame || style?.border || style?.backgroundColor);
}

/** Labels are content: two frames that differ only in their wording share a picker card. */
function styleSignature(style: ChalkLeeQuestionStyle) {
  const { runtimeStyle, runtimeFrame } = chalkLeeQuestionAppearance(style);
  return JSON.stringify([runtimeStyle, runtimeFrame?.design, runtimeFrame?.labelPosition ?? "top-left", runtimeFrame?.labelStyle ?? "plain"]);
}

export function chalkLeeCurrentQuestionStyle(document: ChalkLeeDocument, node: ProseMirrorNode) {
  return document.appearance.questionStyles[String(node.attrs.styleRef ?? document.appearance.defaults.questionStyleRef)];
}

function frameDesign(style: ChalkLeeQuestionStyle | undefined) {
  if (!style?.frame) return null;
  return style.frame.design ?? (style.frame.labelPosition === "left" ? "rail"
    : style.frame.labelPosition === "top-center" && style.border?.style === "dashed" ? "dashed"
    : style.frame.labelStyle === "filled" ? "ribbon" : "line");
}

export function chalkLeeQuestionFrameChoices(document: ChalkLeeDocument, node: ProseMirrorNode): ChalkLeeQuestionFrameChoice[] {
  const { questionStyles: styles, defaults } = document.appearance;
  const currentRef = String(node.attrs.styleRef ?? defaults.questionStyleRef);
  const currentStyle = styles[currentRef];
  const entries = Object.entries(styles);
  // Prefer the current reference when several document styles share the same appearance.
  const orderedEntries = [...entries].sort(([left], [right]) => Number(right === currentRef) - Number(left === currentRef));
  const choices = presets.map(preset => {
    const style = preset.id === "none" ? preset.style : recolorChalkLeeFrame(preset.style, currentStyle?.frame?.accentColor ?? chalkLeeFrameColors[0].color);
    const signature = styleSignature(style);
    const existing = preset.id === "none"
      ? orderedEntries.find(([ref, style]) => !hasDecoration(style) && (ref === currentRef || ref === defaults.questionStyleRef))
      : orderedEntries.find(([, style]) => styleSignature(style) === signature);
    const baseRef = `question.frame.${preset.id}.v2`;
    let ref = baseRef;
    let suffix = 2;
    while (styles[ref]) ref = `${baseRef}.${suffix++}`;
    return {
      id: preset.id, name: preset.name,
      styleRef: existing?.[0] ?? ref, style: existing?.[1] ?? style,
      selected: preset.id === "none" ? !hasDecoration(currentStyle)
        : Boolean(currentStyle && frameDesign(currentStyle) === style.frame?.design)
    };
  });
  const seen = new Set(choices.map(choice => styleSignature(choice.style)));
  for (const [ref, style] of orderedEntries) {
    const signature = styleSignature(style);
    if (!hasDecoration(style) || seen.has(signature)) continue;
    seen.add(signature);
    choices.push({
      id: `document:${ref}`, name: style.frame?.label.trim() || "文档样式",
      styleRef: ref, style, selected: ref === currentRef && !choices.some(choice => choice.selected)
    });
  }
  return choices;
}

export function chalkLeeQuestionFrameStyleChange(state: EditorState, document: ChalkLeeDocument, questionId: string, choiceId: string) {
  const context = findChalkLeeQuestionContext(state.doc, questionId);
  if (!context) return null;
  const choice = chalkLeeQuestionFrameChoices(document, context.node).find(item => item.id === choiceId);
  if (!choice) return null;
  const currentStyle = chalkLeeCurrentQuestionStyle(document, context.node);
  if (currentStyle && (styleSignature(currentStyle) === styleSignature(choice.style) || choice.id === "none" && !hasDecoration(currentStyle))) return null;
  return changeQuestionStyle(state, document, questionId, choice.styleRef, choice.style);
}

/**
 * The frames a teacher can give a question, as “题框” shows them: the document's own first (例题、变式训练 from its
 * layout), named by their titles, then no frame, then the preset shapes the document does not have yet.
 */
export function chalkLeeQuestionFrameGallery(document: ChalkLeeDocument, node: ProseMirrorNode, paper?: ProseMirrorNode) {
  const { questionStyles: styles, defaults } = document.appearance;
  const currentRef = String(node.attrs.styleRef ?? defaults.questionStyleRef);
  const current = styles[currentRef];
  const currentSignature = current && hasDecoration(current) ? styleSignature(current) : null;
  // Styles of layouts chosen earlier stay in the document for undo: one frame per title is offered, the one in use
  // first, otherwise the latest; an untitled frame only while a question uses it.
  const used = new Map<string, number>();
  paper?.descendants(child => {
    if (child.type.name === "question" || child.type.name === "questionGroup") used.set(String(child.attrs.styleRef ?? defaults.questionStyleRef), (used.get(String(child.attrs.styleRef ?? defaults.questionStyleRef)) ?? 0) + 1);
  });
  const entries = Object.entries(styles);
  const rank = (ref: string) => [Number(ref === currentRef), used.get(ref) ?? 0, entries.findIndex(([key]) => key === ref)];
  const better = (left: string, right: string) => {
    const [a, b] = [rank(left), rank(right)];
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  };
  const seen = new Set<string>();
  const byName = new Map<string, ChalkLeeQuestionFrameChoice>();
  for (const [ref, style] of [...entries].sort(([left], [right]) => better(right, left))) {
    const signature = styleSignature(style);
    if (!hasDecoration(style)) continue;
    seen.add(signature);
    const name = style.frame?.label.trim() || "";
    if (!name && paper && !used.get(ref) && ref !== currentRef) continue;
    const key = name || signature;
    if (byName.has(key)) continue;
    // The frame in use is the question's own style: another title of the same shape is not it.
    byName.set(key, { id: `document:${ref}`, name: name || "文档样式", styleRef: ref, style, selected: ref === currentRef && currentSignature !== null });
  }
  // Shown in the document's own order, so the thumbnails do not move as questions take frames.
  const own = [...byName.values()].sort((left, right) => entries.findIndex(([key]) => key === left.styleRef) - entries.findIndex(([key]) => key === right.styleRef));
  const accent = current?.frame?.accentColor ?? Object.values(styles).find(style => style.frame?.accentColor)?.frame?.accentColor ?? chalkLeeFrameColors[0].color;
  // Preset shapes in the document's colour, each under a name of its own so no other question's frame changes.
  const presetChoices = presets.slice(1).flatMap(preset => {
    const style = recolorChalkLeeFrame(preset.style, accent);
    if (seen.has(styleSignature(style))) return [];
    let ref = `question.frame.${preset.id}.v2`;
    for (let suffix = 2; styles[ref]; suffix++) ref = `question.frame.${preset.id}.v2.${suffix}`;
    return [{ id: preset.id, name: preset.name, styleRef: ref, style, selected: false }];
  });
  const none = presets[0];
  return {
    own,
    none: { id: "none", name: "不加框", styleRef: "", style: none.style, selected: !currentSignature },
    presets: presetChoices
  };
}

/** The question takes a frame from the gallery in one step; no frame takes the document's plain question style. */
export function chalkLeeQuestionFramePick(state: EditorState, document: ChalkLeeDocument, questionId: string, choice: ChalkLeeQuestionFrameChoice) {
  if (choice.selected) return null;
  if (choice.id !== "none") return changeQuestionStyle(state, document, questionId, choice.styleRef, choice.style);
  const context = findChalkLeeQuestionContext(state.doc, questionId);
  if (!context) return null;
  const plain = chalkLeeQuestionFrameChoices(document, context.node).find(item => item.id === "none");
  return plain ? changeQuestionStyle(state, document, questionId, plain.styleRef, plain.style) : null;
}

/** Copy-on-write definitions keep sibling questions and every undo step intact. */
export function chalkLeeQuestionFrameCustomizationChange(state: EditorState, document: ChalkLeeDocument, questionId: string, patch: ChalkLeeFramePatch) {
  const context = findChalkLeeQuestionContext(state.doc, questionId);
  if (!context) return null;
  const current = chalkLeeCurrentQuestionStyle(document, context.node);
  if (!current) return null;
  const style = customizeChalkLeeFrameStyle(current, patch);
  if (!style || styleSignature(style) === styleSignature(current)) return null;
  const existing = Object.entries(document.appearance.questionStyles).find(([, value]) => styleSignature(value) === styleSignature(style));
  let ref = existing?.[0] ?? "question.frame.custom.1";
  if (!existing) {
    let index = 1;
    while (document.appearance.questionStyles[ref]) ref = `question.frame.custom.${++index}`;
  }
  return changeQuestionStyle(state, document, questionId, ref, existing?.[1] ?? style);
}

function changeQuestionStyle(state: EditorState, document: ChalkLeeDocument, questionId: string, styleRef: string, style: ChalkLeeQuestionStyle) {
  const context = findChalkLeeQuestionContext(state.doc, questionId);
  if (!context) return null;
  const { node, position } = context;
  const currentStyle = document.appearance.questionStyles[String(node.attrs.styleRef ?? document.appearance.defaults.questionStyleRef)];
  const currentFrame = resolveChalkLeeQuestionFrame(currentStyle?.frame, node.attrs.frameLabel);
  // Preserve even an inherited title when switching shapes, including a trip through "无边框".
  const frameLabel = typeof node.attrs.frameLabel === "string" ? node.attrs.frameLabel
    : currentFrame && currentFrame.label !== style.frame?.label ? currentFrame.label : null;
  const transaction = state.tr.setNodeMarkup(position, undefined, {
    ...node.attrs, styleRef, frameLabel, ...chalkLeeQuestionAppearance(style)
  });
  return {
    transaction,
    document: {
      ...document,
      appearance: {
        ...document.appearance,
        questionStyles: {
          ...document.appearance.questionStyles,
          [styleRef]: structuredClone(style)
        }
      }
    }
  };
}

/** The paper's questions and groups with their positions, those in boxes included: the ones a frame can number. */
function paperQuestions(doc: ProseMirrorNode) {
  const questions: Array<{ node: ProseMirrorNode; position: number }> = [];
  const isQuestion = (node: ProseMirrorNode) => node.type.name === "question" || node.type.name === "questionGroup";
  doc.forEach((node, position) => {
    if (isQuestion(node)) questions.push({ node, position });
    else if (node.type.name === "box") node.forEach((child, offset) => { if (isQuestion(child)) questions.push({ node: child, position: position + 1 + offset }); });
  });
  return questions;
}

const NUMBERED_TITLE = /^(.*?\D)\s*\d{1,3}$/;

/**
 * “单独编号” for a question's frame: every question with the same frame is numbered by it from 1 (例1, 例2) and takes
 * no place among the paper's numbers, or no longer is. Titles written with their number (例1, 例2) become the frame's
 * title 例; turned off, each question keeps the title it showed, so nothing printed changes but the order no longer
 * renumbers it. Copy-on-write like the other frame changes, in one undoable step.
 */
export function chalkLeeQuestionFrameNumberingChange(state: EditorState, document: ChalkLeeDocument, questionId: string, numbered: boolean) {
  const context = findChalkLeeQuestionContext(state.doc, questionId);
  if (!context) return null;
  const { questionStyles: styles, defaults } = document.appearance;
  const ref = String(context.node.attrs.styleRef ?? defaults.questionStyleRef);
  const style = styles[ref];
  if (!style?.frame || Boolean(style.frame.numbered) === numbered) return null;
  const members = paperQuestions(state.doc).filter(({ node }) => String(node.attrs.styleRef ?? defaults.questionStyleRef) === ref);
  if (!members.some(({ node }) => node.attrs.id === questionId)) return null;
  const own = (node: ProseMirrorNode) => typeof node.attrs.frameLabel === "string" ? node.attrs.frameLabel.trim() : null;
  let label = style.frame.label.trim();
  const titles = new Map<ProseMirrorNode, string | null>();
  if (numbered) {
    // Titles that carry their number give the frame its title when it has none of its own words.
    const prefixes = members.map(({ node }) => NUMBERED_TITLE.exec(own(node) ?? "")?.[1].trim()).filter((prefix): prefix is string => Boolean(prefix));
    if ((!label || chalkLeeFrameTitleHasNumber(label)) && prefixes.length) label = prefixes.sort((a, b) => prefixes.filter(p => p === b).length - prefixes.filter(p => p === a).length)[0];
    for (const { node } of members) {
      const title = own(node);
      const prefix = NUMBERED_TITLE.exec(title ?? "")?.[1].trim();
      if (title !== null && (title === label || prefix === label)) titles.set(node, null);
    }
  } else {
    const counter = chalkLeeQuestionCounter();
    for (const { node } of paperQuestions(state.doc)) {
      const shown = counter.frame({ type: node.type.name, attrs: node.attrs });
      if (shown?.title && members.some(member => member.node === node)) titles.set(node, shown.title);
    }
  }
  // Off is kept as `false`, so the titles it leaves (例1, 例2) are not taken for numbering again when the document opens.
  const frame = { ...style.frame, label, numbered };
  const next: ChalkLeeQuestionStyle = { ...style, frame };
  const copy = chalkLeeQuestionStyleCopy(styles, ref.replace(/\.(un)?numbered(\.\d+)?$/, ""), next, numbered ? "numbered" : "unnumbered");
  const appearance = chalkLeeQuestionAppearance(next);
  const transaction = state.tr;
  // Turned off, the questions take places among the paper's numbers again: automatic numbers they would move keep
  // the number they print, as a run the paper renumbers from then on.
  if (!numbered) for (const { node, position, label: fixed } of shiftedNumbers(state.doc, new Set(members.map(member => member.node)))) {
    transaction.setNodeMarkup(position, undefined, { ...node.attrs, number: { mode: "fixed", label: fixed } });
  }
  for (const { node, position } of members) {
    const title = titles.has(node) ? titles.get(node) : node.attrs.frameLabel;
    transaction.setNodeMarkup(position, undefined, { ...node.attrs, styleRef: copy.ref, frameLabel: title ?? null, ...appearance });
  }
  return {
    transaction,
    document: { ...document, appearance: { ...document.appearance, questionStyles: { ...styles, [copy.ref]: structuredClone(next) } } }
  };
}

/**
 * Automatic numbers of the paper (questions in boxes and subquestions of a group that continues the paper's numbers
 * included) that would change once `freed` no longer take their numbers from their frame.
 */
function shiftedNumbers(doc: ProseMirrorNode, freed: ReadonlySet<ProseMirrorNode>) {
  const before = chalkLeeQuestionCounter(), after = chalkLeeQuestionCounter();
  const counted = (node: ProseMirrorNode, free = false) => ({ type: node.type.name, attrs: free ? { ...node.attrs, runtimeFrame: null } : node.attrs });
  const shifted: Array<{ node: ProseMirrorNode; position: number; label: string }> = [];
  const take = (node: ProseMirrorNode, position: number, was: number | null, will: number | null) => {
    if (was !== null && will !== null && was !== will && (node.attrs.number?.mode ?? "auto") === "auto") shifted.push({ node, position, label: String(was) });
  };
  const visit = (parent: ProseMirrorNode, start: number) => parent.forEach((node, offset) => {
    const position = start + offset;
    if (node.type.name === "box") return visit(node, position + 1);
    if (node.type.name !== "question" && node.type.name !== "questionGroup") return;
    take(node, position, before.next(counted(node)), after.next(counted(node, freed.has(node))));
    if (node.type.name !== "questionGroup") return;
    const was = before.group(counted(node)), will = after.group(counted(node));
    node.forEach((part, partOffset) => {
      if (part.type.name === "subQuestionList") part.forEach((child, childOffset) => {
        const at = position + 1 + partOffset + 1 + childOffset;
        const [a, b] = [was(), will()];
        if (node.attrs.number?.mode === "continue") take(child, at, a, b);
      });
    });
  });
  visit(doc, 0);
  return shifted;
}
