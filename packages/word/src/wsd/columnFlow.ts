import type { WordBlock, WordPrintColumns } from "../model";
import type { LineBand } from "../pagination";
import { columnRule, columnTrack } from "./columns";

type BlockBox = LineBand & { el: HTMLElement };

export interface ColumnStart {
  index: number;
  gap: number;
  consumed: number;
  tail?: HTMLElement;
}

/** Keep a partial table on the same grid in both columns. Otherwise
 * rewrapping a cell would change the meaning of a cut through its rows. */
export function constrainTables(blocks: WordBlock[], width: number) {
  return blocks.map(block => {
    if (block.kind !== "table") return block;
    const w = block.width ?? block.widths.reduce((a, b) => a + b, 0);
    const indent = Math.min(block.indent ?? 0, width / 2);
    const fit = Math.min(w || width, width - indent);
    return { ...block, indent: block.indent === undefined ? undefined : indent, width: fit,
      widths: w && fit !== w ? block.widths.map(n => n * fit / w) : block.widths };
  });
}

/** Locate the first unprinted glyph in the measured DOM. Math, inline
 * images and option labels are atomic. A long run needs only a binary
 * search; the split must never divide a surrogate pair. */
export function splitParagraph(box: BlockBox, cut: number) {
  const p = box.el;
  if (p.tagName !== "P" || cut <= box.top + .25 || cut >= box.bottom - .25) return;
  const y = p.getBoundingClientRect().top + cut - box.top;
  const range = document.createRange();
  const below = (r: DOMRect) => (r.top + r.bottom) / 2 >= y;
  let printed = false;
  function locate(node: Node): boolean {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node as Text;
      if (!text.length) return false;
      range.selectNodeContents(text);
      const bounds = range.getBoundingClientRect();
      if (!bounds.height) return false;
      if (bounds.bottom <= y) { printed = true; return false; }
      let lo = 0, hi = text.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        range.setStart(text, mid);
        range.setEnd(text, mid + 1);
        if (below(range.getBoundingClientRect())) hi = mid;
        else lo = mid + 1;
      }
      if (lo && /[\udc00-\udfff]/.test(text.data[lo] ?? "")) lo--;
      if (lo) printed = true;
      if (lo === text.length) return false;
      range.setStart(text, lo);
      return true;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    const el = node as Element;
    if (el.matches("math,img,svg,br,.chalk-word-image-placeholder,[data-word-tab],[data-word-note-ref],[data-word-option]")) {
      const bounds = el.getBoundingClientRect();
      if (!bounds.height) return false;
      if (below(bounds)) { range.setStartBefore(el); return true; }
      printed = true;
    } else for (const child of el.childNodes) if (locate(child)) return true;
    return false;
  }
  if (!locate(p)) return { head: p };
  if (!printed) return;
  const tail = p.cloneNode(false) as HTMLElement;
  const head = p.cloneNode(false) as HTMLElement;
  const before = range.cloneRange();
  before.setStart(p, 0);
  before.setEnd(range.startContainer, range.startOffset);
  head.append(before.cloneContents());
  range.setEnd(p, p.childNodes.length);
  tail.append(range.cloneContents());
  tail.dataset.wordContinuation = "true";
  delete tail.dataset.breakBefore;
  Object.assign(tail.style, { marginTop: "0", paddingTop: "0", textIndent: "0" });
  return { head, tail };
}

/** A new width needs a fresh measurement of the unprinted suffix. Keep
 * vertical offsets only for unsplittable content or a table on its grid. */
export function columnStart(boxes: BlockBox[], indexes: Map<string, number>, end: number,
  last: number, y: number, split?: ReturnType<typeof splitParagraph>): ColumnStart {
  const crossing = boxes[last - 1];
  if (crossing && crossing.bottom > y + .25 && (!split || split.tail)) {
    return { index: indexes.get(crossing.el.dataset.wordBlock!)!, consumed: split ? 0 : y - crossing.top,
      gap: 0, tail: split?.tail };
  }
  const next = boxes[last];
  return { index: next ? indexes.get(next.el.dataset.wordBlock!)! : end, consumed: 0,
    gap: next ? Math.max(0, next.top - y) : 0 };
}

