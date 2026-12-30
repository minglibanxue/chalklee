import type { ChalkLeePageAppearance } from "@chalklee/format";
import type { DocumentOutputOptions } from "../../../shared/document/output";
import { alignChalkLeePageGaps, canRetainChalkLeeGapHeights, chalkLeePageSizePt, layoutUnits } from "./pagination";
import { chalkLeeHeadingAnchorOf } from "./headingAnchors";
import type { ColumnPages } from "./paperColumns";
import { preparePrintFragments, preparePrintShell, type PrintSheetContent } from "./printPageFragments";
import { chalkLeeElementScale } from "./viewport";

type ColumnRows = Pick<ColumnPages, "pitch" | "flowHeight" | "through" | "starts">;

const PRINT_ITEM = "data-chalklee-print-item";
const DESIGN_STYLES = "style[data-chalklee-design-layout], style[data-chalklee-design-sheet], style[data-chalklee-box-styles]";

/**
 * A matching output uses the editor's laid-out sheets, including continuations inside paragraphs and tables.
 * `printerScales`: the PDF printer shrinks the pages by the root's `data-print-scale` (see printScaleOf), so nothing in
 * them is transformed. A transformed paper prints as one form in the PDF, and macOS draws the gradients in a form as
 * if they were not scaled: a heading's fading band, a ring or a number in two colours lands out of place.
 */
export function createChalkLeePaginatedPrintRoot(
  paper: HTMLElement,
  page: ChalkLeePageAppearance,
  options: DocumentOutputOptions = {},
  { trimColumnFlow = false, printerScales = false, columnRows, columnSheets }: {
    trimColumnFlow?: boolean; printerScales?: boolean; columnRows?: ColumnRows; columnSheets?: Map<number, PrintSheetContent>
  } = {}
): HTMLElement | null {
  // The paper lays out the solutions collected at its end as they print (see solutionsAppendix.ts).
  if ((options.solutionPlacement === "end") !== paper.classList.contains("solutions-at-end")
    || (options.solutionPlacement === "end" ? options.solutionColumns ?? 1 : 1) !== Number(paper.dataset.solutionColumns ?? 1)
    || options.subquestionSolutions !== undefined && options.subquestionSolutions !== (paper.dataset.solutionsUnder ?? "together")
    || options.answers !== undefined && options.answers === paper.classList.contains("hide-answers")
    || options.analysis !== undefined && options.analysis === paper.classList.contains("hide-analysis")
    || options.answerSpace !== undefined && options.answerSpace === paper.classList.contains("hide-answer-space")
    || options.notes !== undefined && options.notes === paper.classList.contains("hide-notes") && paper.querySelector(".chalklee-question-note") !== null
    || options.aiMarks !== undefined && options.aiMarks === paper.classList.contains("hide-ai-marks") && paper.querySelector('[data-origin="ai"]') !== null) return null;
  const sheets = Array.from(paper.querySelectorAll<HTMLElement>(".chalklee-paper-sheets > .chalklee-paper-sheet"));
  if (!sheets.length) return null;
  const selected = options.pages?.length
    ? new Set(options.pages.filter(number => Number.isInteger(number) && number >= 1 && number <= sheets.length))
    : null;
  if (selected && !selected.size) return null;
  const copy = () => copyPrintSheets(paper, page, sheets, selected, trimColumnFlow, printerScales, columnRows, columnSheets);
  const content = paper.querySelector<HTMLElement>(".chalklee-editor-content");
  if (!content || Number(paper.dataset.columnCount || page.columnCount || 1) !== 1) return copy();
  const gaps = Array.from(content.querySelectorAll<HTMLElement>(".chalklee-page-gap"));
  if (!canRetainChalkLeeGapHeights(gaps) || paper.querySelector(DESIGN_STYLES) || !sheets[0].getBoundingClientRect().height) return copy();

  // The editor can retain subpixel differences between spacer heights. Start
  // printed sheets from the same margins regardless of the preceding edits:
  // line positions in a PDF can snap to different pixels across that fraction.
  const saved = gaps.map(gap => gap.style.cssText);
  const scroll = paper.closest<HTMLElement>(".chalklee-editor-scroll");
  const scrollTop = scroll?.scrollTop;
  try {
    // Transformed screen rectangles lose precision at the end of a book.
    // Measure from the same scroll origin when printing from any page.
    if (scroll && scrollTop) scroll.scrollTop = 0;
    for (const gap of gaps) {
      const metric = (name: string) => parseFloat(gap.style.getPropertyValue(`--chalklee-gap-${name}`)) || 0;
      gap.style.height = `${metric("mb") + metric("mt") + metric("band") + metric("open")}px`;
      gap.style.setProperty("--chalklee-gap-fill", "0px");
      gap.style.removeProperty("--chalklee-gap-total");
    }
    alignChalkLeePageGaps(paper, content, chalkLeePageSizePt(page).height * 4 / 3, chalkLeeElementScale(paper));
    return copy();
  } finally {
    gaps.forEach((gap, i) => { gap.style.cssText = saved[i]; });
    if (scroll && scrollTop !== undefined && scroll.scrollTop !== scrollTop) scroll.scrollTop = scrollTop;
  }
}

