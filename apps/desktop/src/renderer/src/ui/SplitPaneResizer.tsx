import { useEffect, useRef, useState } from "react";
import { clampSourceSplitRatio, SOURCE_SPLIT_DEFAULT, SOURCE_SPLIT_MAX_RATIO, SOURCE_SPLIT_MIN_RATIO } from "../app/sourceBesideLayout";

interface SplitPaneResizerProps {
  ratio: number;
  label?: string;
  /** Returns the combined width of the two sibling panes (excluding this 8px handle). */
  measureTotalWidth(): number;
  /** A costly pane may keep its current layout until the pointer is released. */
  deferPreview?(): boolean;
  /** Applies a live ratio directly to the sibling panes during a pointer drag. */
  onPreview(ratio: number): void;
  onCommit(ratio: number): void;
  onReset(): void;
  onResizeStart(): void;
  onResizeEnd(): void;
}

const KEYBOARD_STEP = 0.02;

/**
 * 8px drag gutter between two flexible cards (such as the document and its original beside it).
 * Shares visual language and pointer behavior with PaneResizer.
 */
export function SplitPaneResizer({
  ratio,
  label = "调整文档与原稿宽度比例",
  measureTotalWidth,
  deferPreview,
  onPreview,
  onCommit,
  onReset,
  onResizeStart,
  onResizeEnd
}: SplitPaneResizerProps) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startLeft: number;
    guideOnly: boolean;
    totalWidth: number;
    ratio: number;
    cleanup(): void;
  } | null>(null);
  const frameRef = useRef<number | null>(null);
  const callbacksRef = useRef({ onPreview, onCommit });
  callbacksRef.current = { onPreview, onCommit };
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<{ ratio: number; offset: number } | null>(null);
  const [suppressHover, setSuppressHover] = useState(false);

  useEffect(() => () => {
    dragRef.current?.cleanup();
    dragRef.current = null;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
  }, []);

  function finish(element: HTMLDivElement, pointerId: number, commit: boolean) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    dragRef.current = null;
    drag.cleanup();
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    element.blur();
    setDragging(false);
    setPreview(null);
    setSuppressHover(true);
    if (commit) callbacksRef.current.onCommit(drag.ratio);
    onResizeEnd();
  }

  function move(event: PointerEvent) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const requested = (drag.startLeft + (event.clientX - drag.startX)) / drag.totalWidth;
    drag.ratio = clampSourceSplitRatio(requested, drag.totalWidth);
    if (frameRef.current === null) {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        const active = dragRef.current;
        if (!active) return;
        // Changing width repaints all the fragments of a long multi-column paper.
        // Keep the divider under the pointer and resize those panes once on release.
        if (!active.guideOnly) callbacksRef.current.onPreview(active.ratio);
        setPreview({
          ratio: active.ratio,
          offset: active.guideOnly ? active.ratio * active.totalWidth - active.startLeft : 0
        });
      });
    }
  }

  const shownRatio = preview?.ratio ?? ratio;

  return (
    <div
      className={`workspace-pane-resizer source-split-resizer${dragging ? " dragging" : ""}${suppressHover ? " suppress-hover" : ""}`}
      style={preview?.offset ? { transform: `translateX(${preview.offset}px)` } : undefined}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={Math.round(SOURCE_SPLIT_MIN_RATIO * 100)}
      aria-valuemax={Math.round(SOURCE_SPLIT_MAX_RATIO * 100)}
      aria-valuenow={Math.round(shownRatio * 100)}
      title="拖动调整比例，双击等宽"
      tabIndex={0}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        const total = measureTotalWidth();
        let next: number | null = null;
        if (event.key === "ArrowLeft") next = clampSourceSplitRatio(ratio - KEYBOARD_STEP, total);
        else if (event.key === "ArrowRight") next = clampSourceSplitRatio(ratio + KEYBOARD_STEP, total);
        else if (event.key === "Home") next = clampSourceSplitRatio(SOURCE_SPLIT_MIN_RATIO, total);
        else if (event.key === "End") next = clampSourceSplitRatio(SOURCE_SPLIT_MAX_RATIO, total);
        else if (event.key === "Enter" || event.key === "0") next = SOURCE_SPLIT_DEFAULT;
        if (next === null) return;
        event.preventDefault();
        onCommit(next);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || dragRef.current) return;
        const totalWidth = measureTotalWidth();
        if (totalWidth <= 0) return;
        event.preventDefault();
        const element = event.currentTarget;
        const pointerId = event.pointerId;
        element.focus();
        element.setPointerCapture(pointerId);
        setSuppressHover(false);
        const release = (ev: PointerEvent) => finish(element, ev.pointerId, ev.type === "pointerup");
        const cancel = () => finish(element, pointerId, false);
        window.addEventListener("pointermove", move, true);
        window.addEventListener("pointerup", release, true);
        window.addEventListener("pointercancel", cancel, true);
        window.addEventListener("blur", cancel);
        dragRef.current = {
          pointerId,
          startX: event.clientX,
          startLeft: totalWidth * ratio,
          guideOnly: deferPreview?.() ?? false,
          totalWidth,
          ratio,
          cleanup() {
            window.removeEventListener("pointermove", move, true);
            window.removeEventListener("pointerup", release, true);
            window.removeEventListener("pointercancel", cancel, true);
            window.removeEventListener("blur", cancel);
          }
        };
        setDragging(true);
        onResizeStart();
      }}
      onPointerEnter={() => setSuppressHover(false)}
      onPointerLeave={() => setSuppressHover(false)}
      onLostPointerCapture={(event) => finish(event.currentTarget, event.pointerId, false)}
    >
      <span className="workspace-pane-resizer-line" aria-hidden="true" />
    </div>
  );
}
