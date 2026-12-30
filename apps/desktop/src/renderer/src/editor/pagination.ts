import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { chalkLeePageSize, type ChalkLeePageAppearance } from "@chalklee/format";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { syncChalkLeeSubquestionRows } from "./subquestionColumns";

/** Cut real holes in the editable surface, including nested frames and widgets.
 * The polygon joins the page rectangles outside the viewport so controls can
 * still extend into paper margins. Hit testing also passes through each gap.
 */
export function chalkLeePageContentClipPath(pageHeightPx: number, marginTopPx: number, pageCount: number, firstPage = 1, lastPage = pageCount): string {
  if (pageCount <= 1) return "none";
  const left = "-100vw";
  const right = "calc(100% + 100vw)";
  const pitch = pageHeightPx + DOCUMENT_PAGE_GAP_PX;
  const start = firstPage <= 1 ? "-100vh" : `${(firstPage - 1) * pitch - marginTopPx}px`;
  const end = lastPage === pageCount ? "calc(100% + 100vh)" : `${lastPage * pitch - DOCUMENT_PAGE_GAP_PX - marginTopPx}px`;
  const points = [`${left} ${start}`, `${right} ${start}`];
  for (let page = firstPage; page < lastPage; page += 1) {
    const bottom = page * (pageHeightPx + DOCUMENT_PAGE_GAP_PX) - DOCUMENT_PAGE_GAP_PX - marginTopPx;
    const nextTop = bottom + DOCUMENT_PAGE_GAP_PX;
    points.push(`${right} ${bottom}px`, `${left} ${bottom}px`, `${left} ${nextTop}px`, `${right} ${nextTop}px`);
  }
  points.push(`${right} ${end}`, `${left} ${end}`);
  return `polygon(${points.join(", ")})`;
}

/** Resolves once the pictures still loading in `content` and the fonts its text asks for are in, or nothing when none is
 * awaited. Each of them changes heights, so pages measured before would move again as they arrive.
 */
export function chalkLeeLayoutAssetsLoading(content: HTMLElement): Promise<void> | null {
  // An image can be fully decoded in its original block while its row is
  // still empty. React moves it into the row after the slot tracker runs.
  // Read the images (and their load events) from their final owners.
  const empty = content.querySelectorAll<HTMLElement>(
    ".chalklee-image-lift:empty, .chalklee-auto-image-cell:empty, .chalklee-image-pair-row:not([data-suspended='true']) .chalklee-image-pair-slot:empty"
  );
  if (empty.length) return waitForImageRows(content, empty);
  return loadingMedia(content);
}

async function waitForImageRows(content: HTMLElement, slots: NodeListOf<HTMLElement>) {
  // Do not hold up opening a malformed document with an orphan slot.
  const pending = Array.from(slots);
  const until = performance.now() + 250;
  while (pending.some(slot => !slot.firstElementChild && content.contains(slot)
    && !slot.closest("[data-image-pair][data-suspended='true']")) && performance.now() < until) {
    await new Promise(requestAnimationFrame);
  }
  await loadingMedia(content);
}

function loadingMedia(content: HTMLElement): Promise<void> | null {
  // Laying the text out is what asks for its fonts: only then does the font set say it is loading.
  content.getClientRects();
  const fonts = document.fonts?.status === "loading" ? document.fonts.ready : null;
  const images = Array.from(content.querySelectorAll("img")).filter(image => !image.complete);
  if (!fonts && !images.length) return null;
  return Promise.all([fonts, ...images.map(image => new Promise(resolve => {
    image.addEventListener("load", resolve, { once: true });
    image.addEventListener("error", resolve, { once: true });
  }))]).then(() => undefined);
}

export function canRetainChalkLeeGapHeights(gaps: readonly HTMLElement[]) {
  return gaps.length >= 128 && gaps.every(gap => gap.localName === "span");
}

/** Align rendered spacers, including nested/table widgets, to physical sheet edges.
 * A widget's DOM top can differ from its measured text line because of paragraph
 * margins and line leading. Correct the spacer only; it is never document content.
 */