/**
 * On the screen a page break's blank covers what runs through it: a box's frame, an answer's ground, a table's lines. With
 * nothing behind it but the sheet, it is left clear, so a drawing under the text is whole to the foot of the page. Only
 * a page whose blank does cover something has the drawing over its margins as well.
 */
function clearPlainPageGaps(paper: HTMLElement, copy: HTMLElement, sheets: HTMLElement[]) {
  const covering = ".chalklee-box, .chalklee-question-object, [data-chalklee-region], .chalklee-group-solution, table";
  const copied = copy.querySelectorAll<HTMLElement>(".chalklee-page-gap"), covered = new Set<string>();
  paper.querySelectorAll<HTMLElement>(".chalklee-page-gap").forEach((gap, index) => {
    for (let around = gap.parentElement; around && !around.matches(".chalklee-editor-content"); around = around.parentElement) {
      if (!around.matches(covering)) continue;
      const question = around.matches(".chalklee-question-object:not([data-question-frame])") ? getComputedStyle(around) : null;
      if (question?.backgroundColor === "rgba(0, 0, 0, 0)" && question.backgroundImage === "none") continue;
      // The blank between two pages, numbered for the second: the foot of one and the head of the next.
      const number = Number(gap.dataset.page);
      for (const sheet of [sheets[number - 2], sheets[number - 1]]) if (sheet) covered.add(sheet.style.top);
      return;
    }
    copied[index].style.background = "none";
  });
  for (const drawing of copy.querySelectorAll<HTMLElement>('.chalklee-page-decoration[data-place="page"]:not([data-under])')) {
    if (!covered.has(drawing.style.top)) drawing.remove();
  }
}

/** How much the PDF printer shrinks a root made with `printerScales`; 1 for any other. */
export const printScaleOf = (root: HTMLElement) => Number(root.dataset.printScale) || 1;

function cleanPrintCopy(copy: HTMLElement) {
  copy.querySelectorAll(".chalklee-image-text").forEach(element => element.remove());
  for (const node of copy.querySelectorAll<HTMLElement>("[contenteditable]")) node.setAttribute("contenteditable", "false");
  for (const node of copy.querySelectorAll(".selected, .ProseMirror-selectednode, .is-editing, .has-caret, .is-answer-open")) {
    node.classList.remove("selected", "ProseMirror-selectednode", "is-editing", "has-caret", "is-answer-open");
  }
  for (const node of copy.querySelectorAll("[data-selected], [data-editing], [data-question-drop], [data-chalklee-active-cell]")) {
    for (const attr of ["data-selected", "data-editing", "data-question-drop", "data-chalklee-active-cell"]) node.removeAttribute(attr);
  }
  for (const image of copy.querySelectorAll<HTMLImageElement>("img[data-chalklee-print-src]")) image.src = image.dataset.chalkleePrintSrc!;
}

