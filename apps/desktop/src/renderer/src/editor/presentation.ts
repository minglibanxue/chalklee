import { isTouchBrowser, swipeLeavesFullscreen } from "../app/touchScreen";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { chalkLeeElementScale, paperDisplayStyle } from "./viewport";

/** Controls and helpers that belong to editing, never to the pages shown to a class. */
const EDITING_CONTROLS = [
  ".chalklee-question-object-head > :not([data-number-mode])", ".chalklee-box-head", ".chalklee-knowledge-layer", ".chalklee-question-room", ".chalklee-question-settings", ".chalklee-image-tools", ".chalklee-image-resize-controls",
  ".chalklee-table-tools", ".chalklee-math-tools", ".chalklee-option-empty-hint", ".ProseMirror-gapcursor", ".chalklee-page-number-label"
].join(", ");

const PRESENTATION_KEYS = new Set(["Escape", "ArrowDown", "PageDown", " ", "Enter", "ArrowUp", "PageUp", "Backspace", "ArrowRight", "ArrowLeft", "Home", "End", "Tab"]);

/** Where 放映 is: the page shown, and how far down that page the screen has scrolled, in screen pixels. */
export interface ChalkLeePresentationView { page: number; top: number }

/**
 * Where to go after a key, or null to leave. Space, Enter, ↓ and Page Down move one screen down the page and on to
 * the top of the next page at its bottom; ↑, Page Up and Backspace go back the same way. ← and → turn whole pages.
 */
export function chalkLeePresentationMove(key: string, view: ChalkLeePresentationView, pageCount: number, overflow: number, screenStep: number): ChalkLeePresentationView | null {
  if (key === "Escape") return null;
  const clampPage = (page: number) => Math.max(1, Math.min(pageCount, page));
  if (["ArrowDown", "PageDown", " ", "Enter"].includes(key)) {
    if (view.top < overflow) return { page: view.page, top: Math.min(overflow, view.top + screenStep) };
    return view.page < pageCount ? { page: view.page + 1, top: 0 } : view;
  }
  if (["ArrowUp", "PageUp", "Backspace"].includes(key)) {
    if (view.top > 0) return { page: view.page, top: Math.max(0, view.top - screenStep) };
    return view.page > 1 ? { page: view.page - 1, top: overflow } : view;
  }
  if (key === "ArrowRight") return { page: clampPage(view.page + 1), top: 0 };
  if (key === "ArrowLeft") return { page: clampPage(view.page - 1), top: 0 };
  if (key === "Home") return { page: 1, top: 0 };
  if (key === "End") return { page: pageCount, top: 0 };
  return view;
}

/** What one wheel or trackpad event does in 放映: scroll the page to `top`, turn a page, or nothing. */
export type ChalkLeePresentationWheelStep = { top: number } | { turn: 1 | -1 } | null;

/**
 * The wheel and trackpad scroll within the page. At its top or bottom, pushing on by `threshold` more turns the
 * page. Reaching an edge or turning a page holds the wheel until the current movement ends (a pause) or a new
 * swipe begins (deltas growing again), so a trackpad's coasting neither turns a page by itself nor runs on.
 */
export function chalkLeePresentationWheel(threshold: number) {
  // While held, a swipe still speeding up is the same one; deltas growing again after easing off are a new one.
  let lastTime = -Infinity, lastSize = 0, growing = 0, easing = false, held = false, push = 0;
  const hold = () => { held = true; easing = false; growing = 0; push = 0; };
  return (delta: number, time: number, top: number, overflow: number): ChalkLeePresentationWheelStep => {
    const size = Math.abs(delta);
    if (time - lastTime > 200) { held = false; push = 0; }
    else if (held) {
      if (size < lastSize) { easing = true; growing = 0; }
      else if (size > lastSize && easing) growing += 1;
      if (growing >= 2) { held = false; push = 0; }
    }
    lastTime = time;
    lastSize = size;
    if (held || !delta) return null;
    const edge = delta > 0 ? overflow : 0;
    if (top !== edge) {
      const next = Math.max(0, Math.min(overflow, top + delta));
      if (next === edge) hold();
      return { top: next };
    }
    if (Math.sign(push) !== Math.sign(delta)) push = 0;
    push += delta;
    if (Math.abs(push) < threshold) return null;
    hold();
    return { turn: delta > 0 ? 1 : -1 };
  };
}