export function alignChalkLeePageGaps(paper: HTMLElement, content: HTMLElement, pageHeightPx: number, scale: number, reuseInlineHeights = false) {
  const safeScale = Math.max(.01, scale);
  // Matching questions can display their children in a different order from
  // the document. Correct earlier pages first so later measurements include it.
  const gaps = Array.from(content.querySelectorAll<HTMLElement>(".chalklee-page-gap"))
    .sort((a, b) => Number(a.dataset.page) - Number(b.dataset.page));
  const checkPlacedHeights = reuseInlineHeights && canRetainChalkLeeGapHeights(gaps);
  const heightTolerance = 3 / 8 / Math.max(1, safeScale);
  const measure = (gap: HTMLElement, paperTop: number) => {
    const rect = gap.getBoundingClientRect();
    // A block's authored top margin is already included in the measured flow.
    // If it still lands after the spacer, count it as part of the gap rather
    // than consuming space again on the next sheet.
    const next = gap.nextSibling;
    const nextRect = next?.nodeType === 1 ? (next as Element).getBoundingClientRect() : undefined;
    return {
      top: (rect.top - paperTop) / safeScale,
      height: parseFloat(gap.style.height) || rect.height / safeScale,
      after: nextRect?.height ? Math.max(0, (nextRect.top - rect.bottom) / safeScale) : 0
    };
  };
  const dimensions = (gap: HTMLElement, { top, after }: ReturnType<typeof measure>) => {
    const marginBottom = parseFloat(gap.style.getPropertyValue("--chalklee-gap-mb"));
    const marginTop = parseFloat(gap.style.getPropertyValue("--chalklee-gap-mt"));
    const band = parseFloat(gap.style.getPropertyValue("--chalklee-gap-band"));
    // The top edges of boxes broken here, drawn again at the head of the next page.
    const opening = parseFloat(gap.style.getPropertyValue("--chalklee-gap-open")) || 0;
    const edge = (Number(gap.dataset.page) - 1) * (pageHeightPx + band) - band;
    const fill = layoutUnits(edge - top - marginBottom);
    const total = layoutUnits(Math.max(band, fill + marginBottom + band + marginTop + opening - after));
    return { fill, total };
  };
  const residual = (gap: HTMLElement, { fill, total }: ReturnType<typeof dimensions>) => Math.max(
    Math.abs(fill - parseFloat(gap.style.getPropertyValue("--chalklee-gap-fill"))),
    Math.abs(total - parseFloat(gap.style.height))
  );
  // Compare to this page's absolute edge. Distant screen coordinates have limited float precision.
  const place = (gap: HTMLElement, measured: ReturnType<typeof measure>, paperTop: number) => {
    const wanted = dimensions(gap, measured);
    const coordinate = Math.max(Math.abs(paperTop / safeScale), Math.abs(measured.top));
    const tolerance = Math.min(.09375, .025 + coordinate * 2 ** -23);
    if (residual(gap, wanted) <= tolerance) return null;
    const { fill, total } = wanted;
    gap.style.setProperty("--chalklee-gap-fill", `${fill}px`);
    gap.style.setProperty("--chalklee-gap-total", `${total}px`);
    gap.style.height = `${total}px`;
    return total - measured.height;
  };
  // Measuring after every correction lays the whole document out once per page, which takes seconds per keystroke in
  // a book. Measure all the spacers first, and move each by what the corrections before it add; then measure again.
  // Each pass corrects what layout rounding and the paper's scale left over from the one before, a few 64ths of a
  // pixel back and forth: spacers within a tenth of a pixel of their edge are in place.
  for (let pass = 0; pass < 3; pass += 1) {
    const paperTop = paper.getBoundingClientRect().top;
    const measured = gaps.map(gap => measure(gap, paperTop));
    if (checkPlacedHeights) {
      const targets = measured.map((item, i) => dimensions(gaps[i], item));
      // Every target is measured against its own absolute sheet edge. If the
      // following content is already in place, correct the fill painted at the
      // foot of each sheet without shifting the remaining book for subpixel error.
      if (targets.every((target, i) => Math.abs(target.total - parseFloat(gaps[i].style.height)) <= heightTolerance)) {
        targets.forEach(({ fill }, i) => {
          const style = gaps[i].style;
          const previous = parseFloat(style.getPropertyValue("--chalklee-gap-fill"));
          if (!Number.isFinite(previous) || Math.abs(fill - previous) > .025) style.setProperty("--chalklee-gap-fill", `${fill}px`);
        });
        return;
      }
    }
    let shift = 0, moved = false;
    gaps.forEach((gap, index) => {
      const change = place(gap, { ...measured[index], top: measured[index].top + shift }, paperTop);
      if (change === null) return;
      shift += change;
      if (Math.abs(change) >= .1) moved = true;
    });
    if (!moved) return;
  }
  // Collapsed borders and line boxes can absorb part of the predicted shift. Read a short run
  // together, then check the result before moving on. Only a run beyond the rounding tolerance
  // needs ordered reads and writes at distant sheet edges.
  const roundingTolerance = 3 / 16;
  for (let start = 0; start < gaps.length; start += 32) {
    const run = gaps.slice(start, start + 32);
    const paperTop = paper.getBoundingClientRect().top;
    const measurements = run.map(gap => measure(gap, paperTop));
    if (run.every((gap, index) => residual(gap, dimensions(gap, measurements[index])) <= roundingTolerance)) continue;
    let shift = 0;
    run.forEach((gap, index) => {
      const item = measurements[index];
      shift += place(gap, { ...item, top: item.top + shift }, paperTop) ?? 0;
    });
    const top = paper.getBoundingClientRect().top;
    if (run.every(gap => residual(gap, dimensions(gap, measure(gap, top))) <= roundingTolerance)) continue;
    for (const gap of run) {
      const origin = paper.getBoundingClientRect().top;
      const item = measure(gap, origin);
      if (residual(gap, dimensions(gap, item)) > roundingTolerance) place(gap, item, origin);
    }
  }
}

/**
 * Chromium keeps lengths in 1/64 CSS pixels, dropping what is left over. Rounding to them first keeps remainders from
 * adding up over pages, and from moving text that is drawn on whole pixels by one.
 */
export const layoutUnits = (px: number) => Math.round(px * 64) / 64;

/**
 * Measure the authored flow without the page spacers of the current layout (front-matter pages keep theirs).
 * Measuring around them fed each result into the next: any spacing a spacer adds or removes around itself
 * can make a break that fits in one layout fail in the other, and the pages flip between both on every frame.
 * The paper's own height holds the scroll range, so hiding them for the measurement never moves the view.
 */
export function measureWithoutChalkLeePageGaps<T>(content: HTMLElement, measure: () => T): T {
  if (content.classList.contains("chalklee-pagination-measuring")
    || !content.querySelector(".chalklee-page-gap:not(.chalklee-front-spacer *), .chalklee-page-repeat-header")) return measure();
  content.classList.add("chalklee-pagination-measuring");
  try { return measure(); }
  finally { content.classList.remove("chalklee-pagination-measuring"); }
}

/**
 * The last guard against flickering pages: breaks that measure A, then B, then A again within a moment, for
 * the same document, page settings, view and width, would flip forever. Keep the breaks on screen until
 * something changes; a different result (an image or font finishing loading) is still applied at once.
 */
