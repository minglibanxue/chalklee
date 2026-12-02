import type { PixelRect } from "./crop";
import type { OcrLayout, OcrReference } from "./ocrReference";
import { pixelBox, type PageSize } from "./pageInk";
import { detectPdfTableGrid } from "./pdfTableFidelity";

/** The cells of a table written with bars, row by row; undefined for one written any other way. */
export function tableCells(text: string): string[][] | undefined {
  const lines = text.trim().split("\n").map(line => line.trim());
  if (lines.length < 2 || !lines.every(line => line.startsWith("|") && line.endsWith("|")) || !/^\|(?:\s*:?-{2,}:?\s*\|)+$/.test(lines[1])) return undefined;
  return [lines[0], ...lines.slice(2)].map(line => line.slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim()));
}

const uneven = (lines: readonly number[]) => {
  const sizes = lines.slice(1).map((line, index) => line - lines[index]);
  return Math.max(...sizes) > Math.min(...sizes) * 1.25;
};

/**
 * Tables as they are printed. A rectangle cut into unequal parts, each with no more than a number or letter in it, is a
 * drawing: how long its sides are is what the question is about, and a table would make them equal. The others are
 * compared with their printed rules and with the other reading.
 */
export function checkTables(layouts: readonly OcrLayout[], second: OcrReference | undefined, pixels: Uint8Array, size: PageSize): { layouts: OcrLayout[]; differences: { rect: PixelRect; issue: string }[] } {
  const differences: { rect: PixelRect; issue: string }[] = [];
  const checked = layouts.map((layout): OcrLayout => {
    const cells = layout.type === "table" && layout.text ? tableCells(layout.text) : undefined;
    if (!cells) return layout;
    const rect = pixelBox(layout.box, size), pad = 6;
    // Pixels are counted from whole numbers.
    const x = Math.max(0, Math.floor(rect.x) - pad), y = Math.max(0, Math.floor(rect.y) - pad);
    const around = { x, y, width: Math.min(size.width, Math.ceil(rect.x + rect.width) + pad) - x, height: Math.min(size.height, Math.ceil(rect.y + rect.height) + pad) - y };
    const grid = detectPdfTableGrid(pixels, size, around), columns = Math.max(...cells.map(row => row.length));
    if (grid && (uneven(grid.vertical) || uneven(grid.horizontal)) && cells.flat().every(cell => /^[\dA-Za-z?？$\s]{0,5}$/.test(cell))) return { id: layout.id, type: "image", box: layout.box };
    // Merged cells have fewer whole rules than rows or columns; only what is printed and not read is missing.
    if (grid && (grid.rows > cells.length || grid.columns > columns)) differences.push({ rect, issue: `原稿这张表格有 ${grid.rows} 行 ${grid.columns} 列，识别出 ${cells.length} 行 ${columns} 列，请对照原稿检查` });
    else {
      const centre = [layout.box[0] + layout.box[2] / 2, layout.box[1] + layout.box[3] / 2];
      const other = second?.layouts.find(item => item.type === "table" && item.text && centre[0] > item.box[0] && centre[0] < item.box[0] + item.box[2] && centre[1] > item.box[1] && centre[1] < item.box[1] + item.box[3]);
      const theirs = other?.text ? tableCells(other.text) : undefined, plain = (rows: string[][]) => JSON.stringify(rows.map(row => row.map(cell => cell.normalize("NFKC").replace(/[\s$]/g, ""))));
      if (theirs && plain(theirs) !== plain(cells)) differences.push({ rect, issue: "这张表格两次识别的内容不同，请对照原稿检查" });
    }
    return layout;
  });
  return { layouts: checked, differences };
}