/** How far a finger goes before it turns the page rather than taps or settles. */
const SWIPE_PX = 64;

/**
 * Where a finger's swipe goes in 放映, or null to stay. Sideways it turns whole pages, as ← and → do. Up or down it has
 * scrolled the page already; one that began with the page at its bottom or top pushes on to the next or the last.
 */
export function chalkLeePresentationSwipe(swipe: { x: number; y: number }, from: ChalkLeePresentationView, pageCount: number, overflow: number): ChalkLeePresentationView | null {
  const x = Math.abs(swipe.x), y = Math.abs(swipe.y);
  const turn = (by: 1 | -1, top: number) => from.page + by < 1 || from.page + by > pageCount ? null : { page: from.page + by, top };
  if (x >= SWIPE_PX && x > y * 1.5) return swipe.x < 0 ? turn(1, 0) : turn(-1, 0);
  if (y < SWIPE_PX || y < x) return null;
  if (swipe.y < 0) return from.top >= overflow - 1 ? turn(1, 0) : null;
  return from.top <= 1 ? turn(-1, overflow) : null;
}

/** The pages of a copy besides the one shown: turning to one of them copies nothing. */
const COPY_BEFORE = 1, COPY_AFTER = 2;

interface PaperCopy {
  element: HTMLElement;
  /** The pages it can show; all of them when it is a copy of the whole paper. */
  first: number;
  last: number;
  /** Puts its text where the paper has it, once it is on screen. */
  align?(): void;
}

/**
 * A copy of the paper to show `page` and the pages around it. The blocks of a long paper far from them keep their
 * places among the others, for the numbers and spacing that count on them, with nothing inside: copying and laying out
 * every page takes a tablet long enough to notice.
 */
function copyPaper(paper: HTMLElement, pageHeight: number, page: number): PaperCopy {
  const content = paper.querySelector<HTMLElement>(".chalklee-editor-content");
  const whole = (): PaperCopy => ({ element: paper.cloneNode(true) as HTMLElement, first: 1, last: Infinity });
  // Columns flow from one into the next, so what is far off still decides where the rest goes.
  if (!content || (paper.dataset.columnCount ?? "1") !== "1") return whole();
  const first = Math.max(1, page - COPY_BEFORE), last = page + COPY_AFTER;
  const pitch = pageHeight + DOCUMENT_PAGE_GAP_PX, scale = chalkLeeElementScale(paper), origin = paper.getBoundingClientRect().top;
  const place = (element: Element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return { top: (top - origin) / scale, bottom: (bottom - origin) / scale };
  };
  let lead: { element: HTMLElement; top: number } | undefined;
  let flow: HTMLElement | undefined;
  const copyOf = (node: Node): Node => {
    if (node === content) {
      flow = content.cloneNode(false) as HTMLElement;
      for (const block of Array.from(content.childNodes)) {
        const at = block instanceof HTMLElement ? place(block) : null;
        if (!at || at.bottom > (first - 1) * pitch && at.top < last * pitch) {
          const near = block.cloneNode(true);
          if (at && at.bottom > at.top) lead ??= { element: near as HTMLElement, top: at.top };
          flow.append(near);
        } else {
          const far = block.cloneNode(false) as HTMLElement;
          far.style.setProperty("position", "absolute", "important");
          far.style.setProperty("visibility", "hidden", "important");
          flow.append(far);
        }
      }
      return flow;
    }
    if (!node.contains(content)) return node.cloneNode(true);
    const holder = node.cloneNode(false);
    for (const child of Array.from(node.childNodes)) holder.appendChild(copyOf(child));
    return holder;
  };
  const element = copyOf(paper) as HTMLElement;
  if (!lead) return whole();
  const start = lead;
  return {
    element, first, last,
    align: () => {
      const shown = element.getBoundingClientRect(), drawn = shown.width / (element.offsetWidth || 1) || 1;
      const off = start.top - (start.element.getBoundingClientRect().top - shown.top) / drawn;
      if (Math.abs(off) < .01) return;
      flow!.style.position = "relative";
      flow!.style.top = `${off}px`;
    }
  };
}

