import type { Editor } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import { AlignCenter, AlignJustify, AlignLeft, AlignRight } from "lucide-react";
import { chalkLeeSetBlockStyleTransaction, chalkLeeToggleListTransaction } from "./numberedBlocks";
import { applyChalkLeeTextStyleAttributeToRange, mergeChalkLeeTextStyleAttribute, type ChalkLeeTextStyleAttribute, type ChalkLeeTextStyleValue } from "./editing";
import { chalkLeeChosenSpanFontFamily, type ChalkLeeFontScript } from "../../../shared/document/bodyFonts";
import { chalkLeeIsAlignedPartLine, chalkLeeIsWritingPromptOpening, chalkLeeStemInsetPt } from "./regionExit";

export function setSelectedBlockStyle(editor: Editor, value: string) {
  const transaction = chalkLeeSetBlockStyleTransaction(editor.state, value);
  if (transaction) {
    editor.view.dispatch(transaction);
    editor.view.dispatch(closeHistory(editor.state.tr));
  }
  editor.view.focus();
}

export function isTextAligned(editor: Editor | null, alignment: "left" | "center" | "right" | "justify") {
  if (!editor) return false;
  const node = currentTextBlock(editor);
  if (!node) return false;
  return (node.attrs.textAlign ?? "left") === alignment;
}

export function activeTextAlignment(editor: Editor | null): "left" | "center" | "right" | "justify" {
  if (!editor) return "left";
  const alignment = currentTextBlock(editor)?.attrs.textAlign;
  return alignment === "center" || alignment === "right" || alignment === "justify" ? alignment : "left";
}

export function alignmentLabel(alignment: "left" | "center" | "right" | "justify") {
  if (alignment === "center") return "居中";
  if (alignment === "right") return "右对齐";
  if (alignment === "justify") return "两端对齐";
  return "左对齐";
}

export function alignmentIcon(alignment: "left" | "center" | "right" | "justify") {
  if (alignment === "center") return <AlignCenter size={15} />;
  if (alignment === "right") return <AlignRight size={15} />;
  if (alignment === "justify") return <AlignJustify size={15} />;
  return <AlignLeft size={15} />;
}

