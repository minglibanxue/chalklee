import { previousChalkLeeFigureParagraph } from "./figureFlow";
import { chalkLeeImageRowRange } from "./imagePairs";
import { chalkLeeFlowTextPositions } from "./flowTextPositions";
import { chalkLeeFormulaBreaks } from "./formulaBreaks";
import { renderChalkLeeMathMarkup } from "./mathMarkup";
import { chalkLeeClosingKeepWithNext, chalkLeeHeldQuestionLeadIns, chalkLeeMaterialTitles, chalkLeeQuestionLeadInRun, chalkLeeSharedChoiceLeadIns, chalkLeeQuestionLeadIns, type ChalkLeeLeadInHold } from "./closingFlow";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { chalkLeeParagraphLook, chalkLeeStyleSelector, type ChalkLeePageAppearance, type ChalkLeeStyleTable, type ChalkLeeDocument } from "@chalklee/format";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { PAPER_LAYOUT_DENSITY } from "./viewport";
import { chalkLeeTrailingBlankLines, chooseChalkLeeBlankPages, withoutChalkLeeBlankPages } from "./trailingBlankPages";
import { setChalkLeeColumnPageBreaks, setChalkLeePageGaps, type ChalkLeeColumnSkip, type ChalkLeePageGapFrame, type ChalkLeePageGapSpec } from "./extensions/pageGaps";
import { chalkLeeColumnLayout, chalkLeeColumnPageCount, chalkLeeColumnsRemaining, chalkLeeNodeEndPositionAt, chalkLeeNodeStartPositionAt, keepChalkLeeHeadingsWithNext, keepChalkLeeOptionMarkersWithContent, keepChalkLeeShortGroupsTogether, measureChalkLeeGapHeightAbove, mergeChalkLeeFlowLines, paginateChalkLeeFlow, syncChalkLeeMatchingPaginationLayout, tableRowBreakAvailability, type ChalkLeeFlowOpening, type ChalkLeePaginationFlowItem, type ChalkLeeRepeatedTableHeader } from "./pagination";
import { pageSizePx, pageContentHeightPx } from "./pageView";
import { chalkLeeFramedRoom, chalkLeeRoomGapFill, chalkLeeRoomView } from "./questionRoomStyle";
import { chalkLeeSubquestionRowBottom, chalkLeeSubquestionRowElements, chalkLeeSubquestionsShownBesideStem, fitChalkLeeSubquestionColumns } from "./subquestionColumns";
import { keepChalkLeeFrameEdges, keepChalkLeeFrameOpeningsTogether, keepChalkLeeNotesWithQuestions, keepChalkLeeQuestionStartsTogether } from "./pagination";
import { fitChalkLeeEquals } from "./equalsLayout";
import { fitChalkLeeSolutionLabels } from "./solutionLabelWidths";
import { fitChalkLeeTabStops } from "./tabStops";
import { chalkLeeColumnPieces, chalkLeeColumnSteps, chalkLeeEvenColumnHeight, type ChalkLeeColumnPiece } from "./columnSteps";
import { isChalkLeePlainParagraph, chalkLeeEditedTopLevelText, chalkLeeEditedInlineImageStem, chalkLeeEditedTopLevelStem, keepChalkLeeQuestionOpeningsTogether, measureWithoutChalkLeePageGaps, replaceChalkLeeFlowRanges } from "./pagination";

const PAGINATION_TEXT_EXCLUSIONS = [
  ".chalklee-page-gap",
  ".chalklee-question-object-head",
  // The solutions collected at the end of the paper are read only, but their text is laid out as the rest of it.
  "[contenteditable='false']:not([data-chalklee-output-appendix])",
  // Their headings are drawn around what the document holds, and measured with the solutions they open.
  "[data-chalklee-output-appendix] > h2",
  ".chalklee-print-solution-entry > :is(h3, h4)",
  "[data-linked-placeholder='true']",
  "[data-pagination-keep-together='true']",
  ".chalklee-question-object.group[data-question-role='matching']:not([data-pagination-overflow='true'])",
  "[data-chalklee-table]",
  "[data-chalklee-answer-lines]",
  "[data-chalklee-image]",
  "[data-chalklee-block-math]"
].join(",");

const PAGINATION_ATOMS = [
  "[data-pagination-keep-together='true']",
  ".chalklee-question-object.group[data-question-role='matching']:not([data-pagination-overflow='true'])",
  "[data-chalklee-table]",
  "[data-chalklee-image]",
  "[data-chalklee-graphic]",
  "[data-chalklee-block-math]",
  "[data-chalklee-inline-math]",
  "[data-chalklee-answer-line]",
  "p[data-node-id]:empty"
].join(",");

/**
 * Keep a formula that is wider than a whole text line on the paper: one in a line of text goes on to the next line after
 * its equals and inequality signs, as printed mathematics breaks, and only a part still wider than a line, or a formula
 * with nothing to break at, is made smaller.
 */
export function fitChalkLeeWideFormulas(content: HTMLElement, scale: number, columnRange = false) {
  const changes: { render: HTMLElement; zoom: string }[] = [];
  // Broken once all are measured: a book with a hundred wide formulas was laid out again after each.
  const breaks: { render: HTMLElement; parts: string[]; available: number }[] = [];
  // Label insets affect both the widths of subquestion columns and the space for formulas.
  let broken = fitChalkLeeSolutionLabels(content);
  if (fitChalkLeeSubquestionColumns(content, scale)) broken = true;
  if (fitChalkLeeEquals(content, scale)) broken = true;
  const paragraphWidths = new Map<HTMLElement, { width: number; padding: number; indent: number }>();
  const horizontalPadding = (style: CSSStyleDeclaration) => parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  for (const render of content.querySelectorAll<HTMLElement>(".chalklee-math-render")) {
    const formula = render.parentElement!;
    // Option layout already measures whole formulas to decide how many choices fit on a row.
    const paragraph = formula.matches("[data-chalklee-block-math]") ? formula
      : formula.closest<HTMLElement>("p, h1, h2, h3, h4, h5, h6, .chalklee-answer-line");
    if (!paragraph || paragraph.closest("[data-chalklee-option]")) continue;
    // Overlapping ranges can revisit the same formula several times during
    // one column layout. A second fit of its freshly split pieces would make
    // this paragraph shorter than in a single pass over the whole paper.
    if (columnRange && render.hasAttribute("data-broken")) continue;
    const parts = render.hasAttribute("data-broken") ? [...render.querySelectorAll<HTMLElement>(":scope > .chalklee-math-piece")] : [render];
    const widths = parts.map(part => {
      const shown = part.getBoundingClientRect().width / scale;
      return { part, shown, width: shown / (Number(part.style.zoom) || 1) };
    });
    if (!widths.some(({ width }) => width)) continue;
    let dimensions = paragraphWidths.get(paragraph);
    if (!dimensions) {
      const rect = paragraph.getClientRects()[0];
      if (!rect) continue;
      const style = getComputedStyle(paragraph);
      dimensions = { width: rect.width / scale, padding: horizontalPadding(style), indent: Math.max(0, parseFloat(style.textIndent)) };
      paragraphWidths.set(paragraph, dimensions);
    }
    const padding = dimensions.padding + (paragraph === formula ? 0 : horizontalPadding(getComputedStyle(formula)));
    const available = dimensions.width - padding - dimensions.indent;
    if (paragraph !== formula && parts[0] === render && available > 0 && widths[0].width > available) {
      const pieces = chalkLeeFormulaBreaks(render.getAttribute("aria-label") ?? "");
      if (pieces.length > 1) { breaks.push({ render, parts: pieces, available }); continue; }
    }
    for (const { part, shown, width } of widths) {
      if (!width) continue;
      const zoom = available > 0 && width > available ? String(Math.floor(available / width * 1000) / 1000) : "";
      // A zoomed formula lays out in whole layout units, so it measures a little differently: after 0.997 the next pass
      // asked for 0.996 and then 0.997 again, and every pagination counted as a change. Keep a zoom within half a
      // percent of the one wanted while the formula fits, to a fraction of a pixel.
      const current = part.style.zoom;
      if (current && current !== zoom && shown < available + .5 && Math.abs(Number(zoom || 1) - Number(current)) < .005) continue;
      if (current !== zoom) changes.push({ render: part, zoom });
    }
  }
  for (const { render, zoom } of changes) render.style.zoom = zoom;
  for (const { render, parts } of breaks) breakPaperFormula(render, parts);
  // A page may never get a second pass. Fit oversized terms before
  // recording the height, both in a range and in the full print layout.
  if (breaks.length) {
    const oversized: { piece: HTMLElement; zoom: string }[] = [];
    for (const { render, available } of breaks) {
      for (const piece of render.querySelectorAll<HTMLElement>(":scope > .chalklee-math-piece")) {
        const width = piece.getBoundingClientRect().width / scale;
        if (width > available) oversized.push({ piece, zoom: String(Math.floor(available / width * 1000) / 1000) });
      }
    }
    for (const { piece, zoom } of oversized) piece.style.zoom = zoom;
  }
  if (breaks.length) broken = true;
  // Last: a tab makes room for the formulas after it as they are now drawn.
  return fitChalkLeeTabStops(content, scale) || broken || changes.length > 0;
}

/** Draws a formula as its parts, with a place to break between each; the formula's text is its label. */
function breakPaperFormula(render: HTMLElement, parts: string[]) {
  render.style.zoom = "";
  render.setAttribute("data-broken", "");
  render.replaceChildren(...parts.flatMap((part, index) => {
    const piece = render.ownerDocument.createElement("span");
    piece.className = "chalklee-math-piece";
    piece.setAttribute("aria-hidden", "true");
    piece.innerHTML = renderChalkLeeMathMarkup(part);
    return index ? [render.ownerDocument.createElement("wbr"), piece] : [piece];
  }));
}

type ColumnFit = { index: number; latex: string; zoom: string; pieces?: string[] };

/** Keep only the changes made at column width. A fresh mount can draw the
 * same equations without a synchronous layout for every question. */
export function measuredColumnFit(block: HTMLElement): ColumnFit[] | "measure" | undefined {
  if (!block.querySelector(".chalklee-math-render:is([data-broken], [style*='zoom']), .chalklee-tab")) return;
  if (block.querySelector(".chalklee-tab, [data-equals-sign]")) return "measure";
  const changes: ColumnFit[] = [];
  block.querySelectorAll<HTMLElement>(".chalklee-math-render").forEach((render, index) => {
    const pieces = render.hasAttribute("data-broken")
      ? Array.from(render.querySelectorAll<HTMLElement>(":scope > .chalklee-math-piece"), part => part.style.zoom) : undefined;
    if (pieces || render.style.zoom) changes.push({ index, latex: render.getAttribute("aria-label") ?? "", zoom: render.style.zoom, pieces });
  });
  return changes;
}

export function restoreColumnFit(block: HTMLElement, changes: ColumnFit[]) {
  const renders = block.querySelectorAll<HTMLElement>(".chalklee-math-render");
  if (changes.some(({ index, latex }) => renders[index]?.getAttribute("aria-label") !== latex)) return false;
  for (const { index, latex, zoom, pieces } of changes) {
    const render = renders[index];
    if (pieces) {
      breakPaperFormula(render, chalkLeeFormulaBreaks(latex));
      render.querySelectorAll<HTMLElement>(":scope > .chalklee-math-piece").forEach((part, i) => {
        if (pieces[i]) part.style.zoom = pieces[i];
      });
    } else render.style.zoom = zoom;
  }
  return true;
}

// Page breaks map through edits in an unbroken question or a single line of text when
// the edit preserves its geometry. Other blocks use measured pagination.
type IntactBlockGeometry = { top: number; left: number; width: number; height: number; bodyHeight: number; lineTop?: number };
export type IntactBlockMeasurements = {
  blocks: WeakMap<HTMLElement, IntactBlockGeometry>;
  width: number;
  fontsReady: Promise<FontFaceSet>;
};

function intactQuestion(host: HTMLElement) {
  const question = host.matches(".chalklee-question-object") ? host
    : host.querySelector<HTMLElement>(":scope > .chalklee-question-object");
  if (!question || question.classList.contains("group") || question.dataset.linkedPlaceholder === "true"
    || question.dataset.paginationKeepTogether !== "true" && question.dataset.paginationKeepBody !== "true"
    || question.querySelector(".chalklee-page-gap, .chalklee-page-repeat-header, [data-chalklee-page-break], [data-chalklee-image]:not([data-image-layout='inline']), [data-chalklee-table], [data-chalklee-graphic], .chalklee-box, [data-chalklee-answer-lines]")) return;
  return question;
}

function intactQuestionGeometry(host: HTMLElement, contentRect: DOMRect, scale: number): IntactBlockGeometry | undefined {
  const question = intactQuestion(host);
  if (!question) return;
  const bounds = host.getBoundingClientRect(), rect = question.getBoundingClientRect();
  if (!bounds.height || !bounds.width) return;
  const solution = question.dataset.paginationKeepBody === "true" ? chalkLeeQuestionSolutions(question)[0] : undefined;
  const bodyHeight = solution ? (solution.getBoundingClientRect().top - rect.top) / scale : rect.height / scale;
  return { top: (bounds.top - contentRect.top) / scale, left: (bounds.left - contentRect.left) / scale,
    width: bounds.width / scale, height: bounds.height / scale, bodyHeight };
}

// A paragraph or heading can change width within one line without changing where any page
// starts. Keep the vertical glyph bounds as well as the block, since fallback fonts differ.
function singleLineTextGeometry(host: HTMLElement, contentRect: DOMRect, scale: number, range: Range): IntactBlockGeometry | undefined {
  if (host.childNodes.length !== 1) return;
  const body = host.firstElementChild?.matches(".chalklee-heading-text") ? host.firstElementChild : host;
  const text = body.firstChild;
  if (body.childNodes.length !== 1 || text?.nodeType !== Node.TEXT_NODE || !text.textContent?.trim()) return;
  range.selectNodeContents(text);
  const lines = range.getClientRects();
  if (lines.length !== 1 || !lines[0].height || !lines[0].width) return;
  const rect = host.getBoundingClientRect(), line = lines[0];
  return { top: (rect.top - contentRect.top) / scale, left: (rect.left - contentRect.left) / scale,
    width: rect.width / scale, height: rect.height / scale, bodyHeight: line.height / scale, lineTop: (line.top - rect.top) / scale };
}

export function rememberIntactBlocks(content: HTMLElement, scale: number): IntactBlockMeasurements | undefined {
  const fonts = content.ownerDocument.fonts;
  // The flow cache is created only for a loaded, single-column paper without
  // wrapped or paired pictures. Reuse the bounds just captured after alignment.
  const displayed = flowMeasurements.get(content)?.flow?.displayed;
  if (fonts.status !== "loaded" || !displayed && content.querySelector("[data-image-layout^='wrap-'], .chalklee-image-pair-row")) return;
  const rect = content.getBoundingClientRect();
  const blocks = new WeakMap<HTMLElement, IntactBlockGeometry>();
  const range = content.ownerDocument.createRange();
  const measure = (host: HTMLElement) => {
    const geometry = host.matches("p,h1,h2,h3,h4,h5,h6")
      ? singleLineTextGeometry(host, rect, scale, range) : intactQuestionGeometry(host, rect, scale);
    if (geometry) blocks.set(host, geometry);
  };
  const viewport = content.ownerDocument.defaultView?.innerHeight;
  if (displayed && viewport && displayed.blocks.length >= 128) {
    // This shortcut only avoids reflow on the next unchanged-height edit.
    // A distant edit without a sample still goes through measured pagination.
    for (const { host, bounds } of displayed.blocks) {
      if (bounds.top + bounds.height >= -viewport && bounds.top <= 2 * viewport) measure(host);
    }
  } else {
    for (const host of content.children) if (host instanceof HTMLElement) measure(host);
  }
  return { blocks, width: rect.width / scale, fontsReady: fonts.ready };
}

/** Compare the edited block to the layout in which its current breaks were placed. */
export function intactBlockEditKeepsPagination(editor: Editor, content: HTMLElement, scale: number,
  previous: ProseMirrorNode, measured: IntactBlockMeasurements): boolean {
  const fonts = content.ownerDocument.fonts;
  if (fonts.status !== "loaded" || fonts.ready !== measured.fontsReady) return false;
  const state = editor.state;
  const pos = state.selection.$from.depth === 1 ? chalkLeeEditedTopLevelText(previous, state.doc)
    : chalkLeeEditedTopLevelStem(previous, state.doc) ?? chalkLeeEditedInlineImageStem(previous, state.doc);
  if (pos === null) return false;
  const host = editor.view.nodeDOM(pos);
  if (!(host instanceof HTMLElement) || host.parentElement !== content) return false;
  const before = measured.blocks.get(host);
  if (!before || fitChalkLeeWideFormulas(host, scale)) return false;
  const rect = content.getBoundingClientRect();
  // Chromium measures at 1/64 CSS pixel precision. Compare unscaled geometry,
  // tolerating only floating-point noise from a transform or scroll offset.
  const unchanged = (a: number, b: number) => Math.abs(a - b) < .01;
  if (!unchanged(rect.width / scale, measured.width)) return false;
  const after = before.lineTop === undefined ? intactQuestionGeometry(host, rect, scale)
    : singleLineTextGeometry(host, rect, scale, content.ownerDocument.createRange());
  return Boolean(after && unchanged(before.top, after.top) && unchanged(before.left, after.left)
    && unchanged(before.width, after.width) && unchanged(before.height, after.height) && unchanged(before.bodyHeight, after.bodyHeight)
    && unchanged(before.lineTop ?? 0, after.lineTop ?? 0));
}

