import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { flushSync } from "react-dom";
import { X } from "lucide-react";
import { chalkLeeTrimWhiteMargins } from "../editor/ChalkLeeImageCrop";
import type { ImageCaptureTarget, PreviewController, SourceCaptureRect, SourceCapturedImage, SourceFrameChoice, SourceFrameOffer, SourceFrameShot, WordFrameBox } from "../viewers/types";
import { applyTrimToOverlayBox, captureBarPosition, captureBoxFromDrag, MIN_CAPTURE_PX, resizeCaptureBox, writePngToClipboard, type CaptureBox, type CaptureHandleEdge } from "./sourceCapture";

const HANDLES: Array<Exclude<CaptureHandleEdge, "move">> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const DEFAULT_TARGET: ImageCaptureTarget = { mode: "copy", label: "复制" };
/** At most this many letters and digits, a box holds a picture rather than words, as a figure with its labels. */
const PICTURE_LETTERS = 8;
const LETTER = /[\p{L}\p{N}]/u;
/** White between the boxes of one place stacked into one picture, in pixels of the pictures. */
const STACK_GAP = 16;

/**
 * A box drawn on the Word original, where it is down and across the scrolling original (in pixels of the pane, as if it
 * did not scroll), so that it stays on what it frames; `choice`: what the teacher picked in the document for it while it
 * was the box at hand.
 */
interface FrameBox extends CaptureBox { id: string; choice?: SourceFrameChoice }
/** The box at hand, and since when, as Date.now() gives it: what the teacher selects or clicks in the document after is for it. */
interface Current { id: string; since: number }
type Gesture =
  | { kind: "draw"; startX: number; startY: number; box: CaptureBox | null }
  | { kind: "adjust"; id: string; edge: CaptureHandleEdge; startX: number; startY: number; start: CaptureBox; box: CaptureBox };

let made = 0;
const newBoxId = () => `word_box_${++made}`;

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

/** The pictures of one place's boxes as one, one under another on white, as ChalkLee AI reads a place. */
async function stackPictures(images: SourceCapturedImage[]): Promise<SourceCapturedImage> {
  if (images.length === 1) return images[0];
  const bitmaps = await Promise.all(images.map(image => createImageBitmap(new Blob([image.data as Uint8Array<ArrayBuffer>], { type: image.mediaType }))));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(...bitmaps.map(bitmap => bitmap.width));
  canvas.height = bitmaps.reduce((sum, bitmap) => sum + bitmap.height, 0) + STACK_GAP * (bitmaps.length - 1);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  let top = 0;
  for (const bitmap of bitmaps) { context.drawImage(bitmap, 0, top); top += bitmap.height + STACK_GAP; bitmap.close(); }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) return images[0];
  const widest = images.reduce((most, image) => image.widthPt > most.widthPt ? image : most, images[0]);
  return { data: new Uint8Array(await blob.arrayBuffer()), mediaType: "image/png", widthPt: widest.widthPt, fileName: images[0].fileName };
}

/** How many letters and digits a page printed as text shows in a rect of the window: up to one past `most`. */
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

const nextFrames = () => new Promise<void>(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));

export interface WordSourceFramesProps {
  sourceController: PreviewController | null;
  documentController: PreviewController | null;
  /** What of the document a rect of the window drawn on the Word original covers, by where its blocks are printed. */
  frameArea(rect: SourceCaptureRect): WordFrameBox | null;
  onClose(): void;
  onNotice(message: string, alert?: boolean): void;
}

/**
 * Correcting the conversion on the Word original beside the document, as on a PDF original: each box drawn stays on what
 * it frames as the original scrolls, until it is done with, with a note on any; ChalkLee AI reads them all at once, each
 * place in place of what of the document it stands for, or puts what it reads where it is printed. The box at hand is
 * also a screenshot. A box is pictured as the window shows it, scrolled into sight to be taken.
 */
