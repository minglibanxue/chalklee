import type { ChalkLeeBoxStyle } from "@chalklee/format";
import { NodeSelection, Selection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { CHALKLEE_DEFAULT_BOX_STYLE, chalkLeeLabelKind, normalizeChalkLeeBoxKeywords } from "../../../shared/document/layouts";
import { DEFAULT_SAMPLE_BOX_LABEL, isDefaultSampleBoxLabel } from "../../../shared/document/layoutSample";
import { findChalkLeeBox } from "./extensions/boxNodes";
import { chalkLeeBoxStyleAppearance, type ChalkLeeEditorLayout } from "./layoutAppearance";

export const TEMPLATE_BOX_NAME_LIMIT = 20;

const QUESTION_BOX_HINT = /例|练|变式|压轴|题|巩固|检测|作业|演练/;

/** Whether a box title usually frames questions (so the sample box includes a question for numbering & solution settings). */
export function suggestQuestionBox(label: string): boolean {
  return QUESTION_BOX_HINT.test(label.trim());
}

/** Splits teacher input like "实验、现象, 结论" into normalized keywords. */
export function parseTemplateBoxKeywords(raw: string): string[] {
  return normalizeChalkLeeBoxKeywords(raw.split(/[、,，;；\s]+/));
}

/** Updates a template box's custom title-matching keywords inside `runtimeLayout`, in one undoable step. */
export function chalkLeeTemplateBoxKeywordsTransaction(state: EditorState, boxId: string, keywords: readonly string[]): Transaction | null {
  const box = findChalkLeeBox(state.doc, boxId);
  if (!box || isDefaultSampleBoxLabel(box.node.attrs.label)) return null;
  const current = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null) ?? { boxStyles: {} };
  const cleaned = normalizeChalkLeeBoxKeywords(keywords);
  const existing = current.templateBoxKeywords?.[boxId];
  if (existing && JSON.stringify(existing) === JSON.stringify(cleaned)) return null;
  const nextKeywords = { ...(current.templateBoxKeywords ?? {}), [boxId]: cleaned };
  return state.tr.setDocAttribute("runtimeLayout", { ...current, templateBoxKeywords: nextKeywords });
}
/** Validates a template box title before adding or renaming; returns an error message or null when valid. */
export function validateTemplateBoxName(raw: string, existingLabels: readonly string[], currentLabel?: string): string | null {
  const label = raw.replace(/\s+/g, " ").trim();
  if (!label) return "请输入盒子标题";
  if (Array.from(label).length > TEMPLATE_BOX_NAME_LIMIT) return `标题最多 ${TEMPLATE_BOX_NAME_LIMIT} 字`;
  if (isDefaultSampleBoxLabel(label)) return `不能使用“${DEFAULT_SAMPLE_BOX_LABEL}”作为专用盒子名称`;
  const current = currentLabel?.trim();
  if (existingLabels.some(item => item.trim() === label && item.trim() !== current)) return `已有“${label}”盒子`;
  return null;
}

/**
 * Adds a new named box type to the template sample paper and registers its dedicated style in `runtimeLayout.boxStyles`,
 * cloning the template's current default box look as its starting point.
 */
export function chalkLeeAddTemplateBoxTransaction(
  state: EditorState,
  options: { label: string; forQuestions: boolean },
  createId: () => string = () => `node_${crypto.randomUUID()}`
): { transaction: Transaction; boxId: string } | null {
  const label = options.label.replace(/\s+/g, " ").trim();
  if (!label || isDefaultSampleBoxLabel(label)) return null;
  const current = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null) ?? { boxStyles: {} };
  const baseStyle = (current.boxStyleRef ? current.boxStyles[current.boxStyleRef] : undefined) ?? CHALKLEE_DEFAULT_BOX_STYLE;
  const style: ChalkLeeBoxStyle = {
    ...structuredClone(baseStyle),
    ...(options.forQuestions ? { breakInside: "avoid" } : {}),
    frame: {
      ...(baseStyle.frame ? structuredClone(baseStyle.frame) : { label: "", design: "line", labelPosition: "top-left", labelStyle: "plain" }),
      label
    }
  };
  const kind = chalkLeeLabelKind(label);
  const preferred = kind ? `box.${kind}` : "box.custom";
  let styleRef = preferred;
  for (let index = 2; current.boxStyles[styleRef]; index++) styleRef = `${preferred}-${index}`;

  const boxId = createId();
  const { runtimeStyle, runtimeFrame } = chalkLeeBoxStyleAppearance(style);
  const paragraph = (text: string) => ({ type: "paragraph", attrs: { id: createId() }, content: [{ type: "text", text }] });
  const body = options.forQuestions
    ? [{
        type: "question",
        attrs: { id: createId(), number: { mode: "auto" } },
        content: [
          { type: "questionStem", attrs: { id: createId() }, content: [paragraph(`这里是“${label}”盒子里的示例题目。`)] },
          { type: "questionAnswer", attrs: { id: createId() }, content: [paragraph("示例答案")] },
          { type: "questionAnalysis", attrs: { id: createId() }, content: [paragraph(`套用模板时，标题为“${label}”的题目盒子会自动使用此样式。`)] }
        ]
      }]
    : [paragraph(`这里是“${label}”盒子的示例内容，套用模板时标题为“${label}”的盒子会自动使用此样式。`)];

  const boxNode = state.schema.nodeFromJSON({
    type: "box",
    attrs: { id: boxId, label, styleRef, runtimeStyle, runtimeFrame },
    content: body
  });

  // Insert right before 默认盒子 so the fallback box stays at the bottom of the sample handout.
  let insertAt = state.doc.content.size;
  state.doc.forEach((node, offset) => {
    if (node.type.name === "box" && isDefaultSampleBoxLabel(node.attrs.label)) insertAt = offset;
  });

  const nextLayout: ChalkLeeEditorLayout = {
    ...current,
    boxStyles: { ...current.boxStyles, [styleRef]: style }
  };
  const transaction = state.tr
    .setDocAttribute("runtimeLayout", nextLayout)
    .insert(insertAt, boxNode);
  transaction.setSelection(NodeSelection.create(transaction.doc, insertAt));
  return { transaction, boxId };
}