export function createChalkLeePaginationSettler(now: () => number = () => performance.now()) {
  let inputs: readonly unknown[] = [], current = "", previous = "", changedAt = -Infinity, held = false;
  return (nextInputs: readonly unknown[], signature: string): boolean => {
    if (nextInputs.length !== inputs.length || nextInputs.some((value, index) => value !== inputs[index])) {
      inputs = nextInputs; current = signature; previous = ""; changedAt = now(); held = false;
      return true;
    }
    if (signature === current) return true;
    if (signature === previous && (held || now() - changedAt < 1000)) { held = true; return false; }
    previous = current; current = signature; changedAt = now(); held = false;
    return true;
  };
}

/** Snapshot once per flow measurement. Text lines, images and table rows all
 * query these same spacers; re-reading their DOM for every line scales with
 * both the number of lines and the number of pages. Include repeated headers
 * and partial gaps so the gapless coordinates retain their existing meaning.
 */
export function measureChalkLeeGapHeightAbove(
  content: HTMLElement, onGap?: (gap: HTMLElement, height: number) => void
): (screenY: number) => number {
  const gaps: DOMRect[] = [];
  for (const gap of content.querySelectorAll<HTMLElement>(".chalklee-page-gap, .chalklee-page-repeat-header")) {
    const rect = gap.getBoundingClientRect();
    if (rect.height <= 0) continue;
    gaps.push(rect);
    onGap?.(gap, rect.height);
  }
  return screenY => gaps.reduce((height, rect) => rect.top >= screenY
    ? height : height + Math.min(rect.height, screenY - rect.top), 0);
}

/** Long matching grids use linear flow so they can fill the current page.
 * Linear flow can be shorter than the grid; measuring that fallback would
 * toggle it on every reflow. Existing page spacers also distort grid tracks.
 */
export function syncChalkLeeMatchingPaginationLayout(content: HTMLElement, scale: number, contentHeight: number) {
  syncChalkLeeSubquestionRows(content, Math.max(.01, scale), contentHeight);
  const groups = Array.from(content.querySelectorAll<HTMLElement>(".chalklee-question-object.group[data-question-role='matching']"));
  const safeScale = Math.max(.01, scale);
  groups.forEach(group => group.classList.add("chalklee-matching-measuring"));
  let measurements: { group: HTMLElement; overflow: boolean }[];
  try {
    measurements = groups.map(group => ({
      group,
      overflow: group.getBoundingClientRect().height / safeScale > contentHeight / 2 + .5
    }));
  } finally {
    groups.forEach(group => group.classList.remove("chalklee-matching-measuring"));
  }
  for (const { group, overflow } of measurements) {
    if (overflow) {
      if (group.dataset.paginationOverflow !== "true") group.dataset.paginationOverflow = "true";
    } else if (group.dataset.paginationOverflow !== undefined) delete group.dataset.paginationOverflow;
  }
}

export function chalkLeePageSizePt(page: ChalkLeePageAppearance) {
  return chalkLeePageSize(page);
}

export { CHALKLEE_DEFAULT_COLUMN_GAP_PT, CHALKLEE_MAX_COLUMNS, CHALKLEE_MIN_COLUMN_WIDTH_PT, chalkLeeColumnLayout } from "../../../shared/document/columnLayout";

/** Wrapped multicol rows include the full sheet's margins and the canvas gap. */
export function chalkLeeColumnPageCount(contentHeight: number, pageHeight: number, rowGap: number) {
  return Math.max(1, Math.ceil((contentHeight + rowGap - .5) / (pageHeight + DOCUMENT_PAGE_GAP_PX)));
}

export function chalkLeeColumnsRemaining(x: number, columnWidth: number, gap: number, count: number) {
  const column = Math.max(0, Math.min(count - 1, Math.round(x / (columnWidth + gap))));
  return count - column - 1;
}

/** A text-only change inside one existing paragraph of a top-level question stem. */
export function chalkLeeEditedTopLevelStem(previous: ProseMirrorNode, current: ProseMirrorNode): number | null {
  if (!previous.sameMarkup(current)) return null;
  const start = previous.content.findDiffStart(current.content);
  const end = previous.content.findDiffEnd(current.content);
  if (start == null || !end) return null;
  const inStem = (doc: ProseMirrorNode, endPosition: number) => {
    const from = doc.resolve(start);
    const to = doc.resolve(Math.max(start, endPosition));
    if (from.depth !== 3 || from.node(1).type.name !== "question" || from.node(2).type.name !== "questionStem"
      || from.parent.type.name !== "paragraph" || !from.sameParent(to) || !from.parent.textContent.trim()) return null;
    return doc.slice(from.pos, to.pos).content.content.every(node => node.isText) ? from : null;
  };
  const before = inStem(previous, end.a), after = inStem(current, end.b);
  return before && after && before.parent.sameMarkup(after.parent) ? after.before(1) : null;
}

export function isChalkLeePlainParagraph(node: ProseMirrorNode) {
  const text = node.firstChild;
  return node.type.name === "paragraph" && node.childCount === 1 && !!text?.isText
    && !text.marks.length && !!text.text?.trim();
}

