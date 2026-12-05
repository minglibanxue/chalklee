import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { flushSync } from "react-dom";
import { chalkLeeTrimWhiteMargins } from "../editor/ChalkLeeImageCrop";
import type { ImageCaptureTarget, PreviewController, SourceCapturedImage } from "../viewers/types";
import {
  applyTrimToOverlayBox,
  captureBarPosition,
  captureBoxFromDrag,
  MIN_CAPTURE_PX,
  resizeCaptureBox,
  type CaptureBox,
  type CaptureHandleEdge
} from "./sourceCapture";

const HANDLES: Array<Exclude<CaptureHandleEdge, "move">> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const DEFAULT_TARGET: ImageCaptureTarget = { mode: "copy", label: "复制" };

async function writePngToClipboard(bytes: Uint8Array): Promise<void> {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  if (window.chalkLee?.copyImagePng) {
    await window.chalkLee.copyImagePng(buffer);
    return;
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([buffer], { type: "image/png" }) })]);
    return;
  }
  throw new Error("当前环境不支持复制图片到剪贴板。");
}

async function trimPngBytes(bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/png" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return chalkLeeTrimWhiteMargins(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function waitTwoAnimationFrames(): Promise<void> {
  return new Promise(resolve => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
  });
}

export interface SourceCaptureOverlayProps {
  sourceController: PreviewController | null;
  documentController: PreviewController | null;
  /** Which of the document's originals is framed, of the paper and the answer file converted with it. */
  sourceId?: string;
  onClose(): void;
  onNotice(message: string, alert?: boolean): void;
}