function copyPrintSheets(paper: HTMLElement, page: ChalkLeePageAppearance, sheets: HTMLElement[],
  selected: Set<number> | null, trimColumnFlow: boolean, printerScales: boolean, columnRows?: ColumnRows,
  columnSheets?: Map<number, PrintSheetContent>) {
  const lastSheetIndex = selected ? Math.max(...selected) - 1 : sheets.length - 1;
  const root = paper.ownerDocument.createElement("main");
  root.id = "chalklee-paginated-print-root";
  root.setAttribute("aria-label", "ChalkLee 打印内容");
  const size = chalkLeePageSizePt(page);
  const style = paper.ownerDocument.createElement("style");
  style.textContent = `@page { size: ${size.width}pt ${size.height}pt; margin: 0; }`;
  root.style.setProperty("--chalklee-print-width", `${size.width}pt`);
  root.style.setProperty("--chalklee-print-height", `${size.height}pt`);
  root.append(style);

  const copy = paper.cloneNode(true) as HTMLElement;
  // Remove both halves of the screen scaling before applying the printer's own layout density.
  copy.style.removeProperty("transform");
  copy.style.removeProperty("zoom");
  copy.removeAttribute("data-zoom");
  copy.removeAttribute("data-pristine");
  // The paper multiplies drawings over the page or its body into the text. A PDF viewer can draw a page that blends
  // out of place, its gradients and all (macOS does), so the print draws them plainly, as on paper: under the text, and
  // outside the body over the page breaks' blank as well (see running.css).
  const under = copy.querySelector(".chalklee-paper-sheets");
  for (const drawing of copy.querySelectorAll<HTMLElement>('.chalklee-page-decoration:is([data-place="page"], [data-place="content"])')) {
    const copied = drawing.cloneNode(true) as HTMLElement;
    copied.dataset.under = "true";
    under?.append(copied);
  }
  if (under?.querySelector("[data-under]")) clearPlainPageGaps(paper, copy, sheets);
  // Chromium lays out printed pages at a device scale of one. Reuse the screen's
  // layout grid (including fractional borders), then paint at the physical paper size.
  const density = Number(paper.dataset.layoutDensity) || paper.ownerDocument.defaultView?.devicePixelRatio || 1;
  // The whole root is laid out larger when the printer shrinks it back, the sheets with it; else the paper alone, drawn smaller.
  const zoomed = density !== 1 && printerScales;
  if (zoomed) {
    root.style.zoom = String(density);
    root.dataset.printScale = String(1 / density);
  } else if (density !== 1) {
    copy.style.zoom = String(density);
    copy.style.transform = `scale(${1 / density})`;
  }
  // A sheet's offset is in the paper's units; under a transform of its own it is drawn smaller with the paper.
  const offset = (length: string) => density === 1 || zoomed ? length : `${length} / ${density}`;
  // Locking the height of a fragmented paragraph or trimming the blocks
  // that balanced a preceding column changes every following break.
  const solutionFlow = paper.hasAttribute("data-solution-columns");
  if (!solutionFlow && sheets.length > 1 && Number(paper.dataset.columnCount || page.columnCount || 1) === 1) {
    preserveFormulaParagraphHeights(paper, copy, density);
  }
  cleanPrintCopy(copy);
  if (columnSheets) {
    // A partial editor can never supply a missing page from its live DOM.
    if (!selected || [...selected].some(page => !columnSheets.has(page - 1))) return null;
    for (const { content } of columnSheets.values()) {
      content.setAttribute("contenteditable", "false");
      cleanPrintCopy(content);
    }
  }

  const decorations = Array.from(copy.querySelectorAll(DESIGN_STYLES));
  root.append(...decorations);
  const sheetRange = sheets.map(sheet => sheet.getBoundingClientRect());
  const measured = sheetRange.length > 1 && sheetRange.every(sheet => sheet.height > 0);
  const singleColumn = Number(paper.dataset.columnCount || page.columnCount || 1) === 1;
  const canTrim = !decorations.length && measured && sheetRange.length >= 3;
  const hiddenRegions = [];
  if (paper.classList.contains("hide-answers")) hiddenRegions.push('[data-chalklee-region="answer"]');
  if (paper.classList.contains("hide-analysis")) hiddenRegions.push('[data-chalklee-region="analysis"]');
  if (paper.classList.contains("hide-notes")) hiddenRegions.push(".chalklee-question-note");
  if (paper.classList.contains("solutions-at-end")) hiddenRegions.push('.chalklee-question-object :is([data-chalklee-region="answer"], [data-chalklee-region="analysis"])');
  const hiddenRegionSelector = hiddenRegions.join(", ");
  const semanticSelector = ".chalklee-editor-content :is(h1, h2, h3, h4, h5, h6, a)";
  const semantics = Array.from(copy.querySelectorAll(semanticSelector));
  // A clipped heading or link must also be outside the PDF's structure and outline.
  // Visibility preserves its original layout and the numbering of later blocks.
  const semanticRects = Array.from(paper.querySelectorAll(semanticSelector))
    .map(node => Array.from(node.getClientRects()));
  // A sheet's copy can leave out earlier headings and links, so each is found by its own number rather than by its place.
  semantics.forEach((node, item) => node.setAttribute(PRINT_ITEM, String(item)));
  // The contents' entries lead to their headings, each on the first page that shows it.
  const anchors = new Map(copy.querySelector(".chalklee-toc-page")
    ? semantics.flatMap((node, item) => { const anchor = chalkLeeHeadingAnchorOf(node); return anchor ? [[item, anchor] as const] : []; }) : []);

  // Split the cleaned snapshot before the continuous-flow fallback starts
  // removing or resizing blocks. The editor itself stays mounted and untouched.
  const fragments = columnSheets ?? (measured && !solutionFlow
    ? preparePrintFragments(paper, copy, sheetRange, selected, decorations, hiddenRegionSelector) : undefined);
  const shell = fragments?.size ? preparePrintShell(paper, copy, sheetRange) : undefined;
  const needsFlow = measured && !solutionFlow && fragments?.size !== (selected?.size ?? sheets.length);
  const columnOffsets = needsFlow && !singleColumn && canTrim && trimColumnFlow && columnRows
    ? verifiedColumnOffsets(paper, copy, root, columnRows) : undefined;
  const startParagraphs = needsFlow && singleColumn ? prepareParagraphStarts(paper, copy, sheetRange) : undefined;
  const finishBlocks = needsFlow ? prepareCompletedPrintBlocks(paper, copy, sheetRange, density, singleColumn) : undefined;
  const prepareFormulas = needsFlow && canTrim && trimColumnFlow ? prepareOffSheetFormulas(paper, copy, sheetRange) : undefined;
  // Match the live nodes to the snapshot before stripping hidden descendants.
  // Keep the wrappers for spacing and leave authored selectors intact.
  if (trimColumnFlow && !decorations.length && hiddenRegionSelector) {
    for (const region of copy.querySelectorAll(hiddenRegionSelector)) region.replaceChildren();
  }
  const includeFlowThrough = needsFlow && (singleColumn || canTrim && trimColumnFlow)
    ? preparePrintFlow(paper, copy, sheetRange, !canTrim, columnOffsets) : undefined;
  for (let index = 0; index <= lastSheetIndex; index += 1) {
    const sheet = sheets[index];
    finishBlocks?.(index);
    startParagraphs?.(index);
    prepareFormulas?.(index);
    includeFlowThrough?.(index);
    if (selected && !selected.has(index + 1)) continue;
    const container = paper.ownerDocument.createElement("section");
    container.className = "chalklee-print-sheet";
    const fragment = fragments?.get(index);
    const sheetPaper = fragment ? shell!(index) : copy.cloneNode(true) as HTMLElement;
    if (fragment) {
      // Headers, page numbers and margin notes keep their original sheet coordinates.
      const surface = sheetPaper.querySelector<HTMLElement>(".chalklee-editor-surface")!;
      if (!fragment.window) surface.style.top = fragment.top == null ? sheet.style.top : `${fragment.top}px`;
      surface.style.clipPath = "none";
      surface.querySelector(".chalklee-editor-content")!.replaceWith(fragment.content);
    }
    // The sheet's offset is outside the inverse transform but participates in zoom. A book's left-hand page stands aside.
    sheetPaper.style.top = density === 1 || zoomed ? `-${sheet.style.top}` : `calc(-${offset(sheet.style.top)})`;
    // It stands to the left, by a negative offset that the copy takes back.
    if (sheet.style.left) sheetPaper.style.left = `calc(-1 * ${offset(sheet.style.left)})`;
    const surface = sheetRange[index];
    for (const node of sheetPaper.querySelectorAll<HTMLElement>(`[${PRINT_ITEM}]`)) {
      const item = Number(node.getAttribute(PRINT_ITEM)), rects = semanticRects[item];
      node.removeAttribute(PRINT_ITEM);
      if (!rects?.some(rect => rect.top < surface.bottom && rect.bottom > surface.top)) node.style.visibility = "hidden";
      else if (anchors.has(item)) {
        // The printer takes how far down the page a link leads before it shrinks the page, so the place it leads to is a
        // point of its own, that much nearer the top.
        const anchor = paper.ownerDocument.createElement("span");
        anchor.id = anchors.get(item)!;
        anchor.className = "chalklee-print-anchor";
        anchor.style.top = `${Math.max(0, (rects[0].top - surface.top) / surface.height) * 100 / (zoomed ? density : 1)}%`;
        container.append(anchor);
        anchors.delete(item);
      }
    }
    // The contents stands on its own pages alone, not in every page's copy of the paper with all its links.
    for (const contents of sheetPaper.querySelectorAll<HTMLElement>(".chalklee-toc-page")) {
      if (Math.abs(parseFloat(contents.style.top) - parseFloat(sheet.style.top)) > 1) contents.remove();
    }
    sheetPaper.querySelectorAll(".chalklee-paper-sheet").forEach((element, item) => {
      if (item !== index) element.remove();
    });
    container.append(sheetPaper);
    root.append(container);
  }
  return root;
}

