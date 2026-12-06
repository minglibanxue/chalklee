import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import type { PreviewController, SourceCapturedImage, SourceCaptureRect } from "../viewers/types";
import { captureBarPosition, captureBoxFromDrag, MIN_CAPTURE_PX, resizeCaptureBox, type CaptureBox, type CaptureHandleEdge } from "./sourceCapture";

/**
 * A box drawn on the document beside the original, where the teacher saw the conversion go wrong: where it is down and
 * across the scrolling document, and what of it is in it (the blocks at least half in it, else the block above it).
 */
export interface DocumentBox extends CaptureBox { blocks: string[]; after: string | null }

const HANDLES: Array<Exclude<CaptureHandleEdge, "move">> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
/** White between the boxes of one place stacked into one picture, in pixels of the pictures. */
const STACK_GAP = 16;

const nextFrames = () => new Promise<void>(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));

/** The pictures of one place's boxes as one, one under another on white, as ChalkLee AI reads a place. */
export async function stackPictures(images: SourceCapturedImage[]): Promise<SourceCapturedImage> {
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

/** What of the document a rect of the window covers, as a box drawn there: drawn round the blocks in it, where any is. */
export function documentBoxAt(controller: PreviewController, scroller: HTMLElement, rect: SourceCaptureRect): DocumentBox | null {
  const found = controller.documentFrameBlocks?.(rect);
  if (!found) return null;
  const view = scroller.getBoundingClientRect(), shown = found.bounds ?? rect;
  return { left: shown.left - view.left + scroller.scrollLeft, top: shown.top - view.top + scroller.scrollTop, width: shown.width, height: shown.height, blocks: found.blocks, after: found.after };
}

/** A box on the scrolling document where the window shows it now. */
function windowRect(scroller: HTMLElement, box: CaptureBox): SourceCaptureRect {
  const view = scroller.getBoundingClientRect();
  return { left: view.left + box.left - scroller.scrollLeft, top: view.top + box.top - scroller.scrollTop, width: box.width, height: box.height };
}

/**
 * One picture of a place's boxes on the document, as the window shows them, each scrolled into sight first with the boxes
 * hidden, and the document put back where it was after. Null where the window cannot be pictured.
 */
export async function captureDocumentBoxes(scroller: HTMLElement, boxes: readonly CaptureBox[], hide: (hidden: boolean) => void): Promise<SourceCapturedImage | null> {
  const capture = window.chalkLee?.captureWindowRect;
  if (!capture || !boxes.length) return null;
  const before = { left: scroller.scrollLeft, top: scroller.scrollTop };
  flushSync(() => hide(true));
  try {
    const images: SourceCapturedImage[] = [];
    for (const box of boxes) {
      const view = scroller.getBoundingClientRect(), shown = windowRect(scroller, box);
      if (shown.top < view.top || shown.top + shown.height > view.top + scroller.clientHeight) scroller.scrollTop += shown.top - view.top - Math.max(8, (scroller.clientHeight - shown.height) / 3);
      await nextFrames();
      const now = scroller.getBoundingClientRect(), rect = windowRect(scroller, box);
      // Only what the pane shows of it: a box taller than the pane is pictured as far as it goes.
      const left = Math.max(rect.left, now.left), top = Math.max(rect.top, now.top);
      const right = Math.min(rect.left + rect.width, now.left + scroller.clientWidth), bottom = Math.min(rect.top + rect.height, now.top + scroller.clientHeight);
      if (right - left < 2 || bottom - top < 2) return null;
      const raw = await capture({ x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) });
      images.push({ data: new Uint8Array(raw), mediaType: "image/png", widthPt: Math.round((right - left) * 0.75), fileName: "文档框选.png" });
    }
    return await stackPictures(images);
  } finally {
    scroller.scrollLeft = before.left;
    scroller.scrollTop = before.top;
    hide(false);
  }
}

