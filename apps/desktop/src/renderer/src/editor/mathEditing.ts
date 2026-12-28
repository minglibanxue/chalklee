import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Mark } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection, type EditorState, type SelectionBookmark, type Transaction } from "@tiptap/pm/state";
import type { InsertOptions } from "mathlive";
import { editableChemistryLatex, mathFieldSource, mathLiveLatex, spaceOperatorArguments, standingFormulaAlign } from "../../../shared/document/mathLatex";
import { setChalkLeeCaretAfterInsertedContent } from "./editorWorkflow";

export const CHALKLEE_MATH_EDIT_REQUEST_EVENT = "chalklee-math-edit-request";
export const CHALKLEE_PENDING_EDITOR_DRAFT_EVENT = "chalklee-pending-editor-draft";
export const CHALKLEE_FLUSH_PENDING_EDITOR_DRAFTS_EVENT = "chalklee-flush-pending-editor-drafts";

export interface ChalkLeePendingEditorDraftDetail { key: string; pending: boolean }
/**
 * Where the caret starts in a formula opened for editing: at one end, or where it was clicked. Pressed `from` a point
 * and dragged, what is dragged over is selected, the selection following the pointer until it is let go.
 */
export type ChalkLeeMathCaret = "start" | "end" | { x: number; y: number; from?: { x: number; y: number } };
/** A key that reached a formula from the text beside it, done once the formula is open: Backspace or Delete. */
export type ChalkLeeMathOpeningKey = "Backspace" | "Delete";
export type ChalkLeeMathEditRequest = { kind: "edit"; position: number; caret?: ChalkLeeMathCaret; key?: ChalkLeeMathOpeningKey }
  | { kind: "insert-inline" }
  | { kind: "insert-block"; position: number };

export type ChalkLeeMathTarget = {
  bookmark: SelectionBookmark;
  marks: readonly Mark[];
} & ({ kind: "edit"; position: number; nodeType: "mathInline" | "blockMath"; originalLatex: string; caret?: ChalkLeeMathCaret; key?: ChalkLeeMathOpeningKey }
  | { kind: "insert-inline" }
  | { kind: "insert-block"; position: number });

export function requestChalkLeeMathEdit(editor: Editor, detail: ChalkLeeMathEditRequest) {
  editor.view.dom.dispatchEvent(new CustomEvent(CHALKLEE_MATH_EDIT_REQUEST_EVENT, { detail }));
}

export function requestSelectedChalkLeeMathEdit(editor: Editor): boolean {
  const selection = editor.state.selection;
  if (!(selection instanceof NodeSelection)
    || !["mathInline", "blockMath"].includes(selection.node.type.name)) return false;
  requestChalkLeeMathEdit(editor, { kind: "edit", position: selection.from });
  return true;
}

/** Set on the editor while a math editing host listens, so keys only lead into formulas that can be edited. */
export const CHALKLEE_MATH_HOST_ATTRIBUTE = "data-chalklee-math-host";

/**
 * An arrow key at a formula's edge goes into it, its field opening at the side the caret came from, as moving
 * through any other text would. Backspace or Delete beside a formula goes into it the same way and deletes the one
 * character it reached, so a formula is deleted as the text around it is, a character at a time.
 */
export function enterAdjacentChalkLeeInlineMath(editor: Editor, direction: "forward" | "backward", key?: ChalkLeeMathOpeningKey): boolean {
  const { selection } = editor.state;
  if (!editor.isEditable || !editor.view.dom.hasAttribute(CHALKLEE_MATH_HOST_ATTRIBUTE) || !(selection instanceof TextSelection) || !selection.empty) return false;
  const node = direction === "forward" ? selection.$from.nodeAfter : selection.$from.nodeBefore;
  if (node?.type.name !== "mathInline") return false;
  const position = direction === "forward" ? selection.from : selection.from - node.nodeSize;
  requestChalkLeeMathEdit(editor, { kind: "edit", position, caret: direction === "forward" ? "start" : "end", ...(key ? { key } : {}) });
  return true;
}

export function flushChalkLeePendingEditorDrafts(editor: Editor) {
  editor.view.dom.dispatchEvent(new CustomEvent(CHALKLEE_FLUSH_PENDING_EDITOR_DRAFTS_EVENT));
}

export function chalkLeeMathTarget(state: EditorState, request: ChalkLeeMathEditRequest): ChalkLeeMathTarget | null {
  const common = { bookmark: state.selection.getBookmark(), marks: state.storedMarks ?? state.selection.$from.marks() };
  if (request.kind !== "edit") return { ...common, ...request };
  const node = state.doc.nodeAt(request.position);
  if (!node || (node.type.name !== "mathInline" && node.type.name !== "blockMath")) return null;
  return { ...common, ...request, nodeType: node.type.name, originalLatex: String(node.attrs.latex ?? "") };
}

