import { useEffect, useLayoutEffect, useRef } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { DocumentRanges, DocumentRead } from "../../../shared/contracts";
import { readDocumentRange } from "../../../shared/document/ranges";
import { PDF_DECODERS } from "./pdfDecoders";
import type { PDFPageView } from "pdfjs-dist/web/pdf_viewer.mjs";
import "pdfjs-dist/web/pdf_viewer.css";
import type { OutlineItem, PreviewController, PreviewState, SourceCaptureRect, SourceCapturedImage, SourceFrameLayer, ViewerCallbacks, ZoomPoint } from "./types";
import { intersectWithPage } from "../conversion/sourceCapture";
import { nearestZoomPage, normalizeWheelDelta, paperCenteredZoomPoint, wheelZoomPercent } from "./zoomAnchor";
import { DOCUMENT_PAGE_STYLE } from "./pageAppearance";
import { mostlyScanned } from "../conversion/scannedPdf";
import { attachOverlayScrollbars } from "./overlayScrollbars";
import { inSourceSight, sourceFocus, type SourceBox, type SourceRegionPart } from "../editor/sourceLinks";
import { printedQuestionBox, type PrintedText } from "./printedQuestion";

type PdfEngine = Pick<typeof import("pdfjs-dist"), "getDocument" | "PDFDataRangeTransport">
  & Pick<typeof import("pdfjs-dist/web/pdf_viewer.mjs"), "EventBus" | "PDFLinkService" | "PDFViewer" | "RenderingStates" | "ScrollMode" | "SpreadMode">;

const MIN_ZOOM = 25;
const MAX_ZOOM = 200;
/**
 * Keep the last completed canvas on screen while a zoom gesture is active.
 * pdf.js restarts this timer on every scale update, then renders one sharp
 * canvas after the input settles.
 */
const PDF_REDRAW_DELAY_MS = 250;
/** A pause longer than this starts a fresh wheel ramp from the current zoom. */
const WHEEL_IDLE_MS = 650;
/** Keep nearby canvases hot while switching back and forth quickly. */
const INACTIVE_PAGE_CACHE_DELAY_MS = 1200;
const PDF_SCROLLBAR_CORNER_PX = 10;

/** Let the worker ask for the page it needs without downloading the rest of a scanned book. */
function pdfRanges({ PDFDataRangeTransport }: PdfEngine, path: string, file: DocumentRanges, reads: AbortController, failed: () => void) {
  const range = new PDFDataRangeTransport(file.size, null, true);
  // Some page trees request a separate range for every page at once. Limit simultaneous open files.
  const pending: { begin: number; end: number }[] = [];
  let active = 0;
  async function drain() {
    active++;
    try {
      while (!reads.signal.aborted && pending.length) {
        const { begin, end } = pending.shift()!;
        const data = await readDocumentRange(window.chalkLee.readDocumentRange!, path, file, begin, end, reads.signal);
        if (!reads.signal.aborted) range.onDataRange(begin, new Uint8Array(data));
      }
    } catch {
      if (!reads.signal.aborted) {
        reads.abort();
        failed();
      }
    } finally {
      active--;
    }
  }
  range.abort = () => reads.abort();
  range.requestDataRange = (begin, end) => {
    if (reads.signal.aborted) return;
    pending.push({ begin, end });
    if (active < 8) void drain();
  };
  return { range, disableStream: true, disableAutoFetch: true };
}

interface PdfViewerProps extends ViewerCallbacks {
  source: DocumentRead;
  filePath: string;
  active: boolean;
  resizing?: boolean;
  initialView?: Pick<PreviewState, "zoom" | "zoomMode" | "currentPage">;
}

interface WheelZoomRamp {
  basePercent: number;
  cumulativeDelta: number;
  lastEventAt: number;
}

interface PdfZoomAnchor {
  page: Element;
  fractionX: number;
  fractionY: number;
  point: ZoomPoint;
  pinTopEdge: boolean;
}

export function createPdfViewer(engine: PdfEngine) {
  return function PdfViewer(props: PdfViewerProps) {
    return <PdfView {...props} engine={engine} />;
  };
}