export function WordSourceFrames({ sourceController, documentController, frameArea, onClose, onNotice }: WordSourceFramesProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<FrameBox[]>([]);
  const [current, setCurrent] = useState<Current | null>(null);
  // Apart from the boxes, so that typing one changes nothing the boxes offer.
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [busy, setBusy] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [scroll, setScroll] = useState({ left: 0, top: 0 });
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [barSize, setBarSize] = useState({ width: 260, height: 34 });
  const [target, setTarget] = useState<ImageCaptureTarget>(() => documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET);
  const [selectionTick, setSelectionTick] = useState(0);
  const freshRef = useRef<string | null>(null);

  const scroller = sourceController?.scrollElement?.() ?? null;
  useLayoutEffect(() => {
    const element = overlayRef.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    const sync = () => { const rect = element.getBoundingClientRect(); setSize({ width: rect.width, height: rect.height }); };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // The boxes go with the original as it scrolls.
  useEffect(() => {
    if (!scroller) return;
    const sync = () => setScroll(old => old.left === scroller.scrollLeft && old.top === scroller.scrollTop ? old : { left: scroller.scrollLeft, top: scroller.scrollTop });
    sync();
    scroller.addEventListener("scroll", sync, { passive: true });
    return () => scroller.removeEventListener("scroll", sync);
  }, [scroller]);
  useLayoutEffect(() => {
    const rect = barRef.current?.getBoundingClientRect();
    if (rect?.width && rect.height) setBarSize(old => Math.abs(old.width - rect.width) < 1 && Math.abs(old.height - rect.height) < 1 ? old : { width: rect.width, height: rect.height });
  });

  const hasBoxes = boxes.length > 0;
  const refreshTarget = useCallback(() => {
    const next = documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET;
    setTarget(old => old.mode === next.mode && old.label === next.label ? old : next);
    if (hasBoxes) setSelectionTick(tick => tick + 1);
  }, [documentController, hasBoxes]);
  useEffect(() => {
    refreshTarget();
    const schedule = () => window.requestAnimationFrame(refreshTarget);
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("pointerup", schedule);
    document.addEventListener("keyup", schedule);
    return () => { document.removeEventListener("selectionchange", schedule); document.removeEventListener("pointerup", schedule); document.removeEventListener("keyup", schedule); };
  }, [refreshTarget]);

  /** A box where the window shows it, from where it is on the scrolling original. */
  const shown = useCallback((box: CaptureBox): CaptureBox => ({ ...box, left: box.left - scroll.left, top: box.top - scroll.top }), [scroll]);
  const screenRectOf = useCallback((box: CaptureBox): SourceCaptureRect | null => {
    const origin = overlayRef.current?.getBoundingClientRect();
    if (!origin || !scroller) return null;
    return { left: origin.left + box.left - scroller.scrollLeft, top: origin.top + box.top - scroller.scrollTop, width: box.width, height: box.height };
  }, [scroller]);

  /** The boxes, with what the teacher picked in the document for the box at hand kept with it, as another is to be. */
  const keptChoices = useCallback((list: FrameBox[]) => {
    const choice = current && documentController?.sourceFrameChoice?.(current.since);
    return choice ? list.map(item => item.id === current!.id ? { ...item, choice } : item) : list;
  }, [current, documentController]);
  const settle = useCallback((list: FrameBox[], id?: string) => {
    const next = list.find(item => item.id === id) ?? list.at(-1);
    setBoxes(list);
    setCurrent(next ? { id: next.id, since: Date.now() } : null);
    setNotes(old => Object.fromEntries(Object.entries(old).filter(([key]) => list.some(item => item.id === key))));
  }, []);
  const remove = useCallback((ids: readonly string[]) => {
    const list = boxes.filter(item => !ids.includes(item.id));
    if (current && !ids.includes(current.id)) {
      setBoxes(list);
      setNotes(old => Object.fromEntries(Object.entries(old).filter(([key]) => !ids.includes(key))));
    } else settle(list);
  }, [boxes, current, settle]);

  // What of the document each box covers, with what the teacher picked for it; the box at hand counts what is picked now.
  const since = current?.since ?? 0, currentBox = boxes.find(item => item.id === current?.id) ?? null;
  const area = useMemo(() => {
    if (!boxes.length || gesture) return null;
    const found = boxes.map(box => { const rect = screenRectOf(box); return rect ? frameArea(rect) : null; });
    if (found.some(item => !item)) return null;
    const at = boxes.findIndex(item => item.id === current?.id);
    return { boxes: found.map((item, index) => ({ ...item!, ...(boxes[index].choice ? { choice: boxes[index].choice } : {}) })), ...(at >= 0 ? { active: at } : {}) };
    // Where a box is on the original does not change as it scrolls.
  }, [boxes, current?.id, frameArea, gesture, screenRectOf]);
  const [offer, setOffer] = useState<SourceFrameOffer | null>(null);
  const [picture, setPicture] = useState(false);
  useEffect(() => {
    if (!area || busy) { setOffer(null); return; }
    setOffer(documentController?.sourceFrameOffer?.(area, since) ?? null);
    const rect = currentBox && screenRectOf(currentBox), root = sourceController?.scrollElement?.();
    setPicture(Boolean(rect && root && lettersWithin(root, rect, PICTURE_LETTERS) <= PICTURE_LETTERS));
  }, [area, busy, currentBox, documentController, screenRectOf, selectionTick, since, sourceController]);
  const groups = useMemo(() => !area ? [] : documentController?.sourceFrameGroups?.(area, since) ?? [],
    [area, documentController, selectionTick, since]);
  const numbers = new Map<string, number>();
  if (groups.length > 1) groups.forEach((group, index) => group.forEach(at => numbers.set(boxes[at]?.id ?? "", index + 1)));

  // ChalkLee AI reads what is framed first, unless one box alone is plainly a picture to put in, or replace one selected;
  // a note written on the box at hand is for it to read.
  const note = current ? notes[current.id]?.trim() ?? "" : "";
  const readable = Boolean(offer && !offer.reason);
  const readFirst = Boolean(offer && (note || offer.groups.length > 1 || target.mode !== "replace" && !(picture && !offer.ids.length)));
  const marked = readFirst && offer && !gesture ? offer.ids.join(" ") : "";
  useEffect(() => { documentController?.showSourceTargets?.(marked ? marked.split(" ") : []); }, [documentController, marked]);
  useEffect(() => () => documentController?.showSourceTargets?.([]), [documentController]);

  /** Pictures of boxes as the window shows them, each scrolled into sight first, the original put back where it was after. */
  const capture = useCallback(async (list: FrameBox[]): Promise<(SourceCapturedImage | null)[]> => {
    const element = overlayRef.current, view = scroller;
    if (!element || !view || !sourceController?.captureRect) return list.map(() => null);
    const before = { left: view.scrollLeft, top: view.scrollTop }, frame = view.getBoundingClientRect();
    flushSync(() => setHiding(true));
    try {
      const images: (SourceCapturedImage | null)[] = [];
      for (const box of list) {
        let rect = screenRectOf(box)!;
        if (rect.top < frame.top || rect.top + rect.height > frame.bottom) {
          view.scrollTop += rect.top - frame.top - Math.max(8, (frame.height - rect.height) / 3);
          await nextFrames();
          rect = screenRectOf(box)!;
        } else await nextFrames();
        images.push(await sourceController.captureRect(rect));
      }
      return images;
    } finally {
      view.scrollLeft = before.left;
      view.scrollTop = before.top;
      setHiding(false);
    }
  }, [screenRectOf, scroller, sourceController]);
  const run = useCallback(async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await work(); }
    catch (error) { onNotice(error instanceof Error ? error.message : "操作失败，请重试", true); }
    finally { setBusy(false); }
  }, [busy, onNotice]);

  /** ChalkLee AI reads all the boxes in place of what they stand for: each place from a picture of its boxes one under another. */
  const readFrames = useCallback(() => run(async () => {
    if (!area || !readable || !documentController) return;
    const given = { ...area, boxes: area.boxes.map((box, index) => ({ ...box, note: notes[boxes[index].id]?.trim() ?? "" })) };
    const places = documentController.sourceFrameGroups?.(given, since) ?? offer!.groups;
    const shots: SourceFrameShot[] = [];
    for (const place of places) {
      const images = await capture(place.map(index => boxes[index]));
      if (images.some(image => !image)) { onNotice("请在原稿页面内框选要识别的区域", true); return; }
      shots.push({ image: await stackPictures(images as SourceCapturedImage[]), boxes: place });
    }
    if (documentController.recognizeSourceFrame?.(shots, given, since)) settle([]);
    else onNotice("框里的内容现在不能识别，请重新框选后再试", true);
  }), [area, boxes, capture, documentController, notes, offer, onNotice, readable, run, settle, since]);
  const screenshot = useCallback((copy: boolean) => run(async () => {
    if (!currentBox) return;
    const [captured] = await capture([currentBox]);
    if (!captured) { onNotice("请在原稿页面内框选要截取的区域", true); return; }
    const mode = copy ? "copy" : (documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET).mode;
    if ((mode === "replace" || mode === "insert") && documentController?.applyCapturedImage?.(captured, mode)) { remove([currentBox.id]); return; }
    await writePngToClipboard(captured.data);
    onNotice("已复制截图，可粘贴到文档中");
    remove([currentBox.id]);
  }), [capture, currentBox, documentController, onNotice, remove, run]);
  const trim = useCallback(() => run(async () => {
    const element = overlayRef.current;
    if (!currentBox || !element || !scroller) return;
    const [captured] = await capture([currentBox]);
    if (!captured?.clippedRect) { onNotice("请在原稿页面内框选要截取的区域", true); return; }
    const bounds = await trimPngBytes(captured.data);
    if (!bounds) { onNotice("选区内没有可见内容", true); return; }
    const origin = element.getBoundingClientRect();
    const trimmed = applyTrimToOverlayBox(captured.clippedRect, origin, bounds, origin.width, origin.height);
    setBoxes(list => list.map(item => item.id === currentBox.id ? { ...item, ...trimmed, left: trimmed.left + scroller.scrollLeft, top: trimmed.top + scroller.scrollTop } : item));
  }), [capture, currentBox, onNotice, run, scroller]);
  const primary = useCallback(() => { if (readFirst) void (readable && readFrames()); else void screenshot(false); }, [readFirst, readFrames, readable, screenshot]);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const active = document.activeElement as HTMLElement | null;
      const typing = Boolean(active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable));
      if (event.key === "Escape") {
        if (typing && active?.closest(".ProseMirror")) return;
        event.preventDefault();
        event.stopPropagation();
        if (typing && active?.classList.contains("pdf-frame-note") && (active as HTMLInputElement).value.trim()) { overlayRef.current?.focus({ preventScroll: true }); return; }
        if (gesture) setGesture(null);
        else if (current) { remove([current.id]); overlayRef.current?.focus({ preventScroll: true }); }
        else if (boxes.length) settle(boxes);
        else onClose();
        return;
      }
      const command = event.metaKey || event.ctrlKey;
      if (command && !event.altKey && !typing && (!active || active === document.body || active === overlayRef.current)) {
        const key = event.key.toLowerCase();
        const undo = key === "z" && !event.shiftKey, redo = key === "z" && event.shiftKey || key === "y";
        if (undo || redo) {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) void (undo ? documentController?.undo?.() : documentController?.redo?.());
          return;
        }
      }
      if (typing || !current || busy || command || event.altKey) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        primary();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        remove([current.id]);
      }
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [boxes, busy, current, documentController, gesture, onClose, primary, remove, settle]);

  const local = (event: { clientX: number; clientY: number }) => {
    const rect = overlayRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  // Boxes are kept within the length of the original, not only the part in sight.
  const bounds = { width: (scroller?.scrollWidth ?? size.width), height: Math.max(size.height, scroller?.scrollHeight ?? 0) };
  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || busy || !overlayRef.current) return;
    const element = event.target as HTMLElement;
    if (element.closest(".source-capture-bar")) return;
    event.preventDefault();
    overlayRef.current.focus({ preventScroll: true });
    overlayRef.current.setPointerCapture(event.pointerId);
    const { x, y } = local(event), edge = (element.dataset.handle ?? (element.closest("[data-frame]") ? "move" : undefined)) as CaptureHandleEdge | undefined;
    const pressed = boxes.find(item => item.id === element.closest<HTMLElement>("[data-frame]")?.dataset.frame);
    if (pressed && edge) {
      if (pressed.id !== current?.id) settle(keptChoices(boxes), pressed.id);
      setGesture({ kind: "adjust", id: pressed.id, edge, startX: event.clientX, startY: event.clientY, start: pressed, box: pressed });
      return;
    }
    setGesture({ kind: "draw", startX: x + scroll.left, startY: y + scroll.top, box: null });
  };
  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!gesture) return;
    if (gesture.kind === "draw") {
      const { x, y } = local(event), box = captureBoxFromDrag(gesture.startX, gesture.startY, x + scroll.left, y + scroll.top, bounds.width, bounds.height);
      setGesture({ ...gesture, box: box.width >= 4 || box.height >= 4 ? box : null });
      return;
    }
    setGesture({ ...gesture, box: resizeCaptureBox(gesture.start, gesture.edge, event.clientX - gesture.startX, event.clientY - gesture.startY, bounds.width, bounds.height) });
  };
  const pointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (overlayRef.current?.hasPointerCapture(event.pointerId)) overlayRef.current.releasePointerCapture(event.pointerId);
    const done = gesture;
    setGesture(null);
    if (!done?.box) return;
    if (done.kind === "adjust") { setBoxes(list => list.map(item => item.id === done.id ? { ...item, ...done.box } : item)); return; }
    if (done.box.width < MIN_CAPTURE_PX || done.box.height < MIN_CAPTURE_PX) return;
    // Each box drawn is kept with those drawn before, as another place to put right or the rest of one.
    const box = { id: newBoxId(), ...done.box };
    freshRef.current = box.id;
    settle([...keptChoices(boxes), box], box.id);
  };
  // The original scrolls under the boxes, which go with it.
  const wheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!scroller || event.ctrlKey || event.metaKey) return;
    scroller.scrollTop += event.deltaY;
    scroller.scrollLeft += event.deltaX;
  };

  const noteRef = useCallback((input: HTMLInputElement | null) => {
    if (input && input.dataset.box === freshRef.current) { freshRef.current = null; input.focus({ preventScroll: true }); }
  }, []);
  const drawn = (box: FrameBox) => gesture?.kind === "adjust" && gesture.id === box.id ? gesture.box : box;
  const atHand = currentBox && !gesture ? shown(drawn(currentBox)) : null;
  // The bar shows only while the box at hand is in sight.
  const barPos = atHand && atHand.top + atHand.height > 0 && atHand.top < size.height
    ? captureBarPosition(atHand, size.width || 440, size.height || 600, barSize.width, barSize.height) : null;
  const readTitle = offer?.reason ?? (offer?.places
    ? `用 ChalkLee AI 照原稿识别框里的 ${offer.places.length} 处：${offer.places.join("；")}，可撤销`
    : offer?.ids.length ? `用 ChalkLee AI 照原稿重新识别框里的内容，替换${offer.replacing}，可撤销`
      : `用 ChalkLee AI 把框里的内容识别成题目，放在${offer?.place ?? "文档里"}，可撤销`);
  const readButton = offer ? <button type="button" className={readFirst ? "primary" : undefined} disabled={busy || !readable} title={readTitle}
    onClick={() => void readFrames()}>{offer.places ? `识别 ${offer.places.length} 处` : offer.ids.length ? "重新识别" : "识别成题目"}</button> : null;

  return (
    <div ref={overlayRef} className={`source-capture-overlay is-framing${hiding ? " is-capturing" : ""}`} tabIndex={-1} role="region" aria-label="原稿框选"
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => setGesture(null)} onWheel={wheel}>
      {!hasBoxes ? <div className="source-capture-hint" aria-live="polite">框出要修正的地方，可框多处，Esc 退出</div>
        : boxes.length > 1 && !gesture ? <div className="source-capture-hint has-action" onPointerDown={event => event.stopPropagation()}>
          <button type="button" disabled={busy} onClick={() => settle([])}><X size={14} aria-hidden="true" />全部清除</button>
        </div> : null}
      {boxes.map(item => {
        const box = shown(drawn(item)), active = item.id === current?.id, number = numbers.get(item.id), written = notes[item.id]?.trim();
        return <div key={item.id} data-frame={item.id} className={`source-frame-box${active ? " is-current" : ""}`}
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }} title={!active && written ? written : undefined}>
          {number ? <span className="pdf-frame-number" aria-label={`第 ${number} 处`}>{number}</span> : null}
          {active && !gesture ? HANDLES.map(edge => <span key={edge} className={`source-capture-handle ${edge}`} data-handle={edge} />) : null}
        </div>;
      })}
      {gesture?.kind === "draw" && gesture.box ? <div className="source-frame-box is-drawing" style={{ ...shown(gesture.box) }} /> : null}
      {currentBox && barPos ? (
        <div ref={barRef} className="source-capture-bar" style={{ left: barPos.left, top: barPos.top }} onPointerDown={event => event.stopPropagation()}>
          {offer ? <input ref={noteRef} className="pdf-frame-note" data-box={currentBox.id} placeholder="补充说明" aria-label="补充说明" disabled={busy}
            value={notes[currentBox.id] ?? ""} onChange={event => { const value = event.target.value; setNotes(old => ({ ...old, [currentBox.id]: value })); }}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing || event.shiftKey) return;
              event.preventDefault();
              primary();
            }} /> : null}
          {readFirst ? readButton : null}
          <button type="button" className={readFirst ? undefined : "primary"} disabled={busy} onClick={() => void screenshot(false)}>
            {offer ? { insert: "插入截图", replace: target.label, copy: "复制截图" }[target.mode] : target.label}
          </button>
          {!readFirst ? readButton : null}
          {target.mode !== "copy" ? <button type="button" disabled={busy} onClick={() => void screenshot(true)}>复制</button> : null}
          <button type="button" disabled={busy} onClick={() => void trim()}>去白边</button>
          <button type="button" aria-label="删除这个框" title="删除这个框（Esc）" disabled={busy} onClick={() => remove([currentBox.id])}><X size={14} aria-hidden="true" /></button>
        </div>
      ) : null}
    </div>
  );
}