export function normalizeToolbarColor(value: string) {
  const hex = value.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) return `#${hex.split("").map((part) => `${part}${part}`).join("").toLocaleUpperCase()}`;
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toLocaleUpperCase()}` : "#000000";
}

export function setTextAlignment(editor: Editor, alignment: "left" | "center" | "right" | "justify") {
  setSelectedBlockAttributes(editor, { textAlign: alignment });
}

/** The paragraph the toolbar reports on: the caret's, or for selected table cells the first in the cell clicked last. */
export function currentTextBlock(editor: Editor) {
  const node = editor.state.selection.$from.parent;
  if (node.type.name === "paragraph" || node.type.name === "heading") return node;
  return selectedTextBlocks(editor.state)[0]?.node ?? null;
}

export function setTextStyleAttribute(editor: Editor, attribute: ChalkLeeTextStyleAttribute, value: ChalkLeeTextStyleValue) {
  const { selection, schema } = editor.state;
  const markType = schema.marks.textStyle;
  if (!markType) return;

  if (selection.empty) {
    const next = mergeChalkLeeTextStyleAttribute(editor.getAttributes("textStyle"), attribute, value);
    if (next) editor.chain().focus().setMark("textStyle", next).run();
    else editor.chain().focus().unsetMark("textStyle").run();
    return;
  }

  const transaction = editor.state.tr;
  // Selected table cells are one range each, so a size or colour reaches every cell at once.
  for (const range of selection.ranges) {
    applyChalkLeeTextStyleAttributeToRange(transaction, range.$from.pos, range.$to.pos, markType, attribute, value);
  }
  if (transaction.docChanged) editor.view.dispatch(transaction.scrollIntoView());
  editor.view.focus();
}

/** Underlines that say different things: under one set of words one gives way to the other, and pressing it again takes it off. */
export const chalkLeeUnderlineActive = (editor: Editor, wavy: boolean) => editor.isActive("underline", { style: wavy ? "wavy" : null });
export const toggleChalkLeeWavyUnderline = (editor: Editor) => { editor.chain().focus().toggleMark("underline", { style: "wavy" }).run(); };

/** 着重号: a dot under each selected character, on or off. */
export const chalkLeeEmphasisActive = (editor: Editor) => editor.isActive("textStyle", { emphasis: "dot" });
export const toggleChalkLeeEmphasis = (editor: Editor) => setTextStyleAttribute(editor, "emphasis", chalkLeeEmphasisActive(editor) ? null : "dot");

/** Whether the selected words are letters and digits with no Chinese among them, which a Chinese face is then picked for. */
export function chalkLeeSelectsLettersOnly({ doc, selection }: EditorState): boolean {
  let text = "";
  for (const { $from, $to } of selection.ranges) {
    doc.nodesBetween($from.pos, $to.pos, (node, position) => {
      if (node.isText) text += node.text!.slice(Math.max(0, $from.pos - position), $to.pos - position);
    });
  }
  return /[\p{L}\p{N}]/u.test(text) && !/\p{Script=Han}/u.test(text);
}

/**
 * The toolbar's font for the selection, span by span: a Chinese face changes Chinese text, a Latin one letters, each
 * span keeping its face for the other, and a Chinese one picked for letters alone sets them (`ChalkLeeFontScript`);
 * `null` puts that script back on the document's font.
 */
export function setTextFontFamily(editor: Editor, choice: string | null, script: ChalkLeeFontScript) {
  setTextStyleAttribute(editor, "fontFamily", current =>
    chalkLeeChosenSpanFontFamily(typeof current?.fontFamily === "string" ? current.fontFamily : null, choice, script));
}

type ChalkLeeListType = "bullet" | "ordered";

export function activeListType(editor: Editor | null, listType: ChalkLeeListType) {
  if (!editor) return false;
  const blocks = selectedTextBlocks(editor.state);
  return blocks.length > 0 && blocks.every((item) => item.node.type.name === "paragraph" && item.node.attrs.listType === listType);
}

export function toggleSelectedListType(editor: Editor, listType: ChalkLeeListType) {
  const transaction = chalkLeeToggleListTransaction(editor.state, listType);
  if (transaction) {
    editor.view.dispatch(transaction);
    editor.view.dispatch(closeHistory(editor.state.tr));
  }
  editor.view.focus();
}

/** The paragraphs and headings the selection touches; for selected table cells, those in every cell. */
export function selectedTextBlocks(state: EditorState) {
  const { doc, selection } = state;
  const blocks: Array<{ node: typeof selection.$from.parent; position: number }> = [];
  const seen = new Set<number>();
  for (const range of selection.ranges) {
    doc.nodesBetween(range.$from.pos, range.$to.pos, (node, position) => {
      if ((node.type.name === "paragraph" || node.type.name === "heading") && !seen.has(position)) {
        blocks.push({ node, position });
        seen.add(position);
      }
    });
  }
  const parent = selection.$from.parent;
  if (!blocks.length && (parent.type.name === "paragraph" || parent.type.name === "heading")) {
    blocks.push({ node: parent, position: selection.$from.before() });
  }
  return blocks;
}

export function setSelectedBlockAttributes(editor: Editor, attributes: Record<string, string | number | null>) {
  const transaction = editor.state.tr;
  for (const item of selectedTextBlocks(editor.state)) {
    transaction.setNodeMarkup(item.position, undefined, { ...item.node.attrs, ...attributes }, item.node.marks);
  }
  if (transaction.docChanged) editor.view.dispatch(transaction.scrollIntoView());
  editor.view.focus();
}

export function adjustSelectedBlockIndent(editor: Editor, deltaPt: number) {
  const transaction = chalkLeeBlockIndentTransaction(editor.state, deltaPt);
  if (transaction.docChanged) editor.view.dispatch(transaction.scrollIntoView());
  editor.view.focus();
}

/** Indents or outdents the selected paragraphs and headings, as the toolbar's indent buttons and Tab do. */
export function chalkLeeBlockIndentTransaction(state: EditorState, deltaPt: number) {
  const transaction = state.tr;
  for (const item of selectedTextBlocks(state)) {
    // A later stem line lines up with the text above by default: decreasing takes that away so it starts under
    // the number, and increasing from there lines it up again. Answer and analysis lines never go left of it.
    // An unnumbered writing prompt's first line is indented by default: decreasing takes that away, increasing
    // from there brings it back, before any left indent of the paragraph's own.
    if (item.node.type.name === "paragraph" && item.node.attrs.listType == null && item.node.attrs.indentLeftPt == null
      && chalkLeeIsWritingPromptOpening(state, item.position)) {
      const first = item.node.attrs.firstLineIndentPt;
      const opening = first == null ? (deltaPt < 0 ? 0 : undefined) : first === 0 && deltaPt > 0 ? null : undefined;
      if (opening !== undefined) {
        transaction.setNodeMarkup(item.position, undefined, { ...item.node.attrs, firstLineIndentPt: opening }, item.node.marks);
        continue;
      }
    }
    if (item.node.type.name === "paragraph" && item.node.attrs.listType == null && chalkLeeIsAlignedPartLine(state, item.position)) {
      const indent = item.node.attrs.indentLeftPt;
      const aligned = indent == null ? (deltaPt < 0 ? 0 : undefined) : indent === 0 && deltaPt > 0 ? null : undefined;
      if (aligned !== undefined) {
        transaction.setNodeMarkup(item.position, undefined, { ...item.node.attrs, indentLeftPt: aligned }, item.node.marks);
        continue;
      }
    }
    // The stored indent includes the number column. Step from the visible text edge and
    // return to the document's alignment when the extra indent has been taken away.
    const line = state.doc.resolve(item.position);
    const inset = item.node.type.name === "paragraph" && item.node.attrs.listType == null ? chalkLeeStemInsetPt(line) : 0;
    const current = Math.max(line.index() === 0 ? inset : 0, item.node.attrs.indentLeftPt ?? inset);
    const moved = Math.min(144, current + deltaPt);
    const next = moved > inset ? moved : null;
    // Later lines hung under the first go back with the indent they hang from, or the first would stick out to the left.
    const hangs = deltaPt < 0 && next === null && item.node.attrs.firstLineIndentPt < 0;
    // Already at either end: leave nothing to undo.
    if (next === (item.node.attrs.indentLeftPt ?? null) && !hangs) continue;
    transaction.setNodeMarkup(item.position, undefined, {
      ...item.node.attrs,
      indentLeftPt: next,
      ...hangs ? { firstLineIndentPt: null, firstLineIndentChars: null } : {}
    }, item.node.marks);
  }
  return transaction;
}
