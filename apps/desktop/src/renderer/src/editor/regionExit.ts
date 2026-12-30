import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { chalkLeeQuestionNumberSlotPt } from "@chalklee/format";
import { chalkLeeMaterialIsStem } from "./kindLook";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeePreviousVisibleCaret } from "./optionEditing";
import { chalkLeeQuestionRole } from "./questionTypeMarks";

export const chalkLeeRegionExitKey = new PluginKey("chalkLeeQuestionRegionAuthoring");

const isQuestionObject = (name: string) => name === "question" || name === "questionGroup";

const REGION_TYPES = new Set(["questionStem", "questionMaterial", "option", "questionAnswer", "questionAnalysis"]);

/** Where the text of a numbered stem starts, measured from the number. Resolve just before the paragraph. */
export function chalkLeeStemInsetPt(line: ResolvedPos) {
  if (line.depth < 2) return 0;
  const owner = line.node(-1);
  const numbering = (line.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.questionNumbering;
  if (line.parent.type.name === "questionMaterial") {
    return line.index() === 0 && chalkLeeMaterialIsStem(owner) ? chalkLeeQuestionNumberSlotPt(numbering) : 0;
  }
  if (line.parent.type.name !== "questionStem" || owner.attrs.sourceBlankId || owner.attrs.number?.mode === "none") return 0;
  if (line.node(-2).type.name === "subQuestionList" && line.node(-3).attrs.number?.mode !== "continue") {
    return chalkLeeQuestionNumberSlotPt({ style: numbering?.subStyle ?? "paren" });
  }
  return chalkLeeQuestionNumberSlotPt(numbering);
}

/**
 * Backspace at the start of a question part (stem, option, answer, analysis) stays inside it: the part
 * is never removed or joined to the one before, and the caret stays. Only a blank first line before
 * more content goes, like any empty line. An empty supplementary passage can also be removed with Backspace.
 */
export function chalkLeeRegionStartBackspaceTransaction(state: EditorState, visible?: (textblock: number) => boolean) {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty || selection.$from.parentOffset !== 0) return null;
  const cursor = selection.$from;
  if (cursor.depth < 2 || !cursor.parent.isTextblock) return null;
  const region = cursor.node(cursor.depth - 1);
  const index = cursor.index(-1);
  if (!REGION_TYPES.has(region.type.name) || index > 1) return null;
  const first = region.firstChild!;
  if (region.type.name === "questionMaterial" && cursor.node(-2).type.name === "subQuestionList"
    && region.childCount === 1 && first.type.name === "paragraph" && !first.content.size) {
    return deleteSupplementTransaction(state, cursor.before(-1), visible);
  }
  if (first.content.size > 0 || region.childCount === 1) return index === 0 ? state.tr : null;
  // Removing a blank opening from either side can promote a line outdented by Backspace.
  // Keep the original opening if both are blank, otherwise keep the written line and its formatting.
  const second = region.child(1);
  if (region.type.name === "questionStem" && first.type.name === "paragraph" && first.attrs.listType == null
    && second.type.name === "paragraph" && second.attrs.listType == null && second.attrs.indentLeftPt === 0
    && chalkLeeStemInsetPt(state.doc.resolve(cursor.before())) > 0) {
    const start = cursor.start(-1);
    const tr = index === 1 && second.content.size === 0
      ? state.tr.delete(cursor.before(), cursor.after())
      : state.tr.delete(start, start + first.nodeSize).setNodeAttribute(start, "indentLeftPt", null);
    return tr.setSelection(TextSelection.create(tr.doc, start + 1)).scrollIntoView();
  }
  if (index !== 0) return null;
  const transaction = state.tr.delete(cursor.before(), cursor.after());
  const next = TextSelection.findFrom(transaction.doc.resolve(cursor.before()), 1, true);
  return next ? transaction.setSelection(next).scrollIntoView() : transaction;
}

/**
 * Whether the later lines of a stem line up with the text after the number, with the choice of starting under
 * the number instead. Answer and analysis lines always stay right of the label and its divider, like option
 * lines. A line with its own left indent keeps that indent. An unnumbered writing task's prompt runs the full
 * width, as papers print it; a numbered one lines up like any question.
 */
function outdentsLaterLines(state: EditorState, region: ProseMirrorNode, owner: ProseMirrorNode) {
  return region.type.name === "questionStem" && owner.type.name === "question" && !unnumberedWriting(state, owner);
}

const unnumberedWriting = (state: EditorState, owner: ProseMirrorNode) =>
  (owner.attrs.number as { mode?: string } | null)?.mode === "none" && chalkLeeQuestionRole(state, owner) === "writing";