function PdfView({ engine, source, filePath, active, resizing = false, initialView, onController, onState, onOutline, onError }: PdfViewerProps & { engine: PdfEngine }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const scrollbarXRef = useRef<HTMLDivElement>(null);
  const scrollbarYRef = useRef<HTMLDivElement>(null);
  const initialViewRef = useRef(initialView);
  initialViewRef.current = initialView;
  const retainedScrollRef = useRef<{ top: number; left: number } | null>(null);
  const pane = useRef({ active, resizing });
  const fitPane = useRef<() => void>();
  useLayoutEffect(() => {
    pane.current = { active, resizing };
    // Releasing the divider can leave the width unchanged since the last observer notification.
    if (!active || !resizing) fitPane.current?.();
  }, [active, resizing]);
  const releaseOffscreenCanvases = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    if (active) return;
    const timer = window.setTimeout(() => releaseOffscreenCanvases.current?.(), INACTIVE_PAGE_CACHE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [active, source]);

  useEffect(() => {
    const container = containerRef.current;
    const viewerElement = viewerRef.current;
    const scrollbarX = scrollbarXRef.current;
    const scrollbarY = scrollbarYRef.current;
    if (!container || !viewerElement || !scrollbarX || !scrollbarY) return;

    let disposed = false;
    const restoredView = initialViewRef.current;
    let controlGestureActive = false;
    let controlAnchor: PdfZoomAnchor | null = null;
    let wheelAnchor: PdfZoomAnchor | null = null;
    let wheelRamp: WheelZoomRamp | null = null;
    let pendingWheelPercent: number | null = null;
    let wheelFrame: number | null = null;
    const { getDocument, EventBus, PDFLinkService, PDFViewer: PdfJsViewer, RenderingStates, ScrollMode, SpreadMode } = engine;
    const eventBus = new EventBus();
    const linkService = new PDFLinkService({ eventBus });
    const pdfViewer = new PdfJsViewer({
      container,
      viewer: viewerElement,
      eventBus,
      linkService,
      textLayerMode: 1,
      removePageBorders: false
    });
    linkService.setViewer(pdfViewer);

    releaseOffscreenCanvases.current = () => {
      const viewport = container.getBoundingClientRect();
      const selection = container.ownerDocument.getSelection();
      // Selection.containsNode can report false for text in a hidden tab.
      const selectedRanges = selection && !selection.isCollapsed
        ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index)) : [];
      const focus = container.ownerDocument.activeElement;
      const pages: Set<PDFPageView> = pdfViewer.getCachedPageViews();
      const offscreen = Array.from(pages).filter(page => {
        // Delayed zoom can leave an old canvas attached to an INITIAL page.
        if (page.id === pdfViewer.currentPageNumber || page.renderingState === RenderingStates.RUNNING
          || page.renderingState === RenderingStates.PAUSED
          || !page.div.querySelector(".canvasWrapper canvas") || page.div.contains(focus)
          || selectedRanges.some(range => range.intersectsNode(page.div))) return false;
        const bounds = page.div.getBoundingClientRect();
        return bounds.bottom <= viewport.top || bounds.top >= viewport.bottom;
      });
      for (const page of offscreen) {
        page.reset({ keepTextLayer: true, keepAnnotationLayer: true, keepAnnotationEditorLayer: true, keepXfaLayer: true });
      }
    };

    const applyManualZoom = (percent: number, anchor: PdfZoomAnchor | null) => {
      clearPreview();
      const previousScale = pdfViewer.currentScale;
      const scrollLeft = container.scrollLeft;
      const scrollTop = container.scrollTop;
      const nextScale = percent / 100;
      pdfViewer.updateScale({
        scaleFactor: nextScale / previousScale,
        drawingDelay: PDF_REDRAW_DELAY_MS
      });

      // pdf.js calls scrollPageIntoView as part of updateScale. Anchoring is
      // restored immediately afterwards, so retain the old offset here to
      // avoid applying two different scroll corrections.
      if (pdfViewer.currentScale !== previousScale) {
        container.scrollLeft = scrollLeft;
        container.scrollTop = scrollTop;
        if (anchor) restoreZoomAnchor(anchor);
        scrollbars.schedule();
      }
      onState({ zoom: Math.round(percent), zoomMode: "manual" });
    };

    const flushWheelZoom = () => {
      if (wheelFrame !== null) window.cancelAnimationFrame(wheelFrame);
      wheelFrame = null;
      const percent = pendingWheelPercent;
      pendingWheelPercent = null;
      if (percent !== null) applyManualZoom(percent, wheelAnchor);
    };

    const finishWheelZoom = () => {
      flushWheelZoom();
      wheelRamp = null;
      wheelAnchor = null;
    };

    const captureZoomAnchor = (point?: ZoomPoint, pinTopEdge = false): PdfZoomAnchor | null => {
      const vertical = pdfViewer.scrollMode === ScrollMode.VERTICAL && pdfViewer.spreadMode === SpreadMode.NONE
        && viewerElement.childElementCount === pdfViewer.pagesCount;
      const pages = vertical ? viewerElement.children : viewerElement.querySelectorAll(".page");
      if (!pages.length) return null;
      const containerRect = container.getBoundingClientRect();
      const anchorPoint = point ?? {
        clientX: containerRect.left + containerRect.width / 2,
        clientY: containerRect.top + containerRect.height / 2
      };
      const nearest = nearestZoomPage(pages, anchorPoint, vertical);
      if (!nearest) return null;
      const { page, rect } = nearest;
      return {
        page,
        fractionX: rect.width ? (anchorPoint.clientX - rect.left) / rect.width : 0.5,
        fractionY: rect.height ? (anchorPoint.clientY - rect.top) / rect.height : 0.5,
        point: anchorPoint,
        pinTopEdge
      };
    };

    const restoreZoomAnchor = (anchor: PdfZoomAnchor) => {
      const { page } = anchor;
      if (!viewerElement.contains(page)) return;
      const containerRect = container.getBoundingClientRect();
      for (let attempt = 0; attempt < 3; attempt++) {
        const rect = page.getBoundingClientRect();
        const pageFits = rect.width <= container.clientWidth + 0.05;
        const shownX = pageFits ? rect.left + rect.width / 2 : rect.left + rect.width * anchor.fractionX;
        const desiredX = pageFits ? containerRect.left + container.clientWidth / 2 : anchor.point.clientX;
        const errorX = shownX - desiredX;
        const shownY = rect.top + rect.height * anchor.fractionY;
        const errorY = anchor.pinTopEdge ? container.scrollTop : shownY - anchor.point.clientY;
        if (pageFits) container.scrollLeft = 0;
        else container.scrollLeft += errorX;
        if (anchor.pinTopEdge) container.scrollTop = 0;
        else container.scrollTop += errorY;
        if (Math.abs(errorX) < 0.05 && Math.abs(errorY) < 0.05) break;
      }
    };

    const beginControlGesture = () => {
      finishWheelZoom();
      if (controlGestureActive) return;
      controlGestureActive = true;
      controlAnchor = captureZoomAnchor(undefined, container.scrollTop <= 0.5);
    };

    const endControlGesture = () => {
      if (!controlGestureActive) return;
      controlGestureActive = false;
      controlAnchor = null;
    };

    const previewControlZoom = (percent: number, point?: ZoomPoint) => {
      finishWheelZoom();
      const target = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, percent));
      const anchor = controlGestureActive
        ? controlAnchor
        : captureZoomAnchor(point, container.scrollTop <= 0.5);
      applyManualZoom(target, anchor);
    };

    const nudgeZoom = (delta: number, point?: ZoomPoint) => {
      endControlGesture();
      finishWheelZoom();
      const target = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pdfViewer.currentScale * 100 + delta));
      const anchor = captureZoomAnchor(point, container.scrollTop <= 0.5);
      applyManualZoom(target, anchor);
    };

    const handleWheel = (event: WheelEvent) => {
      endControlGesture();
      if (!event.ctrlKey && !event.metaKey) {
        finishWheelZoom();
        return;
      }
      if (event.deltaY === 0 || !pdfViewer.pagesCount) return;
      event.preventDefault();
      const pixelDelta = normalizeWheelDelta(event, container.clientHeight || 800);
      const now = performance.now();
      if (!wheelRamp || now - wheelRamp.lastEventAt > WHEEL_IDLE_MS) {
        flushWheelZoom();
        wheelRamp = { basePercent: pdfViewer.currentScale * 100, cumulativeDelta: 0, lastEventAt: now };
        wheelAnchor = captureZoomAnchor(paperCenteredZoomPoint(container, event.clientY));
      }
      wheelRamp.cumulativeDelta += pixelDelta;
      wheelRamp.lastEventAt = now;
      const unclamped = wheelZoomPercent(wheelRamp.basePercent, wheelRamp.cumulativeDelta);
      const target = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, unclamped));
      // Stop the ramp from winding up past the limits, so reversing responds at once.
      if (target !== unclamped) {
        wheelRamp.cumulativeDelta = -Math.log(target / wheelRamp.basePercent) / 0.001;
      }
      // pdf.js resizes all page views on each actual scale change.
      pendingWheelPercent = target;
      if (wheelFrame === null) wheelFrame = window.requestAnimationFrame(flushWheelZoom);
    };
    container.addEventListener("wheel", handleWheel, { passive: false, capture: true });

    // Comparing with a converted document: where the teacher clicks a page, told back so the document can go to the block
    // printed there.
    let pointListener: ((point: { page: number; x: number; y: number }) => void) | null = null;
    let pressed: { x: number; y: number } | null = null;
    const handlePointerDown = (event: PointerEvent) => { pressed = event.button === 0 ? { x: event.clientX, y: event.clientY } : null; };
    const handlePointerUp = (event: PointerEvent) => {
      const start = pressed;
      pressed = null;
      // A click: not a drag, a selection of words or a link.
      if (!pointListener || !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4 || !(window.getSelection()?.isCollapsed ?? true)) return;
      const target = event.target as Element | null;
      if (target?.closest("a, .annotationLayer section")) return;
      const page = target?.closest<HTMLElement>(".page[data-page-number]"), rect = page?.getBoundingClientRect();
      if (!page || !rect?.width || !rect.height) return;
      pointListener({ page: Number(page.dataset.pageNumber), x: (event.clientX - rect.left) / rect.width * 1000, y: (event.clientY - rect.top) / rect.height * 1000 });
    };
    container.addEventListener("pointerdown", handlePointerDown);
    container.addEventListener("pointerup", handlePointerUp);

    // Framing questions on the original: an element over each page, put back whenever pdf.js clears a page to draw it again.
    let frameLayers: Map<number, HTMLElement> | null = null;
    let frameListener: ((layers: SourceFrameLayer[]) => void) | null = null;
    const frameObserver = new MutationObserver(() => attachFrameLayers());
    const attachFrameLayers = () => {
      if (!frameLayers) return;
      let added = false;
      for (let index = 0; index < pdfViewer.pagesCount; index++) {
        const view = pdfViewer.getPageView(index) as PDFPageView | undefined;
        if (!view?.div) continue;
        let layer = frameLayers.get(index + 1);
        if (!layer) {
          layer = Object.assign(document.createElement("div"), { className: "pdf-frame-layer" });
          frameLayers.set(index + 1, layer);
          frameObserver.observe(view.div, { childList: true });
          added = true;
        }
        if (layer.parentElement !== view.div) view.div.append(layer);
      }
      if (added) frameListener?.([...frameLayers].map(([page, element]) => ({ page, element })));
    };
    const handleFramePagesInit = () => attachFrameLayers();
    eventBus.on("pagesinit", handleFramePagesInit);

    let fittedWidth = container.clientWidth;
    let previewing = false;
    const clearPreview = () => {
      if (!previewing) return;
      previewing = false;
      viewerElement.style.removeProperty("width");
      viewerElement.style.removeProperty("transform");
      viewerElement.style.removeProperty("transform-origin");
      if (!disposed) onState({ zoom: Math.round(pdfViewer.currentScale * 100) });
    };
    const fit = () => {
      if (!pane.current.active) { clearPreview(); return; }
      const width = container.clientWidth;
      if (!width || !pdfViewer.pagesCount) { clearPreview(); return; }
      if (!previewing && width === fittedWidth) return;
      flushWheelZoom();
      if (pdfViewer.currentScaleValue !== "page-width") {
        clearPreview();
        fittedWidth = width;
        return;
      }
      // Fitting pdf.js resizes every page. During a divider drag, scale the existing pages around
      // the top of the viewport and leave their layout and canvases alone until release.
      if (pane.current.resizing && fittedWidth > 0) {
        previewing = true;
        const ratio = width / fittedWidth;
        const top = container.scrollTop;
        viewerElement.style.width = fittedWidth + "px";
        viewerElement.style.transformOrigin = "left " + top + "px";
        viewerElement.style.transform = "scale(" + ratio + ")";
        onState({ zoom: Math.round(pdfViewer.currentScale * ratio * 100) });
        return;
      }
      const atTop = container.scrollTop <= 0.5;
      clearPreview();
      fittedWidth = width;
      pdfViewer.currentScaleValue = "page-width";
      if (atTop) container.scrollTop = 0;
    };
    fitPane.current = fit;
    const scrollbars = attachOverlayScrollbars(container, viewerElement, scrollbarX, scrollbarY, {
      cornerPx: PDF_SCROLLBAR_CORNER_PX,
      beforeDrag: finishWheelZoom,
      onResize: fit
    });

    let loadedDocument: PDFDocumentProxy | null = null;
    const captureRect = async (rect: SourceCaptureRect): Promise<SourceCapturedImage | null> => {
      if (disposed || !loadedDocument) return null;
      const pageNodes = Array.from(viewerElement.querySelectorAll<HTMLElement>(".page[data-page-number]"));
      const candidates = pageNodes.map(el => {
        const box = el.getBoundingClientRect();
        return { pageNumber: Number(el.dataset.pageNumber), rect: { left: box.left, top: box.top, width: box.width, height: box.height } };
      }).filter(item => Number.isFinite(item.pageNumber) && item.pageNumber >= 1);
      const viewportBox = container.getBoundingClientRect();
      const hit = intersectWithPage(rect, candidates, { left: viewportBox.left, top: viewportBox.top, width: viewportBox.width, height: viewportBox.height });
      if (!hit) return null;
      const area = await renderPageArea(hit.pageNumber, hit.fraction, 300 / 72);
      if (!area) return null;
      const image = await canvasImage([area.canvas], area.widthPt, `原稿第${hit.pageNumber}页截图.png`);
      return image && { ...image, clippedRect: hit.clipped };
    };
    /**
     * An area of a page, a share of its width and height from its top left, drawn white-backed at `scale` (300 DPI is
     * 300 / 72) regardless of the split pane's zoom, capped to keep memory bounded.
     */
    const renderPageArea = async (pageNumber: number, fraction: { x: number; y: number; width: number; height: number }, most: number) => {
      if (disposed || !loadedDocument || pageNumber < 1 || pageNumber > loadedDocument.numPages) return null;
      const pdfPage = await loadedDocument.getPage(pageNumber);
      if (disposed) return null;
      const baseViewport = pdfPage.getViewport({ scale: 1 });
      const targetWidthPt = fraction.width * baseViewport.width;
      const targetHeightPt = fraction.height * baseViewport.height;
      const scale = Math.min(most, 3200 / Math.max(targetWidthPt, targetHeightPt, 1));
      const fullViewport = pdfPage.getViewport({ scale });
      const sx = Math.floor(fraction.x * fullViewport.width);
      const sy = Math.floor(fraction.y * fullViewport.height);
      const outW = Math.max(1, Math.min(Math.ceil(fullViewport.width) - sx, Math.round(fraction.width * fullViewport.width)));
      const outH = Math.max(1, Math.min(Math.ceil(fullViewport.height) - sy, Math.round(fraction.height * fullViewport.height)));
      const cropViewport = pdfPage.getViewport({ scale, offsetX: -sx, offsetY: -sy });
      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, outW, outH);
      await pdfPage.render({ canvasContext: ctx, canvas, viewport: cropViewport, background: "#ffffff" }).promise;
      return { canvas, widthPt: targetWidthPt };
    };
    /** Drawn areas as one PNG, one under another with a little white between, left-aligned at the same scale. */
    const canvasImage = async (canvases: HTMLCanvasElement[], widthPt: number, fileName: string): Promise<SourceCapturedImage | null> => {
      let out = canvases[0];
      if (canvases.length > 1) {
        const gap = 24;
        out = document.createElement("canvas");
        out.width = Math.max(...canvases.map(canvas => canvas.width));
        out.height = canvases.reduce((sum, canvas) => sum + canvas.height, 0) + gap * (canvases.length - 1);
        const ctx = out.getContext("2d");
        if (!ctx) return null;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, out.width, out.height);
        let top = 0;
        for (const canvas of canvases) { ctx.drawImage(canvas, 0, top); top += canvas.height + gap; }
      }
      const blob = await new Promise<Blob | null>(resolve => out.toBlob(resolve, "image/png"));
      for (const canvas of [...canvases, out]) { canvas.width = 1; canvas.height = 1; }
      if (!blob) return null;
      return { data: new Uint8Array(await blob.arrayBuffer()), mediaType: "image/png", widthPt: Math.round(widthPt * 10) / 10, fileName };
    };
    const captureSourceParts = async (parts: SourceRegionPart[], dpi = 300): Promise<SourceCapturedImage | null> => {
      const drawn: { canvas: HTMLCanvasElement; widthPt: number }[] = [];
      // Each part at the same scale, so that the whole of a question over two pages reads as one.
      const most = Math.min(dpi, 300) / 72;
      for (const { page, box } of parts) {
        const area = await renderPageArea(page, { x: box[0] / 1000, y: box[1] / 1000, width: box[2] / 1000, height: box[3] / 1000 }, most);
        if (area) drawn.push(area);
      }
      if (!drawn.length) return null;
      const pages = [...new Set(parts.map(part => part.page))];
      return canvasImage(drawn.map(item => item.canvas), Math.max(...drawn.map(item => item.widthPt)), `原稿第${pages.join("、")}页截图.png`);
    };

    /** Where a question is printed on a page, by its printed number, from the page's text. */
    const printedQuestionRegion = async (pageNumber: number, number: string, taken?: readonly SourceBox[]): Promise<SourceBox | null> => {
      // Asked for as the original opens, it waits a little for the file to be read.
      const pdf = loadedDocument ?? await Promise.race([loadingTask.promise.catch(() => null), new Promise<null>(resolve => window.setTimeout(() => resolve(null), 5000))]);
      if (disposed || !pdf || pageNumber < 1 || pageNumber > pdf.numPages) return null;
      const pdfPage = await pdf.getPage(pageNumber);
      const viewport = pdfPage.getViewport({ scale: 1 });
      const content = await pdfPage.getTextContent().catch(() => null);
      if (disposed || !content) return null;
      const items: PrintedText[] = content.items.flatMap(item => {
        if (!("str" in item) || !item.str.trim()) return [];
        const [x, baseline] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        const height = Math.abs(item.height || item.transform[3]) || 10;
        return [{ str: item.str, left: x, top: baseline - height, width: item.width, height }];
      });
      return printedQuestionBox(items, viewport.width, viewport.height, number, taken);
    };
    const controller: PreviewController = {
      zoomIn: (point) => nudgeZoom(5, point),
      zoomOut: (point) => nudgeZoom(-5, point),
      beginZoomGesture: beginControlGesture,
      setZoom: previewControlZoom,
      endZoomGesture: endControlGesture,
      fitWidth: () => {
        finishWheelZoom();
        controlGestureActive = false;
        controlAnchor = null;
        clearPreview();
        fittedWidth = container.clientWidth;
        pdfViewer.currentScaleValue = "page-width";
        onState({ zoomMode: "fit-width" });
      },
      goToPage: (page) => {
        finishWheelZoom();
        pdfViewer.currentPageNumber = Math.min(pdfViewer.pagesCount, Math.max(1, page));
      },
      goToOutline: (target) => {
        finishWheelZoom();
        if (target) void linkService.goToDestination(target as string | unknown[]);
      },
      scrollElement: () => container,
      printedQuestionRegion,
      showSourceRegion: shown => {
        finishWheelZoom();
        // Turned to the block, else to its question where only the page of the block is known.
        const place = sourceFocus(shown);
        const view = pdfViewer.getPageView(place.page - 1) as PDFPageView | undefined;
        if (!view?.div) { pdfViewer.currentPageNumber = Math.min(pdfViewer.pagesCount, Math.max(1, place.page)); return; }
        const pageRect = view.div.getBoundingClientRect(), frame = container.getBoundingClientRect();
        // Already in sight, as when scrolling with the document keeps it level, the original stays put; where only the page
        // is known, as for a paragraph just written, a page in sight is enough.
        if (!place.box && pageRect.bottom > frame.top + 24 && pageRect.top < frame.bottom - 24) return;
        if (place.box) {
          const boxTop = pageRect.top + place.box[1] / 1000 * pageRect.height, boxBottom = boxTop + place.box[3] / 1000 * pageRect.height;
          const boxLeft = pageRect.left + place.box[0] / 1000 * pageRect.width;
          const across = pageRect.width <= container.clientWidth || (boxLeft >= frame.left && boxLeft < frame.right - 48);
          if (across && inSourceSight(boxTop, boxBottom, frame.top, frame.bottom)) return;
        }
        // The place a third of the way down, where the eye goes next, with all its question in sight where there is room;
        // a page whose place is not known, from its top.
        let down = place.box ? place.box[1] / 1000 * pageRect.height - container.clientHeight / 3 : -8;
        const box = place.box, part = box && shown.region?.parts.find(({ page, box: area }) => page === place.page && area[1] <= box[1] + box[3] && area[1] + area[3] >= box[1]);
        if (part) {
          const partTop = part.box[1] / 1000 * pageRect.height - 16, partBottom = (part.box[1] + part.box[3]) / 1000 * pageRect.height + 16;
          if (partBottom - partTop <= container.clientHeight) down = Math.min(partTop, Math.max(down, partBottom - container.clientHeight));
        }
        const top = pageRect.top - frame.top + container.scrollTop + down;
        const left = place.box && pageRect.width > container.clientWidth ? pageRect.left - frame.left + container.scrollLeft + place.box[0] / 1000 * pageRect.width - 16 : container.scrollLeft;
        container.scrollTo({ top: Math.max(0, top), left: Math.max(0, left) });
      },
      setSourcePointListener: listener => { pointListener = listener; },
      sourceFrameLayers: listener => {
        frameListener = listener;
        frameLayers = new Map();
        viewerElement.classList.add("is-framing");
        attachFrameLayers();
        return () => {
          viewerElement.classList.remove("is-framing");
          frameObserver.disconnect();
          for (const layer of frameLayers?.values() ?? []) layer.remove();
          frameLayers = null;
          frameListener = null;
        };
      },
      sourceRegionSpan: place => {
        const view = pdfViewer.getPageView(place.page - 1) as PDFPageView | undefined;
        if (!view?.div) return undefined;
        const pageRect = view.div.getBoundingClientRect(), top = pageRect.top - container.getBoundingClientRect().top + container.scrollTop;
        return place.box
          ? { top: top + place.box[1] / 1000 * pageRect.height, bottom: top + (place.box[1] + place.box[3]) / 1000 * pageRect.height }
          : { top, bottom: top + pageRect.height };
      },
      captureRect,
      captureSourceParts,
      captureNeedsCleanViewport: false
    };

    const handlePagesInit = () => {
      fittedWidth = container.clientWidth;
      if (restoredView?.zoomMode === "manual") pdfViewer.currentScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, restoredView.zoom)) / 100;
      else pdfViewer.currentScaleValue = "page-width";
      const page = Math.max(1, Math.min(pdfViewer.pagesCount, restoredView?.currentPage ?? 1));
      pdfViewer.currentPageNumber = page;
      onState({ pageCount: pdfViewer.pagesCount, currentPage: page, zoomMode: restoredView?.zoomMode ?? "fit-width" });
      if (restoredView && retainedScrollRef.current) {
        container.scrollTop = retainedScrollRef.current.top;
        container.scrollLeft = retainedScrollRef.current.left;
      } else if (page === 1) container.scrollTop = 0;
      onController(controller);
      scrollbars.schedule();
    };
    const handlePageChanging = ({ pageNumber }: { pageNumber: number }) => onState({ currentPage: pageNumber });
    const handleScaleChanging = ({ scale }: { scale: number }) => {
      onState({ zoom: Math.round(scale * 100) });
      scrollbars.schedule();
    };
    eventBus.on("pagesinit", handlePagesInit);
    eventBus.on("pagechanging", handlePageChanging);
    eventBus.on("scalechanging", handleScaleChanging);

    let firstTextLayerReady: (() => void) | undefined;
    const controllerForReads = new AbortController();
    const loadingTask = getDocument({ ...PDF_DECODERS, ...("data" in source
      ? { data: new Uint8Array(source.data.slice(0)) }
      : pdfRanges(engine, filePath, source, controllerForReads, () => {
        if (!disposed) onError("PDF 已更改或无法继续读取，请重新打开。");
      })) });
    void loadingTask.promise
      .then(async (pdfDocument) => {
        if (disposed) return;
        loadedDocument = pdfDocument;
        const firstTextLayer = pdfDocument.isPureXfa ? null : new Promise<void>(resolve => {
          firstTextLayerReady = resolve;
          eventBus.on("textlayerrendered", resolve, { once: true });
        });
        pdfViewer.setDocument(pdfDocument);
        linkService.setDocument(pdfDocument);
        onState({ pageCount: pdfDocument.numPages, scanned: undefined });

        // The visible page and its selectable text get first use of the worker.
        // XFA-only documents use a form layer instead of the ordinary text layer.
        await (firstTextLayer ?? pdfViewer.onePageRendered);
        if (disposed) return;
        const rawOutline = await pdfDocument.getOutline().catch(() => null);
        if (disposed) return;
        const outline: OutlineItem[] = [];
        const appendItems = (items: typeof rawOutline, level: number) => {
          for (const [index, item] of (items ?? []).entries()) {
            const id = `${level}-${outline.length}-${index}`;
            outline.push({ id, label: item.title || "未命名书签", level: Math.min(3, level), target: item.dest });
            appendItems(item.items, level + 1);
          }
        };
        appendItems(rawOutline, 1);
        onOutline(outline);
        // A scan has no words to convert by rules, however short; converting a long one is much slower without OCR,
        // which the banner says where the pages are chosen.
        const scanned = await mostlyScanned(pdfDocument, () => !disposed).catch(() => undefined);
        if (!disposed && scanned !== undefined) onState({ scanned });
      })
      .catch(() => {
        if (!disposed) onError("PDF 无法读取，文件可能已损坏、加密或仍在写入中。");
      });

    return () => {
      retainedScrollRef.current = { top: container.scrollTop, left: container.scrollLeft };
      disposed = true;
      controllerForReads.abort();
      loadedDocument = null;
      releaseOffscreenCanvases.current = null;
      fitPane.current = undefined;
      clearPreview();
      onController(null);
      eventBus.off("pagesinit", handlePagesInit);
      eventBus.off("pagechanging", handlePageChanging);
      eventBus.off("scalechanging", handleScaleChanging);
      if (firstTextLayerReady) {
        eventBus.off("textlayerrendered", firstTextLayerReady);
        firstTextLayerReady();
      }
      container.removeEventListener("wheel", handleWheel, true);
      container.removeEventListener("pointerdown", handlePointerDown);
      container.removeEventListener("pointerup", handlePointerUp);
      eventBus.off("pagesinit", handleFramePagesInit);
      frameObserver.disconnect();
      for (const layer of frameLayers?.values() ?? []) layer.remove();
      frameLayers = null;
      frameListener = null;
      pointListener = null;
      scrollbars.dispose();
      if (wheelFrame !== null) window.cancelAnimationFrame(wheelFrame);
      controlGestureActive = false;
      controlAnchor = null;
      wheelRamp = null;
      wheelAnchor = null;
      (pdfViewer as unknown as { setDocument(document: null): void }).setDocument(null);
      void loadingTask.destroy();
    };
  }, [engine, source, filePath, onController, onError, onOutline, onState]);

  return (
    <div className="pdf-viewer-shell" style={DOCUMENT_PAGE_STYLE}>
      <div ref={containerRef} className="pdf-viewer-container" tabIndex={0} aria-label="PDF 只读预览">
        <div ref={viewerRef} className="pdfViewer" />
      </div>
      <div ref={scrollbarYRef} className="pdf-overlay-scrollbar pdf-overlay-scrollbar-y" aria-hidden="true" />
      <div ref={scrollbarXRef} className="pdf-overlay-scrollbar pdf-overlay-scrollbar-x" aria-hidden="true" />
    </div>
  );
}