/** Use the same selectors as the paper. A break at the first line of a stem or a solution
 * moves its number or label with it. Options sharing a row start together. */
function stylePagination(editor: Editor, content: HTMLElement) {
  const table: ChalkLeeStyleTable | undefined = editor.state.doc.attrs.runtimeLayout?.styles;
  const before = new Map<number, HTMLElement>();
  const keep = new Set<HTMLElement>();
  const page = editor.state.doc.attrs.runtimePage as ChalkLeePageAppearance | null, inColumns = !!page && chalkLeeColumnLayout(page).count > 1;
  const add = (element: HTMLElement) => {
    let block = element;
    const question = element.closest<HTMLElement>(".chalklee-question-object");
    const region = element.closest<HTMLElement>("[data-chalklee-region]");
    const options = element.closest<HTMLElement>("[data-chalklee-options]");
    if (options) block = options;
    else if (region && region.firstElementChild === element) {
      block = question && (region.dataset.chalkleeRegion === "stem" || region.dataset.chalkleeRegion === "material") ? question : region;
    }
    if (block.matches(".chalklee-question-object") && block.closest("[data-chalklee-subquestions]")) return;
    const type = block === options ? "optionGroup"
      : block !== region ? undefined
      : region.dataset.chalkleeRegion === "answer" ? "questionAnswer" : "questionAnalysis";
    const pos = chalkLeeNodeStartPosition(editor, block, type);
    const above = pos ? editor.state.doc.resolve(pos).nodeBefore : null;
    // A break to a later column starts nothing itself in one column, nor before a title across the columns.
    if (pos == null || pos <= 0 || above?.type.name === "pageBreak"
      && !(above.attrs.column && (!inColumns || block.matches("[data-across-columns]")))) return;
    before.set(pos, block.parentElement?.dataset.frameRoom === "true" ? block.parentElement : block);
  };
  for (const key of Object.keys(table?.paragraphs ?? {})) {
    const look = chalkLeeParagraphLook(table, key);
    if (!look.pageBreakBefore && !look.keepWithNext) continue;
    const selector = chalkLeeStyleSelector(key);
    if (!selector) continue;
    for (const element of content.querySelectorAll<HTMLElement>(selector)) {
      if (!element.getClientRects().length || element.closest("[data-chalklee-table]")) continue;
      if (look.pageBreakBefore) add(element);
      if (look.keepWithNext && element.matches("p")) keep.add(element);
    }
  }
  for (const question of content.querySelectorAll<HTMLElement>(".chalklee-question-object")) {
    if (question.style.getPropertyValue("--chalklee-break-before") === "page") add(question);
  }
  return { before, keep };
}

export function reflowChalkLeeColumns(
  editor: Editor, content: HTMLElement, document: ChalkLeeDocument, scale: number,
  { previous, customLayout, measurementCss }: { previous?: ProseMirrorNode; customLayout: boolean; measurementCss: string }
) {
  // Native fragmentation keeps a single editable DOM, including long paragraphs,
  // frames and tables. Single-column spacers must not consume column capacity.
  const spacers = content.querySelector(".chalklee-page-gap");
  if (spacers) setChalkLeeColumnPageBreaks(editor, []);
  const editedStem = previous && !spacers
    ? chalkLeeEditedTopLevelStem(previous, editor.state.doc) : null;
  const contentHeight = pageContentHeightPx(document);
  const pendingPaper = content.closest(".chalklee-paper[data-column-layout-pending]");
  const updated = editedStem != null
    ? updateEditedChalkLeeColumnQuestion(editor, content, editedStem, contentHeight, scale, measurementCss)
    : previous && !spacers && !pendingPaper && !customLayout && !measurementCss
      && updateReplacedColumnQuestion(editor, content, previous, contentHeight, scale);
  if (!updated) {
    measureChalkLeeColumnHints(content, contentHeight, scale, customLayout, !pendingPaper);
  }
  // On first open, the editor mounts at the measuring width. Start fragmentation
  // now that the column hints are known, before locating any authored page breaks.
  pendingPaper?.removeAttribute("data-column-layout-pending");
  const { before, sheetStep } = placeColumnBreaks(editor, content, document, scale, contentHeight);
  const rect = content.getBoundingClientRect();
  const margins = document.appearance.page.marginsPt;
  const size = { width: rect.width / scale, height: rect.height / scale };
  const pages = (height: number) => chalkLeeColumnPageCount(height, pageSizePx(document).height,
    (margins.top + margins.bottom) * 4 / 3 + DOCUMENT_PAGE_GAP_PX);
  const pageCount = pages(size.height);
  const shownPages = chooseChalkLeeBlankPages(editor, pageCount, Math.min(pageCount, pages(writtenColumnHeight(editor, content, rect.top, before) / scale)));
  return { size, pageCount: shownPages, rules: document.appearance.page.columnRule ? columnRules(content, rect.top, scale, shownPages, sheetStep, contentHeight) : null };
}

// Chromium rounds the height and the row gap separately. Using their
// unrounded sum to fill the last column makes the result depend on how
// many sheets were measured before the current one.
export function columnRowMetrics(height: number, gap: number) {
  const units = PAPER_LAYOUT_DENSITY * 64;
  const rowHeight = Math.floor(height * units) / units;
  return { units, rowHeight, rowPitch: rowHeight + Math.floor(gap * units) / units };
}

/** Resolve breaks after native fragmentation, in either a complete paper or a measured range. */
export function placeColumnBreaks(editor: Editor, content: HTMLElement, document: ChalkLeeDocument, scale: number, contentHeight: number) {
  const columns = chalkLeeColumnLayout(document.appearance.page);
  const pageBreaks = Array.from(content.querySelectorAll<HTMLElement>("[data-chalklee-page-break]"));
  const columnStarts = Array.from(content.querySelectorAll<HTMLElement>(":scope > [data-chalklee-column-start]"));
  const { before } = stylePagination(editor, content);
  const { marginsPt } = document.appearance.page;
  const gap = (marginsPt.top + marginsPt.bottom) * 4 / 3 + DOCUMENT_PAGE_GAP_PX;
  const sheetStep = contentHeight + gap;
  const { rowPitch } = columnRowMetrics(contentHeight, gap);
  const skipOf = (element: Element | null) => element?.matches(".chalklee-column-page-skip") ? element as HTMLElement : null;
  const isAcross = (element: Element | null | undefined) => Boolean(element?.matches("[data-across-columns]"));
  // Filling the last column before a spanning title rebalances the preceding
  // text. Allow the remaining space to converge even for an isolated title.
  // Stop on stable decorations or a repeated set of fills.
  const titles = pageBreaks.filter(element => isAcross(skipOf(element.nextElementSibling)?.nextElementSibling ?? element.nextElementSibling)).length
    + Array.from(before.values()).filter(isAcross).length;
  const seen = titles ? new Set<string>() : null;
  const titlePasses = columns.count * Math.ceil(Math.log2(Math.max(2, contentHeight)));
  const limit = pageBreaks.length + columnStarts.length + before.size + titles * titlePasses;
  let specs: ChalkLeeColumnSkip[] = [];
  // Start each forced section in a fresh column. With equal-height columns
  // its length then stays the same as earlier breaks move it across sheets.
  const uniform = before.size > 2 && !pageBreaks.length && !columnStarts.length && !content.querySelector("[data-across-columns]");
  const sections = uniform ? Array.from(before).sort(([a], [b]) => a - b) : before;
  if (uniform && !content.querySelector(".chalklee-column-page-skip")) {
    setChalkLeeColumnPageBreaks(editor, Array.from(sections, ([pos]) => ({ pos, emptyColumns: columns.count })));
  }
  for (let pass = 0; pass <= limit; pass += 1) {
    const { left, top } = pageBreaks.length || columnStarts.length || before.size ? content.getBoundingClientRect() : { left: 0, top: 0 };
    const remaining = (rect: DOMRect) => chalkLeeColumnsRemaining((rect.left - left) / scale, columns.widthPt * 4 / 3, columns.gapPt * 4 / 3, columns.count);
    /** The room under a place in its column, less a pixel for rounding: no title fits in that. */
    const roomUnder = (y: number) => {
      // A column measured a hair above its sheet still starts it.
      const offset = Math.max(0, (y - top) / scale + .5);
      return Math.max(0, Math.floor(contentHeight - offset % rowPitch) - 1);
    };
    /** The last column of the sheet, filled from where it starts, once the breaks before it are placed. */
    const lastColumn = (skip: HTMLElement | null, emptyColumns: number) => {
      const rest = skip?.querySelector<HTMLElement>(".chalklee-column-page-rest"), rect = rest?.getClientRects()[0];
      const breaks = skip?.querySelectorAll("span:not([class])").length;
      return rect && !skip?.hasAttribute("data-rest") && breaks === emptyColumns && remaining(rect) === 0 ? roomUnder(rect.top) : Math.floor(contentHeight) - 1;
    };
    specs = pageBreaks.flatMap((element): ChalkLeeColumnSkip[] => {
      const pos = chalkLeeNodeEndPosition(editor, element, "pageBreak");
      if (pos == null) return [];
      const rect = element.getClientRects()[0], skip = skipOf(element.nextElementSibling);
      const emptyColumns = rect ? remaining(rect) : 0;
      if (!rect || !isAcross(skip ? skip.nextElementSibling : element.nextElementSibling)) return [{ pos, emptyColumns }];
      if (emptyColumns) return [{ pos, emptyColumns: emptyColumns - 1, restPx: lastColumn(skip, emptyColumns - 1) }];
      return [{ pos, emptyColumns: 0, rest: true, restPx: roomUnder(rect.bottom + (parseFloat(getComputedStyle(element).marginBottom) || 0) * scale) }];
    });
    for (const element of columnStarts) {
      const pos = chalkLeeNodeEndPosition(editor, element, "pageBreak"), rect = element.getClientRects()[0];
      const next = skipOf(element.nextElementSibling)?.nextElementSibling ?? element.nextElementSibling;
      // Text that already reaches the column goes on in it, and a title across the columns stands in none.
      if (pos != null && rect && !isAcross(next)) specs.push({ pos, emptyColumns: Math.max(0,
        Math.min(columns.count, Number(element.dataset.chalkleeColumnStart)) - (columns.count - remaining(rect))) });
    }
    let shift = 0;
    for (const [pos, element] of sections) {
      if (isAcross(element)) {
        const skip = skipOf(element.previousElementSibling), place = skip?.querySelector(".chalklee-column-page-place")?.getClientRects()[0];
        const emptyColumns = place ? remaining(place) : 0;
        specs.push({ pos, emptyColumns, place: true, restPx: !place ? 0 : emptyColumns ? lastColumn(skip, emptyColumns) : roomUnder(place.bottom) });
        continue;
      }
      // Measure the first skip already placed, not the block it pushed to the next sheet.
      const host = element.matches(".chalklee-question-object") && element.parentElement?.matches(".react-renderer")
        ? element.parentElement : element;
      const skip = skipOf(host.previousElementSibling);
      const rect = (skip?.firstElementChild ?? host).getClientRects()[0];
      if (!rect) continue;
      // Apply the earlier corrections in document order. Otherwise each
      // pass moves every later break and may settle just one more exercise.
      // Recheck the resulting positions in the next browser layout.
      const emptyColumns = 1 + (remaining(rect) + columns.count - shift) % columns.count;
      specs.push({ pos, emptyColumns });
      if (uniform) shift = (shift + emptyColumns - (skip?.childElementCount ?? 0) + columns.count) % columns.count;
    }
    if (!setChalkLeeColumnPageBreaks(editor, specs)) break;
    if (seen) {
      const key = JSON.stringify(specs);
      if (seen.has(key)) break;
      seen.add(key);
    }
  }
  return { before, sheetStep, specs };
}

/** A stretch of the line between the columns, in the paper's own pixels from the top of the body. */
export type ChalkLeeColumnRuleStretch = { top: number; height: number };

/**
 * Where the line between the columns runs on a paper with titles across them; null where there are none, or one at its
 * very start, and the columns' own line is right. Under any other, Chromium draws the first sheet's line through the
 * title and none below it.
 */
function columnRules(content: HTMLElement, top: number, scale: number, pageCount: number, sheetStep: number, contentHeight: number): ChalkLeeColumnRuleStretch[] | null {
  const across = Array.from(content.querySelectorAll<HTMLElement>(":scope > [data-across-columns]"));
  const starts = across.filter(element => !element.previousElementSibling?.matches("[data-across-columns]"));
  if (!starts.length || starts.length === 1 && !starts[0].previousElementSibling) return null;
  const at = (y: number) => (y - top) / scale, margin = (element: Element, side: "marginTop" | "marginBottom") => parseFloat(getComputedStyle(element)[side]) || 0;
  const titles = starts.map(start => {
    let end = start;
    while (end.nextElementSibling?.matches("[data-across-columns]")) end = end.nextElementSibling as HTMLElement;
    return { top: at(start.getBoundingClientRect().top) - margin(start, "marginTop"),
      bottom: at(end.getBoundingClientRect().bottom) + margin(end, "marginBottom") };
  });
  const front = Number(content.querySelector<HTMLElement>(":scope > [data-chalklee-front-spacer]")?.dataset.pages) || 0;
  return columnRuleStretches(titles, pageCount, sheetStep, contentHeight, front);
}

/** Clip the lines to the written area of each sheet, excluding titles and front matter. */
export function columnRuleStretches(titles: { top: number; bottom: number }[], pageCount: number,
  sheetStep: number, contentHeight: number, front: number) {
  const stretches: ChalkLeeColumnRuleStretch[] = [];
  const add = (from: number, to: number) => {
    for (let sheet = Math.max(0, Math.floor(from / sheetStep)); sheet < pageCount && sheet * sheetStep < to; sheet += 1) {
      const start = Math.max(from, sheet * sheetStep), end = Math.min(to, sheet * sheetStep + contentHeight);
      if (end - start > 2) stretches.push({ top: Math.round(start * 10) / 10, height: Math.round((end - start) * 10) / 10 });
    }
  };
  let from = front * sheetStep;
  for (const title of titles) {
    add(from, title.top);
    from = title.bottom;
  }
  add(from, pageCount * sheetStep);
  return stretches;
}

/** How far down the sheets the columns are written, above the empty lines the paper ends in. Pages asked for there stay. */
function writtenColumnHeight(editor: Editor, content: HTMLElement, top: number, before: ReadonlyMap<number, HTMLElement>) {
  const doc = editor.state.doc, lines = chalkLeeTrailingBlankLines(doc);
  if (!lines?.from || lines.to < doc.content.size || Array.from(before.keys()).some(pos => pos >= lines.from)) return Infinity;
  const last = doc.resolve(lines.from).nodeBefore;
  const host = editor.view.nodeDOM(lines.from - (last?.nodeSize ?? 0));
  if (last?.type.name === "pageBreak" || !(host instanceof HTMLElement) || host.parentElement !== content) return Infinity;
  return Math.max(...Array.from(host.getClientRects(), rect => rect.bottom)) - top;
}

// Native columns already reflow the rest of the paper. A replacement
// contained in one column can be measured directly at the live column width.
function updateReplacedColumnQuestion(
  editor: Editor, content: HTMLElement, previous: ProseMirrorNode, contentHeight: number, scale: number
) {
  const doc = editor.state.doc;
  if (previous.childCount !== doc.childCount || !previous.sameMarkup(doc)) return false;
  const start = previous.content.findDiffStart(doc.content);
  if (start === null) return false;
  const at = doc.resolve(start), node = at.nodeAfter;
  const replacement = (block: ProseMirrorNode) => block.type.name === "question" || block.type.name === "questionGroup";
  if (at.depth !== 0 || !node || !replacement(node)) return false;
  const old = previous.child(at.index());
  const end = previous.content.findDiffEnd(doc.content);
  if (!replacement(old) || old.attrs.id === node.attrs.id || !end
    || end.a !== start + old.nodeSize || end.b !== start + node.nodeSize) return false;
  const host = editor.view.nodeDOM(start);
  if (!(host instanceof HTMLElement) || host.parentElement !== content || content.querySelector("[data-image-layout^='wrap-']")) return false;
  const question = host.querySelector<HTMLElement>(":scope > .chalklee-question-object");
  if (!question || question.dataset.nodeId !== node.attrs.id || question.dataset.linkedPlaceholder === "true"
    || question.querySelector("[data-chalklee-page-break], .chalklee-column-page-skip, .chalklee-page-repeat-header")) return false;
  if (question.getClientRects().length === 1) {
    measureChalkLeeColumnHints(host, contentHeight, scale, false, false);
    if (question.getClientRects().length === 1) return true;
  }
  return measureFragmentedReplacement(content, host, question, contentHeight, scale);
}

