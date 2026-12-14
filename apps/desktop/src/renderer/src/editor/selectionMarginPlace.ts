import type { Editor } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { useEffect, useRef, useState, type RefObject } from "react";

/** Room kept between a margin button and the edge of the visible paper, and the button's own height. */
const INSET = 8, HEIGHT = 32;

type Located<T> = { from: number; lastFrom: number; extra: Omit<T, "left" | "top"> };

/**
 * Where a button beside selected blocks goes, in the right margin, as a word processor shows a comment button beside
 * selected text: from `locate`, the first and last top-level block the button is for, or null while it has none. It
 * waits while the selection is being dragged, and stays in view beside a selection taller than the window. `revision`
 * names what `locate` reads besides the editor, so it is asked again when that changes.
 */
export function useChalkLeeSelectionMarginPlace<T extends { left: number; top: number }>(editor: Editor, active: boolean, rootRef: RefObject<HTMLElement | null>,
  locate: (state: EditorState) => Located<T> | null, revision?: unknown): T | null {
  const [place, setPlace] = useState<T | null>(null);
  const locateRef = useRef(locate);
  locateRef.current = locate;
  useEffect(() => {
    const root = rootRef.current, shell = root?.parentElement;
    if (!root || !shell || !active) { setPlace(null); return; }
    const scroller = shell.querySelector<HTMLElement>(".chalklee-editor-scroll");
    let frame = 0, dragging = false;
    const measure = () => {
      frame = 0;
      const found = !dragging && editor.isEditable && !editor.isDestroyed ? locateRef.current(editor.state) : null;
      const first = found ? editor.view.nodeDOM(found.from) : null;
      const last = found ? editor.view.nodeDOM(found.lastFrom) : null;
      if (!found || !(first instanceof HTMLElement) || !(last instanceof HTMLElement)) { setPlace(current => current && null); return; }
      const bounds = shell.getBoundingClientRect(), view = (scroller ?? shell).getBoundingClientRect();
      const top = first.getBoundingClientRect().top, bottom = last.getBoundingClientRect().bottom;
      const lowest = Math.min(bottom, view.bottom - INSET) - HEIGHT;
      const shown = Math.min(Math.max(top, view.top + INSET), lowest);
      if (bottom < view.top + INSET || top > view.bottom - INSET) { setPlace(current => current && null); return; }
      // In the margin beside the text, or as far right as the pane lets it be seen whole.
      const width = root.offsetWidth || 120;
      const next = {
        ...found.extra,
        left: Math.round(Math.min(editor.view.dom.getBoundingClientRect().right - bounds.left + 14, shell.clientWidth - width - INSET)),
        top: Math.round(shown - bounds.top)
      } as T;
      setPlace(current => current && Object.keys(next).every(key => current[key as keyof T] === next[key as keyof T]) ? current : next);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    const down = (event: MouseEvent) => { if (event.button === 0) { dragging = true; setPlace(current => current && null); } };
    const up = () => { if (dragging) { dragging = false; schedule(); } };
    const dom = editor.view.dom;
    dom.addEventListener("mousedown", down);
    window.addEventListener("mouseup", up, true);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    editor.on("selectionUpdate", schedule);
    editor.on("transaction", schedule);
    schedule();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      dom.removeEventListener("mousedown", down);
      window.removeEventListener("mouseup", up, true);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      editor.off("selectionUpdate", schedule);
      editor.off("transaction", schedule);
    };
  }, [editor, active, rootRef, revision]);
  return place;
}