/** A text edit in one top-level paragraph or heading. A cover or contents can also display the changed title. */
export function chalkLeeEditedTopLevelText(previous: ProseMirrorNode, doc: ProseMirrorNode) {
  if (!previous.sameMarkup(doc) || doc.attrs.runtimeLayout?.tableOfContents || doc.attrs.runtimeLayout?.cover) return null;
  const start = previous.content.findDiffStart(doc.content);
  if (start == null) {
    // Typing and undo before the next layout can leave a new paragraph
    // with exactly the measured text. Its DOM geometry still needs checking.
    let restored: number | null = null, offset = 0;
    for (let i = 0; i < doc.childCount; i++) {
      const block = doc.child(i);
      if (block !== previous.child(i)) {
        if (restored !== null || (block.type.name !== "heading" && !isChalkLeePlainParagraph(block))) return null;
        restored = offset;
      }
      offset += block.nodeSize;
    }
    return restored;
  }
  const before = previous.resolve(start), after = doc.resolve(start);
  if (before.depth !== 1 || after.depth !== 1 || !before.parent.sameMarkup(after.parent)) return null;
  if (after.parent.type.name !== "heading" && !(isChalkLeePlainParagraph(before.parent) && isChalkLeePlainParagraph(after.parent))) return null;
  const end = previous.content.findDiffEnd(doc.content);
  return end && end.a <= before.end() && end.b <= after.end() ? after.before() : null;
}

/** An inline picture resized or moved within the paragraphs of one ordinary question stem. */
export function chalkLeeEditedInlineImageStem(previous: ProseMirrorNode, current: ProseMirrorNode): number | null {
  if (!previous.sameMarkup(current)) return null;
  const start = previous.content.findDiffStart(current.content);
  const end = previous.content.findDiffEnd(current.content);
  if (start == null || !end) return null;
  const changedStem = (doc: ProseMirrorNode, finish: number) => {
    const from = doc.resolve(start), to = doc.resolve(Math.max(start, finish));
    if (from.depth < 2 || to.depth < 2 || from.node(1).type.name !== "question" || from.node(2).type.name !== "questionStem"
      || from.before(2) !== to.before(2)) return;
    let picture = false, ordinary = true;
    doc.slice(from.pos, to.pos).content.descendants(node => {
      if (node.type.name === "imageInline") picture = true;
      else if (!node.isText && node.type.name !== "paragraph") ordinary = false;
      return ordinary;
    });
    return picture && ordinary ? from : undefined;
  };
  const before = changedStem(previous, end.a), after = changedStem(current, end.b);
  return before && after && before.node(1).sameMarkup(after.node(1)) && before.node(2).sameMarkup(after.node(2))
    ? after.before(1) : null;
}

/** A leaf block has no interior position: posAtDOM resolves to its outer boundary. */
export function chalkLeeNodeEndPositionAt(document: ProseMirrorNode, position: number, type: string): number | null {
  const node = document.nodeAt(position);
  if (node?.type.name === type) return position + node.nodeSize;
  const resolved = document.resolve(position);
  if (resolved.nodeBefore?.type.name === type) return position;
  for (let depth = resolved.depth; depth > 0; depth -= 1) {
    if (resolved.node(depth).type.name === type) return resolved.after(depth);
  }
  return null;
}

/** Leaf node views resolve at their outer boundary, editable containers inside.
 * Never move an image's page break to the start of its owning question group. */
export function chalkLeeNodeStartPositionAt(document: ProseMirrorNode, position: number, type?: string): number {
  const blocks = type ? [type] : ["question", "questionGroup", "questionSolution", "box", "table", "tableRow", "image", "graphic", "blockMath", "answerLines", "answerLine", "paragraph", "heading"];
  const node = document.nodeAt(position);
  if (node && blocks.includes(node.type.name)) return position;
  const resolved = document.resolve(position);
  // Pictures in the same paragraph can occupy separate lines. Moving a
  // later line's break to the paragraph start also moves the earlier pictures.
  if (!type && node?.type.name === "imageInline" && resolved.parentOffset > 0) return position;
  for (let depth = resolved.depth; depth > 0; depth -= 1) {
    if (blocks.includes(resolved.node(depth).type.name)) return resolved.before(depth);
  }
  return position;
}

export type ChalkLeeRepeatedTableHeader = {
  rows: HTMLTableRowElement[];
  heightPx: number;
  signature: string;
};

export type ChalkLeePaginationFlowItem = {
  image?: boolean;
  inline?: boolean;
  pos: number;
  top: number;
  bottom: number;
  forced?: boolean;
  kind?: "table";
  tableColumns?: number;
  tableGroup?: string;
  tableHeader?: ChalkLeeRepeatedTableHeader;
  breakAllowed?: boolean;
  /** On a long table's first row: where the table starts, so a page beginning at that row takes the whole table. */
  tableStart?: number;
  /** Inside framed boxes or questions: room their top edges take on a page beginning here, as printing repeats them. */
  frameTopPx?: number;
  /** An empty line: it takes room on the page, but a heading is kept with the written line after it. */
  blank?: boolean;
};

type ChalkLeeKeptRange = { from: number; to: number; top: number; bottom: number };

export function replaceChalkLeeFlowRanges(
  items: ChalkLeePaginationFlowItem[], ranges: readonly ChalkLeeKeptRange[]
): ChalkLeePaginationFlowItem[] {
  if (!ranges.length) return items;
  const replacement = ({ from, top, bottom }: ChalkLeeKeptRange) => ({ pos: from, top, bottom });
  if (ranges.some((range, index) => index > 0 && ranges[index - 1].to > range.from)) {
    // Nested ranges can remove an earlier replacement. Apply them in the supplied order.
    let result = items;
    for (const range of ranges) {
      result = result.filter(item => item.pos < range.from || item.pos >= range.to);
      result.push(replacement(range));
    }
    return result;
  }
  // Question bodies and their solutions normally follow document order. Search
  // these disjoint ranges once per item and preserve the original item order.
  const result = items.filter(({ pos }) => {
    let low = 0;
    let high = ranges.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (ranges[mid].to <= pos) low = mid + 1;
      else high = mid;
    }
    return low === ranges.length || pos < ranges[low].from;
  });
  for (const range of ranges) result.push(replacement(range));
  return result;
}