/** Keep the original target even when another region changes while the panel is open. */
export function mapChalkLeeMathTarget(target: ChalkLeeMathTarget, transaction: Transaction): ChalkLeeMathTarget | null {
  const bookmark = target.bookmark.map(transaction.mapping);
  if (target.kind === "insert-inline") return { ...target, bookmark };
  const mapped = transaction.mapping.mapResult(target.position, 1);
  if (target.kind === "edit" && mapped.deleted) return null;
  return { ...target, bookmark, position: mapped.pos };
}

function continueAfterMath(transaction: Transaction, position: number, newBlock: boolean) {
  const node = transaction.doc.nodeAt(position);
  if (!node) return;
  const after = position + node.nodeSize;
  const $after = transaction.doc.resolve(after);
  if ($after.parent.inlineContent) {
    transaction.setSelection(TextSelection.create(transaction.doc, after));
    transaction.ensureMarks(node.marks);
  } else if (!newBlock || $after.nodeAfter?.isTextblock) {
    // Between existing steps leave the caret in the gap until the teacher writes there.
    setChalkLeeCaretAfterInsertedContent(transaction, after);
  } else {
    const paragraph = transaction.doc.type.schema.nodes.paragraph;
    if (paragraph && $after.parent.canReplaceWith($after.index(), $after.index(), paragraph)) {
      transaction.insert(after, paragraph.create({ id: `node_${crypto.randomUUID()}` }));
      transaction.setSelection(TextSelection.create(transaction.doc, after + 1));
    } else transaction.setSelection(Selection.near($after, 1));
  }
}

/** The caret at `position`, in the line, or in the text nearest it on that side of a formula standing on its own line. */
/** The space a formula on a line of its own has above and below on the paper, in points. */
export type ChalkLeeFormulaLineSpace = { spaceBeforePt: number | null; spaceAfterPt: number | null };

/** The space above and below the formula drawn on a line of its own (`[data-chalklee-block-math]`). */
export function blockFormulaSpace(formula: Element | null | undefined): ChalkLeeFormulaLineSpace {
  const style = formula ? getComputedStyle(formula) : null;
  const points = (value: string | undefined) => Math.round(parseFloat(value ?? "") * 75) / 100 || null;
  return { spaceBeforePt: points(style?.marginTop), spaceAfterPt: points(style?.marginBottom) };
}

/**
 * Puts the text caret on one side of the formula on a line of its own at `position`, to write words before or after
 * it: the formula becomes a line holding it, set as it was and with the space it had above and below, so nothing on
 * the paper moves.
 */
export function writeBesideBlockFormula(transaction: Transaction, position: number, side: "after" | "before", space: ChalkLeeFormulaLineSpace) {
  const node = transaction.doc.nodeAt(position);
  const { paragraph, mathInline } = transaction.doc.type.schema.nodes;
  if (node?.type.name !== "blockMath" || !paragraph || !mathInline) return transaction;
  const line = paragraph.create({ id: node.attrs.id, alignEquals: node.attrs.alignEquals, textAlign: standingFormulaAlign(node.attrs), ...space }, mathInline.create({ latex: node.attrs.latex }));
  transaction.replaceWith(position, position + node.nodeSize, line);
  return transaction.setSelection(TextSelection.create(transaction.doc, position + (side === "before" ? 1 : 2)));
}

function besideMath(transaction: Transaction, position: number, side: "after" | "before") {
  const $position = transaction.doc.resolve(position);
  return $position.parent.inlineContent ? TextSelection.create(transaction.doc, position) : Selection.near($position, side === "before" ? -1 : 1);
}

/**
 * A completed formula is a single undoable edit; no placeholder touches the document. Writing continues after the
 * formula, or before it when the caret left it to the left. A formula emptied in the line is removed. A formula left
 * otherwise, as by pressing elsewhere, is no longer selected by the click that opened it: it would show its buttons
 * until the press moves the caret. A formula on a line of its own left past one end with `onItsLine` has the caret
 * go on beside it on its line (`writeBesideBlockFormula`), not to the line after or before.
 */