type Gesture =
  | { kind: "draw"; pointer: number; startX: number; startY: number; box: CaptureBox | null }
  | { kind: "adjust"; id: string; edge: CaptureHandleEdge; startX: number; startY: number; start: CaptureBox; box: CaptureBox };

export interface DocumentFrameLayerProps {
  controller: PreviewController;
  boxes: ReadonlyArray<DocumentBox & { id: string }>;
  /** The box at hand, which has handles and the bar. */
  current: string | null;
  /** Each box's place, where there is more than one. */
  numbers: ReadonlyMap<string, number>;
  notes: Readonly<Record<string, string>>;
  busy: boolean;
  /** Hidden while the document is pictured. */
  hidden: boolean;
  /** Increments when the document changes so the caret marker stays aligned. */
  revision?: number;
  /** The bar of the box at hand. */
  tools: ReactNode;
  onDraw(box: DocumentBox): void;
  onPick(id: string): void;
  onAdjust(id: string, box: DocumentBox): void;
}

/**
 * Boxes drawn on the document beside the original while it is framed, kept on what they frame as it scrolls. Dragging
 * on the paper draws a box round the blocks it covers; a click still puts the caret there, or selects a picture.
 */
export function DocumentFrameLayer({ controller, boxes, current, numbers, notes, busy, hidden, revision = 0, tools, onDraw, onPick, onAdjust }: DocumentFrameLayerProps) {
  const scroller = controller.scrollElement?.() ?? null;
  const [frame, setFrame] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [scroll, setScroll] = useState({ left: 0, top: 0 });
  const [caret, setCaret] = useState<{ left: number; top: number; height: number } | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [barSize, setBarSize] = useState({ width: 300, height: 34 });
  const latest = useRef({ busy, onDraw, controller });
  latest.current = { busy, onDraw, controller };

  const syncCaret = () => {
    const next = latest.current.controller.documentCaretRect?.() ?? null;
    setCaret(old => {
      if (!old && !next) return old;
      if (old && next && Math.abs(old.left - next.left) < 0.5 && Math.abs(old.top - next.top) < 0.5 && old.height === next.height) return old;
      return next;
    });
  };

  // Over the document's pane, following it as it scrolls and changes size.
  useLayoutEffect(() => {
    if (!scroller) return;
    const sync = () => {
      const rect = scroller.getBoundingClientRect(), next = { left: rect.left, top: rect.top, width: scroller.clientWidth, height: scroller.clientHeight };
      setFrame(old => old && old.left === next.left && old.top === next.top && old.width === next.width && old.height === next.height ? old : next);
      setScroll(old => old.left === scroller.scrollLeft && old.top === scroller.scrollTop ? old : { left: scroller.scrollLeft, top: scroller.scrollTop });
      syncCaret();
    };
    sync();
    let pending = 0;
    const scheduleCaret = () => {
      if (!pending) pending = window.requestAnimationFrame(() => { pending = 0; syncCaret(); });
    };
    scroller.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    document.addEventListener("selectionchange", scheduleCaret);
    document.addEventListener("pointerup", scheduleCaret);
    document.addEventListener("keyup", scheduleCaret);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(scroller);
    scroller.classList.add("is-document-framing");
    return () => {
      scroller.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      document.removeEventListener("selectionchange", scheduleCaret);
      document.removeEventListener("pointerup", scheduleCaret);
      document.removeEventListener("keyup", scheduleCaret);
      if (pending) window.cancelAnimationFrame(pending);
      observer?.disconnect();
      scroller.classList.remove("is-document-framing");
    };
  }, [scroller]);
  useLayoutEffect(() => {
    if (scroller) syncCaret();
  }, [scroller, revision, boxes.length]);
  useLayoutEffect(() => {
    const rect = barRef.current?.getBoundingClientRect();
    if (rect?.width && rect.height) setBarSize(old => Math.abs(old.width - rect.width) < 1 && Math.abs(old.height - rect.height) < 1 ? old : { width: rect.width, height: rect.height });
  });

  // Pressing on the paper draws a box, before the document would start selecting; a press that does not move is a click.
  useEffect(() => {
    if (!scroller) return;
    let drawing: { pointer: number; startX: number; startY: number; moved: boolean } | null = null;
    const local = (event: PointerEvent) => {
      const view = scroller.getBoundingClientRect();
      return { x: event.clientX - view.left + scroller.scrollLeft, y: event.clientY - view.top + scroller.scrollTop };
    };
    const boxOf = (event: PointerEvent) => {
      const { x, y } = local(event);
      return captureBoxFromDrag(drawing!.startX, drawing!.startY, x, y, scroller.scrollWidth, scroller.scrollHeight);
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || latest.current.busy) return;
      const view = scroller.getBoundingClientRect();
      // The scrollbar stays the scroller's.
      if (event.clientX >= view.left + scroller.clientWidth || event.clientY >= view.top + scroller.clientHeight) return;
      event.preventDefault();
      event.stopPropagation();
      scroller.setPointerCapture(event.pointerId);
      const { x, y } = local(event);
      drawing = { pointer: event.pointerId, startX: x, startY: y, moved: false };
      setGesture({ kind: "draw", pointer: event.pointerId, startX: x, startY: y, box: null });
    };
    const move = (event: PointerEvent) => {
      if (!drawing || event.pointerId !== drawing.pointer) return;
      event.preventDefault();
      const box = boxOf(event);
      if (box.width >= 4 || box.height >= 4) drawing.moved = true;
      const shown = drawing.moved ? box : null;
      setGesture(old => old?.kind === "draw" ? { ...old, box: shown } : old);
    };
    const up = (event: PointerEvent) => {
      if (!drawing || event.pointerId !== drawing.pointer) return;
      if (scroller.hasPointerCapture(event.pointerId)) scroller.releasePointerCapture(event.pointerId);
      const box = boxOf(event), moved = drawing.moved;
      drawing = null;
      setGesture(null);
      const { controller: document, onDraw: draw } = latest.current;
      if (!moved || box.width < MIN_CAPTURE_PX || box.height < MIN_CAPTURE_PX) { document.placeDocumentCaret?.({ x: event.clientX, y: event.clientY }); window.requestAnimationFrame(syncCaret); return; }
      const found = documentBoxAt(document, scroller, windowRect(scroller, box));
      if (found) draw(found);
    };
    const cancel = () => { drawing = null; setGesture(null); };
    // The paper neither selects nor drags while it is framed: those are drawing a box here.
    const still = (event: Event) => { if (event.target instanceof Node && scroller.contains(event.target)) event.preventDefault(); };
    scroller.addEventListener("pointerdown", down, true);
    scroller.addEventListener("pointermove", move, true);
    scroller.addEventListener("pointerup", up, true);
    scroller.addEventListener("pointercancel", cancel, true);
    scroller.addEventListener("mousedown", still, true);
    scroller.addEventListener("dragstart", still, true);
    return () => {
      scroller.removeEventListener("pointerdown", down, true);
      scroller.removeEventListener("pointermove", move, true);
      scroller.removeEventListener("pointerup", up, true);
      scroller.removeEventListener("pointercancel", cancel, true);
      scroller.removeEventListener("mousedown", still, true);
      scroller.removeEventListener("dragstart", still, true);
    };
  }, [scroller]);

  if (!scroller || !frame) return null;
  const shown = (box: CaptureBox): CaptureBox => ({ ...box, left: box.left - scroll.left, top: box.top - scroll.top });
  const drawn = (box: DocumentBox & { id: string }) => gesture?.kind === "adjust" && gesture.id === box.id ? gesture.box : box;
  const bounds = { width: scroller.scrollWidth, height: scroller.scrollHeight };
  const press = (box: DocumentBox & { id: string }) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || busy) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    if (box.id !== current) onPick(box.id);
    const edge = ((event.target as HTMLElement).dataset.handle ?? "move") as CaptureHandleEdge;
    setGesture({ kind: "adjust", id: box.id, edge, startX: event.clientX, startY: event.clientY, start: box, box });
  };
  const drag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (gesture?.kind !== "adjust") return;
    setGesture({ ...gesture, box: resizeCaptureBox(gesture.start, gesture.edge, event.clientX - gesture.startX, event.clientY - gesture.startY, bounds.width, bounds.height) });
  };
  const release = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const done = gesture;
    setGesture(null);
    if (done?.kind !== "adjust" || (done.box.left === done.start.left && done.box.top === done.start.top && done.box.width === done.start.width && done.box.height === done.start.height)) return;
    // What the box covers is read again where it now is.
    const found = documentBoxAt(controller, scroller, windowRect(scroller, done.box));
    if (found) onAdjust(done.id, found);
  };
  const currentBox = boxes.find(box => box.id === current) ?? null;
  const atHand = currentBox && (!gesture || gesture.kind === "draw") ? shown(drawn(currentBox)) : null;
  // The bar shows only while the box at hand is in sight.
  const barPos = atHand && atHand.top + atHand.height > 0 && atHand.top < frame.height
    ? captureBarPosition(atHand, frame.width, frame.height, barSize.width, barSize.height) : null;
  return createPortal(
    <div className={`source-capture-overlay document-frame-layer${hidden ? " is-capturing" : ""}`} role="region" aria-label="文档框选"
      style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
      // Over a box the document still scrolls; the wheel is not the original's, whose framing this is rendered in.
      onWheel={event => { event.stopPropagation(); if (event.ctrlKey || event.metaKey) return; scroller.scrollTop += event.deltaY; scroller.scrollLeft += event.deltaX; }}>
      {caret ? (
        <span
          className="document-frame-caret"
          aria-hidden="true"
          style={{ left: caret.left - scroll.left, top: caret.top - scroll.top, height: caret.height }}
        />
      ) : null}
      {boxes.map(item => {
        const box = shown(drawn(item)), active = item.id === current;
        return <div key={item.id} data-frame={item.id} className={`source-frame-box${active ? " is-current" : ""}`}
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }} title={active ? undefined : notes[item.id]?.trim() || undefined}
          onPointerDown={press(item)} onPointerMove={drag} onPointerUp={release} onPointerCancel={() => setGesture(null)}>
          <FrameTag number={numbers.get(item.id)} note={active ? undefined : notes[item.id]} />
          {active && !gesture ? HANDLES.map(edge => <span key={edge} className={`source-capture-handle ${edge}`} data-handle={edge} />) : null}
        </div>;
      })}
      {gesture?.kind === "draw" && gesture.box ? <div className="source-frame-box is-drawing" style={{ ...shown(gesture.box) }} /> : null}
      {currentBox && barPos && tools ? <div ref={barRef} className="source-capture-bar" style={{ left: barPos.left, top: barPos.top }} onPointerDown={event => event.stopPropagation()}>{tools}</div> : null}
    </div>,
    document.body
  );
}

/** The caret at the end of a box's note, to type on from what is written there already. */
export function noteCaret(input: HTMLInputElement) {
  input.focus({ preventScroll: true });
  input.setSelectionRange(input.value.length, input.value.length);
  input.scrollLeft = input.scrollWidth;
}

/** Puts the caret in the note of a box already shown, once the frame after next has laid it out. */
export function caretInNoteOf(id: string) {
  window.requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>(`.pdf-frame-note[data-box="${CSS.escape(id)}"]`);
    if (input) noteCaret(input);
  });
}

/** A box's place beside its top left corner, where there is more than one, and the note on it under the box. */
export function FrameTag({ number, note }: { number?: number; note?: string }) {
  const written = note?.trim();
  return <>
    {number ? <span className="pdf-frame-number" aria-label={`第 ${number} 处`}>{number}</span> : null}
    {written ? <span className="pdf-frame-label">{written}</span> : null}
  </>;
}
