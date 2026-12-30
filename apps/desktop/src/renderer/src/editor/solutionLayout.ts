import type { ChalkLeePageAppearance } from "@chalklee/format";
import { paperSheetGeometry } from "./pageView";
import { measureWithoutChalkLeePageGaps } from "./pagination";

export function solutionStartPage(paper: HTMLElement, page: ChalkLeePageAppearance, count: number) {
  const title = paper.querySelector(".chalklee-output-appendix > h2");
  if (!title?.getClientRects().length) return;
  return paperSheetGeometry(paper, page, count).pageAt(title.getBoundingClientRect().top) ?? undefined;
}

/** The editor keeps each solution in its original entry. Only the read-only
 * appendix uses a grid, with whole questions filling a row left to right. */
export function fitSolutionColumns(content: HTMLElement, count: number, scale: number, height: number) {
  const paper = content.closest<HTMLElement>(".chalklee-paper");
  if (!paper) return;
  if (count === 1) delete paper.dataset.solutionColumns;
  else if (paper.dataset.solutionColumns !== String(count)) paper.dataset.solutionColumns = String(count);
  const appendix = content.querySelector<HTMLElement>(".chalklee-output-appendix");
  if (!appendix) return;
  const wrapped = count > 1 && CSS.supports("column-wrap: wrap");
  appendix.toggleAttribute("data-solution-pages", wrapped);
  appendix.toggleAttribute("data-across-columns", wrapped && paper.dataset.columnCount !== "1");
  const entries = Array.from(appendix.querySelectorAll<HTMLElement>(".chalklee-print-solution-entry"));
  if (!wrapped) {
    for (const entry of entries) {
      delete entry.dataset.solutionCount;
      delete entry.dataset.shortAnswer;
      entry.style.removeProperty("--solution-top");
    }
    return;
  }
  measureWithoutChalkLeePageGaps(appendix, () => fitEntries(entries, count, scale, height));
}

/** Keep wide equations, diagrams and long solutions in the full text area. */
function fitsColumn(entry: HTMLElement, scale: number, height: number) {
  if (entry.getBoundingClientRect().height > height * scale * .65 ||
    entry.querySelector("[data-chalklee-table], [data-chalklee-image], [data-chalklee-graphic]")) return false;
  for (const formula of entry.querySelectorAll<HTMLElement>(".chalklee-math-render")) {
    const block = formula.closest("p, [data-chalklee-block-math]");
    const available = block?.getClientRects()[0]?.width;
    const width = formula.getBoundingClientRect().width / (Number(formula.style.zoom) || 1);
    if (available != null && width > available - scale) return false;
  }
  return true;
}

function fitEntries(entries: HTMLElement[], count: number, scale: number, height: number) {
  const startsSection = entries.map(entry => !!entry.querySelector("h3:not([hidden])"));
  for (const entry of entries) {
    const answer = entry.querySelector(':scope > div > [data-chalklee-region="answer"]:first-child > p:only-child');
    entry.toggleAttribute("data-short-answer", !!answer && !answer.children.length && (answer.textContent?.length ?? 0) <= 5);
    entry.style.removeProperty("--solution-top");
  }
  // Batch the writes and measurements for each width. Three columns can
  // still yield two complete, readable entries when one formula is wider.
  const widths = entries.map(() => 1);
  for (let n = count; n > 1; n--) {
    for (const entry of entries) entry.dataset.solutionCount = String(n);
    entries.forEach((entry, i) => {
      if (widths[i] === 1 && fitsColumn(entry, scale, height)) widths[i] = n;
    });
  }
  for (let i = 0; i < entries.length;) {
    let size = 1;
    while (size < widths[i] && i + size < entries.length && !startsSection[i + size] &&
      widths.slice(i, i + size + 1).every(width => width > size)) size++;
    for (let j = i; j < i + size; j++) entries[j].dataset.solutionCount = String(size);
    i += size;
  }
  // The section heading belongs to the first entry but spans the whole row.
  const offsets = entries.map((entry, i) => {
    if (!startsSection[i] || entry.dataset.solutionCount === "1") return 0;
    const label = entry.querySelector<HTMLElement>("h4")!;
    return (label.getBoundingClientRect().top - entry.getBoundingClientRect().top) / scale - parseFloat(getComputedStyle(label).marginTop);
  });
  offsets.forEach((offset, i) => {
    if (!offset) return;
    for (let j = 1; j < Number(entries[i].dataset.solutionCount); j++) {
      entries[i + j].style.setProperty("--solution-top", offset + "px");
    }
  });
}
