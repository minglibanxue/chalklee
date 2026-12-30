import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import type { ChalkLeeDocument } from "@chalklee/format";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { chalkLeeColumnBreakTransaction, chalkLeePageGapTransaction, setChalkLeePageGaps } from "./extensions/pageGaps";
import { flushChalkLeeOptionColumns } from "./extensions/optionNodeViews";
import { pageContentHeightPx, pageSizePx } from "./pageView";
import { alignChalkLeePageGaps, chalkLeeColumnLayout, chalkLeeLayoutAssetsLoading, chalkLeePageContentClipPath, measureWithoutChalkLeePageGaps,
  syncChalkLeeMatchingPaginationLayout, type ChalkLeePaginationBreak } from "./pagination";
import { applyColumnHints, bufferColumnRange, columnPageAt, columnRange, columnSkips, independentColumnBlocks, independentColumnStyles, measureColumnPages, measuredColumnRules, setColumnPrefix, type ColumnPages } from "./paperColumns";
import { chalkLeeGapPlacement, fitChalkLeeWideFormulas, syncQuestionPaginationLayout, type ChalkLeeColumnRuleStretch } from "./paginationMeasure";
import { mountPaperPortals } from "./nodeViewPortals";
import { collectPaperFormulas, preparePaperFormulas, type PaperFormulaDraws } from "./paperFormulas";
import { ColumnFormulaPaint } from "./columnFormulaPaint";
import { hasDenseContent, measurePaperTiles, paginatePaperRows, PaperTiles, pageBufferBlocks } from "./paperTiles";
import { chalkLeeBlankPagesChanged, chalkLeeTrailingBlankLines, chooseChalkLeeBlankPages, withoutChalkLeeBlankPages } from "./trailingBlankPages";
import { paperViewport, type PaperViewport } from "./paperViewport";
import { seedPaperHeadings } from "./paperRange";
import { chalkLeeEditorFrontPages } from "./tableOfContents";
import { yieldToEditorInput } from "./editing";
import { unchangedPaperBlocks } from "./imageTargets";
import { measuredPictureSlots, settleMeasuredPictures } from "./imageAnchors";
import { chalkLeeElementScale, paperScrollRemaining } from "./viewport";
import { chalkLeeRoomGapFill, chalkLeeRoomView } from "./questionRoomStyle";

/** `measured` also has the breaks between empty lines at the end, which `breaks` leaves out (see trailingBlankPages.ts). */
type Flow = { columns?: false; doc: Node; offsets: number[]; through: number; breaks: ChalkLeePaginationBreak[]; measured: ChalkLeePaginationBreak[] };
type Geometry = Flow | ColumnPages;
type Publish = (count: number, complete: boolean, pageAt: (position: number) => number, rules: ChalkLeeColumnRuleStretch[] | null) => void;
const sessions = new WeakMap<Editor, ReturnType<typeof scrollingPaper>>();
// Keep a single background tab's measurements for quick back-and-forth
// editing. Other tabs keep only their breakpoints and live editor history.
let warm: (() => void) | undefined;
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

export function paginateViewport(editor: Editor, layout: ChalkLeeDocument, publish: Publish, preview: object | null = null) {
  const viewport = paperViewport(editor);
  if (!viewport) return false;
  let session = sessions.get(editor);
  if (!session) {
    session = scrollingPaper(editor, viewport);
    sessions.set(editor, session);
  }
  session.update(layout, publish, preview);
  return true;
}

export function canPaginateColumns(doc: Node) {
  return CSS.supports("column-wrap", "wrap") && independentColumnBlocks(doc)
    && independentColumnStyles(doc.attrs.runtimeLayout?.styles);
}

export function measuredPrintColumns(editor: Editor) {
  return sessions.get(editor)?.printColumns();
}

/** Printing a continuous column flow. Keep the editor and its measured
 * ranges so closing or cancelling the print dialog can fold it again. */
