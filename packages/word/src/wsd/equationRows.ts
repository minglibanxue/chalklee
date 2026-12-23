import type { WordPrintTypography } from "../model";
import { paperScale } from "./metrics";

/** Some math fonts only provide the ordinary text glyph for a fence.
 * Stretch that glyph around the contents, retaining its horizontal advance. */
export function stretchFences(flow: HTMLElement) {
  const changes = [];
  for (const fence of flow.querySelectorAll<MathMLElement>("math mrow > mo[fence]")) {
    const row = fence.parentElement!;
    if (!row.querySelector("mfrac, mtable, msqrt")) continue;
    const box = fence.getBoundingClientRect(), content = row.getBoundingClientRect();
    if (!box.height || content.height <= box.height * 1.2) continue;
    changes.push({ fence, scale: Math.min(content.height / box.height, 6),
      delta: (content.top + content.bottom - box.top - box.bottom) / 2 });
  }
  for (const { fence, scale, delta } of changes) fence.style.transform = `translateY(${delta}px) scaleY(${scale})`;
}

/** A substituted math font can report just the ink of a row of short
 * variables. Reserve a full line box and estimate the extra height of
 * stacked operands. These are minima, so a taller nested expression can
 * still expand the row. */
function rowExtent(row: Element, typography?: WordPrintTypography) {
  let height = row.querySelector("mover") ? 1.3 : row.querySelector("msup, msub, msubsup") ? 1.04 : 1.02;
  for (const fraction of row.querySelectorAll("mfrac")) {
    if (fraction.hasAttribute("linethickness")) continue;
    const small = fraction.hasAttribute("data-ee-small");
    const scale = small ? (fraction.closest("[data-ee-box], msub, msup, msubsup")
      ? typography?.boxFraction : typography?.smallFraction) ?? .8 : 1;
    const hasPower = fraction.querySelector("msup, msubsup");
    const operands = hasPower ? 1.08 + .75 : fraction.querySelector("msqrt, mroot") ? 1.76 : small ? 1.6 : 1.56;
    height = Math.max(height, operands * scale + (small ? .22 : .24));
  }
  return height;
}

/** An equation box uses a fixed distance in paper units. A matrix
 * draws its two gaps from the font sheet, relative to its own type size.
 * Fixed rows center their contents within a common height, including
 * at both outside edges of the box. */
export function styleEquationRows(math: MathMLElement, holder: HTMLElement, em: number, leading: number,
                                  typography?: WordPrintTypography) {
  math.style.fontFamily = '"Cambria Math", "STIX Two Math", math';
  let minimum = 0;
  for (const table of math.querySelectorAll<MathMLElement>("mtable")) {
    if (table.closest("[data-ee-tree], [data-ee-chem], [data-ee-arithmetic]")) continue;
    const matrix = table.hasAttribute("data-ee-matrix");
    const fixed = table.dataset.eeGap;
    const inner = table.hasAttribute("data-ee-inner");
    const across = table.dataset.eeHorizontal;
    const compact = table.hasAttribute("data-ee-compact");
    const gap = across !== undefined ? 0 : matrix ? typography?.matrixRowGap ?? .5 :
      fixed === undefined ? undefined : Math.max(0, Number(fixed) * paperScale / em);
    const horizontal = across === undefined ? (typography?.matrixColumnGap ?? 1) / 2
      : Math.max(0, Number(across) * paperScale / em) / 2;
    const common = inner && across === undefined ? Math.max(...Array.from(table.children, row => rowExtent(row, typography))) : 0;
    let extent = 0;
    for (const row of table.children) {
      const cells = row.querySelectorAll<MathMLElement>(":scope > mtd");
      const before = (inner || row.previousElementSibling) && gap ? gap / 2 : 0;
      const after = (inner || row.nextElementSibling) && gap ? gap / 2 : 0;
      // Radicals and arrow accents already add their own clearance.
      const tall = !inner && row.querySelector("mover, msqrt, mroot");
      // Nested equation lines can reserve just the ink of the
      // characters. A descender needs the rest of its own cell.
      const short = compact && !row.querySelector("msqrt, mroot, mfrac, msup, msub, msubsup, mtable, mover, munder, mo[fence]");
      const ink = short ? /[gjpqy]/.test(row.textContent ?? "") ? .9 : .75 : 0;
      if (gap !== undefined) extent += (common || ink || rowExtent(row, typography)) + before + after;
      for (const [i, cell] of cells.entries()) {
        if (gap === undefined) {
          cell.style.paddingBlock = row.querySelector("mfrac") ? ".15em" : ".2em";
        } else {
          cell.style.boxSizing = "border-box";
          cell.style.height = (common || ink || 1) + before + after + "em";
          cell.style.paddingTop = tall ? "0" : before + "em";
          cell.style.paddingBottom = tall ? "0" : after + "em";
          if ((matrix || across !== undefined) && i) cell.style.paddingLeft = horizontal + "em";
          if ((matrix || across !== undefined) && i + 1 < cells.length) cell.style.paddingRight = horizontal + "em";
        }
        if (!i) cell.style.paddingLeft = "0";
        if (i === cells.length - 1) cell.style.paddingRight = "0";
      }
    }
    minimum = Math.max(minimum, extent);
  }
  if (minimum) Object.assign(holder.style, { display: "inline-flex", alignItems: "center", paddingBlock: "0",
    minHeight: minimum + leading / em + "em" });
}
