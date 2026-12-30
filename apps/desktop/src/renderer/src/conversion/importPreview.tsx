import React from "react";
import { createRoot } from "react-dom/client";
import { openChalkLeeArchiveForEditing, type ChalkLeePageAppearance } from "@chalklee/format";
import { getDocument, GlobalWorkerOptions, type PDFPageProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PDF_DECODERS } from "../viewers/pdfDecoders";
import { LoadedChalkLeeEditor } from "../editor/ChalkLeeEditor";
import { createChalkLeePrintRoot } from "../editor/printRoot";
import { createChalkLeePaginatedPrintRoot, printScaleOf } from "../editor/paginatedPrint";
import { previewPagesToPrint, tooLargeAPrint } from "./previewPages";
import { decodeChalkLeePrintImages, PRINT_IMAGE_SELECTOR } from "../editor/printImages";
import { chalkLeeUnmatchedDesignSelectors } from "../editor/designCoverage";
import type { PreviewController } from "../viewers/types";
import { PREVIEW_BLOCKS, type PreviewHtml } from "../../../shared/conversion/previewHtml";
import { auditImportRender, inspectImportPrint } from "../../../shared/conversion/renderAudit";
import { formatElectronPageRanges, normalizeOutputPages, type DocumentOutputOptions } from "../../../shared/document/output";
import { DOCX_SOLUTIONS_ID } from "../../../shared/document/docxExport";
import { disableQuestionStripesInThisWindow } from "../editor/questionStripes";
import { CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID } from "../editor/solutionsAppendix";
import { importPdfPageImageScale, pdfTextLayerThin } from "../../../shared/conversion/pdfPage";
import { detectPdfSpread, type PdfSourceRegion } from "../../../shared/conversion/pdfSpread";
import { measurePage, type PageMeasure } from "../../../shared/document/pageMeasure";
import { readByteRanges } from "../../../shared/document/ranges";
import { pdfNativeGeometry } from "./pdfNativeText";
import { measurePdfPage } from "./pdfMeasure";

declare global {
  interface Window {
    readChalkLeePreviewChunk(id: number, offset: number, length: number): Promise<ArrayBuffer>;
  }
}

const readInput = (id: number, size: number) =>
  readByteRanges((offset, length) => window.readChalkLeePreviewChunk(id, offset, length), 0, size);
const PAPER_SHEETS = ".chalklee-paper-sheets > .chalklee-paper-sheet";
const elementCount = (root: HTMLElement) => root.getElementsByTagName("*").length;
/** The print DOM with each block's pages, for previewHtmlOn: `print` is a copy, its blocks taken out of it. */
function renderedByPage(print: HTMLElement, paper: HTMLElement): PreviewHtml {
  const sheets = Array.from(paper.querySelectorAll(PAPER_SHEETS), sheet => sheet.getBoundingClientRect());
  const flow = print.querySelector(".chalklee-editor-content");
  if (!flow || !sheets.length) return { shell: PREVIEW_BLOCKS, blocks: [{ from: 1, to: Math.max(1, sheets.length), html: print.outerHTML }] };
  // A question's view stands in a wrapper of the editor's own.
  const idOf = (block: HTMLElement) => block.dataset.nodeId ?? block.querySelector<HTMLElement>("[data-node-id]")?.dataset.nodeId;
  const live = new Map(Array.from(paper.querySelector(".chalklee-editor-content")!.children as HTMLCollectionOf<HTMLElement>, block => [idOf(block), block.getBoundingClientRect()]));
  let from = 1, to = 1;
  const blocks = Array.from(flow.children as HTMLCollectionOf<HTMLElement>, block => {
    const rect = live.get(idOf(block));
    // What the paper does not show by itself goes with the block before it.
    if (rect?.height) {
      from = Math.max(1, sheets.findIndex(sheet => sheet.bottom > rect.top + .5) + 1);
      to = Math.max(from, sheets.findLastIndex(sheet => sheet.top < rect.bottom - .5) + 1);
    }
    return { from, to, html: block.outerHTML };
  });
  // Headers and footers are alike on every page but for an odd and an even one.
  for (const place of ["header", "footer"]) print.querySelectorAll(`.chalklee-running-line[data-place="${place}"]`).forEach((line, index) => { if (index > 1) line.remove(); });
  flow.replaceChildren(print.ownerDocument.createComment(PREVIEW_BLOCKS.slice(4, -3)));
  return { shell: print.outerHTML, blocks };
}
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const noop = () => {};

/** Isolated renderer: the shipping editor and print DOM, without workspace IPC. */
/**
 * A page as a conversion sends it to OCR. A landscape scan of two pages side by side goes as its printed halves,
 * each with where it lies on the page, as a conversion reads them: read whole, its words land in the wrong places.
 */