// Fragment rectangles include the gap between columns. Use the normal
// unfragmented measuring width on a temporary sibling, outside the editable
// DOM. Only pagination hints travel back, never content or editor state.
function measureFragmentedReplacement(
  content: HTMLElement, host: HTMLElement, question: HTMLElement, contentHeight: number, scale: number
) {
  if (question.querySelector("canvas, video, iframe, [data-chalklee-table], .chalklee-box, .chalklee-image-pair-row")) return false;
  const flow = content.cloneNode(false) as HTMLElement;
  flow.inert = true;
  Object.assign(flow.style, { position: "absolute", inset: "0 auto auto 0", visibility: "hidden", contain: "strict" });
  flow.classList.add("chalklee-column-measuring");
  const copy = host.cloneNode(true) as HTMLElement;
  flow.append(copy);
  content.after(flow);
  try {
    measureChalkLeeColumnHints(copy, contentHeight, scale, false, false);
    const live = question.getClientRects()[0];
    const sample = copy.querySelector<HTMLElement>(":scope > .chalklee-question-object")!;
    if (!live || !live.width || Math.abs(live.width - sample.getBoundingClientRect().width) > .5) return false;
    const images = host.querySelectorAll<HTMLElement>("[data-chalklee-image]");
    for (const [i, image] of copy.querySelectorAll<HTMLElement>("[data-chalklee-image]").entries()) {
      const rect = image.getBoundingClientRect(), original = images[i].getBoundingClientRect();
      if (Math.abs(rect.height - original.height) > .5 || Math.abs(rect.width - original.width) > .5) return false;
    }
    const selector = ".chalklee-question-object, .chalklee-group-solution, [data-chalklee-options]";
    const targets = host.querySelectorAll<HTMLElement>(selector);
    for (const [i, source] of copy.querySelectorAll<HTMLElement>(selector).entries()) {
      const target = targets[i];
      for (const key of ["paginationSplit", "paginationKeepTogether", "paginationKeepBody", "paginationOverflow", "columnOptionsWrap"]) {
        const value = source.dataset[key];
        if (target.dataset[key] === value) continue;
        if (value === undefined) delete target.dataset[key];
        else target.dataset[key] = value;
      }
    }
    return true;
  } finally {
    flow.remove();
  }
}

function updateEditedChalkLeeColumnQuestion(
  editor: Editor, content: HTMLElement, position: number, contentHeight: number, scale: number, measurementCss: string
) {
  const host = editor.view.nodeDOM(position);
  if (!(host instanceof HTMLElement) || host.parentElement !== content || content.querySelector("[data-image-layout^='wrap-']")) return false;
  const question = host.matches("[data-chalklee-question]") ? host
    : host.querySelector<HTMLElement>(":scope > [data-chalklee-question]");
  if (!question || question.dataset.linkedPlaceholder === "true") return false;
  // A visible solution keeps this question splittable at any height. Changes
  // to its body height only affect print hints, refreshed before printing.
  if (chalkLeeQuestionSolutions(question).length > 0) {
    return question.dataset.paginationSplit === "true" && question.dataset.paginationKeepTogether !== "true";
  }
  // Media and layout widgets can depend on the live view or its surroundings.
  if (question.querySelector("img:not(.ProseMirror-separator), canvas, video, iframe, [data-chalklee-table], [data-chalklee-page-break], .chalklee-column-page-skip, .chalklee-page-repeat-header, .chalklee-box")) return false;

  const authoredHeight = measureChalkLeeColumnQuestionHeight(content, host, question, scale, measurementCss);
  const keepHeight = contentHeight / 2;
  // Rect coordinates can round differently under zoom when the question is
  // measured at the top of the surface. Use the live flow at the decision edges.
  if (authoredHeight == null || authoredHeight <= 1.5 || Math.abs(authoredHeight - (keepHeight + .5)) <= 1) return false;
  setChalkLeeQuestionPaginationHints(question, chalkLeeQuestionHeightHints(question, authoredHeight, keepHeight));
  return true;
}

type ChalkLeeColumnQuestionMeasurer = {
  host: HTMLElement;
  paper: HTMLElement;
  paperCopy: HTMLElement;
  contentCopy: HTMLElement;
  measurementCss: string;
  styles: HTMLLinkElement[];
  observeStyles: MutationObserver;
};
const columnQuestionMeasurers = new WeakMap<HTMLElement, ChalkLeeColumnQuestionMeasurer>();

export function discardChalkLeeColumnQuestionMeasurer(content: HTMLElement) {
  const measurer = columnQuestionMeasurers.get(content);
  if (!measurer) return;
  measurer.observeStyles.disconnect();
  measurer.host.remove();
  columnQuestionMeasurers.delete(content);
}

function measureChalkLeeColumnQuestionHeight(
  content: HTMLElement, host: HTMLElement, question: HTMLElement, scale: number, measurementCss: string
) {
  let measurer = columnQuestionMeasurers.get(content);
  if (measurer && measurer.measurementCss !== measurementCss) {
    discardChalkLeeColumnQuestionMeasurer(content);
    measurer = undefined;
  }
  if (!measurer) {
    const paper = content.closest<HTMLElement>(".chalklee-paper");
    if (!paper) return;
    const { ownerDocument } = content;
    const mount = ownerDocument.createElement("div");
    mount.inert = true;
    mount.style.cssText = "position:absolute;inset:0 auto auto 0;visibility:hidden;contain:strict";
    // A shadow root keeps selector invalidation from reaching the editable
    // paper while inheriting the live paper's typography and column width.
    const shadow = mount.attachShadow({ mode: "open" });
    const paperCopy = paper.cloneNode(false) as HTMLElement;
    paperCopy.removeAttribute("style");
    const contentCopy = content.cloneNode(false) as HTMLElement;
    paperCopy.append(contentCopy);
    const sheetCopies = Array.from(ownerDocument.head.querySelectorAll("style, link[rel=stylesheet]"), sheet => sheet.cloneNode(true));
    shadow.append(...sheetCopies);
    if (measurementCss) {
      const style = ownerDocument.createElement("style");
      style.textContent = measurementCss;
      shadow.append(style);
    }
    shadow.append(paperCopy);
    content.after(mount);
    const observeStyles = new MutationObserver(() => discardChalkLeeColumnQuestionMeasurer(content));
    observeStyles.observe(ownerDocument.head, { subtree: true, childList: true, characterData: true, attributes: true });
    measurer = { host: mount, paper, paperCopy, contentCopy, measurementCss,
      styles: sheetCopies.filter((sheet): sheet is HTMLLinkElement => sheet instanceof HTMLLinkElement), observeStyles };
    columnQuestionMeasurers.set(content, measurer);
  }
  if (measurer.styles.some(sheet => !sheet.sheet)) return;
  measurer.paperCopy.className = measurer.paper.className;
  measurer.paperCopy.dataset.columnCount = measurer.paper.dataset.columnCount;
  measurer.contentCopy.className = `${content.className} chalklee-column-measuring`;
  const copy = host.cloneNode(true) as HTMLElement;
  const measuredQuestion = host === question ? copy : copy.querySelector<HTMLElement>(":scope > [data-chalklee-question]")!;
  measurer.contentCopy.append(copy);
  try {
    return measuredQuestion.getBoundingClientRect().height / Math.max(.01, scale);
  } finally {
    copy.remove();
  }
}

export function measureChalkLeeColumnHints(content: HTMLElement, contentHeight: number, scale: number, customLayout: boolean, useMeasuringClass: boolean) {
  // Measure at the real column width without fragmentation so large questions
  // can use the space left in a column.
  if (useMeasuringClass) content.classList.add("chalklee-column-measuring");
  try {
    const optionGroups = Array.from(content.querySelectorAll<HTMLElement>("[data-chalklee-options]"));
    for (const group of optionGroups) delete group.dataset.columnOptionsWrap;
    const overflows = (group: HTMLElement) => Array.from(group.querySelectorAll<HTMLElement>("[data-chalklee-option]"))
      .some(option => option.scrollWidth > option.clientWidth + 1);
    if (customLayout) {
      // Authored rules can make one group's layout depend on a preceding group's wrap hint.
      for (const group of optionGroups) if (overflows(group)) group.dataset.columnOptionsWrap = "true";
    } else {
      // Measure every group in its saved layout before applying the wrap hints.
      // Reading the next group after each write lays out the paper again.
      for (const group of optionGroups.filter(overflows)) group.dataset.columnOptionsWrap = "true";
    }
    syncChalkLeeMatchingPaginationLayout(content, scale, contentHeight);
    syncQuestionPaginationLayout(content, scale, contentHeight);
  } finally {
    if (useMeasuringClass) content.classList.remove("chalklee-column-measuring");
  }
}

export function measureChalkLeePagination(
  editor: Editor,
  content: HTMLElement,
  document: ChalkLeeDocument,
  scale: number,
  measurement?: "edit" | "full",
  fitWithQuestion = false
): { gaps: ChalkLeePageGapSpec[]; pageCount: number } {
  const safeScale = Math.max(.01, scale);
  const contentHeight = pageContentHeightPx(document);
  const margins = document.appearance.page.marginsPt;
  const marginTopPx = margins.top * 4 / 3;
  const marginBottomPx = margins.bottom * 4 / 3;
  const marginLeftPx = margins.left * 4 / 3;
  const marginRightPx = margins.right * 4 / 3;
  const cache = prepareChalkLeeFlowMeasurements(content, safeScale, measurement);
  const local = measurement === "edit" && cache
    && updateChalkLeeDisplayedBlock(editor, content, safeScale, contentHeight, cache, fitWithQuestion);
  if (!local && fitWithQuestion) {
    const changed = fitChalkLeeWideFormulas(content, safeScale);
    if (changed && cache) cache.blocks = new WeakMap();
  }
  const items = local || measureWithoutChalkLeePageGaps(content, () => chalkLeeFlowItems(editor, content, safeScale, contentHeight, cache));
  // A cover and contents take whole pages before the body; the body is broken from the last of them on.
  const front = Number(content.querySelector<HTMLElement>(":scope > [data-chalklee-front-spacer]")?.dataset.pages) || 0;
  const firstBroken = Math.max(1, front);
  if (!items.length) return { gaps: [], pageCount: firstBroken };

  const firstPageStart = (firstBroken - 1) * contentHeight;
  // The whole-paper walk can translate cached lines too. Their rounded edges
  // need the same fit check as lines shifted after a single-block edit.
  const measured = measurement === "edit" && cache?.flow
    ? paginateChalkLeeMeasuredBlock(editor, content, safeScale, contentHeight, firstPageStart, items, cache, cache.flow, !!local)
    : paginateChalkLeeFlow(items, contentHeight, items.length, firstPageStart);
  const breaks = chooseChalkLeeBlankPages(editor, measured,
    withoutChalkLeeBlankPages(editor.state.doc, measured, chalkLeeTrailingBlankLines(editor.state.doc), marginBottomPx - 8));
  const singleColumn = (document.appearance.page.columnCount ?? 1) <= 1;
  const doc = editor.state.doc;
  let rootBoundaries: Set<number> | undefined;
  if (singleColumn && content === editor.view.dom && doc.childCount >= 128 && breaks.length >= 32) {
    // At a boundary between unmarked top-level blocks domAtPos(pos, 0) returns the
    // editor root. These gaps have no enclosing frame or indent. Find their positions
    // in one walk instead of resolving each one from the first view sibling.
    const positions = new Set<number>();
    let previousMarked = false;
    doc.forEach((node, pos) => {
      if (!previousMarked && !node.marks.length) positions.add(pos);
      previousMarked = node.marks.length > 0;
    });
    rootBoundaries = positions;
  }
  const roomView = chalkLeeRoomView(content);
  const gaps: ChalkLeePageGapSpec[] = breaks.map((pageBreak, index) => ({
      ...(singleColumn && pageBreak.kind !== "table" && !rootBoundaries?.has(pageBreak.pos)
        ? chalkLeeGapPlacement(editor, content, pageBreak.pos, safeScale, marginLeftPx) : {}),
      pos: pageBreak.pos,
      page: index + 1 + firstBroken,
      kind: pageBreak.kind,
      tableColumns: pageBreak.tableColumns,
      tableHeader: pageBreak.tableHeader,
      startPx: pageBreak.startPx,
      ...chalkLeeRoomGapFill(doc, pageBreak, marginBottomPx, roomView),
      marginTopPx,
      marginBottomPx,
      marginLeftPx,
      marginRightPx,
      bandPx: DOCUMENT_PAGE_GAP_PX
    }));
  // The appendix starts at the last forced break. Chromium wraps its own rows
  // with the same pitch as the sheets, so it needs no internal page spacers.
  const appendix = content.querySelector<HTMLElement>("[data-solution-pages]");
  const extra = appendix ? measureWithoutChalkLeePageGaps(appendix, () =>
    chalkLeeColumnPageCount(appendix.getBoundingClientRect().height / safeScale,
      pageSizePx(document).height, marginTopPx + marginBottomPx + DOCUMENT_PAGE_GAP_PX) - 1) : 0;
  return { gaps, pageCount: gaps.length + firstBroken + extra };
}

const cssPx = (value: string) => parseFloat(value) || 0;
/** Lengths as layout keeps them, in 1/64 CSS pixels: a gap that starts exactly at the page edge draws what it holds where the boxes are. */
const layoutPx = (value: number) => Math.round(value * 64) / 64;

/**
 * Where a page gap at this position sits across the page: how far the content around it is indented from the text
 * area, and the framed boxes it cuts through, so the gap can reach the page edges and draw each box's edges.
 */
export function chalkLeeGapPlacement(editor: Editor, content: HTMLElement, pos: number, scale: number, marginLeftPx: number):
  Pick<ChalkLeePageGapSpec, "insetLeftPx" | "insetRightPx" | "frames"> {
  let at: Node;
  try { at = editor.view.domAtPos(pos).node; } catch { return {}; }
  const inside = at.nodeType === Node.ELEMENT_NODE ? at as HTMLElement : at.parentElement;
  // In a box set in columns a gap crosses them all, whatever it stands in there.
  const parent = inside?.closest<HTMLElement>(".chalklee-box[data-box-columns] > .chalklee-box-content > [data-node-view-content-react]") ?? inside;
  if (!parent || parent === content || !content.contains(parent)) return {};
  const outer = content.getBoundingClientRect(), outerStyle = getComputedStyle(content);
  const textLeft = outer.left + (cssPx(outerStyle.borderLeftWidth) + cssPx(outerStyle.paddingLeft)) * scale;
  const textRight = outer.right - (cssPx(outerStyle.borderRightWidth) + cssPx(outerStyle.paddingRight)) * scale;
  const rect = parent.getBoundingClientRect(), style = getComputedStyle(parent);
  const insetLeftPx = Math.max(0, layoutPx(marginLeftPx + (rect.left - textLeft) / scale + cssPx(style.borderLeftWidth) + cssPx(style.paddingLeft)) - marginLeftPx);
  const insetRightPx = Math.max(0, layoutPx((textRight - rect.right) / scale + cssPx(style.borderRightWidth) + cssPx(style.paddingRight)));
  const boxes: HTMLElement[] = [];
  for (let element: HTMLElement | null = parent; element && element !== content; element = element.parentElement) {
    if (element.matches(":is(.chalklee-box, .chalklee-question-object)[data-question-frame]")) boxes.unshift(element);
  }
  const insets = boxes.map(box => {
    const boxStyle = getComputedStyle(box);
    return { style: boxStyle, top: cssPx(boxStyle.paddingTop) + cssPx(boxStyle.borderTopWidth), bottom: cssPx(boxStyle.paddingBottom) + cssPx(boxStyle.borderBottomWidth) };
  });
  const frames = boxes.map((box, index): ChalkLeePageGapFrame => {
    const { style: boxStyle } = insets[index], inner = insets.slice(index);
    const boxRect = box.getBoundingClientRect();
    const borders = (of: CSSStyleDeclaration): ChalkLeePageGapFrame["border"] => {
      const edge = (side: string) => ["width", "style", "color"].map(part => of.getPropertyValue(`border-${side}-${part}`)).join(" ");
      return { top: edge("top"), right: edge("right"), bottom: edge("bottom"), left: edge("left") };
    };
    const corners = (of: CSSStyleDeclaration): ChalkLeePageGapFrame["radius"] =>
      ({ topLeft: of.borderTopLeftRadius, topRight: of.borderTopRightRadius, bottomRight: of.borderBottomRightRadius, bottomLeft: of.borderBottomLeftRadius });
    // A frame within the frame (双线): one line all round, set in from the edges.
    const decoration = box.querySelector<HTMLElement>(":scope > .chalklee-frame-decoration"), drawn = decoration ? getComputedStyle(decoration) : null;
    const framed = drawn !== null && (["Top", "Right", "Bottom", "Left"] as const).every(side => drawn[`border${side}Style`] !== "none" && cssPx(drawn[`border${side}Width`]) > 0);
    return {
      leftPx: layoutPx((boxRect.left - textLeft) / scale + marginLeftPx),
      widthPx: layoutPx(boxRect.width / scale),
      closingPx: layoutPx(inner.reduce((sum, item) => sum + item.bottom, 0)),
      openingPx: layoutPx(inner.reduce((sum, item) => sum + item.top, 0)),
      outsidePx: layoutPx(insets.slice(0, index).reduce((sum, item) => sum + item.bottom, 0)),
      border: borders(boxStyle),
      radius: corners(boxStyle),
      background: boxStyle.backgroundColor,
      ...(framed ? { inner: {
        insetPx: { top: layoutPx(cssPx(drawn.top)), right: layoutPx(cssPx(drawn.right)), bottom: layoutPx(cssPx(drawn.bottom)), left: layoutPx(cssPx(drawn.left)) },
        border: borders(drawn), radius: corners(drawn)
      } } : {})
    };
  });
  return { insetLeftPx, insetRightPx, ...(frames.length ? { frames } : {}) };
}

