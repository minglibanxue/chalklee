import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { flushSync } from "react-dom";
import { chalkLeeTrimWhiteMargins } from "../editor/ChalkLeeImageCrop";
import type { ImageCaptureTarget, PreviewController, SourceCaptureRect, SourceCapturedImage, SourceFrameOffer, WordFrameBox } from "../viewers/types";
import {
  applyTrimToOverlayBox,
  writePngToClipboard,
  captureBarPosition,
  captureBoxFromDrag,
  MIN_CAPTURE_PX,
  resizeCaptureBox,
  type CaptureBox,
  type CaptureHandleEdge
} from "./sourceCapture";

const HANDLES: Array<Exclude<CaptureHandleEdge, "move">> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const DEFAULT_TARGET: ImageCaptureTarget = { mode: "copy", label: "复制" };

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

/** At most this many letters and digits, a box holds a picture rather than words, as a figure with its labels. */
const PICTURE_LETTERS = 8;
const LETTER = /[\p{L}\p{N}]/u;

/** How many letters and digits a page printed as text, as a Word original, shows in a rect of the window: up to one past `most`. */
function lettersWithin(root: HTMLElement, rect: SourceCaptureRect, most: number) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), range = document.createRange();
  const right = rect.left + rect.width, bottom = rect.top + rect.height;
  const inside = (box: DOMRect) => box.right >= rect.left && box.left <= right && box.bottom >= rect.top && box.top <= bottom;
  let count = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    if (!LETTER.test(text)) continue;
    range.selectNodeContents(node);
    if (!inside(range.getBoundingClientRect())) continue;
    for (let index = 0; index < text.length; index++) {
      if (!LETTER.test(text[index])) continue;
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const box = range.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
      if (x >= rect.left && x <= right && y >= rect.top && y <= bottom && ++count > most) return count;
    }
  }
  return count;
}

function waitTwoAnimationFrames(): Promise<void> {
  return new Promise(resolve => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
  });
}

export interface SourceCaptureOverlayProps {
  sourceController: PreviewController | null;
  documentController: PreviewController | null;
  /**
   * What of the document a rect of the window drawn on the original covers, where it can be told, as on a Word original:
   * then ChalkLee AI can read the box in place of it.
   */
  frameArea?(rect: SourceCaptureRect): WordFrameBox | null;
  onClose(): void;
  onNotice(message: string, alert?: boolean): void;
}

export function SourceCaptureOverlay({ sourceController, documentController, frameArea, onClose, onNotice }: SourceCaptureOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<CaptureBox | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hidingForCapture, setHidingForCapture] = useState(false);
  const [barSize, setBarSize] = useState({ width: 220, height: 34 });
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [target, setTarget] = useState<ImageCaptureTarget>(() => documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET);
  /** When the box was drawn: what the teacher selects or clicks in the document after it says what it stands for. */
  const [since, setSince] = useState(0);
  const [selectionTick, setSelectionTick] = useState(0);

  const drawRef = useRef<{ kind: "draw"; startX: number; startY: number; hadBox: boolean } | { kind: "adjust"; edge: CaptureHandleEdge; startX: number; startY: number; startBox: CaptureBox } | null>(null);

  const refreshTarget = useCallback(() => {
    const next = documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET;
    setTarget(current => current.mode === next.mode && current.label === next.label ? current : next);
    setSelectionTick(tick => tick + 1);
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
    // Measured after every render, as the buttons it shows change with the box and the document; set only when it changes.
  });

  const screenRectOf = useCallback((currentBox: CaptureBox): SourceCaptureRect | null => {
    const el = overlayRef.current;
    if (!el) return null;
    const origin = el.getBoundingClientRect();
    return { left: origin.left + currentBox.left, top: origin.top + currentBox.top, width: currentBox.width, height: currentBox.height };
  }, []);

  // ChalkLee AI reading the box: what it would replace in the document, or where it would put what it reads.
  const framing = Boolean(frameArea && documentController?.sourceFrameOffer && documentController.recognizeSourceFrame);
  const [read, setRead] = useState<{ offer: SourceFrameOffer; picture: boolean } | null>(null);
  useEffect(() => {
    if (!framing || !box || dragging) { setRead(null); return; }
    const rect = screenRectOf(box), area = rect && frameArea!(rect);
    const offer = area ? documentController!.sourceFrameOffer!({ boxes: [area], active: 0 }, since) : null;
    const root = sourceController?.scrollElement?.();
    setRead(offer && rect ? { offer, picture: !offer.ids.length && !!root && lettersWithin(root, rect, PICTURE_LETTERS) <= PICTURE_LETTERS } : null);
  }, [box, documentController, dragging, frameArea, framing, screenRectOf, selectionTick, since, sourceController]);
  // A picture selected in the document is to be replaced, and a picture framed where the document has nothing is to be
  // put in; ChalkLee AI reads what is framed otherwise.
  const readFirst = Boolean(read && target.mode !== "replace" && !read.picture);
  const marked = readFirst && read ? read.offer.ids.join(" ") : "";
  useEffect(() => { documentController?.showSourceTargets?.(marked ? marked.split(" ") : []); }, [documentController, marked]);
  useEffect(() => () => documentController?.showSourceTargets?.([]), [documentController]);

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

  const handleRead = useCallback(async () => {
    if (!box || busy || !read || read.offer.reason) return;
    setBusy(true);
    try {
      const rect = screenRectOf(box), area = rect && frameArea?.(rect);
      const captured = area ? await captureCurrentBox(box) : null;
      if (!captured || !area) {
        onNotice("请在原稿页面内框选要识别的区域", true);
        return;
      }
      if (documentController?.recognizeSourceFrame?.([{ image: captured, boxes: [0] }], { boxes: [area], active: 0 }, since)) onClose();
      else onNotice("框里的内容现在不能识别", true);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "识别失败，请重试", true);
    } finally {
      setBusy(false);
    }
  }, [box, busy, captureCurrentBox, documentController, frameArea, onClose, onNotice, read, screenRectOf, since]);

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
      if (captured.clippedRect) setBox(applyTrimToOverlayBox(captured.clippedRect, origin, bounds, origin.width, origin.height));
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "去白边失败，请重试", true);
    } finally {
      setBusy(false);
    }
  }, [box, busy, captureCurrentBox, onNotice]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if ((document.activeElement as HTMLElement | null)?.closest(".ProseMirror")) return;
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
        if (readFirst) void handleRead();
        else void handleConfirm("primary");
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [box, busy, documentController, handleConfirm, handleRead, onClose, readFirst]);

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
    setSince(Date.now());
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

  const readButton = read ? (
    <button type="button" className={readFirst ? "primary" : undefined} disabled={busy || Boolean(read.offer.reason)}
      title={read.offer.reason ?? (read.offer.ids.length
        ? `用 ChalkLee AI 照原稿重新识别框里的内容，替换${read.offer.replacing}，可撤销`
        : `用 ChalkLee AI 把框里的内容识别成题目，放在${read.offer.place}，可撤销`)}
      onClick={() => void handleRead()}>{read.offer.ids.length ? "重新识别" : "识别成题目"}</button>
  ) : null;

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
        <div className="source-capture-hint" aria-live="polite">{framing ? "框出要修正的地方，Esc 退出" : "拖动框选原稿中的图，Esc 退出"}</div>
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
          {readFirst ? readButton : null}
          <button type="button" className={readFirst ? undefined : "primary"} disabled={busy} onClick={() => void handleConfirm("primary")}>
            {target.label}
          </button>
          {read && !readFirst ? readButton : null}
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