async function ocrPageImages(page: PDFPageProxy, number: number, canvas: HTMLCanvasElement) {
  const original = page.getViewport({ scale: 1 }), scale = canvas.width / original.width;
  const viewport = page.getViewport({ scale });
  const textRuns = (await page.getTextContent()).items.flatMap(item => {
    if (!("str" in item) || !item.str.trim()) return [];
    const [left] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]), width = Math.abs((item.width ?? 0) * scale);
    return width > 0 ? [{ left, right: left + width, text: item.str }] : [];
  });
  const geometry = await pdfNativeGeometry(page);
  const scanned = pdfTextLayerThin(textRuns.map(run => run.text).join("")) || geometry.fullPageImage && geometry.invisibleText;
  const pixels = scanned ? canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data : undefined;
  const spread = pixels && detectPdfSpread(pixels, canvas.width, canvas.height, { widthPt: original.width, heightPt: original.height, textRuns });
  if (!spread) return [{ page: number, dataUrl: canvas.toDataURL("image/png") }];
  const parts: { page: number; dataUrl: string; region: PdfSourceRegion }[] = [];
  for (const half of spread.halves) {
    const region: PdfSourceRegion = half === "left" ? [0, 0, spread.split, 1] : [spread.split, 0, 1 - spread.split, 1];
    const widthPt = original.width * region[2], heightPt = original.height * region[3], halfScale = importPdfPageImageScale(widthPt, heightPt);
    const part = document.createElement("canvas");
    part.width = Math.max(1, Math.ceil(widthPt * halfScale)); part.height = Math.max(1, Math.ceil(heightPt * halfScale));
    const offset = page.getViewport({ scale: halfScale, offsetX: -region[0] * original.width * halfScale, offsetY: -region[1] * original.height * halfScale });
    await page.render({ canvas: part, canvasContext: part.getContext("2d")!, viewport: offset }).promise;
    parts.push({ page: number, dataUrl: part.toDataURL("image/png"), region });
    part.width = part.height = 1;
  }
  return parts;
}