/**
 * Tables longer than half a page break between rows, as longer question groups flow; shorter ones move
 * whole and are marked so the print copy keeps them whole too. A table inside a question kept whole
 * breaks only when it is longer than a page. Page gaps and repeated headers drawn inside do not count.
 */
export function chalkLeeLongTables(content: HTMLElement, scale: number, contentHeight: number): Set<HTMLElement> {
  const long = new Set<HTMLElement>();
  for (const table of content.querySelectorAll<HTMLElement>("[data-chalklee-table]")) {
    const drawn = Array.from(table.querySelectorAll<HTMLElement>(":scope > tbody > tr:is(.chalklee-page-gap, .chalklee-page-repeat-header)"))
      .reduce((sum, row) => sum + row.getBoundingClientRect().height, 0);
    const height = (table.getBoundingClientRect().height - drawn) / scale;
    const kept = table.closest("[data-pagination-keep-together='true'], .chalklee-question-object.group[data-question-role='matching']:not([data-pagination-overflow='true'])");
    const breaks = height > contentHeight + .5 || (!kept && height > contentHeight / 2 + .5);
    if (breaks) long.add(table);
    if (breaks && table.dataset.paginationWhole) delete table.dataset.paginationWhole;
    if (!breaks && table.dataset.paginationWhole !== "true") table.dataset.paginationWhole = "true";
  }
  return long;
}

type ChalkLeeTextLine = { pos: number; top: number; bottom: number; blank?: boolean };
type ChalkLeeMeasuredAtom = ChalkLeeTextLine & { image: boolean; inline: boolean };
type ChalkLeeMeasuredBlockFlow = { node: ProseMirrorNode; bounds: DOMRect; lines: ChalkLeeTextLine[]; atoms: ChalkLeeMeasuredAtom[] };
type ChalkLeeFlowMeasurements = {
  blocks: WeakMap<Element, ChalkLeeMeasuredBlockFlow>;
  flow?: ChalkLeeFlowSnapshot;
  dirty: WeakSet<Element>;
  observer: MutationObserver;
  scale: number;
  contentClass: string;
  paperStyle: string;
  fontsReady: Promise<FontFaceSet>;
};
const flowMeasurements = new WeakMap<HTMLElement, ChalkLeeFlowMeasurements>();

export function discardChalkLeeFlowMeasurements(content: HTMLElement) {
  flowMeasurements.get(content)?.observer.disconnect();
  flowMeasurements.delete(content);
}

function invalidateChalkLeeFlowBlocks(content: HTMLElement, cache: ChalkLeeFlowMeasurements, records: MutationRecord[]) {
  for (const { target, type, attributeName, nextSibling, addedNodes, removedNodes } of records) {
    // The measurement itself temporarily toggles a class on the content.
    if (target === content && type === "attributes" && attributeName === "class") continue;
    // Only scripts read which question is being edited; the question's own view changes inside its block.
    if (target === content && attributeName === "data-chalklee-active-question") continue;
    // Automatic numbers occupy a fixed slot. The cache also checks the measured block's width and height.
    if (attributeName === "data-chalklee-auto-number") continue;
    // Toolbar tooltips do not participate in paper layout.
    if (attributeName === "title" || attributeName === "data-chalk-lee-tooltip") continue;
    // Striping and the stacking order of distant controls change paint without changing measured geometry.
    if (attributeName === "data-question-stripe" || attributeName === "data-stripe-top" || attributeName === "data-question-offscreen") continue;
    // The paper's height follows its page count. prepareChalkLeeFlowMeasurements compares the rest of its style.
    if (target !== content && attributeName === "style" && target instanceof Element && target.matches(".chalklee-paper")) continue;
    // A node taken out of the page, as a paragraph the editor drew again: its removal is recorded where it was.
    if (!target.isConnected) continue;
    // Page gaps are hidden while the flow is measured, and the selectors that read what comes before an element see
    // through them. An edit that moves the page breaks places, removes and resizes many of them, and the blocks around
    // them keep their layout: a block that does change size is measured again.
    // Row and column handles are absolute overlays. They move when a distant
    // page break moves, even when the measured cells and their contents stay put.
    if ((target instanceof Element ? target : target.parentElement)?.closest(
      ".chalklee-page-gap, .chalklee-table-column-selector-layer, .chalklee-table-row-selector-layer, .chalklee-table-column-resize-layer, .chalklee-table-row-resize-layer"
    )) continue;
    if (type === "childList" && addedNodes.length + removedNodes.length
      && [...addedNodes, ...removedNodes].every(node => node instanceof Element && node.classList.contains("chalklee-page-gap"))) continue;
    // A block added or removed: the blocks after it may look different by the selectors that read what comes just
    // before them, through a page gap between.
    if (target === content && type === "childList") {
      for (let next = nextSibling, count = 0; next && count < 2; next = next.nextSibling) {
        if (next instanceof Element) { cache.blocks.delete(next); cache.dirty.add(next); count++; }
      }
      continue;
    }
    if (target === content || !content.contains(target)) {
      cache.blocks = new WeakMap();
      cache.flow = undefined;
      cache.dirty = new WeakSet();
      return;
    }
    let block = target instanceof Element ? target : target.parentElement;
    while (block && block.parentElement !== content) block = block.parentElement;
    if (block) {
      cache.blocks.delete(block);
      cache.dirty.add(block);
    }
  }
}

/** Placing a page widget can split a ProseMirror text node in two, or rejoin the pieces.
 * These synchronous decoration-only changes preserve the authored text just measured. */
export function applyChalkLeeMeasuredGaps(editor: Editor, content: HTMLElement, gaps: ChalkLeePageGapSpec[]) {
  const cache = flowMeasurements.get(content);
  if (cache) invalidateChalkLeeFlowBlocks(content, cache, cache.observer.takeRecords());
  const before = editor.state.doc;
  setChalkLeePageGaps(editor, gaps);
  if (!cache || editor.state.doc !== before) return;
  const records = cache.observer.takeRecords().filter(record => {
    const element = record.target instanceof Element ? record.target : record.target.parentElement;
    // Pagination inserts and removes its own continuation rows next to the authored rows.
    if (element?.matches("tbody") && record.type === "childList" && [...record.addedNodes, ...record.removedNodes]
      .every(node => node instanceof Element && node.matches("tr.chalklee-page-repeat-header, tr.chalklee-page-gap-table"))) return false;
    if (!element?.matches("p, h1, h2, h3, h4, h5, h6")) return true;
    if (record.type === "characterData") return false;
    return record.type !== "childList" || [...record.addedNodes, ...record.removedNodes].some(node =>
      node.nodeType !== Node.TEXT_NODE && !(node instanceof Element &&
        node.matches(".chalklee-page-gap, img.ProseMirror-separator, br.ProseMirror-trailingBreak")));
  });
  invalidateChalkLeeFlowBlocks(content, cache, records);
}

function prepareChalkLeeFlowMeasurements(content: HTMLElement, scale: number, mode?: "edit" | "full") {
  const { fonts, documentElement } = content.ownerDocument;
  const paper = content.closest(".chalklee-paper");
  if (!mode || !paper || fonts?.status !== "loaded" || content.querySelector("[data-image-layout^='wrap-'], .chalklee-image-pair-row")) {
    discardChalkLeeFlowMeasurements(content);
    return undefined;
  }
  const paperStyle = paper.getAttribute("style")?.replace(/(^|;)\s*min-height:[^;]*/, "$1") ?? "";
  // Focus shows controls where the caret is, which an attribute on that element marks as well.
  const contentClass = [...content.classList].filter(name => name !== "ProseMirror-focused" && name !== "ProseMirror-hideselection").join(" ");
  let cache = flowMeasurements.get(content);
  if (!cache) {
    const observer = new MutationObserver(records => {
      const current = flowMeasurements.get(content);
      if (current) invalidateChalkLeeFlowBlocks(content, current, records);
    });
    observer.observe(content, { attributes: true, childList: true, characterData: true, subtree: true });
    observer.observe(paper, { attributes: true });
    observer.observe(documentElement, { attributes: true });
    cache = { blocks: new WeakMap(), dirty: new WeakSet(), observer, scale, contentClass, paperStyle, fontsReady: fonts.ready };
    flowMeasurements.set(content, cache);
  } else if (mode !== "edit" || cache.scale !== scale || cache.contentClass !== contentClass
    || cache.paperStyle !== paperStyle || cache.fontsReady !== fonts.ready) {
    cache.blocks = new WeakMap();
    cache.flow = undefined;
    cache.dirty = new WeakSet();
  }
  cache.scale = scale;
  cache.contentClass = contentClass;
  cache.paperStyle = paperStyle;
  cache.fontsReady = fonts.ready;
  return cache;
}

/** The break ProseMirror keeps in an empty paragraph or heading, or after a line break at its end, holding an empty line open. */
function isChalkLeeEmptyLine(element: Element) {
  if (!element.matches("br.ProseMirror-trailingBreak") || !element.parentElement?.matches("p, h1, h2, h3, h4, h5, h6")) return false;
  // A page beginning on the line sets its spacer, and the caret image ProseMirror adds after it, before the break.
  let previous = element.previousSibling;
  while (previous instanceof Element && previous.matches(".chalklee-page-gap, img.ProseMirror-separator")) previous = previous.previousSibling;
  return !previous || previous instanceof HTMLBRElement;
}

