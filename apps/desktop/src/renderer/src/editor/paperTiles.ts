import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { createPaperMeasurer } from "./paperMeasurement";
import { chalkLeeElementScale, PAPER_LAYOUT_DENSITY, paperDisplayStyle } from "./viewport";
import { paperRange } from "./paperRange";
import { measurePaperRows, paperHeaderSignature } from "./paginationMeasure";
import { paginateChalkLeeFlow, type ChalkLeePaginationBreak as PageBreak, type ChalkLeePaginationFlowItem as Line, type ChalkLeeRepeatedTableHeader as Header } from "./pagination";
import { yieldToEditorInput } from "./editing";

const TILE_BUDGET = 800;
const costs = new WeakMap<Node, number>();
function cost(block: Node) {
  const previous = costs.get(block);
  if (previous) return previous;
  let weight = 1;
  block.descendants(node => {
    const name = node.type.name;
    weight += name === "mathInline" || name === "blockMath" ? 30 : name === "question" ? 35
      : name === "imageInline" || name === "image" ? 14 : 1;
  });
  costs.set(block, weight);
  return weight;
}

// A top-level question also mounts its own controls, just like a question in a group.
function mountCost(block: Node) {
  return cost(block) + (block.type.name === "question" ? 35 : 0);
}

/** Mount up to half of an approaching page early. Keep each batch small even when
 * the page starts with a single large question group or a table of formulas. */
export function pageBufferBlocks(doc: Node, start: number, end: number, direction: 1 | -1) {
  // A single question group can span both breaks, leaving no unmounted blocks between them.
  if (end - start < 2) return 0;
  const limit = Math.min(16, Math.floor((end - start) / 2));
  let budget = TILE_BUDGET * .8;
  for (let i = 0; i < limit; i++) {
    const block = doc.child(direction === 1 ? start + i : end - 1 - i);
    const weight = mountCost(block);
    if (weight > TILE_BUDGET / 4 || weight > budget) return i;
    budget -= weight;
  }
  return limit;
}

export function hasDenseContent(doc: Node, from: number, to: number) {
  // Switch to visible pages and bounded prefetch before a scroll would mount
  // more than a measurement batch of questions, pictures and formulas at once.
  let weight = 0;
  for (let i = from; i < to; i++) if ((weight += mountCost(doc.child(i))) > TILE_BUDGET) return true;
  return false;
}

type Tile = {
  context: readonly Node[];
  before: number;
  count: number;
  first: boolean;
  last: boolean;
  height: number;
  rows: Line[];
};

type MeasuredLayout = {
  content: Node["content"];
  scale: number;
  offsets: number[];
  breaks: PageBreak[];
  tiles: Tile[];
};

/** A tile owns whole blocks and reads neighbours for spacing and keep rules.
 * Key by immutable nodes, not indices. A deletion near the start of a book
 * can shift every subsequent position without invalidating its line boxes. */
export class PaperTiles {
  private saved = new WeakMap<Node, Tile>();
  private recent: MeasuredLayout[] = [];

  // A change of width, style or device pixel ratio replaces this PaperTiles.
  // Retain the last few completed layouts within that same measuring context.
  // Keeping fragments instead of documents lets per-document indexes expire.
  rememberLayout(layout: MeasuredLayout, reusedBlocks: number) {
    if (reusedBlocks < layout.content.childCount / 2) this.recent.length = 0;
    this.recent.unshift(layout);
    if (this.recent.length > 4) this.recent.pop();
  }

  clearHistory() { this.recent.length = 0; }

  restoreLayout(doc: Node, scale: number) {
    const index = this.recent.findIndex(entry => entry.scale === scale && entry.content.eq(doc.content));
    if (index === -1) return;
    const [entry] = this.recent.splice(index, 1);
    this.recent.unshift(entry);
    // History can recreate equivalent nodes with new identities. Rebind their
    // neighbouring contexts too so that the next edit uses the restored rows.
    let start = 0;
    for (const tile of entry.tiles) {
      if (this.lookup(doc, start)?.rows !== tile.rows) {
        const left = start - tile.before;
        this.remember(doc, start, start + tile.count, left, left + tile.context.length, tile.rows, tile.height);
      }
      start += tile.count;
    }
    return entry;
  }

  lookup(doc: Node, index: number) {
    const tile = this.saved.get(doc.child(index));
    if (!tile || tile.first !== (index === 0) || tile.last !== (index + tile.count === doc.childCount)) return;
    const left = index - tile.before;
    if (left < 0 || left + tile.context.length > doc.childCount) return;
    if (tile.context.every((node, i) => doc.child(left + i) === node)) return tile;
  }

  remember(doc: Node, from: number, to: number, left: number, right: number, rows: Line[], height: number) {
    const tile = { context: doc.content.content.slice(left, right), before: from - left, count: to - from,
      first: from === 0, last: to === doc.childCount, rows, height };
    this.saved.set(doc.child(from), tile);
    return tile;
  }