/** Whether the paragraph at this position opens an unnumbered writing prompt, whose first line is indented by default. */
export function chalkLeeIsWritingPromptOpening(state: EditorState, position: number) {
  const $line = state.doc.resolve(position);
  if ($line.depth < 2 || $line.index() !== 0 || $line.parent.type.name !== "questionStem") return false;
  const owner = $line.node($line.depth - 1);
  return owner.type.name === "question" && unnumberedWriting(state, owner);
}

/** Whether the paragraph at this position is a later stem line that may start under the number. */
export function chalkLeeIsAlignedPartLine(state: EditorState, position: number) {
  const $line = state.doc.resolve(position);
  return $line.depth >= 2 && $line.index() > 0 && outdentsLaterLines(state, $line.parent, $line.node($line.depth - 1));
}

/**
 * Backspace at the start of a later stem line first takes away the indent that lines it up with the text above,
 * so the line starts under the number; the next Backspace joins it to the line above as before, an empty line
 * being removed. In an answer or analysis Backspace joins at once. List items keep their own Backspace.
 */
export function chalkLeeRegionIndentBackspaceTransaction(state: EditorState) {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty || selection.$from.parentOffset !== 0) return null;
  const cursor = selection.$from;
  const line = cursor.parent;
  // As in Word, Backspace at the start of an indented first line takes the indent away before anything else.
  if (line.type.name === "paragraph" && line.attrs.firstLineIndentPt == null && line.attrs.listType == null
    && cursor.depth >= 2 && chalkLeeIsWritingPromptOpening(state, cursor.before())) {
    return state.tr.setNodeMarkup(cursor.before(), undefined, { ...line.attrs, firstLineIndentPt: 0 }, line.marks);
  }
  if (cursor.depth < 3 || line.type.name !== "paragraph"
    || line.attrs.listType != null || line.attrs.indentLeftPt != null) return null;
  if (cursor.index(cursor.depth - 1) === 0 || !outdentsLaterLines(state, cursor.node(cursor.depth - 1), cursor.node(cursor.depth - 2))) return null;
  return state.tr.setNodeMarkup(cursor.before(), undefined, { ...line.attrs, indentLeftPt: 0 }, line.marks);
}

/**
 * The delete button on an answer or analysis: remove it (with the group summary that held only it).
 * A caret inside goes to the end of the text before it, skipping hidden parts.
 */
export function chalkLeeDeleteSolutionTransaction(state: EditorState, position: number, visible?: (textblock: number) => boolean) {
  const region = state.doc.nodeAt(position);
  if (!region || !["questionAnswer", "questionAnalysis"].includes(region.type.name)) return null;
  const $region = state.doc.resolve(position);
  let from = position, to = position + region.nodeSize;
  if ($region.parent.type.name === "questionSolution" && $region.parent.childCount === 1) {
    from = $region.before();
    to = $region.after();
  }
  return deleteRegion(state, from, to, visible);
}

export function deleteSupplementTransaction(state: EditorState, position: number, visible?: (textblock: number) => boolean) {
  const region = state.doc.nodeAt(position);
  if (region?.type.name !== "questionMaterial" || state.doc.resolve(position).parent.type.name !== "subQuestionList") return null;
  return deleteRegion(state, position, position + region.nodeSize, visible);
}

function deleteRegion(state: EditorState, from: number, to: number, visible?: (textblock: number) => boolean) {
  const { from: caret } = state.selection;
  const transaction = closeHistory(state.tr.delete(from, to));
  if (caret < from || caret > to) return transaction;
  const selection = chalkLeePreviousVisibleCaret(transaction.doc, from, visible);
  return selection ? transaction.setSelection(selection).scrollIntoView() : transaction;
}

/**
 * Backspace at the start of a body paragraph right after a question: an empty line is removed, and either way the
 * caret moves to the end of the question instead of merging the paragraph into it.
 */
export function chalkLeeAfterQuestionBackspaceTransaction(state: EditorState, visible?: (textblock: number) => boolean) {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty || selection.$from.parentOffset !== 0) return null;
  const cursor = selection.$from;
  if (cursor.depth !== 1 || cursor.parent.type.name !== "paragraph" || cursor.parent.attrs.listType != null) return null;
  const index = cursor.index(0);
  if (index === 0 || !isQuestionObject(state.doc.child(index - 1).type.name)) return null;
  const transaction = state.tr;
  const start = cursor.before();
  const plainEmpty = cursor.parent.content.size === 0
    && Object.entries(cursor.parent.attrs).every(([name, value]) => name === "id" || name === "runtimeStyle" || value == null);
  if (plainEmpty && index < state.doc.childCount - 1) transaction.delete(start, cursor.after());
  const caret = chalkLeePreviousVisibleCaret(transaction.doc, start, visible);
  if (!caret) return null;
  return closeHistory(transaction.setSelection(caret)).scrollIntoView();
}