function measureChalkLeeFlowRects(
  editor: Editor,
  content: HTMLElement,
  longTables: Set<HTMLElement>,
  appendLine: (line: ChalkLeeTextLine, position?: number) => void,
  appendAtom: (atom: ChalkLeeMeasuredAtom, position?: number) => void,
  cache?: ChalkLeeFlowMeasurements
) {
  const blocks = new Map<Node, { node: ProseMirrorNode; pos: number }>();
  const indexedPosition = content === editor.view.dom ? chalkLeeFlowTextPositions(editor.state.doc) : undefined;
  const excludeText = content.closest(PAGINATION_TEXT_EXCLUSIONS) !== null;
  const range = content.ownerDocument.createRange();
  const filter = {
    acceptNode(node: Node) {
      // These elements have their own pagination rules. Reject the whole subtree
      // before visiting its rendered formula, control or table text.
      if (node instanceof Element) {
        if (node.matches(PAGINATION_TEXT_EXCLUSIONS)) return NodeFilter.FILTER_REJECT;
        return isChalkLeeEmptyLine(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
      return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
  };
  // An empty line takes its room on the page like a written one: a run of blank lines moves on to the next page
  // instead of running through the foot of the page and the space between sheets.
  const measureEmptyLine = (lineBreak: Element, useLine: (line: ChalkLeeTextLine) => void) => {
    const rect = lineBreak.getBoundingClientRect();
    if (rect.height <= .5) return;
    const parent = lineBreak.parentNode!;
    let pos: number;
    try {
      pos = editor.view.posAtDOM(parent, Array.prototype.indexOf.call(parent.childNodes, lineBreak));
    } catch {
      return;
    }
    useLine({ pos, top: rect.top, bottom: rect.bottom, blank: true });
  };
  // A paragraph drawn with something above or before its words, a line or a mark, starts a page whole: breaking
  // inside it would leave that on the foot of the page before.
  const drawnBefore = (textNode: Text, pos: number): { pos: number; top: number } | null => {
    const block = textNode.parentElement?.closest<HTMLElement>("p, h1, h2, h3, h4, h5, h6");
    const view = block?.ownerDocument.defaultView;
    if (!block || !view?.getComputedStyle || !content.contains(block) || block === content) return null;
    const style = view.getComputedStyle(block);
    if (!(cssPx(style.borderTopWidth) > .5 || cssPx(style.paddingTop) > .5 || style.display === "list-item"
      || !["", "none", "normal"].includes(view.getComputedStyle(block, "::before").content ?? ""))) return null;
    let start: number;
    try { start = editor.view.posAtDOM(block, 0); } catch { return null; }
    return start === pos && start > 0 ? { pos: start - 1, top: block.getBoundingClientRect().top } : null;
  };
  const measureText = (textNode: Text, useLine: (line: ChalkLeeTextLine) => void) => {
    range.selectNodeContents(textNode);
    const rects = Array.from(range.getClientRects()).filter((rect) => rect.height > .5 && rect.width > .01);
    const lineRects = rects.filter((rect, index) => index === 0 || Math.abs(rect.top - rects[index - 1].top) > .75);
    const characterTops = lineRects.length > 1 ? new Map<number, number>() : undefined;
    if (!lineRects.length) return;
    const start = indexedPosition?.(textNode);
    // The first visible character normally begins the first line. A collapsed
    // leading space or hidden control still takes the ordinary range search.
    range.setStart(textNode, 0);
    range.setEnd(textNode, 1);
    const first = range.getClientRects()[0];
    for (const rect of lineRects) {
      const offset = rect === lineRects[0] && first && first.width > .01 && first.height > .5 && Math.abs(first.top - rect.top) <= .75
        ? 0 : chalkLeeLineStartOffset(textNode, rect.top, range, characterTops);
      let pos: number;
      try {
        pos = start === undefined ? editor.view.posAtDOM(textNode, offset) : start + offset;
      } catch {
        continue;
      }
      const whole = rect === lineRects[0] && offset === 0 ? drawnBefore(textNode, pos) : null;
      useLine(whole ? { pos: whole.pos, top: Math.min(whole.top, rect.top), bottom: rect.bottom } : { pos, top: rect.top, bottom: rect.bottom });
    }
  };
  const measureTextIn = (root: Node, useLine: (line: ChalkLeeTextLine) => void) => {
    // The walker does not filter its root or check ancestors of a subwalk.
    if (excludeText) return;
    if (root instanceof Text && root.textContent?.trim()) measureText(root, useLine);
    if (!(root instanceof Element) || root.matches(PAGINATION_TEXT_EXCLUSIONS)) return;
    const walker = content.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filter);
    for (let current = walker.nextNode(); current; current = walker.nextNode()) {
      if (current instanceof Text) measureText(current, useLine);
      else measureEmptyLine(current as Element, useLine);
    }
  };
  const measureAtomsIn = (root: Node, useAtom: (atom: ChalkLeeMeasuredAtom) => void) => {
    if (!(root instanceof Element)) return;
    if (root !== content && root.matches(PAGINATION_ATOMS)) measureChalkLeeAtom(editor, root as HTMLElement, longTables, useAtom, indexedPosition);
    const block = blocks.get(root);
    for (const element of root.querySelectorAll<HTMLElement>(PAGINATION_ATOMS)) {
      // The intact root question is itself the atom. Its model position was
      // already established on the same pass through the live view.
      const rootQuestion = block && element.parentNode === root && element.classList.contains("chalklee-question-object")
        && (block.node.type.name === "question" || block.node.type.name === "questionGroup")
        && element.dataset.nodeId === block.node.attrs.id;
      measureChalkLeeAtom(editor, element, longTables, useAtom, indexedPosition, rootQuestion ? block.pos : undefined);
    }
  };
  if (!cache) {
    measureTextIn(content, appendLine);
    measureAtomsIn(content, appendAtom);
    return;
  }
  // Pagination hints can mutate the live DOM just before measuring the flow.
  invalidateChalkLeeFlowBlocks(content, cache, cache.observer.takeRecords());
  forEachFlowBlock(editor, content, (node, pos, host) => {
    // A heading's number also depends on the preceding headings.
    if (node.type.name !== "heading") blocks.set(host, { node, pos });
  });
  for (const host of content.childNodes) {
    const block = blocks.get(host);
    if (!block || !(host instanceof HTMLElement)) {
      measureTextIn(host, appendLine);
      measureAtomsIn(host, appendAtom);
      continue;
    }
    const bounds = host.getBoundingClientRect();
    const previous = cache.blocks.get(host);
    // Positions are relative to the unchanged block. A block laid out again in the same size is laid out the same
    // inside, wherever it is: an edit above it only moves its lines along with it. On the scaled paper its edges
    // round to a few thousandths of a pixel differently where it lands.
    if (previous?.node === block.node && previous.bounds.left === bounds.left
      && previous.bounds.width === bounds.width && Math.abs(previous.bounds.height - bounds.height) < .05) {
      const moved = bounds.top - previous.bounds.top;
      for (const line of previous.lines) appendLine(moved ? { ...line, top: line.top + moved, bottom: line.bottom + moved } : line, block.pos);
      for (const atom of previous.atoms) appendAtom(moved ? { ...atom, top: atom.top + moved, bottom: atom.bottom + moved } : atom, block.pos);
      continue;
    }
    // A picture still loading changes the block when it comes in, and pagination then measures everything again.
    if (host.querySelector("canvas, video, iframe, [data-chalklee-graphic], [data-chalklee-table]")
      || Array.from(host.getElementsByTagName("img")).some(image => !image.complete)) {
      measureTextIn(host, appendLine);
      measureAtomsIn(host, appendAtom);
      continue;
    }
    const lines: ChalkLeeTextLine[] = [];
    const atoms: ChalkLeeMeasuredAtom[] = [];
    measureTextIn(host, line => {
      appendLine(line);
      lines.push({ ...line, pos: line.pos - block.pos });
    });
    measureAtomsIn(host, atom => {
      appendAtom(atom);
      atoms.push({ ...atom, pos: atom.pos - block.pos });
    });
    cache.blocks.set(host, { node: block.node, bounds, lines, atoms });
  }
}

/** Room left in a question's frame does not move the question to another page: it ends at the foot of its own. */
function framedRoomHeight(question: HTMLElement) {
  if (question.dataset.questionFrame === undefined || !question.parentElement?.matches("[data-question-room]") && !(question.matches(".group") && question.querySelector("[data-question-room]"))) return 0;
  const room = chalkLeeFramedRoom(question, question.offsetHeight ? question.getBoundingClientRect().height / question.offsetHeight : 1);
  return room ? Math.max(0, room.bottom - room.contentEnd) : 0;
}

function measureChalkLeeAtom(
  editor: Editor,
  element: HTMLElement,
  longTables: Set<HTMLElement>,
  useAtom: (atom: ChalkLeeMeasuredAtom) => void,
  indexedPosition?: (node: Node) => number | undefined, rootPosition?: number
) {
  if (element.closest("[data-linked-placeholder='true'], .chalklee-image-pair-row, .chalklee-auto-image-row") || element.getClientRects().length === 0) return;
  // Page-positioned pictures are clamped after pagination. Counting them as text atoms would move
  // the neighbouring question, then apply the same offset a second time on the next page.
  if (element.parentElement?.matches("[data-picture-side]:not([data-picture-fallback])")) return;
  const keepTogetherQuestion = element.closest<HTMLElement>("[data-pagination-keep-together='true']");
  if (keepTogetherQuestion && keepTogetherQuestion !== element) return;
  const inline = element.matches("[data-chalklee-inline-math]");
  if (inline && element.closest("[data-chalklee-table], .chalklee-question-object.group[data-question-role='matching']:not([data-pagination-overflow='true'])")) return;
  const table = element.matches("[data-chalklee-table]");
  if (table && longTables.has(element)) return;
  // A framed question or box moves with the room kept above it for its title.
  const rect = (element.parentElement?.dataset.frameRoom === "true" ? element.parentElement : element).getBoundingClientRect();
  if (rect.height <= .5) return;
  // A table's own element maps to its first row; a page beginning with the table starts before it. A box kept
  // whole maps to its first paragraph the same way, and would start the next page inside itself, under its title.
  const pos = rootPosition ?? (inline ? indexedPosition?.(element) : undefined) ?? chalkLeeNodeStartPosition(editor, element, inline ? "mathInline" : table ? "table" : element.matches(".chalklee-box") ? "box" : undefined);
  if (pos == null) return;
  // An offset belongs to the picture. Breaking in that space would move the
  // anchor to the next page and apply the same offset a second time.
  const anchor = element.hasAttribute("data-image-offset") && element.parentElement?.matches(".node-image") ? element.parentElement : null;
  const top = anchor ? Math.min(rect.top, anchor.getBoundingClientRect().top) : rect.top;
  useAtom({ pos, image: element.matches("[data-chalklee-image]"), inline, top, bottom: rect.bottom - framedRoomHeight(element) });
}

function chalkLeeFlowItems(
  editor: Editor, content: HTMLElement, scale: number, contentHeight: number, cache?: ChalkLeeFlowMeasurements
): ChalkLeePaginationFlowItem[] {
  syncChalkLeeMatchingPaginationLayout(content, scale, contentHeight);
  const gapHeightAbove = syncQuestionPaginationLayout(content, scale, contentHeight) ?? measureChalkLeeGapHeightAbove(content);
  const contentTop = content.getBoundingClientRect().top;
  const stable = cache && editor.state.doc.childCount >= 64
    && !content.querySelector("canvas, video, iframe, [data-chalklee-graphic]")
    && Array.from(content.getElementsByTagName("img")).every(image => image.complete);
  const blocks = stable ? measureChalkLeeFlowBlocks(editor, content) : undefined;
  if (cache) invalidateChalkLeeFlowBlocks(content, cache, cache.observer.takeRecords());
  const flow = collectChalkLeeFlowItems(editor, content, scale, contentHeight, contentTop, gapHeightAbove, cache);
  if (cache) {
    cache.flow = blocks ? { doc: editor.state.doc, blocks, flow, contentTop, contentHeight } : undefined;
    cache.dirty = new WeakSet();
  }

  const lines = joinChalkLeeFlow(flow, contentHeight);
  const appendix = content.querySelector<HTMLElement>("[data-solution-pages]");
  const start = appendix && chalkLeeNodeStartPosition(editor, appendix, "outputAppendix");
  return start == null ? lines : lines.filter(item => item.pos < start || item.pos === start && item.forced);
}

function joinChalkLeeFlow(flow: ReturnType<typeof collectChalkLeeFlowItems>, contentHeight: number) {
  const { items, openings, notes, headings, frames, questionStarts } = flow;
  const lines = keepChalkLeeNotesWithQuestions(keepChalkLeeQuestionOpeningsTogether(mergeChalkLeeFlowLines(items), openings, contentHeight), notes);
  return keepChalkLeeQuestionStartsTogether(
    keepChalkLeeFrameEdges(keepChalkLeeHeadingsWithNext(lines, headings, contentHeight), frames),
    questionStarts
  );
}

type ChalkLeeFlowBlock = { node: ProseMirrorNode; host: HTMLElement; pos: number; bounds: Pick<DOMRect, "left" | "top" | "width" | "height"> };
type ChalkLeeFlowSnapshot = {
  doc: ProseMirrorNode;
  blocks: ChalkLeeFlowBlock[];
  displayed?: { blocks: ChalkLeeFlowBlock[]; contentTop: number };
  flow: ReturnType<typeof collectChalkLeeFlowItems>;
  contentTop: number;
  contentHeight: number;
};

function paginateChalkLeeMeasuredBlock(
  editor: Editor, content: HTMLElement, scale: number, contentHeight: number, firstPageStart: number,
  items: ChalkLeePaginationFlowItem[], cache: ChalkLeeFlowMeasurements, saved: ChalkLeeFlowSnapshot, local: boolean
) {
  const check = new Set<ChalkLeePaginationFlowItem>();
  const placed = paginateChalkLeeFlow(items, contentHeight, items.length, firstPageStart, check);
  const hasHeaders = local && items.some(item => item.tableHeader);
  if (!hasHeaders && !check.size) return placed;

  return measureWithoutChalkLeePageGaps(content, () => {
    const current = hasHeaders ? refreshChalkLeeFlowHeaders(editor, items, scale, contentHeight) : items;
    if (current) {
      if (hasHeaders) {
        check.clear();
        const breaks = paginateChalkLeeFlow(current, contentHeight, current.length, firstPageStart, check);
        if (!check.size) return breaks;
      }
      const checked = checkChalkLeePageFit(editor, content, scale, contentHeight, firstPageStart, current, check, saved);
      if (checked) return checked;
    }
    // A keep rule crossing blocks or a newly ambiguous page requires the whole authored flow.
    cache.blocks = new WeakMap();
    const full = chalkLeeFlowItems(editor, content, scale, contentHeight, cache);
    return paginateChalkLeeFlow(full, contentHeight, full.length, firstPageStart);
  });
}

/** Repeated headers reserve their actual height on the next sheet. Even unchanged rows at a
 * different screen offset can round to a different height, which also keys their decoration. */
function refreshChalkLeeFlowHeaders(editor: Editor, items: ChalkLeePaginationFlowItem[], scale: number, contentHeight: number) {
  const refreshed = new Map<ChalkLeeRepeatedTableHeader, ChalkLeeRepeatedTableHeader>();
  for (const item of items) {
    if (!item.tableHeader || refreshed.has(item.tableHeader)) continue;
    const row = editor.view.nodeDOM(item.pos);
    const table = row instanceof HTMLTableRowElement ? row.closest("table") : null;
    if (!table) return;
    const rows = Array.from(table.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr[data-node-id]"));
    const header = chalkLeeRepeatedTableHeader(rows, scale, contentHeight);
    if (!header) return;
    refreshed.set(item.tableHeader, header);
  }
  return items.map(item => item.tableHeader ? { ...item, tableHeader: refreshed.get(item.tableHeader) } : item);
}

/** Check both ends of a nearly full page at their new gapless positions. A translation of
 * previously rounded line rectangles can put a line on the other side of the fit threshold. */
function checkChalkLeePageFit(
  editor: Editor, content: HTMLElement, scale: number, contentHeight: number, firstPageStart: number,
  items: ChalkLeePaginationFlowItem[], check: Set<ChalkLeePaginationFlowItem>, saved: ChalkLeeFlowSnapshot
) {
  if (check.size > 128) return;
  const origin = content.getBoundingClientRect().top;
  const byBlock = new Map<HTMLElement, ChalkLeePaginationFlowItem[]>();
  const replacements = new Map<ChalkLeePaginationFlowItem, ChalkLeePaginationFlowItem>();
  for (const item of check) {
    const index = editor.state.doc.resolve(item.pos).index(0);
    const block = saved.blocks[index];
    if (!block || item.forced) return;
    let lines = byBlock.get(block.host);
    if (!lines) {
      const flow = collectChalkLeeFlowItems(editor, block.host, scale, contentHeight, origin, () => 0);
      // A top-level heading and the first line after it share a single break candidate.
      // The descendant walk doesn't see a heading when the heading itself is the root.
      if (block.node.type.name === "heading") {
        const next = saved.blocks[index + 1];
        if (!next) return;
        const following = collectChalkLeeFlowItems(editor, next.host, scale, contentHeight, origin, () => 0);
        flow.headings.push({ from: block.pos, to: next.pos }, ...following.headings);
        flow.items.push(...following.items);
        flow.openings.push(...following.openings);
        flow.notes.push(...following.notes);
        flow.frames.push(...following.frames);
        flow.questionStarts.push(...following.questionStarts);
      }
      lines = joinChalkLeeFlow(flow, contentHeight);
      byBlock.set(block.host, lines);
    }
    const matches = lines.filter(line => line.pos === item.pos && line.kind === item.kind
      && Math.abs(line.top - item.top) < .5 && Math.abs(line.bottom - item.bottom) < .5);
    if (matches.length !== 1) return;
    replacements.set(item, { ...item, top: matches[0].top, bottom: matches[0].bottom });
  }
  const corrected = items.map(item => replacements.get(item) ?? item);
  const next = new Set<ChalkLeePaginationFlowItem>();
  const breaks = paginateChalkLeeFlow(corrected, contentHeight, corrected.length, firstPageStart, next);
  const verified = new Set(replacements.values());
  if (Array.from(next).every(item => verified.has(item))) return breaks;
}

/** Walk the direct siblings together. Looking up every position with nodeDOM
 * starts at the first view sibling every time. Fall back at any unrecognized
 * node, including a React wrapper whose contents have not been drawn yet. */
function forEachFlowBlock(editor: Editor, content: HTMLElement,
  visit: (node: ProseMirrorNode, pos: number, host: HTMLElement) => void) {
  const doc = editor.state.doc;
  const ordered = content === editor.view.dom && doc.childCount >= 128;
  let next = ordered ? content.firstElementChild : null;
  doc.forEach((node, pos) => {
    while (next?.classList.contains("ProseMirror-widget")) next = next.nextElementSibling;
    const id = node.attrs.id;
    let matches = false;
    if (next && typeof id === "string" && id) {
      switch (node.type.name) {
        case "paragraph": matches = next.localName === "p" && next.getAttribute("data-node-id") === id; break;
        case "heading": matches = next.localName === `h${node.attrs.level}` && next.getAttribute("data-node-id") === id; break;
        case "question":
        case "questionGroup":
          matches = next.classList.contains(`node-${node.type.name}`) && next.firstElementChild?.getAttribute("data-node-id") === id;
          break;
      }
    }
    const host = matches ? next : editor.view.nodeDOM(pos);
    if (host instanceof HTMLElement && host.parentElement === content) {
      next = ordered ? host.nextElementSibling : null;
      visit(node, pos, host);
    } else next = null;
  });
}

function measureChalkLeeFlowBlocks(editor: Editor, content: HTMLElement) {
  const blocks: ChalkLeeFlowBlock[] = [];
  forEachFlowBlock(editor, content, (node, pos, host) => {
    blocks.push({ node, host, pos, bounds: host.getBoundingClientRect() });
  });
  return blocks.length === editor.state.doc.childCount ? blocks : undefined;
}

/** Capture the placed spacers so an edit inside a single unbroken block can be measured
 * with the rest of the paper still paginated. The spacers are temporary editor decorations. */
export function rememberChalkLeeDisplayedFlow(content: HTMLElement) {
  const saved = flowMeasurements.get(content)?.flow;
  if (!saved || !saved.blocks.every(block => block.host.parentElement === content)) return;
  saved.displayed = {
    blocks: saved.blocks.map(block => ({ ...block, bounds: block.host.getBoundingClientRect() })),
    contentTop: content.getBoundingClientRect().top
  };
}

// A paragraph kept with a figure or the following question must be measured in context.
// A standalone text paragraph has only line positions strictly inside its own range.
function canMeasureParagraphAlone(previous: ChalkLeeFlowBlock, node: ProseMirrorNode, saved: ChalkLeeFlowSnapshot) {
  if (!isChalkLeePlainParagraph(previous.node) || !isChalkLeePlainParagraph(node)
    || saved.flow.headings.some(heading => heading.from === previous.pos)) return false;
  const end = previous.pos + previous.node.nodeSize;
  let found = false;
  for (const item of saved.flow.items) {
    if (item.pos < previous.pos || item.pos >= end) continue;
    if (item.pos === previous.pos || item.image || item.inline || item.forced) return false;
    found = true;
  }
  return found;
}

function updateChalkLeeDisplayedBlock(
  editor: Editor, content: HTMLElement, scale: number, contentHeight: number, cache: ChalkLeeFlowMeasurements, fitWithQuestion: boolean
) {
  invalidateChalkLeeFlowBlocks(content, cache, cache.observer.takeRecords());
  const saved = cache.flow, displayed = saved?.displayed;
  const doc = editor.state.doc;
  if (!saved || !displayed || saved.contentHeight !== contentHeight || !saved.doc.sameMarkup(doc)
    || saved.blocks.length !== doc.childCount) return;
  const index = saved.blocks.findIndex((block, i) => block.node !== doc.child(i));
  if (index < 0) return;
  const previous = saved.blocks[index], placed = displayed.blocks[index], node = doc.child(index);
  const paragraph = node.type.name === "paragraph";
  const selector = paragraph ? "p" : ".node-question";
  if (!node.sameMarkup(previous.node) || !previous.host.matches(selector)
    || (paragraph ? !canMeasureParagraphAlone(previous, node, saved) : node.type.name !== "question")
    || Math.abs(placed.bounds.height - previous.bounds.height) >= .05
    || saved.blocks.some((block, i) => i > index && block.node !== doc.child(i))) return;
  const blocks = measureChalkLeeFlowBlocks(editor, content);
  if (!blocks) return;
  const current = blocks[index];
  if (!current.host.matches(selector)
    || current.host.querySelector(".chalklee-page-gap, .chalklee-page-repeat-header, [data-chalklee-page-break], .chalklee-auto-image-row, canvas, video, iframe, [data-chalklee-graphic]")
    || Array.from(current.host.getElementsByTagName("img")).some(image => !image.complete)
    || current.host.previousElementSibling?.matches(".chalklee-page-gap")
    || current.host.nextElementSibling?.matches(".chalklee-page-gap")) return;

  // Other blocks must retain their content, geometry and clean measurements below.
  // Fitting a formula here changes the layout we just read, so measure the paper again.
  if (fitWithQuestion && fitChalkLeeWideFormulas(current.host, scale)) {
    cache.blocks = new WeakMap();
    return;
  }
  if (!paragraph) syncQuestionPaginationLayout(current.host, scale, contentHeight);
  current.bounds = current.host.getBoundingClientRect();
  const top = content.getBoundingClientRect().top;
  const offset = top - displayed.contentTop;
  const delta = current.bounds.height - placed.bounds.height;
  // Page decorations can absorb a height change. Reuse the measured flow only when every
  // following block actually moved by the same amount, and the rest of its layout is intact.
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i], last = displayed.blocks[i];
    // Chromium transforms both box edges into float32 screen coordinates. Comparing two
    // transformed rectangles near the end of a book can differ by a quarter of a screen pixel.
    const coordinate = Math.max(1, Math.abs(block.bounds.top), Math.abs(last.bounds.top),
      Math.abs(block.bounds.top + block.bounds.height), Math.abs(last.bounds.top + last.bounds.height));
    const tolerance = Math.min(.27, scale / 2, .02 + coordinate * 4 * 2 ** -23);
    if (i !== index && (block.node !== last.node || block.host !== last.host || cache.dirty.has(block.host)
      || Math.abs(block.bounds.height - last.bounds.height) >= tolerance)) return;
    if (block.bounds.width !== last.bounds.width || block.bounds.left !== last.bounds.left
      || Math.abs(block.bounds.top - last.bounds.top - offset - (i > index ? delta : 0)) >= tolerance) return;
  }
  const oldEnd = previous.pos + previous.node.nodeSize;
  if (saved.flow.items.some(item => item.forced && item.pos >= previous.pos && item.pos <= oldEnd)) return;
  const localOrigin = current.bounds.top - (previous.bounds.top - saved.contentTop);
  const fresh = collectChalkLeeFlowItems(editor, current.host, scale, contentHeight, localOrigin, () => 0);
  const flow = replaceMeasuredBlock(saved.flow, fresh, previous.pos, oldEnd, current.node.nodeSize - previous.node.nodeSize, delta / scale);
  const gapless = blocks.map((block, i) => {
    const bounds = saved.blocks[i].bounds;
    return { ...block, bounds: { left: bounds.left, width: bounds.width,
      top: bounds.top + (i > index ? delta : 0), height: bounds.height + (i === index ? delta : 0) } };
  });
  cache.flow = { doc: editor.state.doc, blocks: gapless, flow, contentTop: saved.contentTop, contentHeight };
  cache.dirty = new WeakSet();
  return joinChalkLeeFlow(flow, contentHeight);
}

function replaceMeasuredBlock(
  previous: ReturnType<typeof collectChalkLeeFlowItems>, fresh: ReturnType<typeof collectChalkLeeFlowItems>,
  from: number, to: number, shift: number, dy: number
) {
  type Entry = { pos?: number; from?: number; to?: number; top?: number; bottom?: number;
    tableStart?: number; start?: { pos: number; top: number } };
  function replace<T extends Entry>(previous: T[], local: T[]): T[] {
    const prefix: T[] = [], suffix: T[] = [];
    for (const entry of previous) {
      const pos = entry.pos ?? entry.from!;
      if (pos < from) prefix.push(entry);
      else if (pos >= to) {
        if (!shift && !dy) { suffix.push(entry); continue; }
        const next = { ...entry };
        if (next.pos !== undefined) next.pos += shift;
        if (next.from !== undefined) next.from += shift;
        if (next.to !== undefined) next.to += shift;
        if (next.tableStart !== undefined) next.tableStart += shift;
        if (next.top !== undefined) next.top += dy;
        if (next.bottom !== undefined) next.bottom += dy;
        if (next.start) next.start = { pos: next.start.pos + shift, top: next.start.top + dy };
        suffix.push(next);
      }
    }
    return prefix.concat(local, suffix);
  }
  return {
    items: replace(previous.items, fresh.items), openings: replace(previous.openings, fresh.openings),
    notes: replace(previous.notes, fresh.notes), headings: replace(previous.headings, fresh.headings),
    frames: replace(previous.frames, fresh.frames), questionStarts: replace(previous.questionStarts, fresh.questionStarts)
  };
}

const leadInStates = new WeakMap<HTMLElement, { shown: Set<HTMLElement>; hold?: ChalkLeeLeadInHold }>();
const leadInWatchers = new WeakSet<Editor>();

/** The top-level paragraph holding the caret while the teacher types on the paper. */
function typedPaperParagraph(editor: Editor, content: HTMLElement): HTMLElement | undefined {
  if (editor.isDestroyed || !editor.isFocused || content !== editor.view.dom) return;
  const { $from, $to } = editor.state.selection;
  if ($from.depth !== 1 || $to.parent !== $from.parent || $from.parent.type.name !== "paragraph") return;
  const host = editor.view.nodeDOM($from.before(1));
  return host instanceof HTMLElement && host.parentElement === content ? host : undefined;
}

/** Paragraphs that open the following question. Those being typed in keep their page until
 * the caret leaves them, which lays the paper out again so it matches the printed copy. */
function questionLeadIns(editor: Editor, content: HTMLElement): HTMLElement[] {
  if (content !== editor.view.dom) return chalkLeeQuestionLeadIns(content);
  const state = leadInStates.get(content);
  const { leadIns, hold } = chalkLeeHeldQuestionLeadIns(content, typedPaperParagraph(editor, content), state?.hold, state?.shown);
  leadInStates.set(content, { shown: new Set(leadIns), hold });
  if (hold && !leadInWatchers.has(editor)) {
    leadInWatchers.add(editor);
    const settle = () => {
      const current = leadInStates.get(content);
      if (!current?.hold) return;
      const typing = typedPaperParagraph(editor, content);
      if (typing && chalkLeeQuestionLeadInRun(typing)?.question === current.hold.question) return;
      current.hold = undefined;
      content.closest(".chalklee-paper")?.dispatchEvent(new Event("chalklee:full-layout"));
    };
    editor.on("selectionUpdate", settle);
    editor.on("blur", settle);
    editor.once("destroy", () => {
      editor.off("selectionUpdate", settle);
      editor.off("blur", settle);
    });
  }
  return leadIns;
}

function collectChalkLeeFlowItems(
  editor: Editor, content: HTMLElement, scale: number, contentHeight: number, contentTop: number,
  gapHeightAbove: (top: number) => number, cache?: ChalkLeeFlowMeasurements
) {
  let items: ChalkLeePaginationFlowItem[] = [];
  const atoms: ChalkLeePaginationFlowItem[] = cache ? [] : items;
  const longTables = chalkLeeLongTables(content, scale, contentHeight);
  measureChalkLeeFlowRects(editor, content, longTables, (line, position = 0) => {
    const gapHeight = gapHeightAbove(line.top);
    items.push({
      pos: position + line.pos,
      top: (line.top - contentTop - gapHeight) / scale,
      bottom: (line.bottom - contentTop - gapHeight) / scale,
      ...(line.blank ? { blank: true } : {})
    });
  }, (atom, position = 0) => {
    atoms.push({
      ...atom,
      pos: position + atom.pos,
      top: (atom.top - contentTop - gapHeightAbove(atom.top)) / scale,
      bottom: (atom.bottom - contentTop - gapHeightAbove(atom.bottom)) / scale
    });
  }, cache);
  // Preserve ordering for equivalent positions before applying the keep rules.
  if (cache) for (const atom of atoms) items.push(atom);

  for (const table of longTables) {
    const rows = Array.from(table.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr[data-node-id]:not(.chalklee-page-gap-table)"));
    const breakAvailability = tableRowBreakAvailability(rows.map((row) => Array.from(row.cells).map((cell) => cell.rowSpan)));
    const tableGroup = table.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId ?? String(chalkLeeNodeStartPosition(editor, table) ?? "table");
    const tableHeader = chalkLeeRepeatedTableHeader(rows, scale, contentHeight);
    const tableHeaderRowCount = rows.findIndex((row) => row.dataset.repeatHeader !== "true");
    const normalizedTableHeaderRowCount = tableHeaderRowCount < 0 ? rows.length : tableHeaderRowCount;
    const tableStart = chalkLeeNodeStartPosition(editor, table, "table") ?? undefined;
    // A page cannot begin before the table's first body row: its header rows would stand alone at the
    // bottom of the page before, which the printer never does. Up to that row the whole table moves.
    let opening = true;
    rows.forEach((row, rowIndex) => {
      const rect = row.getBoundingClientRect();
      if (rect.height <= .5) return;
      const pos = chalkLeeNodeStartPosition(editor, row);
      if (pos == null) return;
      const gapHeight = gapHeightAbove(rect.top);
      items.push({
        pos,
        top: (rect.top - contentTop - gapHeight) / scale,
        bottom: (rect.bottom - contentTop - gapHeight) / scale,
        kind: "table",
        tableColumns: Array.from(row.cells).reduce((columns, cell) => columns + Math.max(1, cell.colSpan), 0),
        tableGroup,
        tableHeader: tableHeader && rowIndex >= normalizedTableHeaderRowCount ? tableHeader : undefined,
        breakAllowed: breakAvailability[rowIndex],
        ...(opening && tableStart != null ? { tableStart } : {})
      });
      if (rowIndex >= normalizedTableHeaderRowCount) opening = false;
    });
  }

  for (const pageBreak of content.querySelectorAll<HTMLElement>("[data-chalklee-page-break]")) {
    const rect = pageBreak.getBoundingClientRect();
    const pos = chalkLeeNodeEndPosition(editor, pageBreak, "pageBreak");
    if (pos == null) continue;
    const gapHeight = gapHeightAbove(rect.bottom);
    const top = (rect.bottom - contentTop - gapHeight) / scale;
    items.push({ pos, top, bottom: top, forced: true });
  }

  // A cover and contents take their own pages: the body starts on the next one, even when it is empty.
  const frontSpacer = content.querySelector<HTMLElement>(":scope > [data-chalklee-front-spacer]");
  if (frontSpacer) {
    const rect = frontSpacer.getBoundingClientRect();
    const top = (rect.bottom - contentTop - gapHeightAbove(rect.bottom)) / scale;
    items.push({ pos: 0, top, bottom: top, forced: true });
  }

  for (const row of content.querySelectorAll<HTMLElement>(".chalklee-auto-image-row")) {
    if (row.closest("[data-pagination-keep-together='true']") || !row.getClientRects().length
      || row.querySelectorAll("[data-chalklee-image]").length !== row.children.length) continue;
    const range = chalkLeeImageRowRange(row);
    if (!range) continue;
    const { from, to } = range;
    const rect = row.getBoundingClientRect();
    for (let i = items.length - 1; i >= 0; i--) if (items[i].pos >= from && items[i].pos < to) items.splice(i, 1);
    items.push({ pos: from, image: true, top: (rect.top - contentTop - gapHeightAbove(rect.top)) / scale,
      bottom: (rect.bottom - contentTop - gapHeightAbove(rect.bottom)) / scale });
  }

  // Keep a picture with its immediately preceding explanation or proof line.
  // Hidden source anchors are renderer plumbing for an automatic image row.
  for (const figure of content.querySelectorAll<HTMLElement>("[data-chalklee-image], .chalklee-auto-image-row")) {
    if (figure.closest(".chalklee-image-pair-row, .chalklee-auto-image-cell") || !figure.getClientRects().length) continue;
    if (figure.dataset.imageLayout === "inline" || figure.dataset.imageLayout?.startsWith("wrap-")) continue;
    const previous = previousChalkLeeFigureParagraph(figure);
    if (!previous?.matches("p") || !(previous.textContent?.trim() || previous.querySelector("[data-chalklee-inline-math]"))) continue;
    const before = previous.getBoundingClientRect(), after = figure.getBoundingClientRect();
    const top = (before.top - contentTop - gapHeightAbove(before.top)) / scale;
    const bottom = (after.bottom - contentTop - gapHeightAbove(after.bottom)) / scale;
    if (bottom - top > contentHeight * .65) continue;
    if (figure.closest("[data-pagination-keep-together='true']")) continue;
    const from = chalkLeeNodeStartPosition(editor, previous);
    const figurePos = figure.matches(".chalklee-auto-image-row") ? chalkLeeImageRowRange(figure)?.from : chalkLeeNodeStartPosition(editor, figure);
    if (from == null || figurePos == null) continue;
    for (let index = items.length - 1; index >= 0; index--) if (items[index].pos >= from && items[index].pos <= figurePos) items.splice(index, 1);
    items.push({ pos: from, image: true, top, bottom });
  }

  // A question's stem, figure and options move together; its answer and analysis go on from there line by line.
  const flowRect = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return { top: (rect.top - contentTop - gapHeightAbove(rect.top)) / scale, bottom: (rect.bottom - contentTop - gapHeightAbove(rect.bottom)) / scale };
  };
  const regionType = (region: HTMLElement) => region.dataset.chalkleeRegion === "answer" ? "questionAnswer" : "questionAnalysis";
  const bodies: { from: number; to: number; top: number; bottom: number }[] = [];
  for (const question of content.querySelectorAll<HTMLElement>(".chalklee-question-object:not(.group)[data-pagination-keep-body='true']")) {
    const solution = chalkLeeQuestionSolutions(question)[0];
    if (!solution || question.querySelector("[data-chalklee-page-break]")) continue;
    const from = chalkLeeNodeStartPosition(editor, question, "question"), to = chalkLeeNodeStartPosition(editor, solution, regionType(solution));
    const top = flowRect(question).top, bottom = flowRect(solution).top;
    if (from != null && to != null && to > from && bottom > top) bodies.push({ from, to, top, bottom });
  }
  // Among the solutions collected at the end of the paper, each question's headings go to a page with the opening of
  // its solutions. The first takes the title of them all along.
  const solutionHeadings: { from: number; to: number }[] = [];
  for (const entry of content.querySelectorAll<HTMLElement>(".chalklee-print-solution-entry")) {
    const label = entry.querySelector<HTMLElement>(":scope > h4"), from = chalkLeeNodeStartPosition(editor, entry, "outputAppendixEntry");
    if (from == null || !label?.getClientRects().length) continue;
    const appendix = entry.closest<HTMLElement>("[data-chalklee-output-appendix]");
    const opens = appendix?.querySelector(".chalklee-print-solution-entry") === entry ? appendix : entry;
    items.push({ pos: from, top: flowRect(opens).top, bottom: flowRect(label).bottom });
    solutionHeadings.push({ from, to: from + 1 });
  }
  items = replaceChalkLeeFlowRanges(items, bodies);

  // Questions whose pictures share a row move with the row as one block. This comes after each question's own
  // keep rules, which would otherwise replace the block with their parts and leave the row unmeasured.
  for (const row of content.querySelectorAll<HTMLElement>('.chalklee-image-pair-row:not([data-suspended="true"])')) {
    const from = Number(row.dataset.pairFrom), to = Number(row.dataset.pairTo);
    const firstId = row.querySelector<HTMLElement>("[data-pair-question]")?.dataset.pairQuestion;
    const first = Array.from(content.querySelectorAll<HTMLElement>(".chalklee-question-object")).find(q => q.dataset.nodeId === firstId);
    if (!first || row.querySelectorAll("[data-chalklee-image]").length !== row.querySelectorAll("[data-pair-question]").length) continue;
    const top = first.getBoundingClientRect().top, bottom = row.getBoundingClientRect().bottom;
    for (let i = items.length - 1; i >= 0; i--) if (items[i].pos >= from && items[i].pos < to) items.splice(i, 1);
    items.push({ pos: from, top: (top - contentTop - gapHeightAbove(top)) / scale,
      bottom: (bottom - contentTop - gapHeightAbove(bottom)) / scale });
  }

  // Page clamping moves a single picture up if needed. A later float
  // clearing another picture cannot move into its space. Keep that stack
  // together from its slot, independent of where the pictures are owned.
  for (const slot of content.querySelectorAll<HTMLElement>("[data-picture-side] + [data-picture-side]:not([data-picture-fallback])")) {
    const figure = slot.firstElementChild;
    if (!figure?.getClientRects().length) continue;
    const { top } = flowRect(slot), { top: placed, bottom } = flowRect(figure);
    const drop = parseFloat(slot.style.getPropertyValue("--chalklee-image-drop")) || 0;
    if (placed <= top + drop + .5 || bottom - top > contentHeight) continue;
    items.push({ pos: editor.view.posAtDOM(slot, 0), top, bottom, image: true });
  }

  // A picture free to reach past its stem stays on its question's page: nothing breaks from the top of the question down
  // to the bottom of the picture, beside whatever follows it there. Too tall for a page, it is left to the parts.
  for (const figure of content.querySelectorAll<HTMLElement>("[data-chalklee-image][data-image-free]")) {
    if (!figure.getClientRects().length || figure.parentElement?.matches("[data-picture-side]:not([data-picture-fallback])")) continue;
    const question = figure.closest<HTMLElement>(".chalklee-question-object");
    const from = question ? chalkLeeNodeStartPosition(editor, question, question.classList.contains("group") ? "questionGroup" : "question") : chalkLeeNodeStartPosition(editor, figure);
    if (from == null) continue;
    const top = flowRect(question ?? figure).top;
    let bottom = flowRect(figure).bottom + (parseFloat(getComputedStyle(figure).marginBottom) || 0);
    if (bottom - top > contentHeight) continue;
    const forced = items.find(item => item.forced && item.pos > from)?.pos ?? Infinity;
    const beside = items.filter(item => item.pos >= from && item.pos < forced && !item.forced && item.top < bottom);
    if (!beside.length) continue;
    for (const item of beside) bottom = Math.max(bottom, item.bottom);
    if (bottom - top > contentHeight) continue;
    items = items.filter(item => !beside.includes(item));
    items.push({ pos: from, top, bottom });
  }

  // Keep compact prompts together; longer passages and their subquestions use
  // the space already available instead of moving an almost full page as a unit.
  const groups: { from: number; to: number; top: number; bottom: number }[] = [];
  for (const group of content.querySelectorAll<HTMLElement>(".chalklee-question-object.group")) {
    const body = chalkLeeGroupBody(group);
    if (!body?.hasVisibleSubquestions) continue;
    const before = group.getBoundingClientRect(), after = body.last.getBoundingClientRect();
    const top = (before.top - contentTop - gapHeightAbove(before.top)) / scale;
    const bottom = (after.bottom - contentTop - gapHeightAbove(after.bottom)) / scale;
    const from = chalkLeeNodeStartPosition(editor, group);
    const to = chalkLeeNodeEndPosition(editor, body.last, "subQuestionList");
    if (from == null || to == null) continue;
    groups.push({ from, to, top, bottom });
  }
  const options = Array.from(content.querySelectorAll<HTMLElement>("[data-chalklee-option]")).flatMap(option => {
    if (!option.getClientRects().length || option.closest("[data-pagination-keep-together='true']")) return [];
    const from = chalkLeeNodeStartPosition(editor, option, "option");
    const to = chalkLeeNodeEndPosition(editor, option, "option");
    const top = option.getBoundingClientRect().top;
    return from == null || to == null ? [] : [{ from, to, top: (top - contentTop - gapHeightAbove(top)) / scale }];
  });
  items = keepChalkLeeOptionMarkersWithContent(items, options);
  // Subquestions side by side go to a page a row at a time, with the room under them: what each holds is beside what
  // the others do. The first row takes a short material with it.
  const rowByFirst = new Map<Element, HTMLElement[]>();
  const rows = Array.from(content.querySelectorAll<HTMLElement>("[data-chalklee-subquestions][data-sub-columns]")).flatMap(list =>
    chalkLeeSubquestionRowElements(list).flatMap((row, index) => {
      if (row.some(part => part.querySelector("[data-chalklee-page-break]"))) return [];
      rowByFirst.set(row[0], row);
      const objects = row.map(part => part.querySelector<HTMLElement>(".chalklee-question-object") ?? part);
      let from = chalkLeeNodeStartPosition(editor, objects[0], "question");
      const to = chalkLeeNodeEndPosition(editor, objects.at(-1)!, "question");
      if (from == null || to == null) return [];
      let top = Math.min(...row.map(part => flowRect(part).top));
      const foot = chalkLeeSubquestionRowBottom(row, scale), bottom = (foot - contentTop - gapHeightAbove(foot)) / scale;
      const group = index ? null : list.closest<HTMLElement>(".chalklee-question-object.group"), opening = group && flowRect(group).top;
      if (opening != null && (bottom - opening <= contentHeight * .65 || chalkLeeSubquestionsShownBesideStem(list))) {
        const start = chalkLeeNodeStartPosition(editor, group!);
        if (start != null) { from = start; top = opening; }
      }
      return [{ from, to, top, bottom }];
    }));
  items = replaceChalkLeeFlowRanges(items, rows.filter(row => !items.some(item => item.forced && item.pos > row.from && item.pos < row.to)));
  // Keep a short supplementary passage with the following question (or its whole row).
  const passages: typeof groups = [];
  for (const material of content.querySelectorAll<HTMLElement>('[data-chalklee-subquestions] > [data-chalklee-region="material"]')) {
    let next = material.nextElementSibling;
    while (next?.matches(".chalklee-page-gap, .ProseMirror-widget")) next = next.nextElementSibling;
    if (!(next instanceof HTMLElement) || !next.matches(".node-question") || material.closest("[data-pagination-keep-together='true']")) continue;
    const from = chalkLeeNodeStartPosition(editor, material, "questionMaterial");
    const row = rowByFirst.get(next);
    const last = row?.at(-1) ?? next;
    const to = chalkLeeNodeEndPosition(editor, last.querySelector<HTMLElement>(".chalklee-question-object") ?? last, "question");
    if (from == null || to == null) continue;
    const top = flowRect(material).top, foot = row ? chalkLeeSubquestionRowBottom(row, scale) : next.getBoundingClientRect().bottom;
    passages.push({ from, to, top, bottom: (foot - contentTop - gapHeightAbove(foot)) / scale });
  }
  items = keepChalkLeeShortGroupsTogether(items, passages, contentHeight);
  items = keepChalkLeeShortGroupsTogether(items, groups, contentHeight);

  // Place style breaks after measuring the parts kept together, so even a short question
  // can start its solution on another sheet without losing the requested break.
  const { before, keep } = stylePagination(editor, content);
  for (const [pos, element] of before) {
    const { top } = flowRect(element);
    items.push({ pos, top, bottom: top, forced: true });
  }

  const frameOpenings: { pos: number; top: number; bottom: number }[] = [];
  for (const group of content.querySelectorAll<HTMLElement>('.chalklee-question-object.group[data-question-role="matching"][data-pagination-overflow="true"]')) {
    if (group.querySelector("[data-chalklee-page-break]")) continue;
    const container = group.querySelector<HTMLElement>(":scope > .chalklee-question-object-content > [data-node-view-content-react]");
    for (const frame of container?.querySelectorAll<HTMLElement>(":scope > :is([data-chalklee-subquestions], [data-chalklee-options])") ?? []) {
      const questions = frame.matches("[data-chalklee-subquestions]");
      // Only the first option belongs to the frame opening.
      const first = questions
        ? Array.from(frame.children).find(element => element.getClientRects().length && !element.matches(".chalklee-page-gap, [data-linked-placeholder='true']"))
        : frame.querySelector<HTMLElement>("[data-chalklee-option]");
      if (!first) continue;
      const rect = frame.getBoundingClientRect(), last = first.getBoundingClientRect();
      let top = (rect.top - contentTop - gapHeightAbove(rect.top)) / scale;
      const bottom = (last.bottom - contentTop - gapHeightAbove(last.bottom)) / scale;
      // An untyped lookup resolves these containers to the enclosing group;
      // a break before shared options would then move the earlier questions.
      let pos = chalkLeeNodeStartPosition(editor, frame, questions ? "subQuestionList" : "optionGroup");
      if (questions) {
        const before = group.getBoundingClientRect();
        const groupTop = (before.top - contentTop - gapHeightAbove(before.top)) / scale;
        if (bottom - groupTop <= contentHeight * .65) { top = groupTop; pos = chalkLeeNodeStartPosition(editor, group); }
      }
      if (pos != null) frameOpenings.push({ pos, top, bottom });
    }
  }
  items = keepChalkLeeFrameOpeningsTogether(items, frameOpenings, contentHeight);

  const titles = new Set(chalkLeeMaterialTitles(content));
  const openings: ChalkLeeFlowOpening[] = Array.from(content.querySelectorAll<HTMLElement>('[data-chalklee-region="stem"], [data-chalklee-region="material"]')).flatMap(stem => {
    const first = Array.from(stem.children).find(child => !child.matches(".chalklee-page-gap") && !titles.has(child as HTMLElement));
    if (!first?.matches("p") || first.closest("[data-pagination-keep-together='true']")) return [];
    const from = chalkLeeNodeStartPosition(editor, first as HTMLElement, "paragraph");
    const node = from == null ? undefined : editor.state.doc.nodeAt(from);
    if (from == null || !node) return [];
    // The number is drawn before the first line of the question's first paragraph.
    // A page break inside that paragraph would leave the number on the page above.
    const visible = (parent: Element | null) => Array.from(parent?.children ?? []).find(child => !child.matches(".chalklee-page-gap") && child.getClientRects().length);
    const question = stem.closest<HTMLElement>(".chalklee-question-object");
    const pos = question && visible(stem) === first && visible(stem.parentElement) === stem
      ? chalkLeeNodeStartPosition(editor, question, question.classList.contains("group") ? "questionGroup" : "question") : null;
    const rect = question?.getBoundingClientRect();
    const start = pos != null && rect ? { pos, top: (rect.top - contentTop - gapHeightAbove(rect.top)) / scale } : undefined;
    return [{ from, to: from + node.nodeSize, ...(start ? { start } : {}) }];
  });
  // An answer or analysis breaks between any of its lines but the first two and the last two, wherever it stands:
  // under its question, after a group's subquestions or at the end of the paper. Its label is drawn beside its first line.
  for (const region of content.querySelectorAll<HTMLElement>('[data-chalklee-region="answer"], [data-chalklee-region="analysis"]')) {
    if (region.closest("[data-solution-pages]")) continue;
    if (!region.getClientRects().length) continue;
    const from = chalkLeeNodeStartPosition(editor, region, regionType(region));
    const node = from == null ? undefined : editor.state.doc.nodeAt(from);
    if (from == null || !node) continue;
    const summary = region.closest<HTMLElement>(".chalklee-group-solution");
    const parts = Array.from(summary?.children ?? []).filter(child => child.matches("[data-chalklee-region]") && child.getClientRects().length);
    const opens = summary && parts[0] === region ? summary : region, closes = summary && parts.at(-1) === region ? summary : region;
    const pos = opens === region ? from : chalkLeeNodeStartPosition(editor, opens);
    openings.push({ from, to: from + node.nodeSize, solutionBottom: flowRect(closes).bottom, ...(pos == null ? {} : { start: { pos, top: flowRect(opens).top } }) });
  }
  openings.sort((a, b) => a.from - b.from);
  const notes = Array.from(content.querySelectorAll<HTMLElement>(".chalklee-question-note")).flatMap(note => {
    const question = note.parentElement;
    if (!question?.matches(".chalklee-question-object") || !note.getClientRects().length) return [];
    const from = chalkLeeNodeStartPosition(editor, question, question.classList.contains("group") ? "questionGroup" : "question");
    const node = from == null ? undefined : editor.state.doc.nodeAt(from);
    if (from == null || !node) return [];
    const rect = note.getBoundingClientRect();
    return [{ from, to: from + node.nodeSize, top: (rect.top - contentTop - gapHeightAbove(rect.top)) / scale, bottom: (rect.bottom - contentTop - gapHeightAbove(rect.bottom)) / scale }];
  });
  const headings = Array.from(content.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")).flatMap(element => {
    if (!element.getClientRects().length || element.closest("[data-pagination-keep-together='true']")) return [];
    const from = chalkLeeNodeStartPosition(editor, element);
    const node = from == null ? undefined : editor.state.doc.nodeAt(from);
    return from != null && node?.type.name === "heading" ? [{ from, to: from + node.nodeSize }] : [];
  });
  // A block set beside the text after it goes to a page with the lines beside it and the first line below it, as a
  // heading does with what follows: a page break among them would leave it standing over the foot of the page.
  const wraps = Array.from(content.querySelectorAll<HTMLElement>(".chalklee-box[data-box-layout^='wrap-'], .node-graphic[data-graphic-layout^='wrap-'] > [data-chalklee-graphic]")).flatMap(box => {
    if (!box.getClientRects().length) return [];
    const from = chalkLeeNodeStartPosition(editor, box, box.matches("[data-chalklee-graphic]") ? "graphic" : "box");
    const node = from == null ? undefined : editor.state.doc.nodeAt(from);
    if (from == null || !node) return [];
    const end = from + node.nodeSize, rect = box.getBoundingClientRect();
    const bottom = (rect.bottom - contentTop - gapHeightAbove(rect.bottom)) / scale;
    let to = end;
    for (const item of items) if (item.pos >= end && item.top < bottom - .5) to = Math.max(to, item.pos + 1);
    return [{ from, to }];
  });
  const leadIns = questionLeadIns(editor, content);
  const closings = [...keep, ...chalkLeeClosingKeepWithNext(content), ...titles, ...chalkLeeSharedChoiceLeadIns(content), ...leadIns].flatMap(paragraph => {
    const from = chalkLeeNodeStartPosition(editor, paragraph, paragraph.matches("[data-chalklee-answer-line]") ? "answerLine" : "paragraph");
    const node = from == null ? undefined : editor.state.doc.nodeAt(from);
    return from != null && node ? [{ from, to: from + node.nodeSize }] : [];
  });
  // Framed boxes and questions that may break print their padding and border on every page.
  const frames = Array.from(content.querySelectorAll<HTMLElement>(":is(.chalklee-box, .chalklee-question-object)[data-question-frame]")).flatMap(frame => {
    if (frame.dataset.paginationKeepTogether === "true" || !frame.getClientRects().length) return [];
    const pos = chalkLeeNodeStartPosition(editor, frame, frame.matches(".chalklee-box") ? "box" : frame.classList.contains("group") ? "questionGroup" : "question");
    if (pos == null) return [];
    const style = getComputedStyle(frame);
    const outer = (frame.parentElement?.dataset.frameRoom === "true" ? frame.parentElement : frame).getBoundingClientRect(), rect = frame.getBoundingClientRect();
    return [{ pos, top: (outer.top - contentTop - gapHeightAbove(outer.top)) / scale, bottom: (rect.bottom - contentTop - gapHeightAbove(rect.bottom)) / scale,
      topInsetPx: (parseFloat(style.paddingTop) || 0) + (parseFloat(style.borderTopWidth) || 0),
      bottomInsetPx: (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0) }];
  });
  const questionStarts = Array.from(content.querySelectorAll<HTMLElement>(".chalklee-question-object")).flatMap(question => {
    if (question.dataset.linkedPlaceholder === "true" || question.dataset.paginationKeepTogether === "true" || !question.getClientRects().length) return [];
    const from = chalkLeeNodeStartPosition(editor, question, question.classList.contains("group") ? "questionGroup" : "question");
    const node = from == null ? undefined : editor.state.doc.nodeAt(from);
    if (from == null || !node) return [];
    const rect = (question.parentElement?.dataset.frameRoom === "true" ? question.parentElement : question).getBoundingClientRect();
    return [{ from, to: from + node.nodeSize, top: (rect.top - contentTop - gapHeightAbove(rect.top)) / scale }];
  });
  // A box in columns breaks between the blocks it holds, each page's part of it set in its own columns: what is
  // measured inside it, column beside column, gives way to one step for each of its blocks.
  const columned = chalkLeeColumnBoxFlow(editor, content, scale, contentHeight, contentTop, gapHeightAbove);
  if (!columned.length) return { items, openings, notes, headings: [...headings, ...solutionHeadings, ...closings, ...wraps], frames, questionStarts };
  const inside = (pos: number) => columned.some(box => pos > box.from && pos < box.to);
  return {
    items: [...items.filter(item => !inside(item.pos)), ...columned.flatMap(box => box.items)],
    openings: openings.filter(opening => !inside(opening.from)),
    notes: notes.filter(note => !inside(note.from)),
    headings: [...headings, ...solutionHeadings, ...closings, ...wraps].filter(heading => !inside(heading.from)),
    frames: frames.filter(frame => !inside(frame.pos)),
    questionStarts: questionStarts.filter(start => !inside(start.from))
  };
}