  range(doc: Node, i: number) {
    let end = i + 1, weight = cost(doc.child(i));
    while (end < doc.childCount && end - i < 96 && weight + cost(doc.child(end)) <= TILE_BUDGET && !this.lookup(doc, end)) {
      weight += cost(doc.child(end++));
    }
    // Never anchor two measurements to a fractional collapsed table border.
    while (end < doc.childCount && doc.child(end).type.name === "table") end++;
    let left = i, right = end;
    while (left && i - left < 8 && (left === i || cost(doc.child(left - 1)) < 40)) left--;
    while (right < doc.childCount && right - end < 8 && (right === end || cost(doc.child(right)) < 40)) right++;
    return { left, right, end };
  }
}

function translate(item: Line, offset: number, top: number): Line {
  return { ...item, pos: item.pos + offset, top: item.top + top, bottom: item.bottom + top,
    ...(item.tableStart == null ? {} : { tableStart: item.tableStart + offset }) };
}

export async function measurePaperTiles(editor: Editor, doc: Node, tiles: PaperTiles, scale: number, height: number,
  current: () => boolean, publish: (offsets: number[], rows: Line[], through: number, restored?: PageBreak[]) => PageBreak[] | undefined,
  progressive: boolean) {
  // Borderline lines can round differently at a distant scroll position.
  // An exact undo must recover the same page breaks, including table headers.
  const restored = tiles.restoreLayout(doc, scale);
  if (restored) {
    publish(restored.offsets, [], doc.childCount, restored.breaks);
    return;
  }
  const used: Tile[] = [];
  let reusedBlocks = 0;
  const offsets: number[] = [];
  doc.forEach((_node, pos) => offsets.push(pos));
  offsets.push(doc.content.size);
  const units = 64 * PAPER_LAYOUT_DENSITY;
  let batch: ReturnType<typeof createPaperMeasurer> | undefined;
  let y = 0, last = 0, slice = performance.now();
  const rows: Line[] = [];
  let lastScale = scale, zoomingUntil = 0;
  try {
    for (let i = 0; i < doc.childCount;) {
      if (!current()) return;
      let tile = tiles.lookup(doc, i);
      if (tile) reusedBlocks += tile.count;
      else {
        // A fitted zoom is rounded to whole percentages. It can stay the same for several
        // frames even while the divider moves. Keep the first pages responsive until it settles.
        while (progressive && last) {
          const zoom = chalkLeeElementScale(editor.view.dom);
          if (zoom !== lastScale) {
            lastScale = zoom;
            zoomingUntil = performance.now() + 100;
          }
          if (performance.now() >= zoomingUntil) break;
          await new Promise(requestAnimationFrame);
          if (!current()) return;
        }
        const { left, right, end } = tiles.range(doc, i);
        const range = paperRange(doc, left, right);
        batch ??= createPaperMeasurer(editor, range.doc);
        const measuredScale = await batch.readRange(range.doc, height, current);
        if (!measuredScale || !current()) return;
        const { measure, content } = batch;
        const origin = content.getBoundingClientRect().top;
        const top = (index: number) => {
          const node = measure.view.nodeDOM(offsets[index] - range.offset);
          if (!(node instanceof HTMLElement)) throw new Error("无法读取段落位置。");
          return Math.round((node.getBoundingClientRect().top - origin) / measuredScale * units) / units;
        };
        const start = i ? top(i) : 0;
        const advance = end < doc.childCount ? top(end) - start : 0;
        const lines: Line[] = [];
        for (const item of measurePaperRows(measure, content, measuredScale, height)) {
          const pos = item.pos + range.offset;
          if (pos >= offsets[i] && (pos < offsets[end] || end === doc.childCount && pos === offsets[end]))
            lines.push(translate(item, range.offset - offsets[i], -start));
        }
        tile = tiles.remember(doc, i, end, left, right, lines, advance);
        await yieldToEditorInput();
        if (!current()) return;
      }
      used.push(tile);
      for (const row of tile.rows) rows.push(translate(row, offsets[i], y));
      y += tile.height;
      i += tile.count;
      // Reusing a thousand pages can still translate tens of thousands of
      // line boxes. Let scrolling paint between measurement and final reflow.
      if (!progressive && performance.now() - slice >= 5) {
        await new Promise(requestAnimationFrame);
        await yieldToEditorInput();
        if (!current()) return;
        slice = performance.now();
      }
      if (i === doc.childCount || progressive && rows.length && (!last || performance.now() - last > 900)) {
        const opening = !last;
        const breaks = publish(offsets, rows, i);
        if (i === doc.childCount && breaks && current())
          tiles.rememberLayout({ content: doc.content, scale, offsets, breaks, tiles: used }, reusedBlocks);
        last = performance.now();
        // The first visible page needs its own paint and focus cycle before
        // mounting the next batch of formulas and images in the background.
        if (opening && i < doc.childCount) {
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          await yieldToEditorInput();
        }
      }
    }
  } finally { batch?.destroy(); }
}

