import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import type { ChalkLeeDocument } from "@chalklee/format";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { pageContentHeightPx, pageSizePx } from "./pageView";
import { createPaperMeasurer } from "./paperMeasurement";
import { paperMountCost, paperRange, TILE_BUDGET } from "./paperRange";
import { measureColumnFormulas } from "./columnFormulaPaint";
import { PAPER_LAYOUT_DENSITY } from "./viewport";
import { chalkLeeColumnLayout, chalkLeeColumnPageCount } from "./pagination";
import { chalkLeeTrailingBlankLines } from "./trailingBlankPages";
import { fitChalkLeeWideFormulas, measureChalkLeeColumnHints } from "./paginationMeasure";
import { flushChalkLeeOptionColumns, restoreChalkLeeOptionColumns } from "./extensions/optionNodeViews";
import { yieldToEditorInput } from "./editing";

const independent = new WeakMap<Node, boolean>();

// A manual column skip or a floating picture can reach across a cut. Keep
// such papers in one native flow, including after pasting into a long paper.
export function independentColumnBlocks(node: Node): boolean {
  if (node.isText) return true;
  const known = independent.get(node);
  if (known !== undefined) return known;
  const attrs = node.attrs;
  const safe = node.type.name !== "pageBreak" && attrs.runtimeStyle?.["--chalklee-break-before"] !== "page"
    && !attrs.pictureAnchor && !attrs.studentAnchor && !attrs.imagePairId && !attrs.besideQuestionId
    // Automatic rows stay within one question region. Only wrapped or explicitly paired pictures can cross a cut.
    && (node.type.name !== "image" || attrs.layout == null || attrs.layout === "block")
    && node.content.content.every(independentColumnBlocks);
  independent.set(node, safe);
  return safe;
}

// Keep the small results of measuring at column width. Re-entering the
// single-column measuring mode at every scroll would lay out all visible
// questions twice, and newly created options would initially try four across.
const layoutNodes = ".chalklee-question-object, .chalklee-group-solution, .chalklee-box, [data-chalklee-options]";
const flags = ["paginationSplit", "paginationKeepTogether", "paginationKeepBody", "paginationKeepRegions",
  "paginationOverflow", "paginationColumnSplit", "columnOptionsWrap", "autoColumns"];
function columnHints(block: HTMLElement, prefix: number, formulas?: ReturnType<typeof measureColumnFormulas>) {
  const canStart = block.matches("p,h1,h2,h3,h4,h5,h6,.node-question,.node-questionGroup")
    && !parseFloat(getComputedStyle(block).marginTop)
    && (!block.classList.contains("react-renderer") || !block.firstElementChild || !parseFloat(getComputedStyle(block.firstElementChild).marginTop));
  return {
    formulas,
    prefix: canStart ? prefix : undefined,
    nodes: Array.from(block.querySelectorAll<HTMLElement>(layoutNodes), el => flags.map(key => el.dataset[key])),
    fit: !!block.querySelector(".chalklee-math-render:is([data-broken], [style*='zoom']), .chalklee-tab"),
    arranged: !!block.querySelector("[data-chalklee-subquestions][data-sub-columns]")
  };
}
type Hints = ReturnType<typeof columnHints>;
const applied = new WeakMap<HTMLElement, Hints>();

export function applyColumnHints(editor: Editor, pages: ColumnPages, from: number, to: number, scale: number, height: number) {
  const content = editor.view.dom;
  const fit: HTMLElement[] = [];
  for (let i = from; i < to; i++) {
    // Widget decorations between questions do not consume a block index.
    const block = editor.view.nodeDOM(pages.offsets[i]);
    if (!(block instanceof HTMLElement)) continue;
    const hints = pages.hints[i];
    const previous = applied.get(block);
    if (previous === hints) continue;
    const nodes = block.querySelectorAll<HTMLElement>(layoutNodes);
    if (!hints || hints.arranged || hints.nodes.length !== nodes.length) {
      flushChalkLeeOptionColumns(content);
      fitChalkLeeWideFormulas(content, scale, true);
      measureChalkLeeColumnHints(content, height, scale, false, true);
      return;
    }
    applied.set(block, hints);
    nodes.forEach((node, i) => {
      flags.forEach((key, j) => {
        const value = hints.nodes[i][j];
        if (key === "autoColumns" && value) restoreChalkLeeOptionColumns(node, value);
        else if (node.dataset[key] !== value) {
          if (value === undefined) delete node.dataset[key];
          else node.dataset[key] = value;
        }
      });
    });
    if (hints.fit || previous?.fit) fit.push(block);
  }
  for (const block of fit) fitChalkLeeWideFormulas(block, scale, true);
}

type Start = { index: number; page: number };
type ColumnContinuation = Start & { prefix?: number };
export type ColumnPages = {
  columns: true;
  pitch: number;
  flowHeight: number;
  doc: Node;
  offsets: number[];
  through: number;
  starts: Start[];
  pages: number[];
  hints: Hints[];
  all: number;
  written: number;
  count: number;
};