const KEPT = "[data-pagination-keep-together='true']";

/** What a question longer than a page goes on to the next page between, down to its paragraphs. */
const BROKEN_IN_COLUMNS = new Set(["question", "questionGroup", "subQuestionList", "questionSolution", "questionStem", "questionMaterial", "questionAnswer", "questionAnalysis"]);

/** Whether a page gap in this block can cross the columns the block is set in: only through plain blocks around it. */
function crossesColumns(inside: Element, block: Element) {
  for (let element: Element | null = inside; element; element = element.parentElement) {
    const style = getComputedStyle(element);
    if (style.display !== "block" || style.float !== "none" || style.overflow !== "visible") return false;
    if (element === block) return true;
  }
  return false;
}

/** What boxes.css keeps whole in a box's columns, and what stands in a line of text. */
const KEPT_IN_COLUMNS = "[data-chalklee-image], img:not(.ProseMirror-separator), [data-chalklee-inline-math], [data-chalklee-block-math], [data-chalklee-table] tr, :is(.chalklee-question-object, .chalklee-group-solution)[data-pagination-keep-together='true']";

/** How a box's columns are set, in lengths as the page sets them, whatever the paper is zoomed to. */
function chalkLeeBoxColumnSet(columns: HTMLElement, scale: number) {
  const style = getComputedStyle(columns);
  if (style.columnCount === "auto") return;
  const area = columns.getBoundingClientRect(), count = Number(style.columnCount) || 1;
  const stride = (area.width / scale + (parseFloat(style.columnGap) || 0)) / count;
  return {
    area, count, lineHeight: parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5 || 16,
    columnOf: (rect: DOMRect) => Math.round((rect.left - area.left) / scale / stride - .25)
  };
}

