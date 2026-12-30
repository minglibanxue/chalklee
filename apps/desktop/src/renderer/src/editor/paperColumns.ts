import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import type { ChalkLeeDocument, ChalkLeeStyleTable } from "@chalklee/format";
import { chalkLeeTitleAcross } from "../../../shared/document/titleAcross";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { pageContentHeightPx, pageSizePx } from "./pageView";
import { createPaperMeasurer } from "./paperMeasurement";
import { paperMountCost, paperRange, TILE_BUDGET } from "./paperRange";
import { measureColumnFormulas } from "./columnFormulaPaint";
import { chalkLeeColumnLayout, chalkLeeColumnPageCount } from "./pagination";
import { chalkLeeTrailingBlankLines } from "./trailingBlankPages";
import { columnRowMetrics, columnRuleStretches, fitChalkLeeWideFormulas, measuredColumnFit, measureChalkLeeColumnHints, placeColumnBreaks, restoreColumnFit } from "./paginationMeasure";
import type { ChalkLeeColumnSkip } from "./extensions/pageGaps";
import { flushChalkLeeOptionColumns, restoreChalkLeeOptionColumns } from "./extensions/optionNodeViews";
import { yieldToEditorInput } from "./editing";
import { blockContentKinds, FREE, LIFTED } from "./blockContent";
import { pictureFlow } from "./imageFlow";

const independent = new WeakMap<Node, boolean>();

// Category frames belong to the question. Its number and the spacing before
// the following question come from autoNumbers on the whole document.
export function independentColumnStyles(styles?: ChalkLeeStyleTable): boolean {
  return !styles || (!Object.keys(styles.lists ?? {}).length
    && Object.values(styles.paragraphs ?? {}).every(({ look }) => !look?.css?.trim() && !look?.keepWithNext && !look?.fitWords));
}

// Each of these regions contains its ordinary floats, including a stem
// sharing its picture with the choices. Free pictures may reach other questions.
const pictureRegions = new Set(["questionStem", "questionMaterial", "questionAnalysis", "questionAnswer", "option"]);
export function independentColumnBlocks(node: Node): boolean {
  if (node.isText) return true;
  const known = independent.get(node);
  if (known !== undefined) return known;
  const attrs = node.attrs;
  const safe = (attrs.runtimeStyle?.["--chalklee-break-before"] !== "page" || node.type.name === "question" || node.type.name === "questionGroup")
    && (!(attrs.freeFloat || attrs.pictureAnchor || attrs.studentAnchor || attrs.besideQuestionId)
      || node.type.name === "image" && attrs.freeFloat && !attrs.imagePairId && (attrs.layout === "wrap-left" || attrs.layout === "wrap-right"))
    && node.content.content.every(child => {
      if (child.type.name === "pageBreak" && node.type.name !== "doc") return false;
      const layout = child.attrs.layout;
      if (layout === "wrap-left" || layout === "wrap-right") {
        if (child.type.name === "image") {
          if (child.attrs.freeFloat ? !["doc", "questionStem", "questionMaterial"].includes(node.type.name)
            : !pictureRegions.has(node.type.name)) return false;
        } else if (node.type.name === "doc") return false;
      } else if (child.type.name === "image" && layout != null && layout !== "block") return false;
      return independentColumnBlocks(child);
    });
  independent.set(node, safe);
  return safe;
}

/** A float can extend below its question and past several short questions.
 * Protect cuts while measuring at column width and again after fragmentation.
 * The two layouts can put a different amount of text beside the picture. */
function joinWrappedBlocks(content: HTMLElement, scale: number, joined: Set<Element>,
  columns?: { step: number; pitch: number; count: number }) {
  const pictures = content.querySelectorAll<HTMLElement>("[data-chalklee-image][data-image-free]");
  if (!pictures.length) return;
  const box = content.getBoundingClientRect();
  const along = (rect: DOMRect) => {
    const y = (rect.top - box.top) / scale;
    if (!columns) return y;
    const page = Math.floor((y + .5) / columns.pitch);
    const column = Math.floor(((rect.left - box.left) / scale + .5) / columns.step);
    return (page * (columns.count - 1) + column) * columns.pitch + y;
  };
  const ends = new Map<Element, number>();
  for (const picture of pictures) {
    let owner: Element = picture;
    while (owner.parentElement && owner.parentElement !== content) owner = owner.parentElement;
    const margin = parseFloat(getComputedStyle(picture).marginBottom) || 0;
    for (const rect of picture.getClientRects()) {
      const bottom = along(rect) + rect.height / scale + margin;
      ends.set(owner, Math.max(ends.get(owner) ?? 0, bottom));
    }
  }
  let bottom = -Infinity;
  for (const block of content.children) {
    if (bottom > -Infinity) {
      const rect = block.getClientRects()[0];
      if (rect && along(rect) < bottom) joined.add(block);
    }
    bottom = Math.max(bottom, ends.get(block) ?? -Infinity);
  }
}

