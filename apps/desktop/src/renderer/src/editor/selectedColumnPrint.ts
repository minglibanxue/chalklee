import type { ChalkLeeDocument } from "@chalklee/format";
import type { Editor } from "@tiptap/core";
import { normalizeOutputPages, type DocumentOutputOptions } from "../../../shared/document/output";
import { chalkLeeDesignLayoutCss } from "./designLayout";
import { pageContentHeightPx } from "./pageView";
import { createChalkLeePaginatedPrintRoot } from "./paginatedPrint";
import { chalkLeeColumnLayout } from "./pagination";
import { columnPrintRanges } from "./paperColumns";
import { createPaperMeasurer } from "./paperMeasurement";
import { measuredPrintColumns } from "./paperPagination";
import { paperRange } from "./paperRange";
import { paperViewport } from "./paperViewport";
import type { PrintSheetContent } from "./printPageFragments";

/** Render sparse, independent sheets with real print assets. The editing
 * view stays on the reader's range, including its selection and history. */
export async function prepareSelectedColumnPrint(editor: Editor, layout: ChalkLeeDocument,
  options: DocumentOutputOptions, printerScales: boolean, waitForPrintLayout: (keepRange: boolean) => Promise<HTMLElement>) {
  const pages = measuredPrintColumns(editor);
  if (!pages) return;
  const { count, doc, offsets, hints } = pages;
  const selected = normalizeOutputPages(options.pages, count);
  // Each range needs its own layout pass. Dense selections are cheaper in one flow.
  if (!selected || selected.length * 4 > count) return;
  const ranges = columnPrintRanges(pages, selected);
  if (!ranges) return;
  const current = () => measuredPrintColumns(editor) === pages && pages.count === count;
  const restore = paperViewport(editor)!.showAllPages(true);
  let batch: ReturnType<typeof createPaperMeasurer> | undefined;
  let retained = false;
  try {
    const paper = await waitForPrintLayout(true);
    if (!current() || paper.matches(".solutions-at-end, [data-heading-numbering], [data-column-layout-pending]")
      || paper.querySelector("style[data-chalklee-box-styles], .chalklee-image-node:is(.is-resizing, .is-drag-source)")
      || paper.querySelectorAll(".chalklee-paper-sheets > .chalklee-paper-sheet").length !== count) return;
    const height = pageContentHeightPx(layout);
    const columns = chalkLeeColumnLayout(layout.appearance.page);
    const step = (columns.widthPt + columns.gapPt) * 4 / 3;
    const columnSheets = new Map<number, PrintSheetContent>();
    const scope = paper.dataset.chalkleeDesign;
    const labels: string[] = [];
    for (const { index, from, to } of ranges) {
      const range = paperRange(doc, from, to);
      batch ??= createPaperMeasurer(editor, range.doc, "print");
      const scale = await batch.readRange(range.doc, height, current, true);
      if (!scale || !current()) return;
      const { content, measure } = batch;
      if (content.querySelector('[data-chalklee-list="ordered"], h1, h2, h3, h4, h5, h6')) return;
      // A different first-child rule or a rewrapped picture could move a
      // question. Check its column and offset before accepting the cut.
      const box = content.getBoundingClientRect();
      for (let i = from; i < to; i++) {
        const block = measure.view.nodeDOM(offsets[i] - range.offset);
        if (!(block instanceof HTMLElement)) return;
        const rects = Array.from(block.getClientRects());
        if (!rects.length || rects.some(r => (r.bottom - box.top) / scale > height + .5)) return;
        const column = Math.round((rects[0].left - box.left) / scale / step);
        const prefix = column * pages.flowHeight / columns.count + (rects[0].top - box.top) / scale;
        if (Math.abs(prefix - hints[i].prefix!) > .5) return;
      }
      if (scope) labels.push(chalkLeeDesignLayoutCss(content, scope));
      const copy = content.cloneNode(true) as HTMLElement;
      copy.style.removeProperty("position");
      // Chromium only paints a rule between occupied columns. Keep the
      // breaks up to the last column even though the next sheet is absent.
      const empty = hints[to - 1].skips?.[0]?.emptyColumns ?? 0;
      if (empty > 1) {
        const skip = document.createElement("span");
        skip.className = "chalklee-column-page-skip";
        skip.setAttribute("aria-hidden", "true");
        for (let i = 0; i < empty; i++) skip.append(document.createElement("span"));
        copy.append(skip);
      }
      columnSheets.set(index, { content: copy, top: index * pages.pitch });
    }
    // Keep the URLs for all printed ranges alive, but never clone the hidden
    // measurement surface into the paper or the page headers.
    batch!.content.parentElement!.remove();
    const root = createChalkLeePaginatedPrintRoot(paper, layout.appearance.page, { ...options, pages: selected },
      { printerScales, columnSheets });
    if (!root) return;
    const sheet = root.querySelector("style[data-chalklee-design-layout]");
    if (sheet) sheet.textContent = labels.join("\n");
    retained = true;
    return { paper, root, count, finish: batch!.destroy };
  } finally {
    restore();
    if (!retained) batch?.destroy();
  }
}
