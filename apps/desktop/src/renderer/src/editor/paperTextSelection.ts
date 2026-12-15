import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";

/**
 * React saves the focused contenteditable's selection before every commit,
 * walking all its descendants even for a caret in the first line. Expose the
 * same UTF-16 offsets on this surface so React can use its text control path.
 * Range.toString counts text nodes (including hidden text) without layout.
 * The less common restore path runs only if a commit moved focus elsewhere.
 */
export function installPaperTextSelection(root: HTMLElement) {
  if ("selectionStart" in root || "selectionEnd" in root || "value" in root) return;
  const document = root.ownerDocument;
  function offset(anchor: boolean) {
    const selection = document.getSelection();
    if (!selection || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return 0;
    const range = document.createRange();
    range.setStart(root, 0);
    if (anchor) range.setEnd(selection.anchorNode!, selection.anchorOffset);
    else range.setEnd(selection.focusNode!, selection.focusOffset);
    return range.toString().length;
  }
  function point(index: number) {
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const length = (node as Text).length;
      if (index <= length) return { node, offset: index };
      index -= length;
    }
  }
  // Keep anchor and focus in their original order for backward selections.
  let anchor: number | undefined;
  Object.defineProperties(root, {
    value: { configurable: true, get: () => root.textContent ?? "" },
    selectionStart: {
      configurable: true,
      get: () => offset(true),
      set(start: number) { anchor = start; }
    },
    selectionEnd: {
      configurable: true,
      get: () => offset(false),
      set(end: number) {
        const start = Math.min(anchor ?? offset(true), root.textContent?.length ?? 0);
        anchor = undefined;
        const from = point(start);
        const to = start === end ? from : point(end);
        if (from && to) document.getSelection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
      }
    }
  });
  return () => {
    Reflect.deleteProperty(root, "selectionStart");
    Reflect.deleteProperty(root, "selectionEnd");
    Reflect.deleteProperty(root, "value");
  };
}

/** Chromium repeatedly measures the hidden native range of a selected question
 * when cards change in the adjacent list. Keep the editor focused and its
 * NodeSelection intact. Restore the DOM range before input or when scrolling
 * stops, unless the user has already moved focus or made a new selection. */
export function pauseQuestionRangeOnListScroll(editor: Editor, targetId: string) {
  const root = editor.view.dom, doc = root.ownerDocument;
  let timer = 0;
  const selected = () => {
    if (editor.isDestroyed || doc.activeElement !== root || editor.view.composing) return false;
    const { selection } = editor.state;
    return selection instanceof NodeSelection && selection.node.attrs.id === targetId;
  };
  const resume = () => {
    if (!timer) return;
    window.clearTimeout(timer);
    timer = 0;
    if (selected() && doc.getSelection()?.rangeCount === 0) editor.view.focus();
  };
  const scroll = (event: Event) => {
    if (!(event.target instanceof Element) || !event.target.classList.contains("question-library-list") || !selected()) return;
    const native = doc.getSelection();
    if (!native || (!timer && !native.rangeCount)) return;
    if (native.rangeCount) {
      // A new text selection can reach the DOM before the editor sees it.
      // Only pause the exact range around the selected question.
      const range = native.getRangeAt(0);
      if (native.rangeCount !== 1 || range.startContainer !== range.endContainer ||
          range.endOffset !== range.startOffset + 1 ||
          range.startContainer.childNodes[range.startOffset] !== editor.view.nodeDOM(editor.state.selection.from)) return;
      native.removeAllRanges();
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(resume, 160);
  };
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  doc.addEventListener("scroll", scroll, options);
  for (const type of ["pointerdown", "keydown", "beforeinput", "compositionstart", "copy", "cut", "paste"]) {
    doc.addEventListener(type, resume, options);
  }
  return () => { controller.abort(); resume(); };
}