export function SourceCaptureOverlay({ sourceController, documentController, sourceId, onClose, onNotice }: SourceCaptureOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<CaptureBox | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hidingForCapture, setHidingForCapture] = useState(false);
  const [barSize, setBarSize] = useState({ width: 220, height: 34 });
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [target, setTarget] = useState<ImageCaptureTarget>(() => documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET);

  // Material and questions printed in the box can be made one question of, as they are in the document.
  const [mergeOffer, setMergeOffer] = useState<{ names: string; reason?: string } | null>(null);
  const framedParts = useCallback((currentBox: CaptureBox) => {
    const el = overlayRef.current;
    if (!el || !sourceController?.sourceRectParts) return [];
    const origin = el.getBoundingClientRect();
    return sourceController.sourceRectParts({ left: origin.left + currentBox.left, top: origin.top + currentBox.top, width: currentBox.width, height: currentBox.height });
  }, [sourceController]);
  // What the document lacks can be made questions of by ChalkLee AI, in the place it was printed.
  const [recognizeOffer, setRecognizeOffer] = useState<{ place: string; reason?: string } | null>(null);
  useEffect(() => {
    if (!box || dragging || busy) { if (!box || dragging) { setMergeOffer(null); setRecognizeOffer(null); } return; }
    const parts = framedParts(box);
    setMergeOffer(parts.length ? documentController?.sourceMergeOffer?.(parts, sourceId) ?? null : null);
    setRecognizeOffer(parts.length ? documentController?.sourceRecognizeOffer?.(parts, sourceId) ?? null : null);
  }, [box, busy, documentController, dragging, framedParts, sourceId]);

  const drawRef = useRef<{ kind: "draw"; startX: number; startY: number; hadBox: boolean } | { kind: "adjust"; edge: CaptureHandleEdge; startX: number; startY: number; startBox: CaptureBox } | null>(null);

  const refreshTarget = useCallback(() => {
    const next = documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET;
    setTarget(current => current.mode === next.mode && current.label === next.label ? current : next);
  }, [documentController]);

  useEffect(() => {
    refreshTarget();
    overlayRef.current?.focus({ preventScroll: true });
    const scheduleRefresh = () => window.requestAnimationFrame(refreshTarget);
    document.addEventListener("selectionchange", scheduleRefresh);
    document.addEventListener("pointerup", scheduleRefresh);
    document.addEventListener("keyup", scheduleRefresh);
    return () => {
      document.removeEventListener("selectionchange", scheduleRefresh);
      document.removeEventListener("pointerup", scheduleRefresh);
      document.removeEventListener("keyup", scheduleRefresh);
    };
  }, [refreshTarget]);

  useLayoutEffect(() => {
    const el = overlayRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      setContainerSize({ width: rect.width, height: rect.height });
      setBox(current => current ? resizeCaptureBox(current, "move", 0, 0, rect.width, rect.height) : null);
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setBarSize(current => Math.abs(current.width - rect.width) < 1 && Math.abs(current.height - rect.height) < 1 ? current : { width: rect.width, height: rect.height });
    }
  }, [box !== null, target.mode, target.label]);

  const captureCurrentBox = useCallback(async (currentBox: CaptureBox): Promise<SourceCapturedImage | null> => {
    const el = overlayRef.current;
    if (!el || !sourceController?.captureRect) return null;
    const origin = el.getBoundingClientRect();
    const screenRect = {
      left: origin.left + currentBox.left,
      top: origin.top + currentBox.top,
      width: currentBox.width,
      height: currentBox.height
    };
    const needsClean = Boolean(sourceController.captureNeedsCleanViewport);
    if (needsClean) {
      flushSync(() => setHidingForCapture(true));
      await waitTwoAnimationFrames();
    }
    try {
      return await sourceController.captureRect(screenRect);
    } finally {
      if (needsClean) setHidingForCapture(false);
    }
  }, [sourceController]);

  const handleConfirm = useCallback(async (action: "primary" | "copy") => {
    if (!box || busy) return;
    setBusy(true);
    try {
      const captured = await captureCurrentBox(box);
      if (!captured) {
        onNotice("请在原稿页面内框选要截取的区域", true);
        return;
      }
      const liveTarget = documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET;
      const mode = action === "copy" ? "copy" : liveTarget.mode;
      if (mode === "replace" || mode === "insert") {
        const applied = documentController?.applyCapturedImage?.(captured, mode);
        if (applied) {
          onClose();
          return;
        }
      }
      await writePngToClipboard(captured.data);
      onNotice("已复制截图，可粘贴到文档中");
      onClose();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "截图失败，请重试", true);
    } finally {
      setBusy(false);
    }
  }, [box, busy, captureCurrentBox, documentController, onClose, onNotice]);

  const handleMerge = useCallback(() => {
    if (!box || busy || !mergeOffer || mergeOffer.reason) return;
    if (documentController?.mergeSourceQuestions?.(framedParts(box), sourceId)) onClose();
    else onNotice("框里的内容不能合成一道题", true);
  }, [box, busy, documentController, framedParts, mergeOffer, onClose, onNotice, sourceId]);

  const handleRecognize = useCallback(async () => {
    if (!box || busy || !recognizeOffer || recognizeOffer.reason) return;
    setBusy(true);
    try {
      const parts = framedParts(box);
      const captured = await captureCurrentBox(box);
      if (!captured) { onNotice("请在原稿页面内框选要识别的区域", true); return; }
      if (documentController?.recognizeSourceCapture?.(captured, parts, sourceId)) onClose();
      else onNotice("框里的内容现在不能识别，请重新框选后再试", true);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "截图失败，请重试", true);
    } finally {
      setBusy(false);
    }
  }, [box, busy, captureCurrentBox, documentController, framedParts, onClose, onNotice, recognizeOffer, sourceId]);

  const handleTrim = useCallback(async () => {
    const el = overlayRef.current;
    if (!box || busy || !el) return;
    setBusy(true);
    try {
      const captured = await captureCurrentBox(box);
      if (!captured) {
        onNotice("请在原稿页面内框选要截取的区域", true);
        return;
      }
      const bounds = await trimPngBytes(captured.data);
      if (!bounds) {
        onNotice("选区内没有可见内容", true);
        return;
      }
      const origin = el.getBoundingClientRect();
      setBox(applyTrimToOverlayBox(captured.clippedRect, origin, bounds, origin.width, origin.height));
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "去白边失败，请重试", true);
    } finally {
      setBusy(false);
    }
  }, [box, busy, captureCurrentBox, onNotice]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === "Enter" && box && !busy && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        const active = document.activeElement as HTMLElement | null;
        const typingInField = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA"
          || (active.isContentEditable && (documentController?.imageCaptureTarget?.().mode ?? "copy") !== "replace"));
        if (typingInField) return;
        event.preventDefault();
        event.stopPropagation();
        if (mergeOffer && !mergeOffer.reason) handleMerge();
        else void handleConfirm("primary");
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [box, busy, documentController, handleConfirm, handleMerge, mergeOffer, onClose]);

  const handleBackdropPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || busy) return;
    const el = overlayRef.current;
    if (!el) return;
    event.preventDefault();
    el.focus({ preventScroll: true });
    const rect = el.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    drawRef.current = { kind: "draw", startX: x, startY: y, hadBox: box !== null };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleAdjustPointerDown = (edge: CaptureHandleEdge) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || busy || !box) return;
    event.preventDefault();
    event.stopPropagation();
    overlayRef.current?.focus({ preventScroll: true });
    drawRef.current = { kind: "adjust", edge, startX: event.clientX, startY: event.clientY, startBox: box };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const activeDrag = drawRef.current;
    const el = overlayRef.current;
    if (!activeDrag || !el) return;
    const rect = el.getBoundingClientRect();
    if (activeDrag.kind === "draw") {
      const next = captureBoxFromDrag(activeDrag.startX, activeDrag.startY, event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height);
      if (next.width >= 4 || next.height >= 4) setBox(next);
    } else {
      setBox(resizeCaptureBox(activeDrag.startBox, activeDrag.edge, event.clientX - activeDrag.startX, event.clientY - activeDrag.startY, rect.width, rect.height));
    }
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    const activeDrag = drawRef.current;
    const el = overlayRef.current;
    drawRef.current = null;
    setDragging(false);
    if (!activeDrag || !el || activeDrag.kind !== "draw") return;
    const rect = el.getBoundingClientRect();
    const finalBox = captureBoxFromDrag(activeDrag.startX, activeDrag.startY, event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height);
    if (finalBox.width < MIN_CAPTURE_PX || finalBox.height < MIN_CAPTURE_PX) {
      setBox(null);
    } else {
      setBox(finalBox);
      refreshTarget();
    }
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    // Allow scrolling the original before a box is drawn; freeze the page while adjusting a drawn box.
    if (box) return;
    const scroller = sourceController?.scrollElement?.();
    if (!scroller) return;
    if (event.ctrlKey || event.metaKey) return;
    scroller.scrollTop += event.deltaY;
    scroller.scrollLeft += event.deltaX;
  };

  const barPos = box ? captureBarPosition(box, containerSize.width || 440, containerSize.height || 600, barSize.width, barSize.height) : null;

  return (
    <div
      ref={overlayRef}
      className={`source-capture-overlay${box ? " has-box" : ""}${hidingForCapture ? " is-capturing" : ""}`}
      tabIndex={-1}
      role="region"
      aria-label="原稿框选"
      onPointerDown={handleBackdropPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onWheel={handleWheel}
    >
      {!box ? (
        <div className="source-capture-hint" aria-live="polite">{sourceController?.sourceRectParts ? "框出原稿中的一道题或一张图，Esc 退出" : "拖动框选原稿中的图，Esc 退出"}</div>
      ) : null}
      {box ? (
        <div
          className="source-capture-box"
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
          onPointerDown={handleAdjustPointerDown("move")}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
        >
          {HANDLES.map(edge => (
            <span
              key={edge}
              className={`source-capture-handle ${edge}`}
              data-handle={edge}
              onPointerDown={handleAdjustPointerDown(edge)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
            />
          ))}
        </div>
      ) : null}
      {box && !dragging && barPos ? (
        <div
          ref={barRef}
          className="source-capture-bar"
          style={{ left: barPos.left, top: barPos.top }}
          onPointerDown={event => event.stopPropagation()}
        >
          {mergeOffer ? (
            <button type="button" className="primary" disabled={busy || Boolean(mergeOffer.reason)}
              title={mergeOffer.reason ?? `把框里的${mergeOffer.names}合成一道题，题号不变，可撤销`} onClick={handleMerge}>
              合成一道题
            </button>
          ) : null}
          <button type="button" className={mergeOffer ? undefined : "primary"} disabled={busy} onClick={() => void handleConfirm("primary")}>
            {/* Beside 合成一道题 or 识别成题目, said to be about a picture. */}
            {mergeOffer || recognizeOffer ? { insert: "插入截图", replace: target.label, copy: "复制截图" }[target.mode] : target.label}
          </button>
          {recognizeOffer ? (
            <button type="button" disabled={busy || Boolean(recognizeOffer.reason)}
              title={recognizeOffer.reason ?? `用 ChalkLee AI 把框里的题目转成可编辑的题目，放在${recognizeOffer.place}`} onClick={() => void handleRecognize()}>
              识别成题目
            </button>
          ) : null}
          {target.mode !== "copy" ? (
            <button type="button" disabled={busy} onClick={() => void handleConfirm("copy")}>复制</button>
          ) : null}
          <button type="button" disabled={busy} onClick={() => void handleTrim()}>去白边</button>
          <button type="button" disabled={busy} onClick={onClose}>取消</button>
        </div>
      ) : null}
    </div>
  );
}
