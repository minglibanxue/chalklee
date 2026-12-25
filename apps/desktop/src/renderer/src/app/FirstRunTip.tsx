import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TIP_COUNT, type TipSide, type TipStep, type TipVariant } from "./firstRunTips";

const GAP = 10;
/** Said where the tip was, once skipped, so the teacher knows where to find the tips again. */
const FAREWELL = "引导已关闭，可以在 设置 → 关于 中继续。";
const FAREWELL_MS = 3000;
const MARGIN = 8;
const RING = 4;

interface Box { top: number; left: number; width: number; height: number }
interface Shown {
  variant: TipVariant;
  body: string;
  anchor: Element;
  ring: Box;
  /** Absent until the tip has been measured with this text. */
  at?: { top: number; left: number; side: TipSide; arrow: number };
}

/** The part of a box inside the window. */
function visiblePart(rect: DOMRect): Box | null {
  const top = Math.max(rect.top, 0), left = Math.max(rect.left, 0);
  const bottom = Math.min(rect.bottom, window.innerHeight), right = Math.min(rect.right, window.innerWidth);
  return bottom - top > 4 && right - left > 4 ? { top, left, width: right - left, height: bottom - top } : null;
}

const intersects = (a: Box, b: DOMRect) => a.left < b.right && b.left < a.left + a.width && a.top < b.bottom && b.top < a.top + a.height;

/** A control on screen and not under a dialog, menu or overlay: what is at its middle belongs to it. */
function uncovered(element: Element, box: Box, tip: HTMLElement | null) {
  if (!document.elementFromPoint) return true;
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return Boolean(hit && (element.contains(hit) || tip?.contains(hit)));
}

/** The first variant whose control is on screen; the control pointed at last stays while it still is. */
function findAnchor(step: TipStep, previous: Element | undefined, tip: HTMLElement | null) {
  for (const variant of step.variants) {
    const candidates = Array.from(document.querySelectorAll(variant.selector));
    if (previous && candidates.includes(previous)) candidates.unshift(previous);
    let tried = 0;
    for (const element of candidates) {
      const box = visiblePart(element.getBoundingClientRect());
      if (!box) continue;
      if (uncovered(element, box, tip)) return { variant, element, box };
      if (++tried >= 5) break;
    }
  }
  return null;
}

/** Beside the control on its side, or the next side with room; along that edge, as close to its middle as fits. */
function place(box: Box, width: number, height: number, preferred: TipSide) {
  const vw = window.innerWidth, vh = window.innerHeight;
  const room: Record<TipSide, number> = {
    top: box.top - GAP - MARGIN - height,
    bottom: vh - (box.top + box.height) - GAP - MARGIN - height,
    left: box.left - GAP - MARGIN - width,
    right: vw - (box.left + box.width) - GAP - MARGIN - width
  };
  const opposite: Record<TipSide, TipSide> = { top: "bottom", bottom: "top", left: "right", right: "left" };
  const order: TipSide[] = [preferred, opposite[preferred], ...(["bottom", "top", "right", "left"] as TipSide[]).filter(side => side !== preferred && side !== opposite[preferred])];
  const side = order.find(item => room[item] >= 0) ?? order.reduce((best, item) => room[item] > room[best] ? item : best);
  const clamp = (value: number, max: number) => Math.min(Math.max(value, MARGIN), Math.max(MARGIN, max - MARGIN));
  if (side === "top" || side === "bottom") {
    const left = clamp(box.left + box.width / 2 - width / 2, vw - width);
    const top = clamp(side === "bottom" ? box.top + box.height + GAP : box.top - GAP - height, vh - height);
    return { top, left, side, arrow: Math.min(Math.max(box.left + box.width / 2 - left, 16), width - 16) };
  }
  // A tall control (the folder list, a long question) is pointed at near its top, where the eye starts.
  const anchorY = box.top + Math.min(box.height / 2, 28);
  const top = clamp(anchorY - 28, vh - height);
  const left = clamp(side === "right" ? box.left + box.width + GAP : box.left - GAP - width, vw - width);
  return { top, left, side, arrow: Math.min(Math.max(anchorY - top, 16), height - 16) };
}

const sameBox = (a: Box, b: Box) => Math.abs(a.top - b.top) < .5 && Math.abs(a.left - b.left) < .5 && Math.abs(a.width - b.width) < .5 && Math.abs(a.height - b.height) < .5;

/**
 * One tip floating beside the control it is about, with a ring around that control. It follows the control as the
 * window scrolls or resizes, and steps aside while a dialog or menu covers it or the control is not on screen.
 */