export function openColumnPrintLayout(editor: Editor) {
  return sessions.get(editor)?.printLayout();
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
  content.style.position = "relative";
  let geometry: Geometry | undefined, activeDoc: Node | undefined;
  let dragging: { gesture: NonNullable<PaperViewport["draggedPicture"]>; geometry: Flow; breaks?: ChalkLeePaginationBreak[] } | undefined;
  let requested: { pos: number; top: number } | undefined, suspended = false, idle: number | undefined;
  let first = -1, last = -1, revision = 0, paint = 0;
  let dense = false, previousY = 0, contentTop = 0;
  let editingUntil = 0;
  // Measurements and cached breaks are body-relative. Only the live
  // sheet coordinates include the cover and the complete contents.
  let front = 0;
  const columnFormulas = new ColumnFormulaPaint(content);
  // Text wraps in the live editor immediately. Building the offscreen editor between
  // consecutive keystrokes can block the next one for an entire measurement pass.
  const input = (event: Event) => {
    editingUntil = performance.now() + (event.type === "beforeinput" ? 250 : 100);
    requested = undefined;
  };
  content.addEventListener("beforeinput", input, { capture: true, signal });
  content.addEventListener("compositionstart", input, { capture: true, signal });
  // Arrow steps wrap the visible text immediately but never fire beforeinput.
  // Let a sequence finish before measuring the rest of the paper.
  content.addEventListener("chalklee:image-nudge", input, { signal });
  let key = "", tiles = new PaperTiles();
  let otherVersion: { key: string; tiles: PaperTiles } | undefined;
  let preview: object | null = null, geometryMatchesStyle = false;
  let student = false;
  let layout: ChalkLeeDocument, reportPages: Publish;
  function publish(count: number, complete: boolean, pageAt: (position: number) => number) {
    const rules = geometry?.columns && layout.appearance.page.columnRule
      ? measuredColumnRules(geometry, stride(), pageContentHeightPx(layout), front) : null;
    reportPages(front + count, complete, pos => front + pageAt(pos), rules);
  }
  const live = () => !signal.aborted && !editor.isDestroyed && paperViewport(editor) === viewport;
  const stride = () => pageSizePx(layout).height + DOCUMENT_PAGE_GAP_PX;
  function discardTiles() { tiles = new PaperTiles(); otherVersion = undefined; }
  function clearSurface() {
    content.style.removeProperty("position");
    surface.style.removeProperty("counter-reset");
    surface.style.removeProperty("top");
    surface.style.removeProperty("--chalklee-mounted-pages");
    surface.style.removeProperty("--chalklee-preview-origin");
  }
  function reset() {
    columnFormulas.finish();
    editor.off("destroy", reset);
    if (warm === discardTiles) warm = undefined;
    window.clearTimeout(idle);
    controller.abort();
    revision++;
    paint++;
    sessions.delete(editor);
    clearSurface();
    paper.removeAttribute("data-paginating");
    viewport.reveal = undefined;
    viewport.present = undefined;
    viewport.alignPreview = undefined;
    viewport.layout = undefined;
    geometry = undefined;
  }
  function prepareFullColumns() {
    // Mount the outer question wrappers before options choose their widths.
    // Otherwise the unpadded column can appear wide enough for extra options.
    paper.dataset.columnLayoutPending = "true";
    mountPaperPortals(editor);
  }
  viewport.layout = () => {
    reset();
    if (!editor.isDestroyed) {
      if (paper.hasAttribute("data-column-blocks")) prepareFullColumns();
      setChalkLeePageGaps(editor, []);
      paper.dispatchEvent(new Event("chalklee:full-layout"));
    }
  };
  editor.on("destroy", reset);

  function fail(error: unknown) {
    if (!live()) return;
    console.error("Paper pagination failed", error);
    viewport.expand("failure");
  }

  // A presentation needs a complete slide, including when only its top was visible in the
  // pane. Keep the original scroll position and return to it when the presentation closes.
  let slide: number | undefined, slideReady: (() => void) | undefined;
  viewport.present = (page, ready) => {
    columnFormulas.finish();
    slide = page === undefined ? undefined : page - 1;
    slideReady = ready;
    draw(true);
  };

  function drawColumns(pages: ColumnPages, top: number, bottom: number, upward: boolean, paneTop: number, paneBottom: number,
    buffer?: ReturnType<typeof columnRange>) {
    if (content.querySelector(".chalklee-image-node.is-resizing")) {
      first = last = -1;
      return;
    }
    // Inline pictures keep pointer capture on the image handle. While
    // scrolling to a drop target, retain the source as well as the new page.
    const keepSource = first >= 0 && content.querySelector(".chalklee-image-node.is-drag-source");
    const { doc, count } = pages;
    first = keepSource ? Math.min(first, top) : top;
    last = keepSource ? Math.max(last, bottom) : bottom;
    const { from, to, page, prefix } = buffer && !keepSource ? buffer : columnRange(pages, first, last);
    const token = ++paint;
    const current = () => live() && paint === token && editor.state.doc === doc && !suspended;
    viewport.showPages(first === 0 ? 0 : front + page, front + last + 1);
    seedPaperHeadings(surface, doc, from, Number(paper.dataset.headingFrom));
    contentTop = (front + page) * pages.pitch;
    surface.style.top = contentTop + "px";
    surface.style.setProperty("--chalklee-mounted-pages", chalkLeePageContentClipPath(pageSizePx(layout).height,
      layout.appearance.page.marginsPt.top * 4 / 3 + contentTop, front + count, front + page + 1, front + Math.min(count, last + 2)));
    const place = (tasks?: PaperFormulaDraws) => {
      setColumnPrefix(content, prefix);
      mountPaperPortals(editor);
      if (tasks) {
        for (let i = from; i < to; i++) {
          const sizes = pages.hints[i]?.formulas;
          if (!sizes) continue;
          const block = editor.view.nodeDOM(pages.offsets[i]);
          const origin = (front + pages.pages[i]) * pages.pitch + layout.appearance.page.marginsPt.top * 4 / 3;
          if (block instanceof HTMLElement) columnFormulas.defer(block, sizes, tasks, paneTop - origin, paneBottom - origin);
        }
        for (const draw of tasks.values()) draw();
        tasks.clear();
      }
      applyColumnHints(editor, pages, from, to, chalkLeeElementScale(paper), pageContentHeightPx(layout));
      columnFormulas.reveal(scroll);
    };
    const decorations = chalkLeeColumnBreakTransaction(editor, columnSkips(pages, from, to));
    if (!decorations && viewport.from === from && viewport.to === to) place();
    else if (slide === undefined && pages.hints.slice(from, to).some(h => h?.formulas)) {
      // Fit the visible formulas before ProseMirror synchronizes the selection.
      const rest = collectPaperFormulas(editor, tasks => {
        viewport.show(from, to, false, { decorations, beforeSelection: () => place(tasks) });
      });
      for (const draw of rest) draw();
    } else viewport.show(from, to, false, { decorations, beforeSelection: place });
    const next = columnRange(pages, Math.max(0, first - 1), last + 1);
    void yieldToEditorInput().then(() => preparePaperFormulas(editor, doc, upward ? next.from : to, upward ? from : next.to, current));
    void frame().then(async () => {
      if (!current()) return;
      const loading = chalkLeeLayoutAssetsLoading(content);
      if (loading) await loading;
      if (!current()) return;
      paper.dispatchEvent(new Event("chalklee:pagination-change"));
      const ready = slideReady;
      slideReady = undefined;
      ready?.();
    }).catch(fail);
  }

  function draw(force = false, scrolling = false) {
    if (!live() || suspended) return;
    if (!viewport.pages || editor.view.composing || !geometryMatchesStyle || !geometry || geometry.doc !== editor.state.doc) {
      // The mounted question can still scroll while a new layout waits for input.
      if (scrolling) columnFormulas.reveal(scroll);
      return;
    }
    const { doc, through, offsets } = geometry;
    const previewBreaks = !geometry.columns && dragging && dragging.geometry === geometry && dragging.gesture === viewport.draggedPicture && dragging.breaks
      ? dragging.breaks : undefined;
    const finalPage = geometry.columns ? geometry.count - 1 : (previewBreaks ?? geometry.breaks).length;
    const scale = chalkLeeElementScale(paper), pitch = stride();
    const rect = scroll.getBoundingClientRect(), y = paper.getBoundingClientRect().top;
    const bodyTop = y + front * scale * pitch;
    const page = (edge: number) => Math.max(0, Math.min(finalPage, Math.floor((edge - bodyTop) / (scale * pitch))));
    // Jumping to a sheet leaves a strip of the gap above it on screen.
    // The clipped gap contains none of the previous sheet's columns.
    const top = slide === undefined ? page(rect.top + (geometry.columns ? scale * DOCUMENT_PAGE_GAP_PX : 0)) : Math.max(0, slide - front);
    const bottom = slide === undefined ? Math.max(top, page(rect.bottom)) : top;
    const upward = y > previousY;
    previousY = y;
    if (geometry.columns) {
      // On a short reversal, keep the questions and formulas just painted.
      // A long jump can drop the previous range immediately.
      const adjacent = scrolling && !force && slide === undefined && first >= 0
        && top <= last + 1 && bottom >= first - 1 && !viewport.draggedPicture;
      const start = adjacent ? Math.max(top - 1, Math.min(first, top)) : top;
      const end = adjacent ? Math.min(bottom + 1, Math.max(last, bottom)) : bottom;
      const moved = force || top < first || bottom > last || adjacent && (start !== first || end !== last);
      let buffer;
      // Finish retiring the previous sheet first. Trimming both edges
      // together would cause ProseMirror to recreate the whole middle.
      if (!moved && adjacent && top === bottom) {
        const remaining = upward ? (rect.top - bodyTop) / (scale * pitch) - first
          : last + 1 - (rect.bottom - bodyTop) / (scale * pitch);
        if (remaining < .25 && (upward ? first > 0 : last < finalPage)) {
          const range = bufferColumnRange(geometry, first, last, upward);
          if (upward ? range.from < viewport.from : range.to > viewport.to) buffer = range;
        }
      }
      if (moved || buffer) {
        drawColumns(geometry, start, end, upward, (rect.top - y) / scale, (rect.bottom - y) / scale, buffer);
      } else columnFormulas.reveal(scroll);
      return;
    }
    const breaks = previewBreaks ?? geometry.breaks;
    const root = (index: number) => index < 0 ? 0 : index >= breaks.length ? through : doc.resolve(breaks[index].pos).index(0);
    const covered = !force && top >= first && bottom <= last;
    let from = viewport.from, to = viewport.to;
    if (covered) {
      if (!scrolling || !dense) return;
      // Split a large mount over two frames as the next page approaches. Stay inside the
      // neighbouring page, keeping the same gaps and the same anchor for the visible text.
      if (upward && first > 0 && from === root(first - 1) && (rect.top - bodyTop) / (scale * pitch) < first + .55)
        from -= pageBufferBlocks(doc, root(first - 2), from, -1);
      if (!upward && last < breaks.length && to === root(last) + 1 && (rect.bottom - bodyTop) / (scale * pitch) > last + .45)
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
    if (content.querySelector(".chalklee-image-node.is-resizing")) {
      first = last = -1;
      return;
    }
    // Inline and table drags are local and still capture the pointer on the node.
    if (!viewport.draggedPicture && content.querySelector(".chalklee-image-node.is-drag-source")) {
      from = Math.min(viewport.from, from);
      to = Math.max(viewport.to, to);
    }
    seedPaperHeadings(surface, doc, from, Number(paper.dataset.headingFrom));
    // Appending a partial page adds no break and cannot move the leading edge. Keep any
    // pending layout pass for the visible pages and let the new views finish in the background.
    if (covered && from === viewport.from) {
      viewport.show(from, to);
      return;
    }
    viewport.showPages(first === 0 ? 0 : front + first - 1, front + last + 1);
    const token = ++paint;
    const spansNextPage = dense && to > from + 1 && to < through && doc.child(to - 1).type.name === "questionGroup"
      && root(bottom + 1) === to - 1;
    const margins = layout.appearance.page.marginsPt;
    const marginTopPx = margins.top * 4 / 3, marginBottomPx = margins.bottom * 4 / 3;
    const marginLeftPx = margins.left * 4 / 3, marginRightPx = margins.right * 4 / 3;
    const roomView = chalkLeeRoomView(content);
    function gapsInRange(start: number, end: number, scale?: number) {
      const gaps = [];
      for (let i = findPage(breaks, start - 1); i < breaks.length && breaks[i].pos < end; i++) {
        const gap = breaks[i];
        gaps.push({ ...gap, page: front + i + 2, ...chalkLeeRoomGapFill(doc, gap, marginBottomPx, roomView),
          ...(scale && gap.kind !== "table" ? chalkLeeGapPlacement(editor, content, gap.pos, scale, marginLeftPx) : {}),
          marginTopPx, marginBottomPx, marginLeftPx, marginRightPx, bandPx: DOCUMENT_PAGE_GAP_PX });
      }
      return gaps;
    }
    const mount = () => {
      // A newly mounted picture should paint in its measured slot immediately,
      // before its source block can temporarily push down the surrounding text.
      const decorations = dense && scrolling && (from < viewport.from || to > viewport.to)
        ? measuredPictureSlots(editor.view, offsets[from], offsets[to]) : undefined;
      viewport.show(from, to, spansNextPage, decorations && { decorations, beforeSelection: () => mountPaperPortals(editor) });
    };
    if (dense && scrolling && viewport.draggedPicture) {
      let decorations;
      if (from >= viewport.to || to <= viewport.from) {
        const start = geometry.offsets[from], end = geometry.offsets[to];
        decorations = measuredPictureSlots(editor.view, start, end);
        // On a jump the old pages are entirely outside this range. Mount
        // full-width breaks with their pictures, then check the real insets
        // and any frames against the new question elements in place().
        const gaps = gapsInRange(start, end);
        if (gaps.every(gap => doc.resolve(gap.pos).depth <= 1))
          decorations = chalkLeePageGapTransaction(editor, gaps, decorations);
      }
      viewport.show(from, to, spansNextPage, { decorations, beforeSelection: () => mountPaperPortals(editor) });
    } else if (dense) {
      const tasks = collectPaperFormulas(editor, mount);
      if (scrolling) mountPaperPortals(editor);
      for (const drawFormula of tasks) drawFormula();
    } else mount();
    const current = () => live() && paint === token && editor.state.doc === doc;
    if (dense) {
      const a = upward ? root(first - 2) : to, b = upward ? from : Math.min(through, root(last + 1) + 1);
      void yieldToEditorInput().then(() => preparePaperFormulas(editor, doc, a, b, current));
    }
    function place(scale: number) {
      if (!current() || editor.view.composing) return;
      const gaps = gapsInRange(viewport.start, viewport.end, scale);
      setChalkLeePageGaps(editor, gaps);
      // A pending change from four columns to two can shift the page
      // below it between aligning the gaps and painting the first frame.
      flushChalkLeeOptionColumns(content);
      if (!from) contentTop = front * pitch;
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
      surface.style.setProperty("--chalklee-preview-origin", -contentTop % pitch + "px");
      surface.style.setProperty("--chalklee-mounted-pages", chalkLeePageContentClipPath(pageSizePx(layout).height,
        marginTopPx + contentTop, front + breaks.length + 1, front + Math.max(1, first), front + Math.min(breaks.length + 1, last + 2)));
      alignChalkLeePageGaps(paper, content, pageSizePx(layout).height, scale);
      settleMeasuredPictures(editor.view);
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
    const index = geometry.columns ? columnPageAt(geometry, pos) : findPage(geometry.breaks, pos);
    const top = paper.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    scroll.scrollTop += top + (front + index) * stride() * chalkLeeElementScale(paper);
    draw(true);
    return true;
  }
  viewport.reveal = reveal;
  // Options on a newly mounted page can return to four columns after the
  // preview moves on. Keep the following sheet at its physical edge.
  viewport.alignPreview = () => {
    if (live() && !suspended && geometry && !geometry.columns && viewport.draggedPicture) {
      alignChalkLeePageGaps(paper, content, pageSizePx(layout).height, chalkLeeElementScale(paper));
    }
  };

  function writtenBreaks(doc: Node, measured: ChalkLeePaginationBreak[]) {
    return chooseChalkLeeBlankPages(editor, measured, withoutChalkLeeBlankPages(doc, measured, chalkLeeTrailingBlankLines(doc),
      layout.appearance.page.marginsPt.bottom * 4 / 3 - 8));
  }

  function update(next: ChalkLeeDocument, report: Publish, nextPreview: object | null) {
    if (!live() || suspended) return;
    layout = next;
    const doc = editor.state.doc, scale = chalkLeeElementScale(paper);
    const columns = chalkLeeColumnLayout(layout.appearance.page).count > 1;
    reportPages = report;
    const signature = JSON.stringify([content.clientWidth, paper.className, layout.appearance, doc.attrs, devicePixelRatio]);
    if (key !== signature || preview !== nextPreview) {
      // Hovering changes the CSS without changing the document. Keep the
      // committed measurements across the whole strip of previews, using the
      // same single spare slot as the teacher/student comparison.
      const nextStudent = paper.matches(".hide-analysis.hide-answers");
      if (Boolean(geometry?.columns) !== columns) {
        // Column flow uses a leading spacer, single-column flow uses discrete gaps.
        // Neither can participate in the other layout, even on overlapping pages.
        if (columns) setChalkLeePageGaps(editor, []);
        else setColumnPrefix(content, 0);
        surface.style.removeProperty("--chalklee-preview-origin");
      }
      const reuse = !nextPreview && otherVersion?.key === signature ? otherVersion.tiles : undefined;
      if (!preview && key && (nextPreview || student !== nextStudent)) otherVersion = { key, tiles };
      else if (!nextPreview) otherVersion = undefined;
      preview = nextPreview;
      student = nextStudent;
      key = signature;
      tiles = reuse ?? new PaperTiles();
      activeDoc = undefined;
      geometryMatchesStyle = false;
      paint++;
    }
    const previous = geometryMatchesStyle ? geometry : undefined;
    if (activeDoc === doc) {
      // The caret came to or left the empty lines at the end: only their page appears or goes.
      if (geometryMatchesStyle && geometry?.doc === doc && geometry.through === doc.childCount && chalkLeeBlankPagesChanged(editor)) {
        if (geometry.columns) {
          const pages = geometry;
          pages.count = chooseChalkLeeBlankPages(editor, pages.all, pages.written);
          publish(pages.count, true, pos => columnPageAt(pages, pos));
        } else {
          geometry = { ...geometry, breaks: writtenBreaks(doc, geometry.measured) };
          const breaks = geometry.breaks;
          publish(breaks.length + 1, true, pos => findPage(breaks, pos));
        }
        draw(true);
      }
      return;
    }
    activeDoc = doc;
    front = chalkLeeEditorFrontPages(doc, doc.attrs.runtimeLayout, layout.appearance.page);
    const token = ++revision;
    const current = () => live() && token === revision && editor.state.doc === doc && !suspended;
    const modelHeight = pageContentHeightPx(layout);
    let unchanged = 0;
    if (previous && previous.doc !== doc && (previous.columns || previous.through === previous.doc.childCount)) {
      unchanged = Math.min(previous.through, unchangedPaperBlocks(previous.doc, doc));
    }
    paper.dataset.paginating = "true";
    function showMeasured(next: Geometry, refresh: boolean) {
      const complete = next.through === doc.childCount;
      // Returning from a full layout or changing the template near the end
      // must not clamp the reader's scroll position to the first batch.
      const count = next.columns ? next.all : next.breaks.length + 1;
      if (!complete && (front + count) * stride() * scale < scroll.scrollTop + scroll.clientHeight) return;
      geometry = next;
      geometryMatchesStyle = true;
      if (complete) paper.removeAttribute("data-paginating");
      if (next.columns) {
        next.count = complete ? chooseChalkLeeBlankPages(editor, next.all, next.written) : next.all;
        publish(next.count, complete, pos => columnPageAt(next, pos));
      } else {
        publish(next.breaks.length + 1, complete, pos => findPage(next.breaks, pos));
      }
      if (complete || refresh || first < 0) draw(true);
      if (requested) void frame().then(() => {
        if (!current() || !requested) return;
        // A teacher may already be scrolling on to the next question.
        if (requested.top === scroll.scrollTop) reveal(requested.pos);
        else requested = undefined;
      });
    }
    async function waitForInput() {
      // The visible paper already has the new style. Let the pointer pass
      // over neighbouring choices before building any offscreen views.
      if (nextPreview) await new Promise(resolve => window.setTimeout(resolve, 150));
      // Let the live editor paint a deletion or drop before constructing
      // another set of node views for off-screen measurement.
      if (previous && previous.doc !== doc) {
        await frame();
        await yieldToEditorInput();
      }
      while (current() && (editor.view.composing || performance.now() < editingUntil)) await frame();
      if (!current()) return;
      if (columns) {
        const prior = previous?.columns ? previous : undefined;
        const measured = await measureColumnPages(editor, doc, layout, prior, unchanged, current, pages => {
          if (!current()) return;
          const complete = pages.through === doc.childCount;
          if (!complete && geometry && pages.through < geometry.through) return;
          const refresh = !geometry || geometry.doc !== doc || !geometry.columns || last >= geometry.count - 1;
          showMeasured(pages, refresh);
        }, () => !!geometry?.columns && geometry.doc === doc && geometry.count > last + 2 && paperScrollRemaining(scroll) > 0);
        if (measured === false && current()) viewport.expand("failure");
        return;
      }
      const picture = !previous ? viewport.followedPicture : undefined;
      await measurePaperTiles(editor, doc, tiles, scale, modelHeight, current, (offsets, rows, through, restored) => {
        if (!current()) return;
        const complete = through === doc.childCount;
        const showingPicture = picture && !picture.ready && viewport.followedPicture === picture;
        if (!complete && !showingPicture && geometry && through < geometry.through) return;
        // The measurement overlap extends at most eight blocks into a neighbour.
        const changedAt = offsets[Math.max(0, unchanged - 8)];
        const measured = restored ?? paginatePaperRows(rows, modelHeight, scale, paper, previous?.columns ? undefined : previous?.measured, changedAt);
        const breaks = complete ? writtenBreaks(doc, measured) : measured;
        if (showingPicture && !complete) {
          // A provisional bottom edge must not clamp the scroll position of the
          // selected picture. Include enough of the following paper to fill the pane.
          const page = findPage(breaks, picture.position());
          if (breaks.length < page + Math.ceil(scroll.clientHeight / (stride() * scale))) return;
        }
        const refresh = showingPicture || !geometry || geometry.doc !== doc || geometry.columns || last >= geometry.breaks.length - 1;
        if (showingPicture) picture.ready = true;
        showMeasured({ doc, offsets, through, breaks, measured }, refresh);
        return measured;
      }, !geometry || geometry.through < geometry.doc.childCount,
        () => {
          if (!geometry || geometry.columns) return;
          // At the provisional end, publish new pages promptly so the scrollbar keeps moving.
          if (geometry.breaks.length <= last + 1) return "near-end";
          if (paperScrollRemaining(scroll) || viewport.draggedPicture || content.querySelector(".is-drag-source, .is-resizing")) return "pause";
        },
        picture?.position);
    }
    void waitForInput().then(() => {
      if (token === revision && (!geometryMatchesStyle || geometry?.doc !== doc || geometry.through < doc.childCount)) activeDoc = undefined;
    }).catch(error => { if (current()) fail(error); });
  }
  // When the picture leaves the screen, its old question can get shorter. Show the following
  // pages with that space released, so the line at the pointer stays there after the drop.
  // The temporary document is only measured. The live editor keeps every node and its history.
  async function previewWithoutSource(gesture: NonNullable<PaperViewport["draggedPicture"]>, original: Flow) {
    const preview: NonNullable<typeof dragging> = { gesture, geometry: original };
    dragging = preview;
    const { doc } = original;
    const current = () => live() && !suspended && dragging === preview && viewport.draggedPicture === gesture
      && geometry === original && activeDoc === doc && editor.state.doc === doc && !editor.view.composing;
    await yieldToEditorInput();
    if (!current()) return;
    const source = doc.nodeAt(gesture.from);
    if (!source) return;
    const omitted = editor.state.tr.delete(gesture.from, gesture.from + source.nodeSize);
    const restore = omitted.mapping.invert();
    // Removing the source shifts later text addresses. Prepare those links
    // separately from mounting the measurement view, and keep the same
    // unchanged prefix (including the overlap) as for the final drop.
    const unchanged = unchangedPaperBlocks(doc, omitted.doc);
    await frame();
    await yieldToEditorInput();
    if (!current()) return;
    const scale = chalkLeeElementScale(paper), height = pageContentHeightPx(layout);
    await measurePaperTiles(editor, omitted.doc, tiles, scale, height, current, (offsets, rows, _through, restored) => {
      if (!current()) return;
      const measured = restored ?? paginatePaperRows(rows, height, scale, paper, original.measured, offsets[Math.max(0, unchanged - 8)]);
      preview.breaks = measured.map(gap => ({ ...gap, pos: restore.map(gap.pos) }));
      draw(true, true);
      // Do not add provisional page breaks to the layouts kept for undo.
      return undefined;
    }, false, () => undefined);
  }

  // A fitted-width change can reveal another page without scrolling. Page gaps are in unscaled
  // document coordinates, so reuse them while the mounted pages still cover the viewport.
  paper.addEventListener("chalklee:viewport-change", () => draw(), { signal });
  scroll.addEventListener("scroll", () => {
    draw(false, true);
    const drag = viewport.draggedPicture;
    if (drag && dragging?.gesture !== drag && scroll.scrollTop >= drag.offscreenAt && geometry && !geometry.columns
      && geometry.doc === drag.doc && geometry.doc === editor.state.doc && geometry.through === geometry.doc.childCount) {
      void previewWithoutSource(drag, geometry).catch(error => {
        if (viewport.draggedPicture === drag) console.error("Unable to preview the picture's page", error);
      });
    }
  }, { passive: true, signal });
  content.addEventListener("chalklee:image-drag-end", () => {
    dragging = undefined;
    requestAnimationFrame(() => draw(true));
  }, { signal });
  content.addEventListener("compositionend", () => requestAnimationFrame(() => draw(true)), { signal });
  const printColumns = () => live() && !suspended && !front && !editor.view.composing && viewport.pages
    && geometryMatchesStyle && geometry?.columns && geometry.doc === editor.state.doc
    && geometry.through === geometry.doc.childCount ? geometry : undefined;
  return {
    update, printColumns,
    printLayout() {
      columnFormulas.finish();
      const pages = printColumns();
      if (!pages) return;
      paint++;
      const restore = viewport.showAllPages();
      const finish = () => {
        if (!live()) return;
        restore();
        paper.removeAttribute("data-column-layout-pending");
        content.style.position = "relative";
        if (geometry?.doc === editor.state.doc) draw(true);
        else paper.dispatchEvent(new Event("chalklee:full-layout"));
      };
      try {
        clearSurface();
        const decorations = chalkLeeColumnBreakTransaction(editor, columnSkips(pages, 0, pages.through));
        if (!decorations && viewport.from === 0 && viewport.to === pages.through) prepareFullColumns();
        else viewport.show(0, pages.through, false, { decorations, beforeSelection: prepareFullColumns });
        return { finish, pages };
      } catch (error) {
        finish();
        throw error;
      }
    },
    suspend(value: boolean, canFold: () => boolean) {
      window.clearTimeout(idle);
      suspended = value;
      if (value) {
        columnFormulas.finish();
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
            || viewport.draggedPicture || content.querySelector(".is-resizing,.is-drag-source,.chalklee-math-editor")) return;
          tiles.clearHistory();
          otherVersion = undefined;
          if (warm !== discardTiles) warm?.();
          warm = discardTiles;
          first = last = -1;
          viewport.show(0, 0);
        }, 5000);
      } else if (live() && layout) {
        if (warm === discardTiles) warm = undefined;
        if (geometryMatchesStyle && geometry?.doc === editor.state.doc && geometry.through === geometry.doc.childCount) {
          activeDoc = geometry.doc;
          draw(true);
        } else update(layout, reportPages, preview);
      }
    }
  };
}