/** A framed box or question in flow coordinates, with the padding and border printed on each page it runs onto. */
export type ChalkLeePrintedFrame = { pos: number; top: number; bottom: number; topInsetPx: number; bottomInsetPx: number };

/**
 * Printing draws a frame's edges on every page it runs onto. Content inside keeps room below for the bottom
 * edge, a page beginning inside reserves the top edge, and a page beginning at the frame's first line starts
 * before the frame instead, so its top edge and title are not left on the page above.
 */
export function keepChalkLeeFrameEdges(items: ChalkLeePaginationFlowItem[], frames: readonly ChalkLeePrintedFrame[]): ChalkLeePaginationFlowItem[] {
  return items.map(item => {
    let next = item;
    for (const frame of frames) {
      if (item.bottom <= frame.top + .5 || item.bottom > frame.bottom + .5) continue;
      const inside = item.top > frame.top + .5;
      const opens = inside && !items.some(other => other !== item && other.bottom > frame.top + .5 && other.top < item.top - .5);
      next = {
        ...next,
        bottom: next.bottom + frame.bottomInsetPx,
        ...(opens ? { pos: Math.min(next.pos, frame.pos), top: Math.min(next.top, frame.top) }
          : inside ? { frameTopPx: (next.frameTopPx ?? 0) + frame.topInsetPx } : {})
      };
    }
    return next;
  });
}

/**
 * A teacher's note sits under its question outside the question's text, so no line of its own can start a page.
 * The question's last line before it reaches down to the note's foot: the note never hangs past the page, and
 * when it does not fit it moves to the next page with that line rather than standing alone.
 */
export function keepChalkLeeNotesWithQuestions(
  items: ChalkLeePaginationFlowItem[], notes: ReadonlyArray<{ from: number; to: number; top: number; bottom: number }>
): ChalkLeePaginationFlowItem[] {
  if (!notes.length) return items;
  const result = items.map(item => ({ ...item }));
  for (const note of notes) {
    let last: ChalkLeePaginationFlowItem | undefined;
    for (const item of result) {
      if (item.pos < note.from || item.pos >= note.to || item.bottom > note.top + .5) continue;
      if (!last || item.bottom > last.bottom) last = item;
    }
    if (last) last.bottom = Math.max(last.bottom, note.bottom);
  }
  return result;
}

export type ChalkLeePaginationBreak = {
  pos: number;
  startPx: number;
  fillPx: number;
  kind?: "table";
  tableColumns?: number;
  tableHeader?: ChalkLeeRepeatedTableHeader;
};

/** Inline atoms can be taller than the text beside them. Keep the whole
 * visual line, including its earliest document position, on the same page. */
export function mergeChalkLeeFlowLines(items: readonly ChalkLeePaginationFlowItem[]): ChalkLeePaginationFlowItem[] {
  const lines: ChalkLeePaginationFlowItem[] = [];
  for (const item of [...items].sort((a, b) => a.top - b.top || a.pos - b.pos)) {
    const previous = lines.at(-1);
    if (previous && !previous.forced && !item.forced && (Math.abs(previous.top - item.top) <= .75
      || ((previous.image || item.image || previous.inline || item.inline) && item.top < previous.bottom - .75))) {
      previous.image ||= item.image;
      previous.inline ||= item.inline;
      if (!item.blank) delete previous.blank;
      previous.pos = Math.min(previous.pos, item.pos);
      previous.bottom = Math.max(previous.bottom, item.bottom);
    } else {
      lines.push({ ...item });
    }
  }
  return lines;
}

/** Move an option's marker with its opening line, while later lines can flow. */
export function keepChalkLeeOptionMarkersWithContent(
  items: ChalkLeePaginationFlowItem[],
  options: { from: number; to: number; top: number }[]
): ChalkLeePaginationFlowItem[] {
  if (!options.length) return items;
  const result = items.map(item => ({ ...item }));
  const ordered = options.length > 1 && options.every((option, index) =>
    option.from <= option.to && (index === 0 || options[index - 1].to <= option.from)
  );
  const byVisualStart = (a: ChalkLeePaginationFlowItem, b: ChalkLeePaginationFlowItem) => a.top - b.top || a.pos - b.pos;
  const moveMarker = (opening: ChalkLeePaginationFlowItem | undefined, option: typeof options[number]) => {
    if (!opening || opening.forced) return;
    opening.pos = option.from;
    opening.top = Math.min(opening.top, option.top);
  };
  if (ordered) {
    // Each item belongs to at most one option. Find that range without
    // reordering the flow or repeatedly scanning items outside the option.
    const openings: (ChalkLeePaginationFlowItem | undefined)[] = Array(options.length);
    const firstPosition = options[0].from, endPosition = options[options.length - 1].to;
    for (const item of result) {
      if (!(item.pos >= firstPosition && item.pos < endPosition)) continue;
      let low = 0;
      let high = options.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (options[mid].to <= item.pos) low = mid + 1;
        else high = mid;
      }
      if (item.pos < options[low].from) continue;
      const opening = openings[low];
      if (!opening || byVisualStart(item, opening) < 0) openings[low] = item;
    }
    options.forEach((option, index) => moveMarker(openings[index], option));
  } else {
    // Overlapping ranges must see any changes applied by preceding options.
    for (const option of options) {
      const opening = result.filter(item => item.pos >= option.from && item.pos < option.to).sort(byVisualStart)[0];
      moveMarker(opening, option);
    }
  }
  return result;
}

/** A frame must start with visible content. Matching columns can be reordered
 * by layout, so use measured geometry rather than a document-position range. */