/**
 * A sheet is a window on the whole flow. Once a block is entirely above that
 * window, its measured advance can stand in for its printed contents. Keep
 * the DOM for counters, sibling selectors, floats and column breaks. Never
 * constrain a visible block, or turn several column fragments into one box.
 */
function prepareCompletedPrintBlocks(paper: HTMLElement, copy: HTMLElement, sheets: readonly DOMRect[], density: number, singleColumn: boolean) {
  const view = paper.ownerDocument.defaultView;
  if (!view?.getComputedStyle) return;
  // The columns above a title across them are evened out by where their blocks can break, as a box's are.
  if (!singleColumn && copy.querySelector(".chalklee-editor-content > * + [data-across-columns]")) return;
  const selector = ".chalklee-editor-content :is(p, h1, h2, h3, h4, h5, h6, .node-question, .node-questionGroup, .node-box, [data-chalklee-region], .chalklee-group-solution)";
  const targets = copy.querySelectorAll<HTMLElement>(selector);
  const changes = sheets.map(() => [] as { block: HTMLElement; height: number }[]);
  const scale = chalkLeeElementScale(paper);
  const finished = new Map<Element, number>();
  paper.querySelectorAll<HTMLElement>(selector).forEach((block, index) => {
    // A box's columns are evened out by where their blocks can break: heights set on those would even them out otherwise.
    if (singleColumn && block.parentElement?.closest(".chalklee-box[data-box-columns] > .chalklee-box-content > [data-node-view-content-react]")) return;
    const rects = block.getClientRects?.();
    if (rects?.length !== 1 || !rects[0].height) return;
    const rect = rects[0];
    let lo = 1, hi = sheets.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sheets[mid].top >= rect.bottom) hi = mid;
      else lo = mid + 1;
    }
    if (lo === sheets.length) return;
    // Only descendants ending earlier than their parent need a separate
    // height, e.g. finished paragraphs in an analysis spanning several pages.
    const ancestor = block.parentElement?.closest(selector);
    // A framed question's margins can collapse through its wrapper. Giving
    // that wrapper a height changes the column breaks on subsequent sheets.
    const framed = !singleColumn && block.matches(".node-question, .node-questionGroup") && block.firstElementChild?.hasAttribute("data-question-frame");
    if (framed || ancestor && finished.get(ancestor) === lo) {
      finished.set(block, lo);
      return;
    }
    const style = view.getComputedStyle(block);
    if (!["block", "flow-root"].includes(style.display) || style.transform !== "none"
      || !["static", "relative"].includes(style.position) || style.float !== "none") return;
    // A fixed height would keep that space inside the block and draw up all that follows. Its paragraphs get theirs instead.
    if (spaceReachesBelow(block, style, view)) return;
    const height = layoutUnits(rect.height / scale * density) / density;
    if (height > 0) {
      finished.set(block, lo);
      changes[lo].push({ block: targets[index], height });
    }
  });
  return (index: number) => {
    for (const { block, height } of changes[index]) {
      block.style.setProperty("box-sizing", "border-box", "important");
      block.style.setProperty("height", `${height}px`, "important");
    }
  };
}

