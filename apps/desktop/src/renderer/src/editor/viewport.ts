import type { Editor } from "@tiptap/core";
import { useLayoutEffect, type RefObject } from "react";

/** Screen coordinates use the paper's transform; document dimensions stay at 100%. */
export function chalkLeeElementScale(element: Element): number {
  const paper = element.closest<HTMLElement>(".chalklee-paper");
  const scale = Number(paper?.dataset.zoom);
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

// Only the active tools undo the paper transform. An inherited zoom on the
// whole paper would invalidate every line and formula on each wheel frame.
export function bindPaperToolScale(tool: HTMLElement, editor?: Editor, property = "--chalklee-paper-zoom") {
  // ProseMirror can select a new node before inserting it into the paper.
  const paper = tool.closest<HTMLElement>(".chalklee-paper") ?? editor?.view.dom.closest<HTMLElement>(".chalklee-paper");
  if (!paper) return;
  const sync = () => tool.style.setProperty(property, String(chalkLeeElementScale(paper)));
  sync();
  paper.addEventListener("chalklee:viewport-change", sync);
  return () => {
    paper.removeEventListener("chalklee:viewport-change", sync);
  };
}

export function usePaperToolScale(editor: Editor, ref: RefObject<HTMLElement>, active: boolean, property?: string) {
  useLayoutEffect(() => {
    if (active && ref.current) return bindPaperToolScale(ref.current, editor, property);
  }, [editor, ref, active, property]);
}
