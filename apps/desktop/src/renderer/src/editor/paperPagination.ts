import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import type { ChalkLeeDocument } from "@chalklee/format";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { setChalkLeePageGaps } from "./extensions/pageGaps";
import { pageContentHeightPx, pageSizePx } from "./pageView";
import { alignChalkLeePageGaps, chalkLeeLayoutAssetsLoading, chalkLeePageContentClipPath, measureWithoutChalkLeePageGaps,
  syncChalkLeeMatchingPaginationLayout, type ChalkLeePaginationBreak } from "./pagination";
import { chalkLeeGapPlacement, fitChalkLeeWideFormulas, syncQuestionPaginationLayout } from "./paginationMeasure";
import { mountPaperPortals } from "./nodeViewPortals";
import { collectPaperFormulas, preparePaperFormulas } from "./paperFormulas";
import { hasDenseContent, measurePaperTiles, paginatePaperRows, PaperTiles, pageBufferBlocks } from "./paperTiles";
import { chalkLeeBlankPagesChanged, chalkLeeTrailingBlankLines, chooseChalkLeeBlankPages, withoutChalkLeeBlankPages } from "./trailingBlankPages";
import { paperViewport, type PaperViewport } from "./paperViewport";
import { yieldToEditorInput } from "./editing";
import { chalkLeeElementScale } from "./viewport";

/** `measured` also has the breaks between empty lines at the end, which `breaks` leaves out (see trailingBlankPages.ts). */
type Geometry = { doc: Node; offsets: number[]; through: number; breaks: ChalkLeePaginationBreak[]; measured: ChalkLeePaginationBreak[] };
type Publish = (count: number, complete: boolean) => void;
const sessions = new WeakMap<Editor, ReturnType<typeof scrollingPaper>>();
// Keep a single background tab's measurements for quick back-and-forth
// editing. Other tabs keep only their breakpoints and live editor history.
let warm: (() => void) | undefined;
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

export function paginateViewport(editor: Editor, layout: ChalkLeeDocument, publish: Publish) {
  const viewport = paperViewport(editor);
  if (!viewport) return false;
  let session = sessions.get(editor);
  if (!session) {
    session = scrollingPaper(editor, viewport);
    sessions.set(editor, session);
  }
  session.update(layout, publish);
  return true;
}

export function suspendPaperPagination(editor: Editor, suspended: boolean, canFold: () => boolean) {
  sessions.get(editor)?.suspend(suspended, canFold);
}

