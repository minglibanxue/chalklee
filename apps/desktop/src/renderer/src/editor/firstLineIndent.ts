import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { chalkLeeMaterialIsStem } from "./kindLook";
import { selectedTextBlocks } from "./textFormatting";

/** 首行缩进 as teachers set it: two characters. */
const FIRST_LINE_CHARACTERS = 2;

type Line = { node: ProseMirrorNode; position: number };

/** Whether a question's number is printed before the paragraph's first line: that line starts where the number ends. */
function followsNumber(state: EditorState, position: number) {
  const $line = state.doc.resolve(position);
  if ($line.depth < 2 || $line.index() !== 0) return false;
  const owner = $line.node($line.depth - 1);
  if ($line.parent.type.name === "questionMaterial") return chalkLeeMaterialIsStem(owner);
  return $line.parent.type.name === "questionStem" && (owner.attrs.number as { mode?: string } | null)?.mode !== "none";
}

/** Whether the paragraph is running text, 正文 or a passage to read, rather than a part of a question or a table's cell. */
function isRunningText(state: EditorState, { node, position }: Line) {
  if (node.type.name !== "paragraph") return false;
  const $line = state.doc.resolve(position);
  for (let depth = $line.depth; depth > 0; depth -= 1) {
    const holder = $line.node(depth).type.name;
    if (holder === "questionMaterial") return !chalkLeeMaterialIsStem($line.node(depth - 1));
    if (["questionStem", "questionAnswer", "questionAnalysis", "tableCell", "tableHeader"].includes(holder)) return false;
  }
  return true;
}

/** Whether a line can have a first-line indent: never list items, options, centred lines or a line after a question's number. */
export function chalkLeeTakesFirstLineIndent(state: EditorState, { node, position }: Line) {
  return node.attrs.listType == null && !["center", "right"].includes(node.attrs.textAlign)
    && state.doc.resolve(position).parent.type.name !== "option" && !followsNumber(state, position);
}

/**
 * The selected paragraphs a first-line indent is for, never list items, options, centred lines or a line after a
 * question's number. A selection over more than running text sets that in alone, the questions, tables and headings in
 * it staying as they are; they take an indent where they are all that is selected, headings last.
 */
export function chalkLeeFirstLines(state: EditorState): Line[] {
  const lines = selectedTextBlocks(state).filter(line => chalkLeeTakesFirstLineIndent(state, line));
  const running = lines.filter(line => isRunningText(state, line));
  if (running.length) return running;
  const paragraphs = lines.filter(({ node }) => node.type.name === "paragraph");
  return paragraphs.length ? paragraphs : lines;
}

/** How a line is drawn: whether its first line is set in, whether its kind alone would set it in, the size of its words. */
export type ChalkLeeFirstLineShown = { indented: boolean; byKind: boolean; sizePt: number };

/**
 * Sets the lines in by two characters, or takes the indent off, in one step. A line goes by its kind's look where that
 * is how it should be — 正文 indented throughout in 排版 — and says so of itself only where it differs. Lines that are
 * so already keep the indent they have.
 */
export function chalkLeeFirstLineIndentTransaction(state: EditorState, lines: ReadonlyArray<Line & ChalkLeeFirstLineShown>, on: boolean) {
  const transaction = state.tr;
  for (const { node, position, indented, byKind, sizePt } of lines) {
    if (indented === on) continue;
    const own = byKind === on ? { firstLineIndentPt: null, firstLineIndentChars: null }
      : on ? { firstLineIndentPt: Math.round(FIRST_LINE_CHARACTERS * sizePt * 100) / 100, firstLineIndentChars: FIRST_LINE_CHARACTERS } : { firstLineIndentPt: 0, firstLineIndentChars: null };
    transaction.setNodeMarkup(position, undefined, { ...node.attrs, ...own }, node.marks);
  }
  return transaction;
}

const lineElement = (view: EditorView, position: number) => {
  const element = view.nodeDOM(position);
  return element instanceof HTMLElement ? element : null;
};
const isIndented = (element: HTMLElement) => parseFloat(getComputedStyle(element).textIndent) > 0;

/** Whether every selected line is set in, however it came to be; null where none can be. */
export function chalkLeeFirstLineIndented(editor: Editor): boolean | null {
  const lines = chalkLeeFirstLines(editor.state);
  return lines.length ? lines.every(({ position }) => { const element = lineElement(editor.view, position); return element !== null && isIndented(element); }) : null;
}

/** Whether a line would be set in without an indent of its own: read off the paper with that taken away for a moment. */
function indentedByKind(view: EditorView, element: HTMLElement) {
  const own = element.style.textIndent;
  if (!own) return isIndented(element);
  // The editor does not take the moment for something typed.
  const { domObserver } = view as unknown as { domObserver: { stop(): void; start(): void } };
  domObserver.stop();
  try {
    element.style.textIndent = "";
    return isIndented(element);
  } finally {
    element.style.textIndent = own;
    domObserver.start();
  }
}

/** The toolbar's 首行缩进: every selected line set in, or, where they all are, none. */
export function toggleChalkLeeFirstLineIndent(editor: Editor) {
  const { state, view } = editor;
  const lines = chalkLeeFirstLines(state).flatMap(line => {
    const element = lineElement(view, line.position);
    if (!element) return [];
    const written = Number(line.node.firstChild?.marks.find(mark => mark.type.name === "textStyle")?.attrs.fontSizePt);
    return [{ ...line, indented: isIndented(element), byKind: indentedByKind(view, element), sizePt: written > 0 ? written : parseFloat(getComputedStyle(element).fontSize) * .75 }];
  });
  const transaction = chalkLeeFirstLineIndentTransaction(state, lines, !lines.every(line => line.indented));
  if (transaction.docChanged) view.dispatch(transaction.scrollIntoView());
  view.focus();
}
