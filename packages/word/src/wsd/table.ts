import { paragraph, type WordBlock, type WordInline, type WordTable } from "../model";
import { type Binary, readLine } from "./binary";
import { isCanvas, nextDrawing } from "./drawing";
import { appendEquation, readEquation } from "./formula";

/** The table record stores cells in reading order. The rectangle after each cell
 * gives the grid edges. Map vertical spans onto the row-based preview model. */
export function readTable(data: Binary, at: number, id: string, figure: (start: number, end: number) => WordInline[], limit: number, depth = 0): { table: WordTable; end: number } {
  const count = data.int(at + 2), columns = data.word(at + 6), rows = data.word(at + 8);
  const outer = !depth && data.word(at) === 0x380;
  if (depth > 4 || (!outer && data.word(at) !== 0x50 && !(data.byte(8) === 0x2a && data.word(at) === 0x80)) || count <= 0 || columns * rows > 10_000 || columns > 100 || count > columns * rows) throw new RangeError();
  const table: WordTable = { kind: "table", id, rows: [], widths: [], headerRows: 0 };
  const grid: WordTable["rows"] = Array.from({ length: rows }, () => []);
  const covered = new Uint8Array(columns * rows);
  const baseAddress = data.byte(8) <= 0x30 ? 4 : 5;

  let p = at + 10, next = 0;
  for (let i = 0; i < count; i++) {
    while (covered[next]) next++;
    const x = next % columns, y = Math.floor(next / columns);
    let address = baseAddress, footer = address + (outer ? 13 : 10);
    const endsCell = (q: number) => data.word(q) === 0xffff && data.word(q + address) === x && data.word(q + address + 2) === y
      && data.word(q + address + 4) > x && data.word(q + address + 4) <= columns && data.word(q + address + 6) > y && data.word(q + address + 6) <= rows;
    const n = data.int(p + 2);
    if (n < 1 || n > 100) throw new RangeError();
    p += 6;
    const blocks: WordBlock[] = [];
    for (let j = 0; j < n; j++) {
      const block = paragraph(id + "-" + i + "-" + j);
      const line = readLine(data, p);
      p = line.end;
      const canvas = /^\x08+$/.test(line.text) && data.word(p) === 0x40 ? p + 6
        : line.text === "\x05" && data.word(p) === 0x81 ? p + 10 : 0;
      if ((line.text === "\x06" || (canvas && isCanvas(data, canvas))) && j + 1 === n) {
        // A final drawing or nested table is bounded by the outer grid address.
        const nested = canvas ? null : readTable(data, p, block.id, figure, limit, depth + 1);
        p = nested?.end ?? canvas + 32;
        const trailer = data.trailerLength;
        while (p + trailer + footer <= limit && !endsCell(p + trailer)) p++;
        if (p + trailer + footer > limit) throw new RangeError();
        if (nested) blocks.push(nested.table);
        else {
          let start = canvas;
          for (let k = 1; k < line.text.length; k++) {
            const next = nextDrawing(data, start + 32, p);
            if (!next) throw new RangeError();
            block.inlines.push(...figure(start, next));
            start = next + (data.word(next) === 0x40 ? 6 : 10);
          }
          block.inlines.push(...figure(start, p));
          block.style.align = "center";
          blocks.push(block);
        }
        p += trailer;
        break;
      }
      const floating = line.text.endsWith("\x05") && j+1 === n;
      const parts = (floating ? line.text.slice(0,-1) : line.text).split("\x08");
      for (const [index, text] of parts.entries()) {
        if (/[\x05\x06]/.test(text)) throw new RangeError();
        if (index) {
          const eq = readEquation(data, p);
          appendEquation(block.inlines, eq);
          p = eq.end;
        }
        if (text) block.inlines.push({ kind: "text", text, style: {} });
      }
      p += data.controlBytes(line.text);
      if (floating) {
        if (data.word(p) !== 0x81 || !isCanvas(data,p+10)) throw new RangeError();
        const start = p+10;
        p = start+32;
        while (p + data.trailerLength + footer <= limit && !endsCell(p + data.trailerLength)) p++;
        if (p + data.trailerLength + footer > limit) throw new RangeError();
        block.inlines.push(...figure(start,p));
      }
      p = data.paragraphEnd(p);
      blocks.push(block);
    }
    if (baseAddress === 5 && data.byte(p+2) === 2 && !endsCell(p)) {
      address += 4;
      footer += 4;
    }
    if (p + footer > limit || !endsCell(p)) throw new RangeError();
    const right = data.word(p + address + 4), bottom = data.word(p + address + 6), span = right - x;
    for (let row = y; row < bottom; row++) {
      for (let col = x; col < right; col++) {
        const index = row * columns + col;
        if (covered[index]) throw new RangeError();
        covered[index] = 1;
      }
      grid[row][x] = row === y ? { span, blocks, ...(bottom > y + 1 ? { merge: "start" } : {}) }
        : { span, blocks: [], merge: "continue" };
    }
    p += footer;
  }
  if (covered.includes(0)) throw new RangeError();
  table.rows = grid.map(row => row.filter(Boolean));
  // The grid geometry follows the last cell, before the enclosing frame.
  // Outer multicolumn text is a page layout, not an outlined answer grid.
  const sizes = p + 14;
  if (!outer && sizes + 4 * (columns + rows) <= limit && data.word(p + 12) === 0
      && data.word(p + 4) === data.word(p + 8) && data.word(p + 6) === data.word(p + 10)) {
    const widths = Array.from({ length: columns }, (_, i) => data.int(sizes + i * 4) * 96 / 10160);
    const width = widths.reduce((sum, value) => sum + value, 0);
    if (widths.every(value => value >= 8) && width <= 1800) {
      table.widths = widths;
      table.width = width;
      table.align = "center";
      const rule = { style: "solid" as const, width: 1, color: "var(--cm-document-paper-rule)", space: 0 };
      table.borders = { left: rule, right: rule, top: rule, bottom: rule, insideH: rule, insideV: rule };
      table.rowProperties = table.rows.map((_, i) => {
        const height = data.int(sizes + 4 * (columns + i)) * 96 / 10160;
        return height > 0 && height <= 400 ? { height, heightRule: "atLeast" } : {};
      });
    }
  }
  return { table, end: p };
}