function findPage(breaks: ChalkLeePaginationBreak[], pos: number) {
  let lo = 0, hi = breaks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (breaks[mid].pos <= pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function scrollingPaper(editor: Editor, viewport: PaperViewport) {
  const content = editor.view.dom, paper = content.closest<HTMLElement>(".chalklee-paper")!;
  const scroll = paper.closest<HTMLElement>(".chalklee-editor-scroll")!;
  const surface = content.closest<HTMLElement>(".chalklee-editor-surface")!;
  const controller = new AbortController();
  const signal = controller.signal;
  const oldAnchor = scroll.style.overflowAnchor;
  scroll.style.overflowAnchor = "none";
  content.style.position = "relative";
  let geometry: Geometry | undefined, activeDoc: Node | undefined;
  let requested: { pos: number; top: number } | undefined, suspended = false, idle: number | undefined;
  let first = -1, last = -1, revision = 0, paint = 0;
  let dense = false, previousY = 0, contentTop = 0;
  let editingUntil = 0;
  const input = () => { editingUntil = performance.now() + 100; requested = undefined; };
  content.addEventListener("beforeinput", input, { capture: true, signal });
  content.addEventListener("compositionstart", input, { capture: true, signal });
  let key = "", tiles = new PaperTiles();
  let layout: ChalkLeeDocument, publish: Publish;
  const live = () => !signal.aborted && !editor.isDestroyed && paperViewport(editor) === viewport;
  const stride = () => pageSizePx(layout).height + DOCUMENT_PAGE_GAP_PX;
  function discardTiles() { tiles = new PaperTiles(); }
  function reset() {
    if (warm === discardTiles) warm = undefined;
    window.clearTimeout(idle);
    controller.abort();
    revision++;
    paint++;
    sessions.delete(editor);
    content.style.removeProperty("position");
    surface.style.removeProperty("top");
    surface.style.removeProperty("--chalklee-mounted-pages");
    scroll.style.overflowAnchor = oldAnchor;
    paper.removeAttribute("data-paginating");
    viewport.reveal = undefined;
    viewport.present = undefined;
    viewport.layout = undefined;
    geometry = undefined;
  }
  viewport.layout = () => {
    reset();
    if (!editor.isDestroyed) {
      setChalkLeePageGaps(editor, []);
      paper.dispatchEvent(new Event("chalklee:full-layout"));
    }
  };
  editor.once("destroy", reset);

  function fail(error: unknown) {
    if (!live()) return;
    console.error("Paper pagination failed", error);
    viewport.expand();
  }

  // A presentation needs a complete slide, including when only its top was visible in the
  // pane. Keep the original scroll position and return to it when the presentation closes.
  let slide: number | undefined, slideReady: (() => void) | undefined;
  viewport.present = (page, ready) => {
    slide = page === undefined ? undefined : page - 1;
    slideReady = ready;
    draw(true);
  };

  function draw(force = false, scrolling = false) {
    if (!live() || suspended || editor.view.composing || !geometry || geometry.doc !== editor.state.doc) return;
    const { doc, breaks, through } = geometry;
    const scale = chalkLeeElementScale(paper), pitch = stride();
    const rect = scroll.getBoundingClientRect(), y = paper.getBoundingClientRect().top;
    const page = (edge: number) => Math.max(0, Math.min(breaks.length, Math.floor((edge - y) / (scale * pitch))));
    const top = slide ?? page(rect.top), bottom = slide ?? Math.max(top, page(rect.bottom));
    const upward = y > previousY;
    previousY = y;
    const root = (index: number) => index < 0 ? 0 : index >= breaks.length ? through : doc.resolve(breaks[index].pos).index(0);
    const covered = !force && top >= first && bottom <= last;
    let from = viewport.from, to = viewport.to;
    if (covered) {
      if (!scrolling || !dense) return;
      // Split a large mount over two frames as the next page approaches. Stay inside the
      // neighbouring page, keeping the same gaps and the same anchor for the visible text.
      if (upward && first > 0 && from === root(first - 1) && (rect.top - y) / (scale * pitch) < first + .55)
        from -= pageBufferBlocks(doc, root(first - 2), from, -1);
      if (!upward && last < breaks.length && to === root(last) + 1 && (rect.bottom - y) / (scale * pitch) > last + .45)
        to += pageBufferBlocks(doc, to, root(last + 1), 1);
      if (from === viewport.from && to === viewport.to) return;
    } else {
      first = Math.max(0, top - 1);
      last = Math.min(breaks.length, bottom + 1);
      from = Math.max(0, root(first - 2) - 1);
      to = Math.min(through, root(last) + 2);
      dense = hasDenseContent(doc, from, to);
    }
    if (!covered && dense) {
      first = top;
      last = bottom;
      // Keep up to one already-mounted block on either side. One formula
      // group can span several pages. Crossing a page edge and coming back
      // should not rebuild that group or reposition its existing page gaps.
      const left = root(top - 1), right = root(bottom);
      if (!force && viewport.from <= right && viewport.to > left) {
        const min = Math.max(viewport.from, left - 1), max = Math.min(viewport.to - 1, right + 1);
        while (first > 0 && first > top - 3 && root(first - 2) >= min) first--;
        while (last < breaks.length && last < bottom + 3 && root(last + 1) <= max) last++;
      }
      from = Math.min(through - 1, root(first - 1));
      to = Math.min(through, root(last) + 1);
    }
    // Do not replace the source of a drag or a native text selection.
    if (content.querySelector(".chalklee-image-node:is(.is-resizing,.is-drag-source)")) {
      first = last = -1;
      return;
    }
    // Appending a partial page adds no break and cannot move the leading edge. Keep any
    // pending layout pass for the visible pages and let the new views finish in the background.
    if (covered && from === viewport.from) {
      viewport.show(from, to);
      return;
    }
    viewport.showPages(Math.max(0, first - 1), last + 1);
    const token = ++paint;
    const spansNextPage = dense && to > from + 1 && to < through && doc.child(to - 1).type.name === "questionGroup"
      && root(bottom + 1) === to - 1;
    const mount = () => viewport.show(from, to, spansNextPage);
    if (dense) {
      const tasks = collectPaperFormulas(editor, mount);
      if (scrolling) mountPaperPortals(editor);
      for (const drawFormula of tasks) drawFormula();
    } else mount();
    const current = () => live() && paint === token && editor.state.doc === doc;
    if (dense) {
      const a = upward ? root(first - 2) : to, b = upward ? from : Math.min(through, root(last + 1) + 1);
      void yieldToEditorInput().then(() => preparePaperFormulas(editor, doc, a, b, current));
    }
    const margins = layout.appearance.page.marginsPt;
    const marginTopPx = margins.top * 4 / 3, marginBottomPx = margins.bottom * 4 / 3;
    const marginLeftPx = margins.left * 4 / 3, marginRightPx = margins.right * 4 / 3;
    function place(scale: number) {
      if (!current() || editor.view.composing) return;
      const gaps = [];
      for (let i = findPage(breaks, viewport.start - 1); i < breaks.length && breaks[i].pos < viewport.end; i++) {
        const gap = breaks[i];
        gaps.push({ ...gap, page: i + 2, fillPx: Math.max(8 - marginBottomPx, gap.fillPx),
          ...(gap.kind === "table" ? {} : chalkLeeGapPlacement(editor, content, gap.pos, scale, marginLeftPx)),
          marginTopPx, marginBottomPx, marginLeftPx, marginRightPx, bandPx: DOCUMENT_PAGE_GAP_PX });
      }
      setChalkLeePageGaps(editor, gaps);
      if (!from) contentTop = 0;
      else if (gaps.length) {
        const anchor = content.querySelector<HTMLElement>(`.chalklee-page-gap[data-page="${gaps[0].page}"]`);
        if (!anchor) return;
        const gapTop = (anchor.getBoundingClientRect().top - paper.getBoundingClientRect().top) / scale;
        const edge = (gaps[0].page - 1) * pitch - DOCUMENT_PAGE_GAP_PX;
        // CSS serialization rounds a seven-digit offset to tens of pixels. Keep the
        // actual origin across the two layout passes and successive scrolls.
        contentTop += edge - marginBottomPx - gaps[0].fillPx - gapTop;
      }
      // The paper provides the full scroll height. Move and clip only the mounted surface:
      // a polygon in paper coordinates can exceed the browser's painting and hit-test range.
      surface.style.top = contentTop + "px";
      surface.style.setProperty("--chalklee-mounted-pages", chalkLeePageContentClipPath(pageSizePx(layout).height,
        marginTopPx + contentTop, breaks.length + 1, Math.max(1, first), Math.min(breaks.length + 1, last + 2)));
      alignChalkLeePageGaps(paper, content, pageSizePx(layout).height, scale);
    }
    place(scale);
    async function settle() {
      await frame();
      // Scroll events run before frame callbacks. Let the new pages paint before measuring
      // their final layout, and skip it altogether if another range has replaced them.
      if (scrolling) await yieldToEditorInput();
      if (!current()) return;
      const loading = chalkLeeLayoutAssetsLoading(content);
      if (loading) await loading;
      if (!current() || editor.view.composing) return;
      // The same pages can stay mounted through several zooms while images finish loading.
      const scale = chalkLeeElementScale(paper);
      fitChalkLeeWideFormulas(content, scale);
      measureWithoutChalkLeePageGaps(content, () => {
        const height = pageContentHeightPx(layout);
        syncChalkLeeMatchingPaginationLayout(content, scale, height);
        syncQuestionPaginationLayout(content, scale, height);
      });
      place(scale);
      paper.dispatchEvent(new Event("chalklee:pagination-change"));
      const ready = slideReady;
      slideReady = undefined;
      ready?.();
    }
    void settle().catch(fail);
  }
  function reveal(pos: number, queue = true) {
    if (suspended || !geometry || editor.state.doc !== geometry.doc || pos >= geometry.offsets[geometry.through] && geometry.through < geometry.doc.childCount || editor.view.composing) {
      if (queue) requested = { pos, top: scroll.scrollTop };
      return false;
    }
    requested = undefined;
    const index = findPage(geometry.breaks, pos);
    const top = paper.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    scroll.scrollTop += top + index * stride() * chalkLeeElementScale(paper);
    draw(true);
    return true;
  }
  viewport.reveal = reveal;

  function writtenBreaks(doc: Node, measured: ChalkLeePaginationBreak[]) {
    return chooseChalkLeeBlankPages(editor, measured, withoutChalkLeeBlankPages(doc, measured, chalkLeeTrailingBlankLines(doc),
      layout.appearance.page.marginsPt.bottom * 4 / 3 - 8));
  }

  function update(next: ChalkLeeDocument, report: Publish) {
    if (!live() || suspended) return;
    layout = next;
    publish = report;
    const doc = editor.state.doc, scale = chalkLeeElementScale(paper);
    const signature = JSON.stringify([content.clientWidth, paper.className, layout.appearance, doc.attrs, devicePixelRatio]);
    const previous = key === signature ? geometry : undefined;
    if (key !== signature) {
      key = signature;
      tiles = new PaperTiles();
      activeDoc = undefined;
    }
    if (activeDoc === doc) {
      // The caret came to or left the empty lines at the end: only their page appears or goes.
      if (geometry?.doc === doc && geometry.through === doc.childCount && chalkLeeBlankPagesChanged(editor)) {
        geometry = { ...geometry, breaks: writtenBreaks(doc, geometry.measured) };
        publish(geometry.breaks.length + 1, true);
        draw(true);
      }
      return;
    }
    activeDoc = doc;
    const token = ++revision;
    const current = () => live() && token === revision && editor.state.doc === doc && !suspended;
    const modelHeight = pageContentHeightPx(layout);
    let unchanged = 0;
    if (previous && previous.doc !== doc && previous.through === previous.doc.childCount) {
      const limit = Math.min(previous.through, doc.childCount);
      while (unchanged < limit && previous.doc.child(unchanged) === doc.child(unchanged)) unchanged++;
    }
    paper.dataset.paginating = "true";
    async function waitForInput() {
      // Let the live editor paint a deletion or drop before constructing
      // another set of node views for off-screen measurement.
      if (previous && previous.doc !== doc) {
        await frame();
        await yieldToEditorInput();
      }
      while (current() && (editor.view.composing || performance.now() < editingUntil)) await frame();
      if (!current()) return;
      await measurePaperTiles(editor, doc, tiles, scale, modelHeight, current, (offsets, rows, through, restored) => {
        if (!current()) return;
        const complete = through === doc.childCount;
        if (!complete && geometry && through < geometry.through) return;
        // The measurement overlap extends at most eight blocks into a neighbour.
        const changedAt = offsets[Math.max(0, unchanged - 8)];
        const measured = restored ?? paginatePaperRows(rows, modelHeight, scale, paper, previous?.measured, changedAt);
        const breaks = complete ? writtenBreaks(doc, measured) : measured;
        const refresh = !geometry || geometry.doc !== doc || last >= geometry.breaks.length - 1;
        geometry = { doc, offsets, through, breaks, measured };
        if (complete) paper.removeAttribute("data-paginating");
        publish(breaks.length + 1, complete);
        if (complete || refresh || first < 0) draw(true);
        if (requested !== undefined) void frame().then(() => {
          if (!current() || !requested) return;
          // A teacher may already be scrolling on to the next question.
          if (requested.top === scroll.scrollTop) reveal(requested.pos);
          else requested = undefined;
        });
        return measured;
      }, !geometry || geometry.through < geometry.doc.childCount);
    }
    void waitForInput().then(() => {
      if (token === revision && (geometry?.doc !== doc || geometry.through < doc.childCount)) activeDoc = undefined;
    }).catch(error => { if (current()) fail(error); });
  }
  // A fitted-width change can reveal another page without scrolling. Page gaps are in unscaled
  // document coordinates, so reuse them while the mounted pages still cover the viewport.
  paper.addEventListener("chalklee:viewport-change", () => draw(), { signal });
  scroll.addEventListener("scroll", () => draw(false, true), { passive: true, signal });
  content.addEventListener("compositionend", () => requestAnimationFrame(() => draw(true)), { signal });
  return {
    update,
    suspend(value: boolean, canFold: () => boolean) {
      window.clearTimeout(idle);
      suspended = value;
      if (value) {
        viewport.request++;
        requested = undefined;
        revision++;
        paint++;
        activeDoc = undefined;
        void preparePaperFormulas(editor, editor.state.doc, 0, 0, live);
        // A modified tab must retain the original editor, history and assets.
        // Release the replaceable views and line measurements once idle.
        idle = window.setTimeout(() => {
          if (!suspended || !live() || !canFold() || editor.view.composing || editor.view.hasFocus()
            || content.querySelector(".is-resizing,.is-drag-source,.chalklee-math-editor")) return;
          tiles.clearHistory();
          if (warm !== discardTiles) warm?.();
          warm = discardTiles;
          first = last = -1;
          viewport.show(0, 0);
        }, 5000);
      } else if (live() && layout) {
        if (warm === discardTiles) warm = undefined;
        if (geometry?.doc === editor.state.doc && geometry.through === geometry.doc.childCount) {
          activeDoc = geometry.doc;
          draw(true);
        } else update(layout, publish);
      }
    }
  };
}