/** What a page holds of a box in columns, inside the frames that close on every page. */
function chalkLeeColumnPageHeight(columns: HTMLElement, content: HTMLElement, contentHeight: number) {
  let height = contentHeight;
  for (let frame = columns.parentElement; frame && content.contains(frame); frame = frame.parentElement) {
    if (!frame.matches(`:is(.chalklee-box, .chalklee-question-object)[data-question-frame]:not(${KEPT})`)) continue;
    const style = getComputedStyle(frame);
    height -= cssPx(style.paddingTop) + cssPx(style.borderTopWidth) + cssPx(style.paddingBottom) + cssPx(style.borderBottomWidth);
  }
  return height;
}

/** A block set in columns, as the parts a column can end between. */
function chalkLeeBlockPieces(element: HTMLElement, { columnOf, lineHeight }: NonNullable<ReturnType<typeof chalkLeeBoxColumnSet>>, scale: number, margin: number) {
  const fragments = Array.from(element.getClientRects());
  const height = fragments.reduce((sum, rect) => sum + rect.height, 0) / scale;
  // A question kept whole on a page stays whole in its column too; a short paragraph keeps its lines together.
  const whole = element.matches("p") ? height <= lineHeight * 3.5
    : element.matches(KEPT) || element.querySelector(`:scope > .chalklee-question-object${KEPT}`) !== null;
  if (whole) return [{ height, margin, whole }];
  const parts = Array.from(element.querySelectorAll<HTMLElement>(KEPT_IN_COLUMNS)).filter(part => {
    const rects = part.getClientRects();
    // A formula no taller than its line is counted with the line.
    return rects.length === 1 && !part.parentElement?.closest(KEPT_IN_COLUMNS)
      && (!part.matches("[data-chalklee-inline-math]") || rects[0].height / scale > lineHeight * 1.25);
  });
  // How far into the block a part is, going on from its piece in one column to that in the next.
  return chalkLeeColumnPieces(0, height, margin, parts.flatMap(part => {
    const rect = part.getBoundingClientRect(), within = fragments.findIndex(fragment => columnOf(fragment) === columnOf(rect));
    if (within < 0) return [];
    const top = (fragments.slice(0, within).reduce((sum, fragment) => sum + fragment.height, 0) + rect.top - fragments[within].top) / scale;
    return [{ top: Math.max(0, top), bottom: top + rect.height / scale }];
  }));
}

