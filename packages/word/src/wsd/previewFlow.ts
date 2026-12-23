import type { WordBlock } from "../model";
import type { LineBand } from "../pagination";
import type { createCanvasFlow } from "./anchors";

type Box = LineBand & { el: HTMLElement };

/** Keep the initial measurement close to a page. Tables that float against
 * the next paragraph need that paragraph in the same measurement batch. */
export function previewBatchEnd(blocks: WordBlock[], first: number, sheets: boolean) {
  const count = sheets ? (first ? 8 : 2) : (first ? 48 : 36);
  let end = Math.min(first + count, blocks.length);
  while (end < blocks.length) {
    const last = blocks[end - 1];
    if (last.kind !== "table" || !last.printAnchor?.floating) break;
    end++;
  }
  return end;
}

/** Only discard printed paragraphs. Preserve the block just above a cut
 * and its predecessor for margin collapse and hard breaks. A clear also
 * has to separate any floating objects from the remaining text. */
export function discardPrinted(flow: HTMLElement, boxes: Box[], y: number, canvases?: ReturnType<typeof createCanvasFlow>) {
  let end = 0;
  while (end < boxes.length && boxes[end].bottom < y - .5) end++;
  for (let count = end - 2; count > 0; count--) {
    const { el, top } = boxes[count];
    if (el.tagName !== "P" || top < 0 || (canvases && !canvases.canDiscardBefore(el))) continue;
    canvases?.discard(count);
    // Keep coordinates relative to the beginning of the section. Pictures,
    // table fragments and page breaks still use those coordinates.
    flow.style.paddingTop = top + "px";
    el.style.marginTop = "0";
    for (let i = 0; i < count; i++) boxes[i].el.remove();
    return count;
  }
  return 0;
}

/** A long fixed-width table may be the entire body. Mount independent row
 * groups in order, measuring the grid for pagination only after all rows
 * are in place. Never introduce a row-group boundary through a merge. */
export function deferredTableRows(flow: HTMLElement) {
  const result: { table: Element; group: HTMLTableSectionElement }[] = [];
  const size = 128;
  for (const table of Array.from(flow.children)) {
    if (table.tagName !== "TABLE") continue;
    const { style } = table as HTMLTableElement;
    if (style.tableLayout !== "fixed" || !style.width) continue;
    const body = table.lastElementChild;
    if (body?.tagName !== "TBODY" || body.childElementCount < 2 * size ||
        body.querySelector('td[rowspan]:not([rowspan="1"])')) continue;
    const rows = Array.from(body.children);
    for (let i = size; i < rows.length; i += size) {
      const group = document.createElement("tbody");
      group.append(...rows.slice(i, i + size));
      result.push({ table, group });
    }
  }
  return result;
}