// Keep the small results of measuring at column width. Re-entering the
// single-column measuring mode at every scroll would lay out all visible
// questions twice, and newly created options would initially try four across.
const layoutNodes = ".chalklee-question-object, .chalklee-group-solution, .chalklee-box, [data-chalklee-options]";
const flags = ["paginationSplit", "paginationKeepTogether", "paginationKeepBody", "paginationKeepRegions",
  "paginationOverflow", "paginationColumnSplit", "columnOptionsWrap", "autoColumns", "solutionRoom"];
function columnHints(block: HTMLElement, prefix: number, formulas?: ReturnType<typeof measureColumnFormulas>, skips?: ChalkLeeColumnSkip[]) {
  const canStart = block.matches("p,h1,h2,h3,h4,h5,h6,.node-question,.node-questionGroup,.node-box");
  return {
    formulas,
    skips,
    prefix: canStart ? prefix : undefined,
    nodes: Array.from(block.querySelectorAll<HTMLElement>(layoutNodes), el => flags.map(key => el.dataset[key])),
    fit: measuredColumnFit(block),
    arranged: !!block.querySelector("[data-chalklee-subquestions][data-sub-columns]")
  };
}
type Hints = ReturnType<typeof columnHints> & { title?: { top: number; bottom: number } };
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
    if (!previous && Array.isArray(hints.fit) && restoreColumnFit(block, hints.fit)) continue;
    if (hints.fit || previous?.fit) fit.push(block);
  }
  for (const block of fit) {
    // Breaking a formula can move the line below the preceding picture.
    // Fit the resulting pieces in the space they now have, as in measurement.
    const wrapping = block.hasAttribute("data-image-flow");
    if (fitChalkLeeWideFormulas(block, scale, !wrapping) && wrapping && block.querySelector("[data-broken]"))
      fitChalkLeeWideFormulas(block, scale);
  }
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

// At a boundary the preceding block owns the skip. A range starting on
// the new sheet already has the correct origin and must not skip again.
// Keep nested paragraph breaks relative to their enclosing block as well.
function blockSkips(doc: Node, specs: ChalkLeeColumnSkip[]) {
  const blocks = new Map<number, ChalkLeeColumnSkip[]>();
  for (const spec of specs) {
    const at = doc.resolve(spec.pos);
    const index = at.depth ? at.index(0) : at.index(0) - 1;
    if (index < 0) continue;
    const skips = blocks.get(index) ?? [];
    skips.push({ ...spec, pos: at.depth ? spec.pos - at.before(1) : doc.child(index).nodeSize });
    blocks.set(index, skips);
  }
  return blocks;
}

export function columnSkips(layout: ColumnPages, from: number, to: number) {
  const skips: ChalkLeeColumnSkip[] = [];
  for (let i = from; i < to; i++) {
    const local = layout.hints[i].skips;
    if (local) for (const spec of local) skips.push({ ...spec, pos: layout.offsets[i] + spec.pos });
  }
  return skips;
}

export function measuredColumnRules(layout: ColumnPages, pitch: number, height: number, front: number) {
  const titles: { top: number; bottom: number }[] = [];
  for (let i = 0; i < layout.through; i++) {
    const title = layout.hints[i].title;
    if (!title) continue;
    const y = (front + layout.pages[i]) * layout.pitch;
    if (i && layout.hints[i - 1].title) titles[titles.length - 1].bottom = y + title.bottom;
    else titles.push({ top: y + title.top, bottom: y + title.bottom });
  }
  if (!titles.length || titles.length === 1 && layout.hints[0].title && !front) return null;
  return columnRuleStretches(titles, front + layout.count, pitch, height, front);
}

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

/** Only a forced start on each side rules out a continuation from a
 * neighbouring sheet. A clean viewport start alone is not a print cut. */