export function keepChalkLeeFrameOpeningsTogether(
  items: ChalkLeePaginationFlowItem[], openings: { pos: number; top: number; bottom: number }[], contentHeight: number
): ChalkLeePaginationFlowItem[] {
  let result = items;
  for (const opening of openings) {
    if (opening.bottom <= opening.top || opening.bottom - opening.top > contentHeight * .65) continue;
    const contains = (item: ChalkLeePaginationFlowItem) => item.top >= opening.top - .5 && item.bottom <= opening.bottom + .5;
    if (!result.some(contains) || result.some(item => contains(item) && item.forced)) continue;
    result = [...result.filter(item => !contains(item)), { ...opening }];
  }
  return result;
}

/** Shared by screen pagination and the detached print copy. */
export function isChalkLeeCompactGroup(height: number, contentHeight: number): boolean {
  return height > 0 && height <= contentHeight / 2;
}

/** Lower bound within the sorted prefix of a list of document positions. */
function firstPositionAtLeast(positions: readonly number[], minimum: number, end = positions.length) {
  let start = 0;
  while (start < end) {
    const mid = (start + end) >>> 1;
    if (positions[mid] < minimum) start = mid + 1;
    else end = mid;
  }
  return start;
}

/** Only compact prompts stay atomic. A passage and all its subquestions can
 * fit one page yet waste most of the preceding page if moved as a unit.
 * Longer groups retain their measured text lines and individual question blocks.
 */
export function keepChalkLeeShortGroupsTogether(
  items: ChalkLeePaginationFlowItem[],
  groups: { from: number; to: number; top: number; bottom: number }[],
  contentHeight: number
): ChalkLeePaginationFlowItem[] {
  const compact = groups.filter(group => isChalkLeeCompactGroup(group.bottom - group.top, contentHeight));
  if (!compact.length) return items;
  // Manual breaks survive all group replacements, including nested groups.
  const forced = items.filter(item => item.forced).map(item => item.pos).sort((a, b) => a - b);
  const unbroken = forced.length ? compact.filter(group => {
    const first = firstPositionAtLeast(forced, group.from);
    return first === forced.length || forced[first] >= group.to;
  }) : compact;
  return replaceChalkLeeFlowRanges(items, unbroken);
}

/** Ordinary questions and their lines come in document order. Matching columns and nested
 * questions can overlap or reorder them and need the full range search. */
function orderedQuestionFlow(items: ChalkLeePaginationFlowItem[], ranges: readonly { from: number; to: number }[]) {
  return ranges.every((range, index) => index === 0 || ranges[index - 1].to <= range.from)
    && items.every((item, index) => index === 0 || items[index - 1].pos <= item.pos);
}

/** A question's opening paragraph, or a whole answer or analysis, whose frame ends at `solutionBottom`. `start` is what a
 * break at its first line moves. */
export type ChalkLeeFlowOpening = { from: number; to: number; start?: { pos: number; top: number }; solutionBottom?: number };

/** Avoid isolated first or last lines in a question's opening paragraph and in its answer and analysis. When
 * the paragraph opens the question, `start` is the question itself: its number
 * and frame sit above the first line, so a break there moves the whole question. */
export function keepChalkLeeQuestionOpeningsTogether(items: ChalkLeePaginationFlowItem[], openings: readonly ChalkLeeFlowOpening[], contentHeight: number): ChalkLeePaginationFlowItem[] {
  const result = items.map(item => ({ ...item }));
  const orderedOpenings = openings.every((opening, i) => (!opening.start || opening.start.pos <= opening.from)
    && (i === 0 || openings[i - 1].to <= opening.from));
  // Matching columns can put a later document position above an earlier one.
  // Measure the largest such reversal to bound searches in this visual order.
  let maxReversal = 0, highest = -Infinity;
  if (orderedOpenings) {
    for (const item of items) {
      highest = Math.max(highest, item.pos);
      maxReversal = Math.max(maxReversal, highest - item.pos);
    }
  }
  let cursor = 0;
  function firstLine(from: number, to: number) {
    if (!orderedOpenings) return result.findIndex(item => item.pos >= from && item.pos < to);
    // Merging lines removes positions. Moving an earlier opening to its question
    // start can only lower its position below this range.
    while (cursor < result.length && result[cursor].pos < from) cursor++;
    for (let i = cursor; i < result.length; i++) {
      const pos = result[i].pos;
      if (pos >= to + maxReversal) break;
      if (pos >= from && pos < to) return i;
    }
    return -1;
  }
  for (const opening of openings) {
    const first = firstLine(opening.from, opening.to);
    if (first < 0) continue;
    let end = first;
    while (end < result.length && result[end].pos < opening.to) end++;
    const merge = (start: number, count: number) => {
      const lines = result.slice(start, start + count);
      if (count < 2 || lines.some(line => line.forced) || lines.at(-1)!.bottom - lines[0].top > contentHeight) return;
      result.splice(start, count, { ...lines[0], bottom: lines.at(-1)!.bottom });
    };
    if (opening.solutionBottom !== undefined) {
      const last = result[end - 1];
      if (!last.forced) result[end - 1] = { ...last, bottom: Math.max(last.bottom, opening.solutionBottom) };
      // Empty lines do not count, and a picture, a table or a tall formula needs no line beside it.
      const written: number[] = [];
      for (let i = first; i < end; i++) if (!result[i].blank) written.push(i);
      const bind = (from: number, to: number) => {
        if (result[to].bottom - result[from].top > contentHeight / 6 || result.slice(from, to + 1).some(line => line.kind === "table")) return false;
        merge(from, to - from + 1);
        return true;
      };
      if (written.length > 1 && (written.length > 3 || !bind(written[0], written.at(-1)!))) {
        if (written.length > 2) bind(written.at(-2)!, written.at(-1)!);
        bind(written[0], written[1]);
      }
    }
    // A three-line introduction remains whole. Longer paragraphs can split,
    // keeping two lines on either side without binding the whole question.
    else if (end - first <= 3) merge(first, end - first);
    else { merge(end - 2, 2); merge(first, 2); }
    // Only the question's first measured line stands for the question start.
    const start = opening.start;
    if (start && !result[first].forced && (first === 0 || result[first - 1].pos < start.pos)) {
      result[first] = { ...result[first], pos: start.pos, top: Math.min(result[first].top, start.top) };
    }
  }
  return result;
}