/** Keep pages that precede the first affected line. Restart at an ordinary
 * page opening, leaving the look-ahead and any continued table or frame to
 * the flow algorithm. A different origin, scale or style gets no prefix. */
export function resumePaperFlow(rows: Line[], previous: PageBreak[], changedAt: number) {
  let count = 0;
  while (count < previous.length && previous[count].pos < changedAt) count++;
  let line = rows.length - 1;
  for (let i = count - 3; i >= 0; i--) {
    const gap = previous[i];
    while (line >= 0 && rows[line].pos > gap.pos) line--;
    const item = rows[line];
    if (!item || item.pos !== gap.pos || item.tableStart != null || item.kind || item.frameTopPx ||
      gap.tableHeader || gap.kind || Math.abs(item.top - gap.startPx) > .25) continue;
    return { prefix: previous.slice(0, i + 1), remaining: rows.slice(line), start: gap.startPx };
  }
  return { prefix: [], remaining: rows, start: 0 };
}

// Screen coordinates are rounded after zoom. Resolve only lines that could
// change the break decision, at the positions they would have in one surface.
export function paginatePaperRows(lines: Line[], height: number, scale: number, paper: HTMLElement,
  previous: PageBreak[] = [], changedAt = 0) {
  const { prefix, remaining: rows, start } = resumePaperFlow(lines, previous, changedAt);
  const units = 64 * PAPER_LAYOUT_DENSITY;
  // Preserve the document origin. At a million pixels of scroll, subtracting
  // two viewport coordinates can flip a borderline page-break decision.
  const scroll = paper.closest<HTMLElement>(".chalklee-editor-scroll")!;
  const top = paper.getBoundingClientRect().top + scroll.scrollTop;
  const inset = Math.round(parseFloat(getComputedStyle(paper).paddingTop) * units) / units;
  function probe(points: Set<Line>) {
    const result = new Map<Line, Line>();
    if (!points.size) return result;
    const host = document.createElement("div"), wrap = document.createElement("div");
    host.style.cssText = "position:fixed;left:0;width:1px;height:1px;overflow:clip;visibility:hidden;pointer-events:none;transform-origin:top left";
    const display = paperDisplayStyle(scale, devicePixelRatio);
    Object.assign(host.style, display);
    host.style.top = top / display.zoom + "px";
    wrap.style.cssText = "position:absolute;overflow:clip;left:0;width:1px;height:1px";
    wrap.style.top = inset + "px";
    const nodes = new Map<Line, HTMLElement>();
    for (const row of points) {
      const y = Math.round(row.top * units) / units;
      const outer = document.createElement("div"), inner = document.createElement("div");
      outer.style.cssText = "position:absolute;top:" + Math.trunc(y) + "px";
      inner.style.cssText = "position:relative;top:" + (y % 1) + "px;height:" + Math.round((row.bottom - row.top) * units) / units + "px";
      outer.append(inner);
      wrap.append(outer);
      nodes.set(row, inner);
    }
    host.append(wrap);
    document.body.append(host);
    try {
      const origin = wrap.getBoundingClientRect().top;
      for (const [row, node] of nodes) {
        const rect = node.getBoundingClientRect();
        result.set(row, { ...row, top: (rect.top - origin) / scale, bottom: (rect.bottom - origin) / scale });
      }
    } finally { host.remove(); }
    return result;
  }
  const tables = new Map<string | undefined, Line[]>(), headers = new Map<Header, Line[]>();
  for (const row of rows) {
    if (row.kind !== "table") continue;
    const table = tables.get(row.tableGroup) ?? [];
    tables.set(row.tableGroup, table);
    if (!row.tableHeader) table.push(row);
    else if (!headers.has(row.tableHeader)) headers.set(row.tableHeader, table.slice(0, row.tableHeader.rows.length));
  }
  const measured = probe(new Set([...headers.values()].flat()));
  const adjusted = new Map<Header, Header>();
  for (const [header, points] of headers) {
    if (points.length !== header.rows.length) continue;
    const heightPx = points.reduce((n, row) => n + measured.get(row)!.bottom - measured.get(row)!.top, 0);
    const signature = paperHeaderSignature(Math.round(heightPx * 10) / 10 + ":" + header.rows.map(row => row.outerHTML).join(""));
    adjusted.set(header, { ...header, heightPx, signature });
  }
  let items = adjusted.size ? rows.map(row => row.tableHeader ? { ...row, tableHeader: adjusted.get(row.tableHeader) } : row) : rows;
  const checked = new Set<Line>();
  for (;;) {
    const verify = new Set<Line>();
    const breaks = paginateChalkLeeFlow(items, height, items.length, start, verify);
    for (const point of verify) if (checked.has(point)) verify.delete(point);
    if (!verify.size) return prefix.concat(breaks);
    const corrected = probe(verify);
    for (const row of corrected.values()) checked.add(row);
    items = items.map(row => corrected.get(row) ?? row);
  }
}