export function columnPrintRanges(layout: ColumnPages, selected: readonly number[]) {
  const { doc, pages, hints, through } = layout;
  if (through !== doc.childCount || blockContentKinds(doc) & (FREE | LIFTED)) return;
  const boundary = (i: number) => i === 0 || i === through ||
    doc.child(i).attrs.runtimeStyle?.["--chalklee-break-before"] === "page"
      && hints[i - 1].skips?.some(skip => skip.pos === doc.child(i - 1).nodeSize && skip.emptyColumns > 0);
  const ranges = [];
  for (const number of selected) {
    const index = number - 1;
    const from = firstOnOrAfter(layout, index), to = firstOnOrAfter(layout, number);
    if (pages[from] !== index || (to < through ? pages[to] : layout.all) !== number
      || !boundary(from) || !boundary(to)) return;
    for (let i = from; i < to; i++) {
      const node = doc.child(i);
      const trailing = i === through - 1 && i !== from && node.type.name === "paragraph" && !node.content.size;
      if (!trailing && node.type.name !== "question" && node.type.name !== "questionGroup") return;
      if (hints[i].prefix === undefined || hints[i].skips?.some(skip => i !== to - 1 || skip.pos !== node.nodeSize)) return;
    }
    ranges.push({ index, from, to });
  }
  return ranges;
}

/** The last block above the viewport may continue into a later column.
 * Keep it whole, and let the following heading see the next block. */
export function columnRange(layout: ColumnPages, first: number, last: number) {
  return safeColumnRange(layout, Math.max(0, firstOnOrAfter(layout, first) - 1),
    Math.min(layout.through, firstOnOrAfter(layout, last + 1) + 2));
}

function safeColumnRange(layout: ColumnPages, from: number, to: number) {
  while (from > 0 && layout.hints[from].prefix === undefined) from--;
  // A chapter and its first section can both start on the next sheet.
  // Without the paragraph they introduce, the browser moves them back
  // into the last visible column until the reader scrolls a little more.
  while (to < layout.through && (layout.hints[to - 1].title || layout.doc.child(to - 1).type.name === "heading"
    || blockContentKinds(layout.doc.child(to)) & LIFTED)) to++;
  return { from, to, page: layout.pages[from], prefix: layout.hints[from].prefix ?? 0 };
}

/** Share the cost of entering the next sheet across scroll frames. Only
 * extend an edge already on screen, and never cut a float from its text. */
export function bufferColumnRange(layout: ColumnPages, first: number, last: number, upward: boolean) {
  const visible = columnRange(layout, first, last);
  const neighbour = upward ? columnRange(layout, first - 1, last) : columnRange(layout, first, last + 1);
  const start = upward ? neighbour.from : visible.to;
  const end = upward ? visible.from : neighbour.to;
  if (end - start < 2) return visible;
  let total = 0;
  for (let i = start; i < end; i++) total += paperMountCost(layout.doc.child(i));
  // A second DOM update costs more than mounting a light sheet in one go.
  if (total < 460 && end - start < 12) return visible;
  let at = upward ? end : start;
  let budget = total / 2;
  while (budget > 0 && (upward ? at > start : at < end)) {
    budget -= paperMountCost(layout.doc.child(upward ? --at : at++));
  }
  return safeColumnRange(layout, upward ? at : visible.from, upward ? visible.to : at);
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
  // Adding or deleting the last free picture above an otherwise identical
  // sheet changes how its questions lay out until the next heading.
  if ((pictureFlow(result.doc)?.[start.index] ?? 0) !== (pictureFlow(previous.doc)?.[match.index] ?? 0)) return false;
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
    if (i >= min && cost > TILE_BUDGET * 3) return i;
  }
  return limit;
}