/**
 * A page break at the first flow item inside a question or group must move the whole question
 * so its number and six-dot handle are not left behind on the previous page.
 */
export function keepChalkLeeQuestionStartsTogether(
  items: ChalkLeePaginationFlowItem[],
  questions: readonly { from: number; to: number; top: number }[]
): ChalkLeePaginationFlowItem[] {
  if (!questions.length) return items;
  const result = items.map(item => ({ ...item }));
  // Apply inner subquestions before their enclosing group so a group opening with a subquestion moves whole.
  const ordered = orderedQuestionFlow(items, questions);
  const ranges = ordered ? questions : [...questions].sort((a, b) => (a.to - a.from) - (b.to - b.from));
  // The visual order of matching questions can differ from their document order. Keep the
  // range and deepest bottom of short runs, so nested questions search only relevant lines.
  const runSize = 48;
  const runs: { from: number; to: number; bottom: number }[] = [];
  if (!ordered) {
    for (let i = 0; i < result.length; i += runSize) {
      const run = result.slice(i, i + runSize);
      runs.push({ from: Math.min(...run.map(item => item.pos)), to: Math.max(...run.map(item => item.pos)),
        bottom: Math.max(...run.map(item => item.bottom)) });
    }
  }
  let cursor = 0, previousBottom = -Infinity;
  for (const question of ranges) {
    // An earlier heading/lead-in already merged with the opening of this question keeps its earlier position.
    if (ordered) {
      while (cursor < result.length && result[cursor].pos < question.from) {
        previousBottom = Math.max(previousBottom, result[cursor++].bottom);
      }
      if (previousBottom > question.top + .5) continue;
    }
    let first: ChalkLeePaginationFlowItem | undefined;
    let firstRun = 0, covered = false;
    for (let index = cursor; index < result.length; index++) {
      const runIndex = Math.floor(index / runSize);
      if (!ordered && index % runSize === 0) {
        const run = runs[runIndex];
        if (run.to < question.from && run.bottom > question.top + .5) { covered = true; break; }
        if (run.from >= question.to || run.to < question.from) { index += runSize - 1; continue; }
      }
      const item = result[index];
      if (ordered && item.pos >= question.to) break;
      if (!ordered && item.pos < question.from && item.bottom > question.top + .5) { covered = true; break; }
      if (item.pos < question.from || item.pos >= question.to) continue;
      if (!first || item.top < first.top - .5 || (Math.abs(item.top - first.top) <= .5 && item.pos < first.pos)) {
        first = item;
        firstRun = runIndex;
      }
    }
    if (covered) continue;
    if (!first || first.forced || first.pos === question.from) continue;
    if (first.tableStart != null) {
      const original = first.tableStart;
      for (const item of result) {
        if (item.tableStart === original) {
          item.tableStart = question.from;
          if (item === first) item.top = Math.min(item.top, question.top);
        }
      }
      continue;
    }
    if (!ordered) runs[firstRun].from = Math.min(runs[firstRun].from, question.from);
    first.pos = question.from;
    first.top = Math.min(first.top, question.top);
  }
  return result;
}

/** Keep a heading and the next measured line/block on the same sheet. Operate
 * after question/image grouping, so their own keep-together rules still apply. */
export function keepChalkLeeHeadingsWithNext(items: ChalkLeePaginationFlowItem[], headings: { from: number; to: number }[], contentHeight: number): ChalkLeePaginationFlowItem[] {
  const result = items.map(item => ({ ...item }));
  if (!headings.length) return result;
  // Headings are joined from the end of the document. The visual lines before
  // the first join keep their indices even when matching columns reorder text.
  let highest = -Infinity;
  const prefixMax: number[] = [];
  for (const item of items) {
    highest = Math.max(highest, item.pos);
    prefixMax.push(highest);
  }
  let unchanged = result.length;
  for (const heading of [...headings].sort((a, b) => b.from - a.from)) {
    let first = firstPositionAtLeast(prefixMax, heading.from, unchanged);
    while (first < result.length && (result[first].pos < heading.from || result[first].pos >= heading.to)) first++;
    if (first === result.length) continue;
    let after = first;
    while (after < result.length && (result[after].pos < heading.to || result[after].blank)) after++;
    const next = result[after];
    if (!next || next.forced || result.slice(first, after).some(item => item.forced) || next.bottom - result[first].top > contentHeight) continue;
    // A heading kept with a table's first row also opens that table, so the table moving takes the heading along.
    result.splice(first, after - first + 1, { pos: heading.from, top: result[first].top, bottom: next.bottom, image: next.image, ...(next.tableStart != null ? { tableStart: next.tableStart } : {}) });
    unchanged = Math.min(unchanged, first);
  }
  return result;
}

/**
 * Resolve the page that visually owns the viewport. A page transition happens
 * at the centre of the paper gap. Sheet positions are monotonic, so read only
 * the gap positions needed to find the current page.
 */
export function currentChalkLeeViewportPage(
  viewportTop: number,
  viewportBottom: number,
  pageCount: number,
  gapMidpointBefore: (page: number) => number
): number {
  const anchor = viewportTop + (viewportBottom - viewportTop) / 2 + .75;
  let first = 1;
  let last = pageCount;
  while (first < last) {
    const page = Math.ceil((first + last) / 2);
    if (anchor >= gapMidpointBefore(page)) first = page;
    else last = page - 1;
  }
  return first;
}