/** Whether space under the last thing in a block, such as a knowledge box's own, stands below the block itself. */
function spaceReachesBelow(block: HTMLElement, style: CSSStyleDeclaration, view: Window) {
  while (style.display === "block" && !parseFloat(style.paddingBottom) && !parseFloat(style.borderBottomWidth)
    && (style.overflowY || "visible") === "visible") {
    const last = (Array.from(block.children) as HTMLElement[]).findLast(child => {
      const { position, display } = view.getComputedStyle(child);
      return position !== "absolute" && position !== "fixed" && display !== "none";
    });
    if (!last) return false;
    const inner = view.getComputedStyle(last);
    if (inner.float !== "none" || inner.display.startsWith("inline")) return false;
    if (parseFloat(inner.marginBottom) > (parseFloat(style.marginBottom) || 0)) return true;
    block = last;
    style = inner;
  }
  return false;
}

/** A printer's font metrics can change the leading around inline formulas. Keep
 * each paragraph's advance so those differences cannot shift later pages. */
function preserveFormulaParagraphHeights(paper: HTMLElement, copy: HTMLElement, density: number) {
  const selector = ".chalklee-editor-content p:has([data-chalklee-inline-math])";
  const paragraphs = copy.querySelectorAll<HTMLElement>(selector);
  paper.querySelectorAll<HTMLElement>(selector).forEach((paragraph, index) => {
    const style = paper.ownerDocument.defaultView?.getComputedStyle?.(paragraph);
    if (style?.display !== "block") return;
    // Computed heights exclude the editor's transform and respect box-sizing.
    // Recover the layout unit lost when a fractional height is serialized.
    const height = layoutUnits(parseFloat(style.height) * density) / density;
    if (height > 0) paragraphs[index].style.height = `${height}px`;
  });
}

