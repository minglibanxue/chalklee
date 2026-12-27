import type { Editor } from "@tiptap/core";
import { GapCursor } from "@tiptap/pm/gapcursor";
import { NodeSelection, Selection, TextSelection } from "@tiptap/pm/state";
import { CHALKLEE_REVEAL_QUESTION_EVENT, findChalkLeeQuestionContext, selectedChalkLeeQuestionContext } from "./editorContext";
import { isChalkLeeGapCursorValid } from "./extensions/questionCommands";
import { chalkLeeColumnPlaceAt, pressChalkLeeEmptyColumn } from "./columnStart";
import { onPress } from "./press";
import { chalkLeeQuestionAt } from "./questionPicking";

/** A click on the paper between two blocks places the caret there: between two questions, at the end of the line
 * above or at the start of the line below. The room left at the foot of a page, when the next block begins the next
 * page, belongs to the last block on that page; the page's foot, the space between sheets and the next page's head
 * are not written on. */
export function chalkLeeBlankPaperCaret(editor: Editor, x: number, y: number): Selection | undefined {
  const content = editor.view.dom;
  const bounds = content.getBoundingClientRect();
  if (x < bounds.left || x > bounds.right) return;
  let above: number | undefined;
  const boundary = (index: number) => {
    try {
      return caretAt(editor.view.posAtDOM(content, index));
    } catch {
      return;
    }
  };
  const caretAt = (pos: number) => {
    const $pos = editor.state.doc.resolve(pos);
    if ($pos.depth !== 0) return;
    if (isChalkLeeGapCursorValid($pos)) return new GapCursor($pos);
    if ($pos.nodeBefore?.isTextblock) return TextSelection.create(editor.state.doc, pos - 1);
    if ($pos.nodeAfter?.isTextblock) return TextSelection.create(editor.state.doc, pos + 1);
    return Selection.findFrom($pos, -1, true) ?? Selection.findFrom($pos, 1, true) ?? undefined;
  };
  if (Number(content.closest<HTMLElement>(".chalklee-paper")?.dataset.columnCount) > 1) {
    const place = chalkLeeColumnPlaceAt(editor.view, x, y);
    return place && place.column === null ? caretAt(place.position) : undefined;
  }
  for (const [index, child] of Array.from(content.childNodes).entries()) {
    if (!(child instanceof HTMLElement) || child.matches(".ProseMirror-gapcursor")) continue;
    const rect = child.getBoundingClientRect();
    if (child.matches(".chalklee-page-gap")) {
      if (y > rect.bottom) continue;
      if (above === undefined || y < above) return;
      const height = parseFloat(child.style.height);
      const room = parseFloat(child.style.getPropertyValue("--chalklee-gap-fill"));
      return height > 0 && room >= 0 && y <= rect.top + room * rect.height / height ? boundary(index) : undefined;
    }
    if (y < rect.top) return above !== undefined && y >= above ? boundary(index) : undefined;
    if (y <= rect.bottom) return;
    above = rect.bottom;
  }
}

