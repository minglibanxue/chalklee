import type { TextStyle, WordBorder, WordInline, WordTable } from "../model";
import type { DrawingStyles } from "./drawing";
import { printedAnswers } from "./choices";
import { frameLabel } from "./formulaLabels";
import type { Point } from "./geometry";
import { paperScale } from "./metrics";

function edges(from: number, to: number, sizes: number[]) {
  const total = sizes.reduce((a, b) => a + b, 0);
  const result = [Math.min(from, to)];
  for (const size of sizes) result.push(result.at(-1)! + Math.abs(to - from) * size / total);
  return result;
}

function rectangle(l: number, t: number, r: number, b: number, color: string) {
  return `<rect x="${l}" y="${t}" width="${r-l}" height="${b-t}" fill="${color}"/>`;
}

/** Tables sharing a canvas with other figures stay in that coordinate
 * system. Paint the table, then the cells, then shared edges and text. */
export function diagramTable(table: WordTable, [x, y]: Point, [x2, y2]: Point, styles: DrawingStyles,
  include: (point: Point) => void, pageLabel: (rows: { inlines: WordInline[]; font: TextStyle }[], center: Point) => boolean) {
  const count = table.rows[0].reduce((n, c) => n + c.span, 0);
  const xs = edges(x, x2, table.widths.length ? table.widths : Array<number>(count).fill(1));
  // A zero row height requests automatic layout. The initial drawing
  // rectangle can be much shorter than the text and the stored row minima.
  const em = 16 / paperScale;
  const heights = table.rows.map((row, i) => Math.max((table.rowProperties?.[i]?.height ?? 0) / paperScale,
    ...row.map(c => c.merge ? 0 : c.blocks.filter(b => !b.printHidden).length * em * 1.4), em));
  const minHeight = heights.reduce((sum, h) => sum + h, 0);
  const bottomEdge = y2 >= y ? Math.max(y2, y + minHeight) : Math.min(y2, y - minHeight);
  include([x2, bottomEdge]);
  const ys = edges(y, bottomEdge, heights);
  const fills: string[] = [], labels: string[] = [];
  const strokes = new Map<string, Set<string>>();
  const line = (pen: WordBorder | undefined, x1: number, y1: number, x2: number, y2: number) => {
    if (!pen || !pen.width || pen.style === "none") return;
    const w = pen.width / paperScale;
    const dash = pen.style === "dotted" ? ` stroke-dasharray="${w} ${w}"` :
      pen.style === "dashed" ? ` stroke-dasharray="${4*w} ${2*w}"` : "";
    const key = `stroke="${pen.color}" stroke-width="${w}"${dash}`;
    let paths = strokes.get(key);
    if (!paths) strokes.set(key, paths = new Set());
    paths.add(`M${x1} ${y1}L${x2} ${y2}`);
  };
  if (table.background) fills.push(rectangle(xs[0], ys[0], xs.at(-1)!, ys.at(-1)!, table.background));
  const fallback = { style: "solid" as const, width: 60 * paperScale, color: "#171717", space: 0 };
  for (const [row, cells] of table.rows.entries()) {
    let column = 0;
    for (const cell of cells) {
      const start = column;
      column += cell.span;
      if (cell.merge === "continue") continue;
      let bottom = row + 1;
      if (cell.merge === "start") {
        while (bottom < table.rows.length) {
          let left = 0;
          const next = table.rows[bottom].find(c => { const match = left === start; left += c.span; return match; });
          if (next?.merge !== "continue") break;
          bottom++;
        }
      }
      const l = xs[start], r = xs[column], t = ys[row], b = ys[bottom];
      if (cell.background) fills.push(rectangle(l, t, r, b, cell.background));
      const pens = cell.borders ?? { left: fallback, right: fallback, top: fallback, bottom: fallback };
      line(pens.left, l, t, l, b);
      line(pens.top, l, t, r, t);
      line(pens.right, r, t, r, b);
      line(pens.bottom, l, b, r, b);
      line(cell.diagonalDown, l, t, r, b);
      line(cell.diagonalUp, l, b, r, t);
      const rows = cell.blocks.filter(block => !block.printHidden).map(block => {
        if (block.kind !== "paragraph" || block.inlines.some(i => i.kind !== "text" && i.kind !== "math" && i.kind !== "page-number")) throw new RangeError();
        return { spaceOnly: block.printSpaceOnly, inlines: printedAnswers(block.inlines), font: block.textStyle,
          tabs: block.print?.tabs, tabStops: block.style.tabStops, defaultTab: block.style.defaultTab,
          align: block.style.align ?? "center", options: [], leading: 0, pitch: 0 };
      });
      if (!rows.some(row => !row.spaceOnly && row.inlines.length) || l === r) continue;
      if (!styles.numbering && pageLabel(rows.filter(row => !row.spaceOnly), [(l+r)/2, (t+b)/2])) continue;
      const pad = (side: "left" | "right" | "top" | "bottom", size: number) =>
        Math.min(size / 6, (table.padding?.[side] ?? 300 * paperScale) / paperScale);
      labels.push(frameLabel(rows, [], [l + pad("left", r-l), t + pad("top", b-t)],
        [r - pad("right", r-l), b - pad("bottom", b-t)], styles, cell));
    }
  }
  const rules = Array.from(strokes, ([pen, paths]) => `<path fill="none" ${pen} d="${[...paths].join("")}"/>`);
  return fills.join("") + rules.join("") + labels.join("");
}