/** Preserve the measured box of an atomic formula when only its position can affect this sheet. */
function prepareOffSheetFormulas(paper: HTMLElement, copy: HTMLElement, sheets: readonly DOMRect[]) {
  const selector = ".chalklee-editor-content [data-chalklee-inline-math] .chalklee-math-render > .ML__latex > .ML__base";
  const bases = copy.querySelectorAll<HTMLElement>(selector);
  const scale = chalkLeeElementScale(paper);
  const replacements = sheets.map(() => [] as { current: HTMLElement; next: HTMLElement }[]);
  // Inline widths and baselines can end on half of a 1/64 CSS pixel.
  const cssPx = (value: number) => `${Math.round(value * 128) / 128}px`;
  paper.querySelectorAll<HTMLElement>(selector).forEach((base, index) => {
    const latex = base.parentElement!;
    const strut = latex.firstElementChild;
    // Scaled or multiline notation can depend on the width of its surrounding line.
    if (latex.parentElement!.style.zoom || !strut?.classList.contains("ML__strut")
      || latex.querySelector(".ML__align_environment, .ML__center_environment, .ML__eqnarray_environment, .ML__gather_environment, .ML__multiline_environment")) return;
    const rects = base.getClientRects();
    const rect = rects[0];
    if (rects.length !== 1 || !rect.width || !rect.height) return;
    const first = sheets.findIndex(sheet => sheet.bottom >= rect.top);
    const last = sheets.findLastIndex(sheet => sheet.top <= rect.bottom);
    if (first < 0 || last < first) return;
    const reveal = Math.max(0, first - 1);
    const retire = last + 2;
    if (!reveal && retire >= sheets.length) return;
    const style = paper.ownerDocument.defaultView?.getComputedStyle(base);
    if (!style || style.display !== "inline-block" || style.verticalAlign !== "baseline") return;
    const width = Number.parseFloat(style.width);
    const height = Number.parseFloat(style.height);
    if (!(width > 0 && height > 0)) return;

    const formula = bases[index];
    const placeholder = formula.cloneNode(false) as HTMLElement;
    placeholder.style.width = cssPx(width);
    placeholder.style.height = cssPx(height);
    // An empty inline-block's baseline is its bottom edge. Keep the MathLive strut baseline.
    placeholder.style.verticalAlign = cssPx((strut.getBoundingClientRect().bottom - rect.bottom) / scale);
    placeholder.style.visibility = "hidden";
    // Keep the glyphs on the sheets surrounding every fragment of the formula.
    if (reveal) {
      formula.replaceWith(placeholder);
      replacements[reveal].push({ current: placeholder, next: formula });
    }
    if (retire < sheets.length) replacements[retire].push({ current: formula, next: placeholder });
  });
  return (index: number) => {
    const changes = replacements[index];
    for (const { current, next } of changes) current.replaceWith(next);
    changes.length = 0;
  };
}

/** A long answer may contain every page break in the document. Preserve the
 * opening of the frame, but start its text at the paragraph carrying this gap.
 * Keep all sibling nodes so list counters and authored selectors still match. */