export function chalkLeeMathCommitTransaction(state: EditorState, target: ChalkLeeMathTarget, draft: string, continueWriting = true,
  { side = "after", removeEmpty = false, onItsLine }: { side?: "after" | "before"; removeEmpty?: boolean; onItsLine?: ChalkLeeFormulaLineSpace } = {}) {
  const latex = draft.trim();
  if (!latex) {
    if (!removeEmpty || target.kind !== "edit") return null;
    const node = state.doc.nodeAt(target.position);
    if (!node || node.type.name !== target.nodeType || String(node.attrs.latex ?? "") !== target.originalLatex) return null;
    const transaction = state.tr.delete(target.position, target.position + node.nodeSize);
    if (continueWriting) transaction.setSelection(besideMath(transaction, target.position, side));
    return closeHistory(transaction);
  }
  const transaction = state.tr;
  let position: number;
  if (target.kind === "edit") {
    position = target.position;
    const node = state.doc.nodeAt(position);
    if (!node || node.type.name !== target.nodeType || String(node.attrs.latex ?? "") !== target.originalLatex) return null;
    if (chalkLeeMathDraftIsPending(latex, target.originalLatex)) transaction.setNodeMarkup(position, undefined, { ...node.attrs, latex });
  } else if (target.kind === "insert-block") {
    position = target.position;
    const $position = state.doc.resolve(position);
    const type = state.schema.nodes.blockMath;
    if (!type || !$position.parent.canReplaceWith($position.index(), $position.index(), type)) return null;
    transaction.insert(position, type.create({ id: `node_${crypto.randomUUID()}`, latex, textAlign: "center" }));
  } else {
    const selection = target.bookmark.resolve(state.doc);
    transaction.setSelection(selection).setStoredMarks(target.marks);
    const formula = state.schema.nodes.mathInline.create({ latex }, null, target.marks);
    // At a block boundary, choose body text explicitly instead of the schema's
    // first wrapping type (which can be a heading).
    transaction.replaceSelectionWith(selection.$from.parent.inlineContent ? formula
      : state.schema.nodes.paragraph.create({ id: `node_${crypto.randomUUID()}` }, formula), false);
    position = transaction.selection.from - 1;
    if (position < 0 || transaction.doc.nodeAt(position)?.type.name !== "mathInline") return null;
  }
  if (continueWriting && onItsLine && target.kind === "edit" && target.nodeType === "blockMath") writeBesideBlockFormula(transaction, position, side, onItsLine);
  else if (continueWriting && side === "before") transaction.setSelection(besideMath(transaction, position, side));
  else if (continueWriting) continueAfterMath(transaction, position, target.kind === "insert-block");
  else if (target.kind === "edit" && state.selection instanceof NodeSelection && state.selection.from === position) {
    transaction.setSelection(besideMath(transaction, position + (transaction.doc.nodeAt(position)?.nodeSize ?? 1), "after"));
  }
  return closeHistory(transaction);
}

type MathKey = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey">
  & Partial<Pick<KeyboardEvent, "isComposing" | "keyCode" | "shiftKey" | "altKey">>;

/**
 * Keys of the field written in the line: done, cancel, removing an empty formula with Backspace or Delete, and going
 * on deleting into the text with Backspace at the formula's start or Delete at its end.
 */
export function chalkLeeInlineMathKeyAction(event: MathKey, field: { empty: boolean; atStart?: boolean; atEnd?: boolean }):
  "commit" | "cancel" | "remove" | "remove-forward" | "delete-before" | "delete-after" | null {
  if (event.isComposing || event.keyCode === 229) return null;
  if (event.key === "Escape") return "cancel";
  const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
  if (event.key === "Backspace" && plain) return field.empty ? "remove" : field.atStart ? "delete-before" : null;
  if (event.key === "Delete" && plain) return field.empty ? "remove-forward" : field.atEnd ? "delete-after" : null;
  if (event.key === "Enter" && !event.shiftKey && !event.altKey) return "commit";
  return null;
}

export function chalkLeeMathEditorKeyAction(event: MathKey, surface: "visual" | "source"): "commit" | "cancel" | null {
  if (event.isComposing || event.keyCode === 229) return null;
  if (event.key === "Escape") return "cancel";
  if (event.key !== "Enter" || event.shiftKey || event.altKey) return null;
  return surface === "visual" || event.metaKey || event.ctrlKey ? "commit" : null;
}

export function chalkLeeMathDraftIsPending(draft: string, persistedLatex: string) {
  return draft.trim() !== persistedLatex.trim();
}

type MathFieldBridge = HTMLElement & {
  value?: string;
  getValue?: (format?: "latex-without-placeholders") => string;
  setValue?: (value: string, options?: InsertOptions) => void;
};

/**
 * The formula a field holds, as the document keeps it: a box not written in stays empty rather than holding the
 * field's placeholder, and a system of equations ends at its last row, not at a row break with nothing after it, nor
 * at an empty row that only has the comma a piecewise function's rows come with.
 */
export function readChalkLeeMathFieldValue(element: MathFieldBridge) {
  const value = element.getValue?.("latex-without-placeholders") ?? element.value ?? element.getAttribute("value") ?? "";
  return mathFieldSource(value).replace(/(?:\\\\[\s,&]*)+(?=\\end\{)/g, "");
}

export function setChalkLeeMathFieldValue(element: MathFieldBridge, value: string) {
  // The caret can reach inside a chemistry formula only once it is written the plain way.
  const latex = spaceOperatorArguments(mathLiveLatex(editableChemistryLatex(value)), true);
  if (element.setValue) element.setValue(latex, { silenceNotifications: true });
  else { element.value = latex; element.setAttribute("value", latex); }
}
