import type { LineBand } from "../pagination";

// Only the measured positions survive. A table can split at lines in a
// reserved cell, just as it would if those lines had been printed.
const ink = new WeakMap<HTMLElement, LineBand[]>();

function cellLines(node: HTMLElement, top: number) {
  const bands: LineBand[] = [];
  const add = (rect: DOMRect) => {
    if (rect.height > 0) bands.push({ top: rect.top - top, bottom: rect.bottom - top });
  };
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest(".chalk-word-image-placeholder, math")) continue;
    range.selectNodeContents(n);
    for (const rect of range.getClientRects()) add(rect);
  }
  for (const el of node.querySelectorAll("img, math, .chalk-word-image-placeholder")) add(el.getBoundingClientRect());
  return bands;
}

/** Cells and running parts are copied with their parents. Measure them
 * before removing text, pictures and references from the print tree. */
export function reserveNestedSpace(flow: HTMLElement) {
  const spaces = Array.from(flow.querySelectorAll<HTMLElement>("[data-word-reserved]"), node => {
    const rect = node.getBoundingClientRect();
    const spacer = document.createElement(node.tagName === "P" ? "p" : "div");
    Object.assign(spacer.style, { width: rect.width + "px", maxWidth: "100%", height: rect.height + "px",
      minHeight: "0", padding: "0", margin: getComputedStyle(node).margin });
    if (node.closest("td")) {
      for (const key of ["keepLines", "keepNext", "widowControl", "breakBefore"]) {
        if (node.dataset[key]) spacer.dataset[key] = node.dataset[key];
      }
      ink.set(spacer, cellLines(node, rect.top));
      spacer.dataset.wordCellSpace = "";
    }
    // A footnote number belongs to the note, independently of the
    // answer in its first row. Never copy the rest of that row.
    const label = node.querySelector<HTMLElement>(":scope > [data-word-note-number]");
    if (label) spacer.append(label.cloneNode(true));
    return { node, spacer };
  });
  for (const { node, spacer } of spaces) node.replaceWith(spacer);
}

export function measureReservedCells(root: HTMLElement, record: (node: HTMLElement, band: LineBand, paragraph: HTMLElement) => void) {
  for (const node of root.querySelectorAll<HTMLElement>("[data-word-cell-space]")) {
    const top = node.getBoundingClientRect().top;
    for (const line of ink.get(node) ?? []) record(node, { top: top + line.top, bottom: top + line.bottom }, node);
  }
}