function prepareParagraphStarts(paper: HTMLElement, copy: HTMLElement, sheets: readonly DOMRect[]) {
  const view = paper.ownerDocument.defaultView;
  if (!view?.getComputedStyle) return;
  const selector = ".chalklee-editor-content [data-chalklee-region] > p:has(> span.chalklee-page-gap)";
  const targets = copy.querySelectorAll<HTMLElement>(selector);
  const scale = chalkLeeElementScale(paper);
  const starts = sheets.map(() => [] as { paragraph: HTMLElement; padding: number }[]);
  paper.querySelectorAll<HTMLElement>(selector).forEach((paragraph, index) => {
    const parent = paragraph.parentElement!;
    if (!paragraph.previousElementSibling || parent.querySelector("[data-image-layout^='wrap-']")) return;
    const gap = paragraph.querySelector<HTMLElement>(":scope > span.chalklee-page-gap")!;
    const page = Number(gap.dataset.page) - 1;
    if (!sheets[page] || gap.getBoundingClientRect().top >= sheets[page].top) return;
    const style = view.getComputedStyle(parent), text = view.getComputedStyle(paragraph);
    if (!["block", "flow-root"].includes(style.display) || text.display !== "block" || parseFloat(text.marginTop) !== 0) return;
    const padding = layoutUnits((paragraph.getBoundingClientRect().top - parent.getBoundingClientRect().top) / scale - parseFloat(style.borderTopWidth));
    if (padding > 0) starts[page].push({ paragraph: targets[index], padding });
  });
  const moved = new Set<Element>();
  return (index: number) => {
    for (const { paragraph, padding } of starts[index]) {
      const parent = paragraph.parentElement;
      if (!parent) continue; // A hidden solution may have been emptied in the copy.
      for (let block = paragraph.previousElementSibling; block && !moved.has(block); block = block.previousElementSibling) {
        moveBeforeSheet(block as HTMLElement);
        moved.add(block);
      }
      parent.style.setProperty("padding-top", `${padding}px`, "important");
    }
  };
}

function moveBeforeSheet(block: HTMLElement) {
  block.style.setProperty("position", "absolute", "important");
  block.style.setProperty("visibility", "hidden", "important");
}

/** A row can restart only where the screen and the untrimmed print agree.
 * Print styles can move a paragraph across a column even if the final page
 * count is unchanged. Check the cleaned copy before touching its formulas. */
function verifiedColumnOffsets(paper: HTMLElement, copy: HTMLElement, root: HTMLElement, rows: ColumnRows) {
  const original = paper.querySelector<HTMLElement>(".chalklee-editor-content");
  const flow = copy.querySelector<HTMLElement>(".chalklee-editor-content");
  if (!original || !flow || rows.starts.length < 2 || rows.through !== original.childElementCount
    || rows.through !== flow.childElementCount || paper.hasAttribute("data-heading-numbering")
    || original.querySelector('[data-chalklee-list="ordered"]')) return;
  // In particular, the print root sizes borderless table cells differently.
  // Share the print styles and scale without installing @page on the editor.
  const host = root.cloneNode(false) as HTMLElement;
  host.inert = true;
  Object.assign(host.style, { display: "block", position: "fixed", inset: "0", contain: "strict", opacity: "0", pointerEvents: "none" });
  const density = printScaleOf(root);
  if (density !== 1) host.style.transform = `scale(${density})`;
  const sheet = paper.ownerDocument.createElement("section");
  sheet.className = "chalklee-print-sheet";
  sheet.append(copy);
  host.append(sheet);
  paper.ownerDocument.body.append(host);
  try {
    const live = original.getBoundingClientRect(), output = flow.getBoundingClientRect();
    const scale = chalkLeeElementScale(paper);
    const offsets = new Map<number, number>();
    for (const { index, page } of rows.starts) {
      if (!index) continue;
      const atStart = (block: Element, box: DOMRect, zoom: number) => {
        const first = block.getClientRects()[0];
        return first && Math.abs((first.left - box.left) / zoom) < .02
          && Math.abs((first.top - box.top) / zoom - page * rows.pitch) < .02;
      };
      if (!atStart(original.children[index], live, scale) || !atStart(flow.children[index], output, 1)) continue;
      // Fill the actual columns so the browser rounds each row and gap as
      // it does in a full print. A single top padding shifts later baselines.
      offsets.set(index, page * rows.flowHeight);
    }
    return offsets;
  } finally {
    copy.remove();
    host.remove();
  }
}

