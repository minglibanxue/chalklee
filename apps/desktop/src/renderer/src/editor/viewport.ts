import type { Editor } from "@tiptap/core";
import { useLayoutEffect, useSyncExternalStore, type RefObject } from "react";

// Chromium rounds text, borders and line boxes in device pixels. Use the same
// two pixels per paper unit on every screen, including half-pixel rules.
export const PAPER_LAYOUT_DENSITY = 2;

export function paperDisplayGeometry(scale: number, pixelRatio: number, offset = 0) {
  const zoom = PAPER_LAYOUT_DENSITY / pixelRatio;
  return { zoom, scale: scale / zoom, offset: offset / zoom };
}

export function paperDisplayStyle(scale: number, pixelRatio: number, offset = 0) {
  const display = paperDisplayGeometry(scale, pixelRatio, offset);
  const translate = display.offset ? `translateY(${-display.offset}px) ` : "";
  return { zoom: display.zoom, transform: `${translate}scale(${display.scale})` };
}

const screenDensity = () => window.devicePixelRatio || 1;

function watchDensity(changed: () => void) {
  // Re-arm the query for the new screen when the window moves between displays.
  function watch() {
    const query = window.matchMedia(`(resolution: ${screenDensity()}dppx)`);
    query.addEventListener("change", update, { once: true });
    return query;
  }
  function update() {
    query = watch();
    changed();
  }
  let query = watch();
  return () => query.removeEventListener("change", update);
}

export function usePaperDisplayStyle(scale: number) {
  const density = useSyncExternalStore(watchDensity, screenDensity, () => PAPER_LAYOUT_DENSITY);
  const style = paperDisplayStyle(scale, density);
  // Popovers inside the paper undo the zoom with it (paper.css).
  return { ...style, "--chalklee-paper-css-zoom": style.zoom };
}

/** Screen coordinates use the paper's transform; document dimensions stay at 100%. */
export function chalkLeeElementScale(element: Element): number {
  const paper = element.closest<HTMLElement>(".chalklee-paper");
  const scale = Number(paper?.dataset.zoom);
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

// A stationary pointer crosses many answer areas as the paper moves. Mounting
// their floating buttons changes layout even though they are out of flow.
const scrollTimes = new WeakMap<Element, number>();

export function notePaperScroll(scroller: Element) {
  scrollTimes.set(scroller, performance.now());
}

export function paperScrollRemaining(scroller: Element) {
  const last = scrollTimes.get(scroller);
  return last === undefined ? 0 : Math.max(0, 100 - (performance.now() - last));
}

export function afterPaperScroll(target: Element, show: () => void) {
  const scroller = target.closest(".chalklee-editor-scroll");
  if (!scroller) { show(); return; }
  let timer: number | undefined;
  const check = () => {
    const remaining = paperScrollRemaining(scroller);
    if (remaining > 0) timer = window.setTimeout(check, Math.ceil(remaining));
    else show();
  };
  check();
  return () => window.clearTimeout(timer);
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
