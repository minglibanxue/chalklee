import type { ChalkLeeBoxStyle } from "@chalklee/format";
import { NodeSelection, Selection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { CHALKLEE_DEFAULT_BOX_STYLE, chalkLeeLabelKind, normalizeChalkLeeBoxKeywords } from "../../../shared/document/layouts";
import { DEFAULT_SAMPLE_BOX_LABEL, chalkLeeSampleKindQuestion, isDefaultSampleBoxLabel } from "../../../shared/document/layoutSample";
import { findChalkLeeBox } from "./extensions/boxNodes";
import { chalkLeeBoxStyleAppearance, type ChalkLeeEditorLayout } from "./layoutAppearance";

export const TEMPLATE_BOX_NAME_LIMIT = 20;

/** Splits teacher input like "实验、现象, 结论" into normalized keywords. */
export function parseTemplateBoxKeywords(raw: string): string[] {
  return normalizeChalkLeeBoxKeywords(raw.split(/[、,，;；\s]+/));
}

/**
 * 适用于 of one of a template's styles, in one undoable step. A name is for one style alone, so a word this one takes
 * leaves the others. `shown` is every style's words as the page shows them, the common ones included.
 */
export function chalkLeeTemplateBoxKeywordsTransaction(state: EditorState, boxId: string, keywords: readonly string[], shown: ReadonlyArray<{ id: string; keywords: readonly string[] }> = []): Transaction | null {
  const box = findChalkLeeBox(state.doc, boxId);
  if (!box || isDefaultSampleBoxLabel(box.node.attrs.label)) return null;
  const current = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null) ?? { boxStyles: {} };
  const cleaned = normalizeChalkLeeBoxKeywords(keywords);
  const had = shown.find(item => item.id === boxId)?.keywords ?? [], added = cleaned.filter(word => !had.includes(word));
  const others = Object.fromEntries(shown.flatMap(item => item.id !== boxId && item.keywords.some(word => added.includes(word))
    ? [[item.id, item.keywords.filter(word => !added.includes(word))]] : []));
  const next = { ...(current.templateBoxKeywords ?? {}), ...others, [boxId]: cleaned };
  if (JSON.stringify(next) === JSON.stringify(current.templateBoxKeywords ?? {})) return null;
  return state.tr.setDocAttribute("runtimeLayout", { ...current, templateBoxKeywords: next });
}

/** Validates a template box title before adding or renaming; returns an error message or null when valid. */
export function validateTemplateBoxName(raw: string, existingLabels: readonly string[], currentLabel?: string): string | null {
  const label = raw.replace(/\s+/g, " ").trim();
  if (!label) return "请输入名称";
  if (Array.from(label).length > TEMPLATE_BOX_NAME_LIMIT) return `名称最多 ${TEMPLATE_BOX_NAME_LIMIT} 字`;
  if (isDefaultSampleBoxLabel(label)) return `不能使用“${DEFAULT_SAMPLE_BOX_LABEL}”作为名称`;
  const current = currentLabel?.trim();
  if (existingLabels.some(item => item.trim() === label && item.trim() !== current)) return `已有“${label}”`;
  return null;
}

/** 添加一种: a style of knowledge (or of a block with 正文, as 学习目标) on the sample paper, starting from the default one's look. */
export function chalkLeeAddTemplateBoxTransaction(
  state: EditorState,
  raw: string,
  createId: () => string = () => `node_${crypto.randomUUID()}`
): { transaction: Transaction; boxId: string } | null {
  const label = raw.replace(/\s+/g, " ").trim();
  if (!label || isDefaultSampleBoxLabel(label)) return null;
  const current = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null) ?? { boxStyles: {} };
  const baseStyle = (current.boxStyleRef ? current.boxStyles[current.boxStyleRef] : undefined) ?? CHALKLEE_DEFAULT_BOX_STYLE;
  const style: ChalkLeeBoxStyle = {
    ...structuredClone(baseStyle),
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
  const boxNode = state.schema.nodeFromJSON({
    type: "box",
    attrs: { id: boxId, kind: label, label, styleRef, runtimeStyle, runtimeFrame },
    content: [{ type: "paragraph", attrs: { id: createId() }, content: [{ type: "text", text: `这里是“${label}”的示例内容。` }] }]
  });

  // Before 默认, which stays at the bottom of the sample handout.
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

/** 添加一种 of question: the sample paper shows a question of it, after the last of those the template has a look for. */
export function chalkLeeWithSampleKindQuestion(transaction: Transaction, category: number, createId: () => string = () => `node_${crypto.randomUUID()}`): Transaction {
  let insertAt: number | null = null;
  transaction.doc.forEach((node, offset) => { if (node.type.name === "question" && Number(node.attrs.category) > 1) insertAt = offset + node.nodeSize; });
  return transaction.insert(insertAt ?? transaction.doc.content.size, transaction.doc.type.schema.nodeFromJSON(chalkLeeSampleKindQuestion(category, createId)));
}

/** The sample paper's questions of a kind, taken off it before the kind is. */
export function chalkLeeWithoutSampleKindQuestions(transaction: Transaction, category: number): Transaction {
  const found: Array<[number, number]> = [];
  transaction.doc.forEach((node, offset) => { if (node.type.name === "question" && Number(node.attrs.category) === category) found.unshift([offset, offset + node.nodeSize]); });
  for (const [from, to] of found) transaction.delete(from, to);
  return transaction;
}

/** Renames a template box type on the sample paper and updates its dedicated box style label. */
export function chalkLeeRenameTemplateBoxTransaction(state: EditorState, boxId: string, rawNext: string): Transaction | null {
  const box = findChalkLeeBox(state.doc, boxId);
  if (!box || isDefaultSampleBoxLabel(box.node.attrs.label)) return null;
  const label = rawNext.replace(/\s+/g, " ").trim();
  if (!label || isDefaultSampleBoxLabel(label) || label === String(box.node.attrs.label ?? "").trim()) return null;

  const transaction = state.tr.setNodeMarkup(box.position, undefined, { ...box.node.attrs, label, ...(box.node.attrs.kind ? { kind: label } : {}) });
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