/** On the last sheet, find a complete line at or just above the
 * requested average. Manual breaks take precedence over balancing. */
export function balancedHeight(columns: WordPrintColumns, index: number, start: number, end: number,
  capacity: number, bands: LineBand[]) {
  const remaining = columns.count - index;
  if (!columns.balance || remaining <= 1) return capacity;
  const width = columnTrack(columns, index).width;
  let sum = 0;
  for (let i = index; i < columns.count; i++) sum += columnTrack(columns, i).width;
  const aim = start + (end - start) * width / sum;
  if (aim >= start + capacity) return capacity;
  for (const line of bands) {
    if (line.bottom < aim - .25 || line.bottom <= start + .5) continue;
    if (line.top >= aim - .25) return aim - start;
    return Math.min(capacity, line.bottom - start);
  }
  return capacity;
}

/** A cell is independent of the surrounding page flow. Install the
 * first measure before sizing its formulas and tabs, then move only
 * the unprinted suffix to each following measure. */
const pendingCells = new WeakMap<HTMLElement, { columns: WordPrintColumns; capacity: number }>();
export function prepareCellColumns(cell: HTMLElement, columns: WordPrintColumns, capacity: number) {
  if (columns.count === 1) {
    if (columns.background) cell.style.backgroundColor = columns.background;
    return;
  }
  cell.style.display = "flex";
  cell.dataset.wordCellColumns = "";
  pendingCells.set(cell, { columns, capacity });
  for (let i = 0; i < columns.count; i++) {
    const { width, gap } = columnTrack(columns, i);
    const track = document.createElement("div");
    track.className = "chalk-word-cell-content";
    // A table fitted to a narrower page can still shrink all its tracks.
    Object.assign(track.style, { width: width + "px", marginRight: gap + "px", flexShrink: "1",
      backgroundColor: columns.background ?? "" });
    if (!i) track.append(...Array.from(cell.childNodes));
    cell.append(track);
  }
}

export function flowCellColumns(flow: HTMLElement) {
  for (const cell of flow.querySelectorAll<HTMLElement>("[data-word-cell-columns]")) {
    const pending = pendingCells.get(cell);
    if (!pending) continue;
    pendingCells.delete(cell);
    const { capacity, columns } = pending;
    for (let i = 0; i < columns.count - 1; i++) {
      const track = cell.children[i] as HTMLElement, next = cell.children[i + 1];
      const items = Array.from(track.children) as HTMLElement[];
      const manual = items.findIndex((el, j) => j > 0 && el.dataset.breakBefore);
      if (items.length) {
        const top = track.getBoundingClientRect().top;
        const end = items[items.length - 1].getBoundingClientRect().bottom;
        let height = capacity;
        if (manual < 0 && columns.balance) {
          const range = document.createRange();
          range.selectNodeContents(track);
          const bands = Array.from(range.getClientRects()).filter(r => r.height && r.width && r.height < end - top - .25);
          height = balancedHeight(columns, i, top, end, capacity, bands);
        }
        const cut = top + height;
        let at = items.findIndex((el, j) => j === manual || el.getBoundingClientRect().bottom > cut + .25);
        if (at >= 0 && at !== manual) {
          const el = items[at];
          const bounds = el.getBoundingClientRect();
          const split = !el.dataset.keepLines && !el.querySelector("[data-word-page-number]") &&
            splitParagraph({ el, top: bounds.top, bottom: bounds.bottom }, cut);
          if (split && split.tail) {
            el.replaceWith(split.head);
            next.append(split.tail);
            at++;
          } else if (!at || split) at++;
        }
        if (at >= 0) next.append(...items.slice(at));
      }
      const { rule } = columns;
      if (rule) {
        const { gap } = columnTrack(columns, i);
        const line = document.createElement("span");
        track.style.position = "relative";
        Object.assign(line.style, { position: "absolute", top: "0", height: "100%",
          right: -(gap + rule.width) / 2 + "px", borderLeft: columnRule(rule) });
        track.append(line);
      }
    }
  }
}