/**
 * Slice a gapless block/line flow into fixed-height content areas. Each new page
 * starts at a real editable line, while fillPx preserves the physical paper height.
 */
export function paginateChalkLeeFlow(
  items: ChalkLeePaginationFlowItem[],
  contentHeight: number,
  maxBreaks = items.length,
  /** Where the page to break first begins, after pages that are already laid out. */
  firstPageStart = 0,
  /** Lines whose measured rounding could change a page break, and the starts of those pages. */
  checkFit?: Set<ChalkLeePaginationFlowItem>
): ChalkLeePaginationBreak[] {
  const breaks: ChalkLeePaginationBreak[] = [];
  let pageStart = firstPageStart;
  let pageStartItem: ChalkLeePaginationFlowItem | undefined;
  let reservedPageTop = 0;
  let first = 0, nextForced = 0;
  const forced = items.filter(item => item.forced);
  const openings = new Map<number, ChalkLeePaginationFlowItem>();
  for (const item of items) {
    if (item.tableStart != null && !openings.has(item.tableStart)) openings.set(item.tableStart, item);
  }
  while (breaks.length < maxBreaks) {
    const boundary = pageStart + Math.max(1, contentHeight - reservedPageTop);
    // At large offsets, transformed line edges lose precision in Chromium's screen coordinates.
    const rounding = checkFit ? Math.min(.25, 1 / 64 + Math.abs(boundary) * 2 ** -22) : 0;
    while (nextForced < forced.length && forced[nextForced].top <= pageStart + .5) nextForced++;
    const forcedBreak = forced[nextForced];
    // A later page can never break at a line already above its start. A repeated table
    // header can reduce its remaining space, so check the remaining lines against the new boundary.
    while (first < items.length && items[first].top <= pageStart + .5) first++;
    let overflowIndex = first;
    while (overflowIndex < items.length) {
      const item = items[overflowIndex];
      if (checkFit && !item.forced && item.top > pageStart + .5 && Math.abs(item.bottom - (boundary + .5)) <= rounding) {
        checkFit.add(item);
        if (pageStartItem) checkFit.add(pageStartItem);
      }
      if (!item.forced && item.top > pageStart + .5 && item.bottom > boundary + .5) break;
      overflowIndex++;
    }
    const overflowItem = items[overflowIndex];
    // A block can end so near the foot of the page that the requested break after it lies past the edge.
    // It still comes before the line that overflows there, which would open the page inside its question.
    const leadingItem = forcedBreak && (forcedBreak.top <= boundary + .5
      || overflowItem && forcedBreak.pos <= overflowItem.pos && forcedBreak.top < overflowItem.bottom)
      ? forcedBreak
      : overflowItem && safeTableLeadingItem(items, overflowIndex, pageStart);
    if (!leadingItem) break;
    // A page beginning at a table's first row takes the whole table, as a shorter table moves,
    // so no empty part of the table with its handles stays behind; later rows break inside it.
    // The new page then starts where the table starts: its first row, or the heading kept with it.
    const opening = leadingItem.tableStart == null ? undefined : openings.get(leadingItem.tableStart);
    const whole = opening && opening.top > pageStart + .5 ? opening : undefined;
    const row = leadingItem.kind === "table" && !whole ? leadingItem : undefined;
    const start = whole ?? leadingItem;
    if (start.top <= pageStart + .5) break;
    breaks.push({
      pos: whole ? (whole.kind === "table" ? leadingItem.tableStart! : whole.pos) : leadingItem.pos,
      startPx: start.top,
      kind: row?.kind,
      tableColumns: row?.tableColumns,
      tableHeader: row?.tableHeader,
      // A positive value fills an underfull last line; a small negative value
      // absorbs authored inter-paragraph whitespace that already crossed the edge.
      fillPx: boundary - start.top
    });
    pageStart = start.top;
    pageStartItem = start;
    reservedPageTop = Math.max(0, row?.tableHeader?.heightPx ?? 0) + (start.frameTopPx ?? 0);
  }
  return breaks;
}

function safeTableLeadingItem(items: ChalkLeePaginationFlowItem[], overflowIndex: number, pageStart: number) {
  const overflow = items[overflowIndex];
  if (overflow.kind !== "table" || overflow.breakAllowed !== false) return overflow;

  // A page gap cannot sit inside a vertically merged cell. Prefer the
  // latest legal row before that merge so the whole merged region moves.
  for (let index = overflowIndex - 1; index >= 0; index -= 1) {
    const candidate = items[index];
    if (candidate.kind !== "table" || candidate.tableGroup !== overflow.tableGroup) break;
    if (candidate.top <= pageStart + .5) break;
    if (candidate.breakAllowed !== false) return candidate;
  }

  // If the merged region itself is taller than one page, keep its semantics
  // intact and resume pagination at the first legal boundary after it.
  for (let index = overflowIndex + 1; index < items.length; index += 1) {
    const candidate = items[index];
    if (candidate.kind !== "table" || candidate.tableGroup !== overflow.tableGroup) return candidate;
    if (candidate.breakAllowed !== false) return candidate;
  }
  return undefined;
}

export function tableRowBreakAvailability(rowSpans: number[][]): boolean[] {
  const allowed = rowSpans.map(() => true);
  rowSpans.forEach((spans, rowIndex) => {
    spans.forEach((rawSpan) => {
      const span = rawSpan === 0 ? rowSpans.length - rowIndex : Math.max(1, Math.floor(rawSpan));
      for (let next = rowIndex + 1; next < Math.min(rowSpans.length, rowIndex + span); next += 1) {
        allowed[next] = false;
      }
    });
  });
  return allowed;
}
