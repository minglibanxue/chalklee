import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { useRef, useState, type PointerEvent } from "react";
import { chalkLeeBoxWrapDragWidth, chalkLeeBoxWrapWidthTransaction, type ChalkLeeBoxWrapLayout } from "./boxWrap";
import { chalkLeeElementScale, usePaperToolScale } from "./viewport";

const PT_PER_PX = .75, MM_PER_PT = 25.4 / 72, GAP_PT = 12;

/**
 * The width of a block set beside the text, dragged by its edge facing the text; a double click gives it back to what
 * its words need. The page follows the pointer, and the whole drag is one undo step.
 */
export function ChalkLeeBoxWidthHandle({ editor, boxId, layout }: { editor: Editor; boxId: string; layout: ChalkLeeBoxWrapLayout }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [preview, setPreview] = useState<number | null>(null);
  usePaperToolScale(editor, ref, true, "--chalklee-image-ui-scale");
  const apply = (widthPt: number | null) => {
    const transaction = chalkLeeBoxWrapWidthTransaction(editor.state, boxId, widthPt);
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  const start = (event: PointerEvent<HTMLButtonElement>) => {
    const wrapper = ref.current?.closest<HTMLElement>(".node-box"), column = wrapper?.parentElement;
    if (event.button !== 0 || !wrapper || !column) return;
    event.preventDefault(); event.stopPropagation();
    const handle = event.currentTarget, pointerId = event.pointerId, startX = event.clientX;
    handle.setPointerCapture(pointerId);
    // Measured on the screen and kept on the page's own scale, whatever its zoom.
    const scale = chalkLeeElementScale(wrapper), style = getComputedStyle(column);
    const across = (element: Element) => element.getBoundingClientRect().width / scale * PT_PER_PX;
    const width = across(wrapper), room = across(column) - (parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)) * PT_PER_PX;
    // Two blocks side by side stay so; beside the text, some of the line is left to it.
    const other = layout === "wrap-right" ? wrapper.previousElementSibling : wrapper.nextElementSibling;
    const paired = other instanceof HTMLElement && other.dataset.boxLayout === (layout === "wrap-right" ? "wrap-left" : "wrap-right");
    const max = Math.max(width, paired ? room - across(other) - GAP_PT : room * .8);
    const before = { width: wrapper.style.getPropertyValue("--chalklee-box-width"), set: wrapper.dataset.boxWidth ?? "" };
    let latest: number | null = null;
    const move = (moved: globalThis.PointerEvent) => {
      if (latest === null && Math.abs(moved.clientX - startX) < 2) return;
      latest = chalkLeeBoxWrapDragWidth(layout, width, (moved.clientX - startX) / scale * PT_PER_PX, max);
      wrapper.style.setProperty("--chalklee-box-width", `${latest}pt`);
      wrapper.dataset.boxWidth = "true";
      setPreview(latest);
    };
    const finish = (keep: boolean) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      setPreview(null);
      if (latest === null) return;
      wrapper.style.setProperty("--chalklee-box-width", before.width);
      wrapper.dataset.boxWidth = before.set;
      if (keep) apply(latest);
    };
    const up = () => finish(true), cancel = () => finish(false);
    const key = (pressed: KeyboardEvent) => { if (pressed.key === "Escape") { pressed.preventDefault(); pressed.stopPropagation(); finish(false); } };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };
  return <span ref={ref} className="chalklee-image-resize-controls chalklee-box-width-controls" contentEditable={false}>
    <button type="button" className="chalklee-image-resize-handle chalklee-graphic-resize-handle" data-side={layout === "wrap-right" ? "left" : "right"}
      aria-label="拖动调整宽度" title="拖动调整宽度，双击恢复自动" onPointerDown={start} onMouseDown={event => event.preventDefault()}
      onClick={event => { event.preventDefault(); event.stopPropagation(); }}
      onDoubleClick={event => { event.preventDefault(); event.stopPropagation(); apply(null); }} />
    {preview !== null ? <output className="chalklee-image-size-hint">宽 {Math.round(preview * MM_PER_PT)} 毫米</output> : null}
  </span>;
}