/**
 * How large one page is drawn and where page N starts in the paper. Portrait paper fills the screen's width and
 * scrolls within the page (overflow is how far); other paper shows one whole page per screen.
 */
export function chalkLeePresentationGeometry(screen: { width: number; height: number }, page: { width: number; height: number }) {
  const portrait = page.height > page.width;
  const scale = portrait ? screen.width / page.width : Math.min(screen.width / page.width, screen.height / page.height);
  const height = portrait ? Math.min(screen.height, page.height * scale) : page.height * scale;
  return {
    scale, width: page.width * scale, height, overflow: Math.max(0, page.height * scale - height),
    offset: (index: number) => (index - 1) * (page.height + DOCUMENT_PAGE_GAP_PX) * scale
  };
}

/**
 * 放映: the pages as the paper shows them, full screen; portrait paper fills the width and scrolls, other paper shows
 * one page per screen. The copy cannot be edited, but its text can be selected and copied; drawings keep playing.
 * Keys (chalkLeePresentationMove), the wheel or trackpad (chalkLeePresentationWheel) and a finger, which scrolls the
 * page itself and swipes to the next (chalkLeePresentationSwipe), move through the pages; Esc or leaving full screen
 * ends it.
 */
export function presentChalkLeePaper(
  paper: HTMLElement,
  page: { width: number; height: number },
  pageCount: number,
  startPage = 1,
  onEnd?: () => void,
  onOpenWhiteboard?: (questionId: string | null, resumePresentation: () => void) => void,
  presentPage?: (page?: number, ready?: () => void) => void
) {
  const overlay = document.createElement("div");
  overlay.className = "chalklee-presentation";
  overlay.tabIndex = -1;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-label", "放映");
  const stage = document.createElement("div");
  stage.className = "chalklee-presentation-stage";
  // As tall as the page shown, so the stage scrolls through it and no further.
  const sheet = document.createElement("div");
  sheet.className = "chalklee-presentation-page";
  stage.append(sheet);
  const snapshot = (shown: number): PaperCopy => {
    const copied = presentPage ? { element: paper.cloneNode(true) as HTMLElement, first: shown, last: shown } : copyPaper(paper, page.height, shown);
    const copy = copied.element;
    copy.classList.add("chalklee-presentation-paper");
    // The paper's own style sheets are in the page already. Once more with each copy, they would have the browser work
    // out the whole app's styles again whenever a copy comes or goes.
    copy.querySelectorAll("style, [data-paper-measurement]").forEach(host => host.remove());
    copy.querySelectorAll(EDITING_CONTROLS).forEach(control => control.remove());
    copy.querySelectorAll("[contenteditable]").forEach(element => element.removeAttribute("contenteditable"));
    return copied;
  };
  const counter = document.createElement("output");
  counter.className = "chalklee-presentation-counter";

  let pausedForWhiteboard = false;
  const exitBtn = document.createElement("button");
  exitBtn.type = "button";
  exitBtn.className = "chalklee-presentation-action-btn chalklee-presentation-exit-btn";
  exitBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg><span>退出放映</span>`;
  exitBtn.title = "退出放映（Esc）";
  exitBtn.setAttribute("aria-label", "退出放映");

  const rightBar = document.createElement("div");
  rightBar.className = "chalklee-presentation-right";
  // With no keys or wheel to turn pages, a touch screen has buttons for it beside the page number.
  const turnButton = (label: string, key: string, path: string) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chalklee-presentation-action-btn chalklee-presentation-turn-btn";
    button.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", event => { event.stopPropagation(); move(key); });
    return button;
  };
  if (isTouchBrowser()) {
    overlay.classList.add("is-touch");
    rightBar.append(turnButton("上一页", "ArrowLeft", "m15 18-6-6 6-6"), counter, turnButton("下一页", "ArrowRight", "m9 18 6-6-6-6"));
  } else rightBar.append(counter);

  let whiteboardBtn: HTMLButtonElement | null = null;
  if (onOpenWhiteboard) {
    whiteboardBtn = document.createElement("button");
    whiteboardBtn.type = "button";
    whiteboardBtn.className = "chalklee-presentation-action-btn chalklee-presentation-whiteboard-btn";
    whiteboardBtn.textContent = "讲解白板";
    whiteboardBtn.title = "讲解白板";
    whiteboardBtn.setAttribute("aria-label", "讲解白板");
    rightBar.append(whiteboardBtn);
  }
  overlay.append(stage, exitBtn, rightBar);
  document.body.append(overlay);

  const visibleQuestionId = (): string | null => {
    const stageRect = stage.getBoundingClientRect();
    const candidates = Array.from(sheet.querySelectorAll<HTMLElement>("[data-chalklee-question], [data-chalklee-question-group]"))
      .filter(el => !el.parentElement?.closest("[data-chalklee-question], [data-chalklee-question-group]"));
    if (!candidates.length) return null;
    let best: { id: string; score: number } | null = null;
    for (const el of candidates) {
      const id = el.dataset.nodeId;
      if (!id) continue;
      const r = el.getBoundingClientRect();
      const visibleTop = Math.max(r.top, stageRect.top);
      const visibleBottom = Math.min(r.bottom, stageRect.bottom);
      if (visibleBottom <= visibleTop) continue;
      const score = Math.abs(r.top - stageRect.top);
      if (!best || score < best.score) best = { id, score };
    }
    return best?.id ?? candidates[0]?.dataset.nodeId ?? null;
  };

  let view: ChalkLeePresentationView = { page: Math.max(1, Math.min(pageCount, startPage)), top: 0 };
  let geometry = chalkLeePresentationGeometry({ width: 1, height: 1 }, page);
  let copied: PaperCopy | undefined, requestedPage = view.page;
  const copy = (shown: number) => {
    copied = snapshot(shown);
    sheet.replaceChildren(copied.element);
  };
  const show = () => {
    const fresh = !copied || view.page < copied.first || view.page > copied.last;
    if (fresh && presentPage && copied) {
      if (requestedPage !== view.page) {
        requestedPage = view.page;
        presentPage(requestedPage, () => { copy(requestedPage); show(); });
      }
      // Keep the previous slide on screen until the new page has been laid out.
      if (view.page < copied.first || view.page > copied.last) return;
    } else if (fresh) copy(view.page);
    geometry = chalkLeePresentationGeometry({ width: overlay.clientWidth, height: overlay.clientHeight }, page);
    view = { page: view.page, top: Math.max(0, Math.min(geometry.overflow, view.top)) };
    stage.style.width = sheet.style.width = `${geometry.width}px`;
    stage.style.height = `${geometry.height}px`;
    sheet.style.height = `${geometry.height + geometry.overflow}px`;
    stage.style.touchAction = geometry.overflow ? "pan-y" : "none";
    Object.assign(copied!.element.style, paperDisplayStyle(geometry.scale, window.devicePixelRatio || 1, geometry.offset(view.page)));
    if (fresh) copied!.align?.();
    stage.scrollTop = view.top;
    counter.textContent = `${view.page} / ${pageCount}`;
  };
  // A finger, or a selection dragged past the edge, scrolls the page itself.
  stage.addEventListener("scroll", () => {
    if (pausedForWhiteboard || Math.abs(stage.scrollTop - view.top) <= 1) return;
    view = { page: view.page, top: Math.max(0, stage.scrollTop >= geometry.overflow - 1 ? geometry.overflow : stage.scrollTop) };
  }, { passive: true });
  const move = (key: string) => {
    const next = chalkLeePresentationMove(key, view, pageCount, geometry.overflow, geometry.height * .9);
    if (next === null) { end(); return; }
    if (next.page !== view.page || next.top !== view.top) { view = next; show(); }
  };
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    window.removeEventListener("resize", show);
    document.removeEventListener("fullscreenchange", leftFullscreen);
    if (document.fullscreenElement === overlay) void document.exitFullscreen().catch(() => undefined);
    overlay.remove();
    presentPage?.();
    onEnd?.();
  };
  const leftFullscreen = () => { if (!document.fullscreenElement && !pausedForWhiteboard) end(); };
  exitBtn.addEventListener("click", event => {
    event.stopPropagation();
    end();
  });
  whiteboardBtn?.addEventListener("click", event => {
    event.stopPropagation();
    if (!onOpenWhiteboard || pausedForWhiteboard) return;
    pausedForWhiteboard = true;
    const targetQuestionId = visibleQuestionId();
    const wasFs = document.fullscreenElement === overlay;
    overlay.style.display = "none";
    if (wasFs) void document.exitFullscreen().catch(() => undefined);
    onOpenWhiteboard(targetQuestionId, () => {
      if (ended) return;
      overlay.style.display = "";
      pausedForWhiteboard = false;
      show();
      overlay.focus();
      if (wasFs) void overlay.requestFullscreen?.().then(() => show()).catch(() => undefined);
    });
  });
  overlay.addEventListener("keydown", event => {
    if (pausedForWhiteboard) return;
    event.stopPropagation();
    // Copying a selection and other shortcuts keep working; the page keys and Tab (nothing to reach) do not.
    if (event.metaKey || event.ctrlKey || event.altKey || !PRESENTATION_KEYS.has(event.key)) return;
    event.preventDefault();
    move(event.key);
  });
  // Links and buttons left in the paper do nothing here; selecting text still works.
  overlay.addEventListener("mousedown", event => {
    const el = event.target as Element;
    if (el.closest?.(".chalklee-presentation-action-btn")) return;
    if (el.closest?.("a, button, input, select, textarea, label")) event.preventDefault();
  }, true);
  overlay.addEventListener("click", event => {
    const el = event.target as Element;
    if (el.closest?.(".chalklee-presentation-action-btn")) return;
    if (el.closest?.("a, button, input, select, textarea, label")) event.preventDefault();
  }, true);
  const wheel = chalkLeePresentationWheel(120);
  overlay.addEventListener("wheel", event => {
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? geometry.height : 1);
    const step = wheel(delta, event.timeStamp, view.top, geometry.overflow);
    if (!step) return;
    if ("turn" in step) {
      const page = Math.max(1, Math.min(pageCount, view.page + step.turn));
      if (page !== view.page) { view = { page, top: step.turn > 0 ? 0 : geometry.overflow }; show(); }
    } else { view = { page: view.page, top: step.top }; show(); }
  }, { passive: false });
  let swipe: { x: number; y: number; view: ChalkLeePresentationView } | null = null;
  stage.addEventListener("touchstart", event => {
    const touch = event.touches.length === 1 ? event.touches[0] : null;
    swipe = touch ? { x: touch.clientX, y: touch.clientY, view } : null;
  }, { passive: true });
  stage.addEventListener("touchcancel", () => { swipe = null; }, { passive: true });
  stage.addEventListener("touchend", event => {
    const from = swipe, touch = event.changedTouches[0];
    swipe = null;
    // A finger held down selects words; dragging the selection turns nothing.
    if (!from || !touch || event.touches.length || document.getSelection()?.isCollapsed === false) return;
    const next = chalkLeePresentationSwipe({ x: touch.clientX - from.x, y: touch.clientY - from.y }, from.view, pageCount, geometry.overflow);
    if (!next) return;
    view = next;
    // The old page's coasting would carry the new one with it.
    stage.style.overflow = "hidden";
    show();
    requestAnimationFrame(() => { stage.style.overflow = ""; });
  }, { passive: true });
  window.addEventListener("resize", show);
  show();
  overlay.focus();
  // Where a swipe down would leave full screen, the pages fill the browser's own page and can be scrolled.
  if (!swipeLeavesFullscreen()) void overlay.requestFullscreen?.().then(() => {
    document.addEventListener("fullscreenchange", leftFullscreen);
    show();
  }).catch(() => undefined);
  return end;
}