export async function measureColumnPages(editor: Editor, doc: Node, layout: ChalkLeeDocument,
  previous: ColumnPages | undefined, unchanged: number, current: () => boolean, publish: (pages: ColumnPages) => void,
  pauseForScroll?: () => boolean) {
  const height = pageContentHeightPx(layout);
  const sheet = pageSizePx(layout).height, pitch = sheet + DOCUMENT_PAGE_GAP_PX;
  const rowGap = pitch - height;
  const { units, rowHeight, rowPitch } = columnRowMetrics(height, rowGap);
  const titles = chalkLeeTitleAcross(layout.appearance.page)
    && doc.content.content.some(node => node.type.name === "heading" && node.attrs.level === 1);
  const columns = chalkLeeColumnLayout(layout.appearance.page);
  const step = (columns.widthPt + columns.gapPt) * 4 / 3;
  const lines = chalkLeeTrailingBlankLines(doc);
  const trailing = lines?.from && lines.to === doc.content.size ? doc.resolve(lines.from) : null;
  // A manually requested blank sheet also belongs in print.
  let writtenEnd = trailing && trailing.nodeBefore?.type.name !== "pageBreak" ? trailing.index(0) : doc.childCount;
  const styles: ChalkLeeStyleTable | undefined = doc.attrs.runtimeLayout?.styles;
  const styledBreaks = Object.values(styles?.paragraphs ?? {}).some(style => style.look?.pageBreakBefore);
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
  // An edit during opening can keep the already published prefix. Its
  // unmeasured tail must still run to the end even if a row lines up.
  if (previous && previous.through === previous.doc.childCount && !doc.attrs.runtimeLayout?.headingNumbering) {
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
      const joined = blockContentKinds(range.doc) & FREE ? new Set<Element>() : undefined;
      const scale = await batch.readRange(range.doc, height, current, true, left.prefix,
        joined ? (content, scale) => joinWrappedBlocks(content, scale, joined) : undefined);
      if (!scale || !current()) return;
      const { measure, content } = batch;
      const breaks = styledBreaks || range.doc.content.content.some(node => node.type.name === "pageBreak")
        || content.querySelector('.chalklee-question-object[style*="--chalklee-break-before"]');
      const place = () => placeColumnBreaks(measure, content, layout, scale, height);
      let placed = breaks ? place() : undefined;
      // A column break can place a solution beside a float or move it clear.
      // Recheck the available line width in the fragmented layout.
      const refit = joined && fitChalkLeeWideFormulas(content, scale);
      if (refit && placed) placed = place();
      const skips = placed && blockSkips(range.doc, placed.specs);
      if (placed && writtenEnd < doc.childCount && Array.from(placed.before.keys()).some(pos => range.offset + pos >= offsets[writtenEnd]))
        writtenEnd = doc.childCount;
      if (joined) joinWrappedBlocks(batch.content, scale, joined, { step, pitch: rowPitch, count: columns.count });
      const box = batch.content.getBoundingClientRect();
      const last = right === doc.childCount;
      // A trailing heading or a fragmented last block can still move. Only
      // commit the prefix up to a safe cut and remeasure the overlap.
      let next = left;
      let titlePage = -1;
      for (let i = left.index; i < right; i++) {
        const block = batch.measure.view.nodeDOM(offsets[i] - range.offset);
        if (!(block instanceof HTMLElement)) return false;
        const rects = block.getClientRects();
        if (!rects.length) return false;
        const rect = rects[0];
        const y = (rect.top - box.top) / scale;
        const page = Math.floor((y + .5) / rowPitch);
        // A paragraph's left indent can exceed half the width of a narrow
        // column. Locate its margin edge before choosing the column.
        let x = (rect.left - box.left) / scale;
        if (Math.abs(x - Math.round(x / step) * step) > .5) x -= parseFloat(getComputedStyle(block).marginLeft) || 0;
        const column = Math.round(x / step);
        const prefix = column * rowHeight + y - page * rowPitch;
        const formulas = rects.length >= 3 ? measureColumnFormulas(block, scale, box.top + page * rowPitch * scale) : undefined;
        result.hints[i] = columnHints(block, Math.round(prefix * units) / units, formulas, skips?.get(i - left.index));
        // A spanning title balances the preceding columns and shortens the
        // following ones. Recreate that sheet from its first column, keeping
        // any subtitle and student details together with the heading.
        if (block.hasAttribute("data-across-columns")) {
          const style = getComputedStyle(block);
          const top = y - page * rowPitch;
          result.hints[i].title = {
            top: top - (parseFloat(style.marginTop) || 0),
            bottom: top + rect.height / scale + (parseFloat(style.marginBottom) || 0)
          };
          if (titlePage !== page) {
            titlePage = page;
            // When balancing moves a title to the next sheet, replacing
            // part of the preceding row with a solid spacer can pull it back.
            const first = left.page + page - Number(top < .5 && !result.hints[i - 1]?.skips);
            for (let j = i - 1; j >= left.index && result.pages[j] >= first; j--)
              if (result.hints[j].prefix) result.hints[j].prefix = undefined;
          }
        }
        if (page === titlePage && (result.hints[i].prefix || result.hints[i - 1]?.title)) result.hints[i].prefix = undefined;
        // A lifted picture is drawn in the preceding question. Keep its source
        // and its host together for both measurement and scrolling.
        if (joined?.has(block) || blockContentKinds(doc.child(i)) & LIFTED) result.hints[i].prefix = undefined;
        result.pages[i] = left.page + page;
        if (i + 1 === writtenEnd) {
          const bottom = Math.max(...Array.from(rects, r => r.bottom));
          writtenPages = left.page + chalkLeeColumnPageCount((bottom - box.top) / scale, sheet, rowGap);
        }
        if (page > 0 && (last || i + 3 < right) && result.hints[i].prefix !== undefined && Math.abs(x) < .5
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
        // A title not in this batch can still rebalance the unfinished
        // sheet. Leave all its columns in the next measurement.
        const latest = titles ? firstOnOrAfter(result, complete, right) - 1 : right - 4;
        for (let i = latest; i > next.index; i--) {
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