export function startImportPreview() {
  GlobalWorkerOptions.workerSrc = workerUrl;
  disableQuestionStripesInThisWindow();
  const editorHost = document.getElementById("root")!;
  const root = createRoot(editorHost);
  let controller: PreviewController | null = null, failure = "", serial = 0;
  /** The paper load() laid out, for print(). */
  let laidOut: { paper: HTMLElement; page: ChalkLeePageAppearance; view: DocumentOutputOptions; printRoot: HTMLElement; pictureBytes: number } | null = null;
  const onController = (value: PreviewController | null) => { controller = value; };
  const onError = (message: string) => { failure = message; };
  const openPaper = async (id: number, size: number, output?: DocumentOutputOptions) => {
    document.getElementById("chalklee-print-root")?.remove();
    document.getElementById("chalklee-paginated-print-root")?.remove();
    document.documentElement.classList.remove("chalklee-pdf-export");
    controller = null; failure = ""; laidOut = null;
    // The audit and editor share the same verified archive, including a book's full-resolution pictures.
    const editable = await openChalkLeeArchiveForEditing(await readInput(id, size));
    const { archive } = editable;
    const props = { filePath: "/import-preview.chalklee", modifiedAt: null, active: true,
      onController, onError, onState: noop, onOutline: noop, onDirtyChange: noop, onSaved: noop };
    editorHost.style.removeProperty("display");
    root.render(<div key={++serial} style={{ width: 1100, height: 1700 }}>
      <LoadedChalkLeeEditor {...props} editableArchive={editable} initialSolutionVisibility={output} />
    </div>);
    const deadline = Date.now() + 25000;
    while (!controller && !failure && Date.now() < deadline) await pause(50);
    if (failure || !controller) throw new Error(failure || "文档预览启动超时。");
    return { archive, current: controller as PreviewController };
  };
  const api = {
    async preparePdf(id: number, size: number, view: DocumentOutputOptions = {}) {
      const { archive: { document: model }, current } = await openPaper(id, size, view);
      const paper = await current.waitForPrintLayout?.();
      if (!paper) throw new Error("预览卷面未生成。");
      const page = model.appearance.page;
      const sheetCount = paper.querySelectorAll(PAPER_SHEETS).length;
      const pages = sheetCount > 0 ? normalizeOutputPages(view.pages, sheetCount) : undefined;
      const effectiveView = pages ? { ...view, pages } : { ...view, pages: undefined };
      const paginated = createChalkLeePaginatedPrintRoot(paper, page, effectiveView, { trimColumnFlow: true, printerScales: true });
      const printRoot = paginated ?? createChalkLeePrintRoot(paper, page, effectiveView, model);
      document.body.append(printRoot);
      document.documentElement.classList.add("chalklee-pdf-export");
      document.title = model.metadata.title;
      await Promise.all([document.fonts.ready, decodeChalkLeePrintImages(printRoot.querySelectorAll<HTMLImageElement>(PRINT_IMAGE_SELECTOR))]);
      // Release the editor's layout before Chromium lays out the PDF pages.
      // The mounted editor keeps the copied paper's blob URLs alive.
      editorHost.style.display = "none";
      void editorHost.offsetWidth;
      return { page, preparedPages: paginated ? pages?.length ?? sheetCount : undefined, printScale: paginated ? printScaleOf(paginated) : 1,
        ...(!paginated && pages ? { pageRanges: formatElectronPageRanges(pages) } : {}) };
    },
    /**
     * The page of each heading the contents lists, and of the solutions collected at the end, as the paper prints, and how
     * many columns each break to a later column goes on by.
     */
    async wordLayout(id: number, size: number, view: DocumentOutputOptions = {}) {
      const paper = await (await openPaper(id, size, view)).current.waitForPrintLayout?.();
      const columns = Array.from(paper?.querySelectorAll<HTMLElement>("[data-chalklee-column-start]") ?? [], start =>
        [start.dataset.nodeId!, start.nextElementSibling?.matches(".chalklee-column-page-skip") ? start.nextElementSibling.childElementCount : 0] as const);
      return Object.fromEntries([...columns, ...Array.from(paper?.querySelectorAll<HTMLElement>(".chalklee-toc-entry") ?? []).flatMap(entry => {
        const page = Number(entry.querySelector(".chalklee-toc-page-number")?.textContent), id = entry.dataset.heading;
        return id && page ? [[id === CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID ? DOCX_SOLUTIONS_ID : id, page] as const] : [];
      })]);
    },
    /** Lays a paper out and checks it, leaving what is printed of it to print(). */
    async load(id: number, size: number, view: DocumentOutputOptions = {}, includeHtml = true) {
      const { archive, current } = await openPaper(id, size);
      // The paper as the output shows it, as the switches under it put it, so a student's copy paginates without answers.
      current.showOutput?.(view);
      // A long paper can settle with only the visible range mounted.
      // Expand it through the print path before counting content or
      // checking images, including those on the last page.
      await current.waitForPrintLayout?.();
      await document.fonts.ready;
      await Promise.all([...document.querySelectorAll<HTMLImageElement>(".chalklee-editor img")].map(image => image.decode().catch(() => undefined)));
      await pause(700);
      // Read the pages once pagination has settled: two readings in a row agree.
      let layout = current.layoutReport?.() ?? null;
      for (let tries = 0; layout && tries < 10; tries++) {
        await pause(150);
        const next = current.layoutReport!();
        if (JSON.stringify(next) === JSON.stringify(layout)) break;
        layout = next;
      }
      const paper = document.querySelector<HTMLElement>(".chalklee-paper");
      if (!paper) throw new Error("预览卷面未生成。");
      // Rules of the design CSS that select nothing here: a change that left the page as it was shows up as one of them.
      const content = paper.querySelector(".chalklee-editor-content"), designCss = archive.document.appearance.design?.css;
      const unmatchedCss = designCss && content ? chalkLeeUnmatchedDesignSelectors(designCss, content) : [];
      const printRoot = createChalkLeePrintRoot(paper, archive.document.appearance.page, view, archive.document);
      document.body.append(printRoot); document.documentElement.classList.add("chalklee-pdf-export");
      document.title = archive.document.metadata.title;
      await document.fonts.ready; await pause(100);
      await Promise.all([...printRoot.querySelectorAll<HTMLImageElement>("img")].map(image => image.decode().catch(() => undefined)));
      const audit = auditImportRender(archive.document, inspectImportPrint(printRoot), view);
      const pictureBytes = archive.manifest.assets.reduce((sum, asset) => sum + asset.byteLength, 0);
      laidOut = { paper, page: archive.document.appearance.page, view, printRoot, pictureBytes };
      // Checking delivery needs the full paper, but no second copy of the print DOM to send back as HTML.
      if (!includeHtml) return { audit, layout, unmatchedCss };
      const html = printRoot.cloneNode(true) as HTMLElement;
      // The HTML describes what the preview shows, including when CSS hid a note or an answer in the stem.
      if (view.notes === false) html.querySelectorAll(".chalklee-question-note").forEach(note => note.remove());
      if (view.answers === false) {
        html.querySelectorAll(".chalklee-blank-answer, .chalklee-answer-in-bracket-front").forEach(answer => answer.remove());
        for (const attribute of ["data-answer-in-bracket", "data-answer-in-blank"]) {
          html.querySelectorAll(`[${attribute}]`).forEach(element => element.removeAttribute(attribute));
        }
      }
      // The author CSS is available through document_style_read. Keep the DOM
      // inspection budget for content rather than expanded scoped selectors.
      html.querySelectorAll("style[data-chalklee-design-sheet], style[data-chalklee-design-layout]").forEach(element => element.remove());
      // Keep the semantic number/score in the head, while removing its controls.
      html.querySelectorAll("button, .chalklee-question-settings, .chalklee-question-object-actions, .chalklee-question-actions, .chalklee-image-tools, .chalklee-image-resize-controls").forEach(element => element.remove());
      html.querySelectorAll("img").forEach(image => image.removeAttribute("src"));
      // Printing moves a table's header rows into <thead> so they repeat on every page. Show them
      // where the editor keeps them, so CSS chosen from this HTML matches on screen as well.
      html.querySelectorAll("[data-chalklee-table] > thead").forEach(head => { head.nextElementSibling?.prepend(...Array.from(head.children)); head.remove(); });
      const rendered = renderedByPage(html, paper);
      return { audit, layout, unmatchedCss, rendered };
    },
    /**
     * Prepares the paper load() laid out for printing, once: all of it, or of a long one the `asked` pages with those after
     * them (previewPagesToPrint). Returns the pages it holds when not all.
     */
    async print(asked?: number[]) {
      if (!laidOut) throw new Error("预览卷面未生成。");
      const { paper, page, view, printRoot, pictureBytes } = laidOut;
      laidOut = null;
      const draw = (pages?: number[]) => createChalkLeePaginatedPrintRoot(paper, page, { ...view, pages }, { trimColumnFlow: true });
      const count = paper.querySelectorAll(PAPER_SHEETS).length;
      let paginated = draw(asked), pages = paginated && asked && count ? [...new Set(asked)].sort((a, b) => a - b) : undefined;
      if (paginated && pages) {
        const more = previewPagesToPrint(pages, count, elementCount(paginated) / pages.length, pictureBytes), all = more.length === count;
        const larger = more.length > pages.length ? draw(all ? undefined : more) : null;
        if (larger && !tooLargeAPrint(elementCount(larger))) { paginated = larger; pages = all ? undefined : more; }
        else if (pages.length === count) pages = undefined;
      }
      if (paginated) {
        printRoot.replaceWith(paginated);
        await Promise.all(Array.from(paginated.querySelectorAll("img"), image => image.decode().catch(() => undefined)));
      }
      // As for a PDF export: the editor's own layout is let go before the pages are laid out.
      editorHost.style.display = "none";
      void editorHost.offsetWidth;
      return { page, pages: paginated ? pages : undefined };
    },
    /** `forOcr` renders each page as a conversion sends it to OCR; `measure` adds where everything on the page is. */
    async pages(id: number, size: number, selected: number[] = [], withText = false, forOcr = false, measure = false) {
      const task = getDocument({ data: await readInput(id, size), isEvalSupported: false, ...PDF_DECODERS });
      const pdf = await task.promise;
      try {
        const images: { page: number; dataUrl: string; text?: string; region?: PdfSourceRegion; measure?: PageMeasure }[] = [];
        for (const number of selected) {
          // Reading an original asks for its first pages without knowing how many there are.
          if ((withText || forOcr) && number > pdf.numPages) continue;
          if (!Number.isInteger(number) || number < 1 || number > pdf.numPages) throw new Error("预览页码无效。");
          const page = await pdf.getPage(number), original = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: forOcr ? importPdfPageImageScale(original.width, original.height) : 1500 / Math.max(original.width, original.height) });
          const canvas = document.createElement("canvas"); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
          await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise;
          if (forOcr) { images.push(...await ocrPageImages(page, number, canvas)); continue; }
          const text = withText ? (await page.getTextContent()).items.map(item => "str" in item ? `${item.str}${item.hasEOL ? "\n" : ""}` : "").join("").trim() : undefined;
          images.push({ page: number, dataUrl: canvas.toDataURL("image/png"), ...(withText ? { text } : {}), ...(measure ? { measure: measurePage(await measurePdfPage(page)) } : {}) });
        }
        return { count: pdf.numPages, images };
      } finally { await task.destroy(); }
    }
  };
  (window as any).__chalkleeImportPreview = api;
}