/**
 * Restart from the closest measured top-level gap. Authored styles can depend on
 * children, sibling indices and the end of the flow. Keep that tree intact and
 * move the prefix out of flow. Plain documents can discard distant content too.
 */
function preparePrintFlow(paper: HTMLElement, copy: HTMLElement, sheets: readonly DOMRect[], preserveTree: boolean, offsets?: Map<number, number>) {
  const original = paper.querySelector<HTMLElement>(".chalklee-editor-content");
  const flow = copy.querySelector<HTMLElement>(".chalklee-editor-content");
  if (!original || !flow || original.childElementCount !== flow.childNodes.length) return;
  const tops = Array.from(original.children, block => block.getBoundingClientRect().top);
  const starts = offsets ? [...offsets.keys()] : printFlowStarts(paper, original, tops);
  if (preserveTree && !starts.length) return;
  const blocks = Array.from(flow.childNodes) as HTMLElement[];
  if (!preserveTree) flow.replaceChildren();
  const before = paper.ownerDocument.createElement("div");
  let included = 0, replaced = 0;
  return (sheetIndex: number) => {
    if (!preserveTree) {
      const next = sheets[sheetIndex + 1];
      // The question spacing rules can look past two pagination widgets.
      const end = next ? Math.min(blocks.length, tops.findLastIndex(top => top < next.bottom) + 4) : blocks.length;
      while (included < end) flow.append(blocks[included++]);
    }
    const start = sheetIndex && starts.findLast(index => tops[index] < sheets[sheetIndex].top);
    if (!start || start <= replaced) return;
    for (; replaced < start; replaced += 1) {
      const block = blocks[replaced];
      if (preserveTree) moveBeforeSheet(block);
      else block.replaceWith(printFlowOutline(block));
    }
    const height = offsets?.get(start) ?? layoutUnits((tops[start] - original.getBoundingClientRect().top) / chalkLeeElementScale(paper));
    if (preserveTree) {
      flow.style.setProperty("padding-top", `${height}px`, "important");
      return;
    }
    before.style.cssText = `height:${height}px;margin:0;padding:0;border:0`;
    if (before.parentNode !== flow) flow.prepend(before);
  };
}

/** Blocks a sheet's copy can begin with: spacers between top-level blocks. Nothing collapses into a spacer's box. */
function printFlowStarts(paper: HTMLElement, content: HTMLElement, tops: readonly number[]): number[] {
  const surface = content.parentElement, view = paper.ownerDocument.defaultView;
  const style = surface && view?.getComputedStyle?.(surface);
  if (!view || !style || Number(paper.dataset.columnCount || 1) !== 1) return [];
  // The first block's margin can move the whole flow down. Without the block there would be no such margin.
  const surfaceTop = surface.getBoundingClientRect().top
    + (parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth)) * chalkLeeElementScale(paper);
  if (!(Math.abs(content.getBoundingClientRect().top - surfaceTop) < .02)) return [];
  // A float can change the available line width only while it crosses the cut.
  const floats = Array.from(content.querySelectorAll<HTMLElement>("[data-image-layout^='wrap-']"), image => {
    const rect = image.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom + (parseFloat(view.getComputedStyle(image).marginBottom) || 0) * chalkLeeElementScale(paper) };
  });
  return tops.flatMap((top, index) => {
    const block = content.children[index];
    if (!index || !block.matches("span.chalklee-page-gap, p:has(> span.chalklee-page-gap)")) return [];
    if (block.matches("p") && parseFloat(view.getComputedStyle(block).marginTop) !== 0) return [];
    return floats.some(float => !Number.isFinite(float.bottom) || float.top < top && float.bottom > top) ? [] : [index];
  });
}

/** The block without its contents or size: it still counts in heading and list numbers and for the rules on siblings. */
function printFlowOutline(block: HTMLElement): HTMLElement {
  const outline = block.cloneNode(false) as HTMLElement;
  outline.removeAttribute(PRINT_ITEM);
  for (const [name, value] of Object.entries({ position: "absolute", visibility: "hidden", width: "0", height: "0", overflow: "hidden" })) {
    outline.style.setProperty(name, value, "important");
  }
  return outline;
}