/** Renames a template box type on the sample paper and updates its dedicated box style label. */
export function chalkLeeRenameTemplateBoxTransaction(state: EditorState, boxId: string, rawNext: string): Transaction | null {
  const box = findChalkLeeBox(state.doc, boxId);
  if (!box || isDefaultSampleBoxLabel(box.node.attrs.label)) return null;
  const label = rawNext.replace(/\s+/g, " ").trim();
  if (!label || isDefaultSampleBoxLabel(label) || label === String(box.node.attrs.label ?? "").trim()) return null;

  const transaction = state.tr.setNodeMarkup(box.position, undefined, { ...box.node.attrs, label });
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const styleRef = typeof box.node.attrs.styleRef === "string" ? box.node.attrs.styleRef : null;
  if (current && styleRef && current.boxStyles[styleRef] && styleRef !== current.boxStyleRef) {
    let shared = false;
    state.doc.forEach(node => {
      if (node.type.name === "box" && String(node.attrs.id) !== boxId && node.attrs.styleRef === styleRef) shared = true;
    });
    if (!shared) {
      const style = structuredClone(current.boxStyles[styleRef]);
      style.frame = { ...(style.frame ?? { label: "", design: "line", labelPosition: "top-left", labelStyle: "plain" }), label };
      transaction.setDocAttribute("runtimeLayout", { ...current, boxStyles: { ...current.boxStyles, [styleRef]: style } });
    }
  }
  return transaction.setSelection(NodeSelection.create(transaction.doc, box.position));
}

/** Removes a named box type from the template sample paper and drops its unreferenced style from `runtimeLayout.boxStyles`. */
export function chalkLeeDeleteTemplateBoxTransaction(state: EditorState, boxId: string): Transaction | null {
  const box = findChalkLeeBox(state.doc, boxId);
  if (!box || isDefaultSampleBoxLabel(box.node.attrs.label)) return null;

  const transaction = state.tr.delete(box.position, box.position + box.node.nodeSize);
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const styleRef = typeof box.node.attrs.styleRef === "string" ? box.node.attrs.styleRef : null;
  if (current) {
    let nextLayout: ChalkLeeEditorLayout | null = null;
    if (styleRef && styleRef !== current.boxStyleRef && current.boxStyles[styleRef]) {
      let stillUsed = false;
      transaction.doc.forEach(node => {
        if (node.type.name === "box" && node.attrs.styleRef === styleRef) stillUsed = true;
      });
      if (!stillUsed) {
        const boxStyles = { ...current.boxStyles };
        delete boxStyles[styleRef];
        nextLayout = { ...current, boxStyles };
      }
    }
    if (current.templateBoxKeywords && Object.prototype.hasOwnProperty.call(current.templateBoxKeywords, boxId)) {
      const templateBoxKeywords = { ...current.templateBoxKeywords };
      delete templateBoxKeywords[boxId];
      nextLayout = { ...(nextLayout ?? current), ...(Object.keys(templateBoxKeywords).length ? { templateBoxKeywords } : { templateBoxKeywords: undefined }) };
    }
    if (nextLayout) transaction.setDocAttribute("runtimeLayout", nextLayout);
  }
  return transaction.setSelection(Selection.atStart(transaction.doc));
}