export function FirstRunTip({ step, onSeen, onSkip }: { step: TipStep | null; onSeen(id: string): void; onSkip(): void }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const tipRef = useRef<HTMLElement>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const onSeenRef = useRef(onSeen);
  onSeenRef.current = onSeen;
  const [farewell, setFarewell] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => {
    if (!farewell) return;
    const timer = window.setTimeout(() => setFarewell(null), FAREWELL_MS);
    return () => window.clearTimeout(timer);
  }, [farewell]);
  // Tips started again replace the note at once.
  useEffect(() => { if (step) setFarewell(null); }, [step]);

  useEffect(() => {
    if (!step) { setShown(null); return; }
    let frame = 0;
    let done = false;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      if (done) return;
      const tip = tipRef.current;
      const current = shownRef.current;
      const found = findAnchor(step, current?.anchor, tip);
      if (!found) { if (current) setShown(null); return; }
      // Already done (the key is in, the test passed): on to the next tip, which comes with the new step.
      if (found.variant.doneWhen?.(found.element)) { done = true; onSeenRef.current(found.variant.id); return; }
      const body = typeof found.variant.body === "function" ? found.variant.body(found.element) : found.variant.body;
      const ring = { top: found.box.top - RING, left: found.box.left - RING, width: found.box.width + RING * 2, height: found.box.height + RING * 2 };
      // New words are drawn hidden first, to be measured on the next frame.
      const measured = current && tip && current.variant.id === found.variant.id && current.body === body && current.anchor === found.element;
      const at = measured ? place(found.box, tip.offsetWidth, tip.offsetHeight, found.variant.side) : undefined;
      // Something opened over where the tip would sit (a menu, a dialog): the tip waits for it to close.
      if (at && tip) {
        const area = { top: at.top, left: at.left, width: tip.offsetWidth, height: tip.offsetHeight };
        const covering = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .app-select-menu, .rule-conversion-panel'))
          .some(element => !element.contains(found.element) && !tip.contains(element) && element.checkVisibility?.() !== false && intersects(area, element.getBoundingClientRect()));
        if (covering) { if (current?.at) setShown({ ...current, at: undefined }); return; }
      }
      if (current && current.variant === found.variant && current.body === body && current.anchor === found.element && sameBox(current.ring, ring)
        && (current.at && at ? current.at.top === at.top && current.at.left === at.left && current.at.arrow === at.arrow : !current.at && !at)) return;
      setShown({ variant: found.variant, body, anchor: found.element, ring, at });
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [step]);

  // A link that leads off to a website counts as done once clicked.
  const variant = shown?.variant;
  const anchor = shown?.anchor;
  useLayoutEffect(() => {
    if (!variant?.seenOnClick || !anchor) return;
    const seen = () => onSeen(variant.id);
    anchor.addEventListener("click", seen);
    return () => anchor.removeEventListener("click", seen);
  }, [variant, anchor, onSeen]);

  if (!step && farewell) return createPortal(<aside className="first-run-tip is-farewell" role="status" style={{ top: farewell.top, left: farewell.left }}>
    <p>{window.chalkLee?.browser ? "引导已关闭。" : FAREWELL}</p>
  </aside>, document.body);
  if (!step || !shown) return null;
  const { at } = shown;
  const skip = () => {
    if (at) setFarewell({ top: at.top, left: at.left });
    onSkip();
  };
  return createPortal(<>
    {at ? <div key={`ring-${shown.variant.id}`} className="first-run-tip-ring" aria-hidden="true"
      style={{ top: shown.ring.top, left: shown.ring.left, width: shown.ring.width, height: shown.ring.height }} /> : null}
    <aside ref={tipRef} key={shown.variant.id} className={`first-run-tip${at ? ` is-${at.side}` : " is-measuring"}`} aria-label="新手引导" aria-live="polite"
      style={at ? { top: at.top, left: at.left, ["--first-run-tip-arrow" as string]: `${at.arrow}px` } : undefined}>
      <header>
        <strong>{shown.variant.title}</strong>
        <span className="first-run-tip-count">{step.number}/{TIP_COUNT}</span>
      </header>
      <p>{shown.body}</p>
      <footer>
        <button type="button" className="first-run-tip-skip" onClick={skip}>跳过引导</button>
        {shown.variant.next ? <button type="button" className="first-run-tip-next" onClick={() => onSeen(shown.variant.id)}>{shown.variant.next}</button> : null}
      </footer>
    </aside>
  </>, document.body);
}
