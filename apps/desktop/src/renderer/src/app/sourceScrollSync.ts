import { inSourceSight, sourceScrollMap, sourceScrollPairs, type SourceBox } from "../editor/sourceLinks";

type Side = "doc" | "source";

/** A block of the document printed on the original: its top down the scrolling paper, and its place on the original. */
export interface SourceScrollBlock { y: number; page: number; box?: SourceBox; answer: boolean }

export interface SourceScrollSync {
  /**
   * Before the original is turned to the block the caret moved into: when that block is in sight with the two panes
   * level, levels them, so the next scroll does not jump. False when it would not be in sight.
   */
  level(place: { page: number; box?: SourceBox }): boolean;
  dispose(): void;
}

/** Scrolling by the teacher goes on this long after the last wheel turn, as a trackpad's glide sends turns throughout. */
const INPUT_MS = 400;
/** Blocks are measured again when a scroll starts this long after the last, as editing moves them without resizing. */
const STALE_MS = 1500;
const SCROLL_KEYS = new Set(["PageUp", "PageDown", "ArrowUp", "ArrowDown", "Home", "End", " "]);

/**
 * Scrolls a PDF original beside its document along with it, and the document along with the original, keeping level the
 * blocks the conversion knows the place of. Only the teacher's own scrolling (wheel, trackpad, scrollbar, keys) is
 * followed: a pane turned to a place, zoomed or scrolled by the other is not, so neither undoes the other's going to a
 * place. The height kept level runs from each pane's top to its bottom as it scrolls, so both reach their ends together.
 */
export function attachSourceScrollSync(options: {
  doc: HTMLElement;
  source: HTMLElement;
  blocks(): SourceScrollBlock[];
  span(place: { page: number; box?: SourceBox }): { top: number; bottom: number } | undefined;
}): SourceScrollSync {
  const panes: Record<Side, HTMLElement> = { doc: options.doc, source: options.source };
  const lastInput: Record<Side, number> = { doc: -Infinity, source: -Infinity };
  const held: Record<Side, boolean> = { doc: false, source: false };
  /** Where this pane was scrolled to by the other, so its scroll event is not taken for the teacher's. */
  const placed: Record<Side, number> = { doc: NaN, source: NaN };
  let map: ReturnType<typeof sourceScrollMap> | undefined, mapKey = "", measuredAt = -Infinity, lastScrollAt = -Infinity;
  let frame = 0, pending: Side | null = null;

  const currentMap = (stale: boolean) => {
    const { doc, source } = panes;
    const key = [doc.scrollHeight, doc.clientWidth, doc.clientHeight, source.scrollHeight, source.clientWidth, source.clientHeight].join(",");
    if (map !== undefined && key === mapKey && !(stale && performance.now() - measuredAt > STALE_MS)) return map;
    mapKey = key;
    measuredAt = performance.now();
    const points = options.blocks().flatMap(block => {
      const span = options.span(block);
      return span ? [{ doc: block.y, source: span.top, page: block.page, boxed: !!block.box, answer: block.answer }] : [];
    });
    map = sourceScrollMap(sourceScrollPairs(points), doc.scrollHeight, source.scrollHeight);
    return map;
  };

  /** Where `to` scrolls for `from` as it is: what is level with the same share of each pane's height. */
  const levelOf = (from: Side, along: (y: number) => number) => {
    const a = panes[from], b = panes[from === "doc" ? "source" : "doc"];
    const range = a.scrollHeight - a.clientHeight, otherRange = b.scrollHeight - b.clientHeight;
    if (range <= 0 || otherRange <= 0) return undefined;
    const share = Math.min(1, Math.max(0, a.scrollTop / range));
    return Math.min(otherRange, Math.max(0, along(a.scrollTop + share * a.clientHeight) - share * b.clientHeight));
  };
  const place = (side: Side, top: number) => {
    const pane = panes[side];
    if (Math.abs(pane.scrollTop - top) < 1) return;
    pane.scrollTop = top;
    placed[side] = pane.scrollTop;
  };

  const follow = () => {
    frame = 0;
    const side = pending;
    pending = null;
    if (!side) return;
    const now = performance.now(), starting = now - lastScrollAt > INPUT_MS;
    lastScrollAt = now;
    const levels = currentMap(starting);
    if (!levels) return;
    const top = side === "doc" ? levelOf("doc", levels.toSource) : levelOf("source", levels.toDoc);
    if (top !== undefined) place(side === "doc" ? "source" : "doc", top);
  };

  const listeners: Array<() => void> = [];
  const listen = <K extends keyof HTMLElementEventMap>(target: HTMLElement | Window, type: K, handler: (event: HTMLElementEventMap[K]) => void, capture = false) => {
    target.addEventListener(type, handler as EventListener, { capture, passive: true });
    listeners.push(() => target.removeEventListener(type, handler as EventListener, { capture }));
  };
  for (const side of ["doc", "source"] as const) {
    const pane = panes[side], frameElement = pane.parentElement ?? pane;
    listen(pane, "scroll", () => {
      if (Math.abs(pane.scrollTop - placed[side]) < 1.5) return;
      placed[side] = NaN;
      if (!held[side] && performance.now() - lastInput[side] > INPUT_MS) return;
      pending = side;
      if (!frame) frame = requestAnimationFrame(follow);
    });
    // Pinching and ⌘ or Ctrl with the wheel zoom.
    listen(frameElement, "wheel", event => { if (!event.ctrlKey && !event.metaKey) lastInput[side] = performance.now(); });
    listen(frameElement, "keydown", event => { if (SCROLL_KEYS.has(event.key)) lastInput[side] = performance.now(); });
    // The overlay scrollbars sit beside the scrolling pane and keep their drag to themselves: caught on the way down.
    listen(frameElement, "pointerdown", event => {
      if ((event.target as Element | null)?.closest?.("[class*='overlay-scrollbar']")) held[side] = true;
    }, true);
  }
  const release = () => { held.doc = false; held.source = false; };
  listen(window, "pointerup", release, true);
  listen(window, "pointercancel", release, true);

  return {
    level(target) {
      const levels = target.box ? currentMap(true) : null;
      const span = levels ? options.span(target) : undefined;
      const top = levels && span ? levelOf("doc", levels.toSource) : undefined;
      if (top === undefined || !span) return false;
      if (!inSourceSight(span.top, span.bottom, top, top + panes.source.clientHeight)) return false;
      place("source", top);
      return true;
    },
    dispose() {
      if (frame) cancelAnimationFrame(frame);
      listeners.forEach(remove => remove());
    }
  };
}