/** Lay out a question longer than a page in a box's columns so that a page gap in it can cross them (see boxes.css). */
function syncChalkLeeColumnSplits(content: HTMLElement, scale: number, contentHeight: number) {
  const hints = Array.from(content.querySelectorAll<HTMLElement>(
    ".chalklee-box[data-box-columns] > .chalklee-box-content > [data-node-view-content-react] > .react-renderer > .chalklee-question-object"
  ), question => {
    const set = question.matches(KEPT) ? undefined : chalkLeeBoxColumnSet(question.parentElement!.parentElement!, scale);
    if (!set) return { question, split: false };
    const pieces = chalkLeeBlockPieces(question.parentElement!, set, scale, 0);
    // Laid out that way it can be a little shorter: it keeps that layout until it is clearly so.
    return { question, split: chalkLeeEvenColumnHeight(pieces, 0, pieces.length - 1, set.count, set.lineHeight)
      > chalkLeeColumnPageHeight(question.parentElement!.parentElement!, content, contentHeight) * (question.dataset.paginationColumnSplit ? .93 : .97) };
  });
  let changed = false;
  for (const { question, split } of hints) {
    if (split === (question.dataset.paginationColumnSplit === "true")) continue;
    if (split) question.dataset.paginationColumnSplit = "true";
    else delete question.dataset.paginationColumnSplit;
    changed = true;
  }
  return changed;
}

/**
 * The steps a box in columns takes down the page, one for each block it holds, and for each part of a question longer
 * than a page. The first starts with the box, so a page that would begin there takes the box whole.
 */
function chalkLeeColumnBoxFlow(
  editor: Editor, content: HTMLElement, scale: number, contentHeight: number, contentTop: number, gapHeightAbove: (top: number) => number
) {
  const boxes = Array.from(content.querySelectorAll<HTMLElement>(".chalklee-box[data-box-columns]"));
  if (content.matches(".chalklee-box[data-box-columns]")) boxes.unshift(content);
  const at = (top: number) => (top - contentTop - gapHeightAbove(top)) / scale;
  return boxes.flatMap(box => {
    const columns = box.querySelector<HTMLElement>(":scope > .chalklee-box-content > [data-node-view-content-react]");
    const set = columns && box.getClientRects().length ? chalkLeeBoxColumnSet(columns, scale) : undefined;
    if (!set) return [];
    const from = chalkLeeNodeStartPosition(editor, box, "box");
    const node = from == null ? null : editor.state.doc.nodeAt(from);
    if (from == null || node?.type.name !== "box") return [];
    const { area, count, lineHeight, columnOf } = set, pageHeight = chalkLeeColumnPageHeight(columns!, content, contentHeight);
    type Block = { node: ProseMirrorNode; pos: number; element: HTMLElement; pieces: ChalkLeeColumnPiece[] };
    const measure = (child: ProseMirrorNode, pos: number, previousMargin: number): Block & { marginBottom: number } | undefined => {
      const element = editor.view.nodeDOM(pos);
      if (!(element instanceof HTMLElement) || !element.getClientRects().length) return;
      // A formula's or a question's own margins are on the block its view wraps.
      const inner = element.matches("p") ? null : element.firstElementChild, styles = inner ? [getComputedStyle(element), getComputedStyle(inner)] : [getComputedStyle(element)];
      const space = (side: "marginTop" | "marginBottom") => Math.max(0, ...styles.map(style => parseFloat(style[side]) || 0));
      const margin = Math.max(previousMargin, space("marginTop"));
      const atom = child.type.name !== "paragraph" && !BROKEN_IN_COLUMNS.has(child.type.name);
      const pieces = atom ? [{ height: Array.from(element.getClientRects()).reduce((sum, rect) => sum + rect.height, 0) / scale, margin, whole: true }]
        : chalkLeeBlockPieces(element, set, scale, margin);
      return { node: child, pos, element, pieces, marginBottom: space("marginBottom") };
    };
    const held = (parent: ProseMirrorNode, start: number) => {
      const blocks: Block[] = [];
      let previousMargin = 0;
      parent.forEach((child, offset) => {
        const block = measure(child, start + offset, previousMargin);
        if (!block) return;
        blocks.push(block);
        previousMargin = block.marginBottom;
      });
      return blocks;
    };
    const parts = (block: Block): Block[] => {
      if (!BROKEN_IN_COLUMNS.has(block.node.type.name) || block.pieces.length === 1 && block.pieces[0].whole) return [block];
      const inner = held(block.node, block.pos + 1);
      if (!inner.length || !crossesColumns(inner[0].element.parentElement!, block.element)) return [block];
      // A label's room or a frame's padding goes with the first and the last of them.
      const outer = block.element.getClientRects(), first = inner[0], last = inner[inner.length - 1];
      const head = outer[0], opening = first.element.getClientRects()[0], foot = outer[outer.length - 1], closing = Array.from(last.element.getClientRects()).pop()!;
      const above = columnOf(head) === columnOf(opening) ? Math.max(0, opening.top - head.top) / scale : 0;
      const below = columnOf(foot) === columnOf(closing) ? Math.max(0, foot.bottom - closing.bottom) / scale : 0;
      first.pieces = first.pieces.map((piece, index) => index ? piece : { ...piece, height: piece.height + above, margin: block.pieces[0].margin });
      last.pieces = last.pieces.map((piece, index) => index < last.pieces.length - 1 ? piece : { ...piece, height: piece.height + below });
      const broken = inner.flatMap(parts);
      broken[0] = { ...broken[0], pos: block.pos };
      return broken;
    };
    let blocks = held(node, from + 1);
    if (!blocks.length) return [];
    const pieces = blocks.flatMap(block => block.pieces);
    const more = Math.max(1, area.height / scale / Math.max(1, chalkLeeEvenColumnHeight(pieces, 0, pieces.length - 1, count, lineHeight)));
    blocks = blocks.flatMap(block => {
      if (chalkLeeEvenColumnHeight(block.pieces, 0, block.pieces.length - 1, count, lineHeight) * more <= pageHeight) return [block];
      const broken = parts(block);
      // Its number and first line do not stand alone at the foot of a page.
      if (broken.length > 1 && broken[0].pieces.length === 1 && broken[0].pieces[0].whole) {
        const [opening, next, ...rest] = broken;
        return [{ ...opening, pieces: [...opening.pieces, ...next.pieces] }, ...rest];
      }
      return broken;
    });
    const start = at(area.top);
    const items: ChalkLeePaginationFlowItem[] = chalkLeeColumnSteps(blocks.map(block => block.pieces), count, lineHeight, area.height / scale, pageHeight).map((step, index) => (
      { pos: index ? blocks[index].pos : from, top: index ? start + step.top : at(box.getBoundingClientRect().top), bottom: start + step.bottom }));
    return [{ from, to: from + node.nodeSize, items }];
  });
}

function chalkLeeRepeatedTableHeader(
  rows: HTMLTableRowElement[],
  scale: number,
  contentHeight: number
): ChalkLeeRepeatedTableHeader | undefined {
  const headerRows: HTMLTableRowElement[] = [];
  for (const row of rows) {
    if (row.dataset.repeatHeader !== "true") break;
    headerRows.push(row);
  }
  if (!headerRows.length) return undefined;
  const headerRowCount = headerRows.length;
  const crossesHeaderBoundary = headerRows.some((row, rowIndex) => Array.from(row.cells).some((cell) =>
    cell.rowSpan === 0 || rowIndex + Math.max(1, cell.rowSpan) > headerRowCount
  ));
  if (crossesHeaderBoundary) return undefined;

  const safeScale = Math.max(.01, scale);
  const heightPx = headerRows.reduce((height, row) => height + row.getBoundingClientRect().height / safeScale, 0);
  if (!Number.isFinite(heightPx) || heightPx <= .5 || heightPx >= contentHeight - 24) return undefined;

  const clones = headerRows.map((source) => {
    const clone = source.cloneNode(true) as HTMLTableRowElement;
    clone.classList.add("chalklee-page-repeat-header");
    clone.contentEditable = "false";
    clone.setAttribute("aria-hidden", "true");
    clone.querySelectorAll("button, [role='toolbar'], .chalklee-image-tools, .chalklee-image-resize-controls, .chalklee-math-tools, .chalklee-math-editor")
      .forEach((element) => element.remove());
    for (const element of [clone, ...Array.from(clone.querySelectorAll<HTMLElement>("*"))]) {
      element.removeAttribute("id");
      element.removeAttribute("data-node-id");
      element.removeAttribute("data-chalklee-active-cell");
      element.removeAttribute("aria-selected");
      element.classList.remove("selectedCell", "ProseMirror-selectednode", "selected", "has-caret");
    }
    return clone;
  });
  const signatureSource = `${Math.round(heightPx * 10) / 10}:${clones.map((row) => row.outerHTML).join("")}`;
  return {
    rows: clones,
    heightPx,
    signature: chalkLeeStringSignature(signatureSource)
  };
}

function chalkLeeStringSignature(source: string) {
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function syncQuestionPaginationLayout(content: HTMLElement, scale: number, contentHeight: number) {
  const questions = content.querySelectorAll<HTMLElement>(".chalklee-question-object, .chalklee-group-solution, .chalklee-box");
  if (!questions.length) return;
  const safeScale = Math.max(.01, scale);
  const gapHeights = new Map<Element, number>();
  const gapHeightAbove = measureChalkLeeGapHeightAbove(content, (gap, height) => {
    for (let block = gap.parentElement; block && block !== content; block = block.parentElement) {
      gapHeights.set(block, (gapHeights.get(block) ?? 0) + height);
    }
  });
  const flowHeight = (top: number, bottom: number) =>
    Math.max(0, (bottom - gapHeightAbove(bottom)) - (top - gapHeightAbove(top))) / safeScale;
  // Read all geometry before changing any layout hints. Alternating reads and
  // writes here otherwise forces a full document layout for every question.
  const measurements = Array.from(questions, question => {
    // With its answer or analysis shown, a question keeps its stem, figure and
    // options together, and the solution goes on to the next page wherever this one
    // ends, however short it is, rather than leave the page partly blank.
    // In a box set in columns a short question stays whole in its column, answer and analysis too: columns are
    // narrow, and a solution at the head of the next column is easily taken for the next question's.
    const solutions = question.matches(".chalklee-question-object") && !question.closest(".chalklee-box[data-box-columns]")
      ? chalkLeeQuestionSolutions(question) : [];
    const rect = question.getBoundingClientRect();
    if (solutions.length) {
      const body = flowHeight(rect.top, solutions[0].getBoundingClientRect().top);
      return { question, split: true, keepTogether: false, keepBody: body > .5 && body <= contentHeight / 2 };
    }
    if (question.matches(".chalklee-group-solution") && !question.closest(".chalklee-box[data-box-columns]"))
      return { question, split: true, keepTogether: false, keepBody: false };
    const authoredHeight = Math.max(0, rect.height - framedRoomHeight(question) - (gapHeights.get(question) ?? 0)) / safeScale;
    // Long questions can continue on the next page, and so can a long solution in a box's columns.
    // A box longer than a quarter page continues too, rather than leave up to half a page blank: the questions in it
    // keep their own rules, and its title stays with its first lines.
    const keepHeight = question.matches(".chalklee-group-solution") ? contentHeight / 3
      : question.matches(".chalklee-box") ? contentHeight / 4 : contentHeight / 2;
    return { question, ...chalkLeeQuestionHeightHints(question, authoredHeight, keepHeight) };
  });
  let layoutChanged = false;
  for (const hints of measurements) {
    layoutChanged = setChalkLeeQuestionPaginationHints(hints.question, hints) || layoutChanged;
  }
  layoutChanged = syncChalkLeeColumnSplits(content, safeScale, contentHeight) || layoutChanged;
  // A changed hint can move spacers. Reuse the snapshot only while layout is stable.
  return layoutChanged ? undefined : gapHeightAbove;
}

type ChalkLeeQuestionPaginationHints = { split: boolean; keepTogether: boolean; keepBody: boolean };

function chalkLeeQuestionHeightHints(question: HTMLElement, height: number, keepHeight: number): ChalkLeeQuestionPaginationHints {
  // Shared material and its subquestions may span pages. Keep each short
  // subquestion intact so a whole multi-part group can continue across pages.
  return {
    split: height > keepHeight + .5,
    keepTogether: !question.classList.contains("group") && question.dataset.linkedPlaceholder !== "true"
      && height > .5 && height <= keepHeight + .5,
    keepBody: false
  };
}

function setChalkLeeQuestionPaginationHints(element: HTMLElement, { split, keepTogether, keepBody }: ChalkLeeQuestionPaginationHints) {
  let changed = false;
  const setHint = (key: string, value?: string) => {
    if (element.dataset[key] === value) return;
    if (value === undefined) delete element.dataset[key];
    else element.dataset[key] = value;
    changed = true;
  };
  setHint("paginationSplit", split ? "true" : undefined);
  setHint("paginationKeepTogether", keepTogether ? "true" : undefined);
  setHint("paginationKeepBody", keepBody ? "true" : undefined);
  return changed;
}

/** The answer and analysis shown directly in a question, not in its subquestions. */
export function chalkLeeQuestionSolutions(question: HTMLElement): HTMLElement[] {
  if (question.classList.contains("group") || question.dataset.linkedPlaceholder === "true") return [];
  const container = question.querySelector<HTMLElement>(":scope > .chalklee-question-object-content > [data-node-view-content-react]");
  return Array.from(container?.children ?? []).filter((child): child is HTMLElement => child instanceof HTMLElement
    && child.matches('[data-chalklee-region="answer"], [data-chalklee-region="analysis"]') && child.getClientRects().length > 0);
}

export function chalkLeeGroupBody(group: HTMLElement) {
  if (group.dataset.questionRole === "matching") return null;
  const container = group.querySelector<HTMLElement>(":scope > .chalklee-question-object-content > [data-node-view-content-react]");
  const last = container?.querySelector<HTMLElement>(":scope > [data-chalklee-subquestions]");
  if (container?.querySelector("[data-chalklee-page-break]")) return null;
  return container && last ? {
    container,
    last,
    // Blank-linked placeholders carry answers and metadata, but add no visible
    // questions. Keep their passage in normal line flow, including short ones.
    hasVisibleSubquestions: Boolean(last.querySelector(".chalklee-question-object:not([data-linked-placeholder='true'])"))
  } : null;
}

function chalkLeeLineStartOffset(node: Text, lineTop: number, range: Range, characterTops?: Map<number, number>) {
  let low = 0;
  let high = Math.max(0, node.length - 1);
  let result = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    let top = characterTops?.get(middle);
    if (top === undefined) {
      range.setStart(node, middle);
      range.setEnd(node, Math.min(node.length, middle + 1));
      top = -Infinity;
      for (const rect of range.getClientRects()) {
        if (rect.height > .5 && rect.width > .01) { top = rect.top; break; }
      }
      characterTops?.set(middle, top);
    }
    if (top >= lineTop - .75) {
      result = middle;
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  return result;
}

function chalkLeeNodeStartPosition(editor: Editor, element: HTMLElement, type?: string) {
  try {
    return chalkLeeNodeStartPositionAt(editor.state.doc, editor.view.posAtDOM(element, 0), type);
  } catch {
    return null;
  }
}

function chalkLeeNodeEndPosition(editor: Editor, element: HTMLElement, type: string) {
  try {
    const inside = editor.view.posAtDOM(element, 0);
    return chalkLeeNodeEndPositionAt(editor.state.doc, inside, type);
  } catch {
    return null;
  }
}

export { chalkLeeFlowItems as measurePaperRows, chalkLeeStringSignature as paperHeaderSignature };