function startBefore(starts: Start[], page: number) {
  let lo = 0, hi = starts.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid].page <= page) lo = mid;
    else hi = mid;
  }
  return starts[lo];
}

function firstOnOrAfter(layout: ColumnPages, page: number, through = layout.through) {
  let lo = 0, hi = through;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (layout.pages[mid] < page) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The last block above the viewport may continue into a later column.
 * Keep it whole, and let the following heading see the next block. */
export function columnRange(layout: ColumnPages, first: number, last: number) {
  let from = Math.max(0, firstOnOrAfter(layout, first) - 1);
  while (from > 0 && layout.hints[from].prefix === undefined) from--;
  const to = Math.min(layout.through, firstOnOrAfter(layout, last + 1) + 2);
  return { from, to, page: layout.pages[from], prefix: layout.hints[from].prefix ?? 0 };
}

/** Fill only the columns before the first mounted block on its sheet.
 * The inert ProseMirror boundary accounts for those positions in the model. */
export function setColumnPrefix(content: HTMLElement, prefix: number) {
  const spacer = content.firstElementChild;
  if (!(spacer instanceof HTMLElement) || !spacer.hasAttribute("data-paper-boundary")) return;
  spacer.style.cssText = prefix > 0
    ? `display:block!important;height:${prefix}px;pointer-events:none;user-select:none`
    : "display:none!important";
}

export function columnPageAt(layout: ColumnPages, pos: number) {
  return layout.pages[Math.min(layout.through - 1, layout.doc.resolve(pos).index(0))] ?? 0;
}

/** Reflow from the sheet before a change, not from a possibly displaced
 * heading at the top of the edited sheet. */
function resumeColumns(previous: ColumnPages | undefined, unchanged: number): ColumnContinuation {
  if (!previous || !unchanged) return { index: 0, page: 0 };
  const page = previous.pages[unchanged - 1] - 1;
  const start = startBefore(previous.starts, page);
  if (start.page >= page) return start;
  // Leave a whole unchanged sheet and its preceding block in the new flow.
  // A title or a neighbouring question can move when the text below it changes.
  for (let i = Math.min(unchanged - 4, firstOnOrAfter(previous, page) - 1); i > start.index; i--) {
    const prefix = previous.hints[i].prefix;
    if (prefix !== undefined) return { index: i, page: previous.pages[i], prefix };
  }
  return start;
}

// The suffix may shift by whole sheets. At an unchanged row start its
// remaining columns have the same available space as in the previous layout.
function reuseColumnTail(result: ColumnPages, previous: ColumnPages, start: Start) {
  const delta = result.doc.childCount - previous.doc.childCount;
  const match = previous.starts.find(s => s.index === start.index - delta);
  if (!match) return false;
  const shift = start.page - match.page;
  result.hints = result.hints.slice(0, start.index).concat(previous.hints.slice(match.index));
  result.pages.length = start.index;
  for (let i = match.index; i < previous.through; i++) result.pages.push(previous.pages[i] + shift);
  for (const item of previous.starts) {
    if (item.index > match.index) result.starts.push({ index: item.index + delta, page: item.page + shift });
  }
  result.through = result.doc.childCount;
  result.all = previous.all + shift;
  result.written = previous.written + shift;
  return true;
}

// Bound the work added by a range, not its overlap. Even when the previous
// range ended with a large question, advance far enough to find a safe cut.
function columnBatchEnd(doc: Node, previous: number, max: number, minGrowth = 12) {
  const limit = Math.min(doc.childCount, max);
  let cost = 0;
  const min = previous + Math.max(12, minGrowth);
  for (let i = previous; i < limit; i++) {
    cost += paperMountCost(doc.child(i));
    if (i >= min && cost > TILE_BUDGET * 8) return i;
  }
  return limit;
}

export async function measureColumnPages(editor: Editor, doc: Node, layout: ChalkLeeDocument,
  previous: ColumnPages | undefined, unchanged: number, current: () => boolean, publish: (pages: ColumnPages) => void,
  pauseForScroll?: () => boolean) {
  const height = pageContentHeightPx(layout);
  const sheet = pageSizePx(layout).height, pitch = sheet + DOCUMENT_PAGE_GAP_PX;
  const rowGap = pitch - height;
  // The browser rounds the row and the gap separately to layout units.
  // Rounding their sum instead accumulates a visible drift on long papers.
  const units = PAPER_LAYOUT_DENSITY * 64;
  const rowHeight = Math.floor(height * units) / units;
  const rowPitch = rowHeight + Math.floor(rowGap * units) / units;
  const columns = chalkLeeColumnLayout(layout.appearance.page);
  const step = (columns.widthPt + columns.gapPt) * 4 / 3;
  const lines = chalkLeeTrailingBlankLines(doc);
  const writtenEnd = lines?.from && lines.to === doc.content.size ? doc.resolve(lines.from).index(0) : doc.childCount;
  // Clearing the last text can expose several previously interior blank
  // sheets. Measure the last written block as well as the changed one.
  const start = resumeColumns(previous, Math.min(unchanged, writtenEnd));
  const offsets: number[] = [];
  doc.forEach((_node, pos) => offsets.push(pos));
  offsets.push(doc.content.size);
  const result: ColumnPages = {
    columns: true, pitch: rowPitch, flowHeight: columns.count * rowHeight,
    doc, offsets, through: start.index, count: 0, all: 0, written: 0,
    hints: previous?.hints.slice(0, start.index) ?? [],
    pages: previous?.pages.slice(0, start.index) ?? [],
    starts: previous?.starts.filter(s => s.index <= start.index) ?? [start]
  };
  let suffix = doc.childCount;
  if (previous && !doc.attrs.runtimeLayout?.headingNumbering) {
    let old = previous.doc.childCount;
    while (old > unchanged && suffix > unchanged && previous.doc.child(old - 1) === doc.child(suffix - 1)) {
      old--; suffix--;
    }
  }
  let writtenPages = 0;
  let batch: ReturnType<typeof createPaperMeasurer> | undefined;
  try {
    let left = start;
    let right = columnBatchEnd(doc, left.index, left.index + (previous ? 48 : 32));
    while (current()) {
      // Only defer background work while the viewport has a measured page ahead.
      let paused = false;
      while (pauseForScroll?.()) {
        paused = true;
        await new Promise(requestAnimationFrame);
        if (!current()) return;
      }
      if (paused) {
        // The scroll handler just mounted another sheet. Let it paint before
        // constructing a second set of node views for the next measurement.
        await yieldToEditorInput();
        if (!current()) return;
      }
      const range = paperRange(doc, left.index, right);
      batch ??= createPaperMeasurer(editor, range.doc);
      const scale = await batch.readRange(range.doc, height, current, true, left.prefix);
      if (!scale || !current()) return;
      const box = batch.content.getBoundingClientRect();
      const last = right === doc.childCount;
      // A trailing heading or a fragmented last block can still move. Only
      // commit the prefix up to a safe cut and remeasure the overlap.
      let next = left;
      for (let i = left.index; i < right; i++) {
        const block = batch.measure.view.nodeDOM(offsets[i] - range.offset);
        if (!(block instanceof HTMLElement)) return false;
        const rects = block.getClientRects();
        if (!rects.length) return false;
        const rect = rects[0];
        const y = (rect.top - box.top) / scale;
        const page = Math.floor((y + .5) / rowPitch);
        const column = Math.round((rect.left - box.left) / (step * scale));
        const prefix = column * rowHeight + y - page * rowPitch;
        const formulas = rects.length >= 3 ? measureColumnFormulas(block, scale, box.top + page * rowPitch * scale) : undefined;
        result.hints[i] = columnHints(block, Math.round(prefix * units) / units, formulas);
        result.pages[i] = left.page + page;
        if (i + 1 === writtenEnd) {
          const bottom = Math.max(...Array.from(rects, r => r.bottom));
          writtenPages = left.page + chalkLeeColumnPageCount((bottom - box.top) / scale, sheet, rowGap);
        }
        if (page > 0 && (last || i + 3 < right) && result.hints[i].prefix !== undefined && Math.abs(rect.left - box.left) < .5 * scale
          && Math.abs(y - page * rowPitch) < .5 && left.page + page > next.page) {
          next = { index: i, page: left.page + page };
          result.starts.push(next);
          if (previous && i >= suffix && i < writtenEnd && reuseColumnTail(result, previous, next)) {
            publish(result);
            return true;
          }
        }
      }
      if (last) {
        result.through = right;
        result.all = left.page + chalkLeeColumnPageCount(box.height / scale, sheet, rowGap);
        result.written = writtenEnd === doc.childCount ? result.all : Math.min(result.all, writtenPages || result.all);
        publish(result);
        return true;
      }
      const complete = Math.max(next.page, result.pages[right - 4] ?? 0);
      let resume: ColumnContinuation = next;
      if (complete > next.page) {
        // A single question can span several sheets. Resume after it, even
        // partway down the unfinished sheet, with the same prefix the viewport
        // uses. Only whole row starts are reusable after edits.
        for (let i = right - 4; i > next.index; i--) {
          const prefix = result.hints[i].prefix;
          if (prefix !== undefined) {
            resume = { index: i, page: result.pages[i], prefix };
            break;
          }
        }
      }
      if (resume !== left) {
        result.through = complete === next.page ? next.index : firstOnOrAfter(result, complete, right);
        result.all = result.written = complete;
        // Publish complete sheets only. Keep the positions leading up to
        // the continuation for the next batch on the unfinished sheet.
        result.pages.length = Math.max(result.through, resume.index);
        publish(result);
        left = resume;
        // Keep measurements short while a reader is moving through the paper.
        const limit = pauseForScroll?.() ? Math.max(right + 12, left.index + 22) : Math.max(right + 16, left.index + 48);
        right = columnBatchEnd(doc, right, limit);
      } else {
        // A stretch of paragraphs can cross many sheets with no whole
        // block at a row start. Avoid re-reading a growing range linearly.
        const span = right - left.index;
        right = columnBatchEnd(doc, right, right + span, Math.ceil(span / 2));
      }
      await yieldToEditorInput();
    }
  } finally {
    batch?.destroy();
  }
}