/** The visible selection outlives right-pane focus (inspector, ChalkLee AI, tools) and sidebar layout changes, but not a click on paper. */
export function trackChalkLeeQuestionSelection(
  editor: Editor,
  inspectorHost: () => HTMLElement | null,
  onChange: (id: string | null) => void,
  /** Presses that act on a question without pointing at it, such as ticking it for 多选. */
  ignorePress?: (event: MouseEvent) => boolean
) {
  const content = editor.view.dom;
  const document = content.ownerDocument;
  const pane = content.closest(".chalklee-editor-pane");
  let currentId: string | null = null;
  let dismissed = false;
  let disposed = false;

  const publish = (id: string | null) => {
    const next = id && findChalkLeeQuestionContext(editor.state.doc, id) ? id : null;
    if (next === currentId) return;
    currentId = next;
    onChange(next);
  };
  const elementFor = (target: EventTarget | null) => {
    const node = target as Node | null;
    return node?.nodeType === 1 ? node as Element : node?.parentElement ?? null;
  };
  const questionFor = (element: Element) => content.contains(element) ? chalkLeeQuestionAt(element, content) : null;
  const isControl = (element: Element) => Boolean(
    inspectorHost()?.closest(".workspace-inspector")?.contains(element)
    || element.closest(".chalklee-question-room, .assistant-sidebar, .right-tool-sidebar, .workspace-pane-toggle, .workspace-pane-resizer, .question-bank-beside-frame")
    || (pane?.contains(element) && (
      !element.closest(".chalklee-editor-scroll-shell") || Boolean(element.closest(".chalklee-line-insert, .chalklee-question-merge, .chalklee-block-type-tag, .question-rail-depth"))
    ))
  );
  const sync = () => {
    if (disposed) return;
    if (currentId && !findChalkLeeQuestionContext(editor.state.doc, currentId)) publish(null);
    // A box selected whole leaves no question selected, also when the properties select it while the paper has no focus.
    const { selection } = editor.state;
    const boxSelected = selection instanceof NodeSelection && selection.node.type.name === "box";
    if (!dismissed && (editor.view.hasFocus() || boxSelected)) publish(selectedChalkLeeQuestionContext(editor.state)?.id ?? null);
  };
  const clear = () => {
    dismissed = true;
    publish(null);
  };
  const press = (event: MouseEvent) => {
    const element = elementFor(event.target);
    if (!element || ignorePress?.(event)) return;
    const questionId = questionFor(element);
    const outlineQuestionId = element.closest<HTMLElement>(".outline-entry.question-entry")?.dataset.outlineId;
    if (questionId && !element.closest(".chalklee-question-outside-gap-target, .chalklee-page-gap")) {
      dismissed = false;
      publish(questionId);
    } else if (outlineQuestionId) {
      dismissed = false;
      publish(outlineQuestionId);
    } else if (isControl(element)) {
      // Inspector, sidebar layout controls, toolbar, empty-line controls and the outline's depth retain the caret.
      dismissed = false;
    } else {
      clear();
      const blankPaper = element === content || element === content.parentElement
        || element.matches(".chalklee-paper, .chalklee-paper-sheet, .chalklee-editor-scroll")
        || Boolean(element.closest(".chalklee-page-gap, [data-chalklee-page-break]"));
      if (blankPaper) {
        // ProseMirror otherwise maps an empty page margin back to the nearest question.
        event.preventDefault();
        // A tap is heard from its mousedown, which ProseMirror would take up as well.
        if (event.type === "mousedown") event.stopPropagation();
        if (element === content && event.button === 0 && !event.ctrlKey && pressChalkLeeEmptyColumn(editor.view, event.clientX, event.clientY)) {
          dismissed = false;
          return;
        }
        const caret = element === content && event.button === 0 ? chalkLeeBlankPaperCaret(editor, event.clientX, event.clientY) : undefined;
        if (caret) {
          dismissed = false;
          editor.view.focus();
          editor.view.dispatch(editor.state.tr.setSelection(caret));
          return;
        }
      }
      if (blankPaper || !content.contains(element)) {
        const focused = document.activeElement as HTMLElement | null;
        if (focused && content.contains(focused)) focused.blur();
      }
    }
  };
  const onFocusIn = (event: Event) => {
    const element = elementFor(event.target);
    if (!element) return;
    const questionId = questionFor(element);
    if (questionId) {
      dismissed = false;
      publish(questionId);
    } else if (isControl(element)) {
      dismissed = false;
    } else if (element === content) {
      // Native focus precedes the ProseMirror selection transaction on mouse clicks.
      queueMicrotask(sync);
    } else {
      clear();
    }
  };
  const onKeyDown = (event: Event) => {
    const element = elementFor(event.target);
    if (element && content.contains(element)) {
      dismissed = false;
      queueMicrotask(sync);
    }
  };

  // Navigation from outside the paper (question search) selects a question after its own click cleared the last one.
  const onReveal = (event: Event) => {
    const id = (event as CustomEvent<{ id?: unknown }>).detail?.id;
    if (typeof id !== "string") return;
    dismissed = false;
    publish(id);
  };

  const stopPresses = onPress(document, press);
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("keydown", onKeyDown, true);
  content.addEventListener(CHALKLEE_REVEAL_QUESTION_EVENT, onReveal);
  editor.on("selectionUpdate", sync);
  editor.on("update", sync);
  sync();
  return () => {
    disposed = true;
    content.removeEventListener(CHALKLEE_REVEAL_QUESTION_EVENT, onReveal);
    stopPresses();
    document.removeEventListener("focusin", onFocusIn, true);
    document.removeEventListener("keydown", onKeyDown, true);
    editor.off("selectionUpdate", sync);
    editor.off("update", sync);
  };
}
