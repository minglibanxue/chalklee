import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { useEffect } from "react";

/** What would work on the words in writing: placing a caret, opening a formula, ticking, dragging, a menu of edits. */
const EDITING_EVENTS = ["mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "dragstart"] as const;

/** An explicit action for the same answer as the one in 整理. */
export const isWaitingAnswerButton = (target: EventTarget | null) =>
  target instanceof Element && Boolean(target.closest(".chalklee-waiting-answer button"));

/**
 * While the paper is laid out it is looked at and picked from, never written on: presses and clicks on the words stop
 * at the paper's edge, before a formula, a blank or a button among them can take them up. A press still picks the kind
 * under it, which 排版 reads from the pointer. The caret left in the text goes too, so no selection stays drawn.
 */
export function guardTypesetPaper(editor: Editor): () => void {
  const dom = editor.view.dom as HTMLElement;
  const stop = (event: Event) => {
    if (event.type === "click" && isWaitingAnswerButton(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const name of EDITING_EVENTS) dom.addEventListener(name, stop, true);
  const { state } = editor;
  // A formula, a picture or a question held as an object lets go, its tools with it.
  if (!(state.selection instanceof TextSelection)) {
    editor.view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(state.selection.from), 1)).setMeta("addToHistory", false));
  }
  const page = dom.ownerDocument;
  if (page.activeElement instanceof HTMLElement && dom.contains(page.activeElement)) page.activeElement.blur();
  page.getSelection()?.removeAllRanges();
  // The keys that move about the paper still do: the desk around it has them.
  dom.closest<HTMLElement>(".chalklee-editor-scroll")?.focus({ preventScroll: true });
  return () => { for (const name of EDITING_EVENTS) dom.removeEventListener(name, stop, true); };
}

export function useTypesetGuard(editor: Editor | null, on: boolean) {
  useEffect(() => {
    if (!editor || !on || editor.isDestroyed) return;
    return guardTypesetPaper(editor);
  }, [editor, on]);
}
