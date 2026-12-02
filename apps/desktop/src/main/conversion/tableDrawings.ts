import type { PixelRect } from "./crop";
import type { OcrBox, OcrLayout, OcrReference } from "./ocrReference";
import { centredIn, layoutBox, pixelBox, unionRect, type InkShape, type PageSize } from "./pageInk";

const STRIPS = 16;

function isDark(pixels: Uint8Array, size: PageSize, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= size.width || y >= size.height) return false;
  const at = (y * size.width + x) * 4;
  return pixels[at + 3] > 200 && Math.max(pixels[at], pixels[at + 1], pixels[at + 2]) < 170;
}

/** Whether a rule crosses a cell from one side to the other. The strokes of a picture in it end short of its sides. */
function isParted(pixels: Uint8Array, size: PageSize, inner: PixelRect): boolean {
  const left = Math.ceil(inner.x), top = Math.ceil(inner.y), right = Math.floor(inner.x + inner.width), bottom = Math.floor(inner.y + inner.height);
  const crosses = (from: number, to: number, start: number, end: number, dark: (line: number, step: number) => boolean) => {
    for (let line = from; line < to; line++) {
      let inked = 0;
      // A rule slopes by a pixel or so over a cell.
      for (let step = start; step < end; step++) if (dark(line, step) || dark(line - 1, step) || dark(line + 1, step)) inked++;
      if (end > start && inked >= (end - start) * .95) return true;
    }
    return false;
  };
  return crosses(left, right, top, bottom, (x, y) => isDark(pixels, size, x, y)) || crosses(top, bottom, left, right, (y, x) => isDark(pixels, size, x, y));
}

/** Where the rules of a frame cross a place from side to side, or from top to bottom (`down`), each as it slopes over the strips. */
function frameRules(pixels: Uint8Array, size: PageSize, rect: PixelRect, type: number, down: boolean): number[][] {
  const dark = (x: number, y: number) => isDark(pixels, size, x, y);
  const along = down ? rect.height : rect.width, across = down ? rect.width : rect.height, start = down ? rect.y : rect.x, from = down ? rect.x : rect.y;
  const strip = Math.floor(along / STRIPS);
  if (strip < 8) return [];
  const rules: { at: number[]; end: number }[] = [];
  for (let index = 0; index < STRIPS; index++) {
    const places: { first: number; last: number }[] = [];
    for (let line = 0; line < across; line++) {
      let count = 0;
      for (let step = 0; step < strip; step++) {
        const a = Math.round(start + index * strip + step), b = Math.round(from + line);
        if (down ? dark(b, a) : dark(a, b)) count++;
      }
      if (count < strip * .6) continue;
      const place = places.at(-1);
      if (place && line - place.last <= 2) place.last = line; else places.push({ first: line, last: line });
    }
    for (const { first, last } of places) {
      if (last - first > Math.max(6, type * .5)) continue;
      const middle = from + (first + last) / 2, rule = rules.find(item => index - item.end <= 2 && index > item.end && Math.abs(item.at.at(-1)! - middle) <= type * .3);
      if (!rule) { rules.push({ at: [middle], end: index }); continue; }
      for (; rule.end < index; rule.end++) rule.at.push(middle);
    }
  }
  return rules.filter(({ at }) => at.length >= STRIPS - 2).map(({ at }) => at).sort((a, b) => a[0] - b[0]);
}

/** A block's place with some room around it: OCR's box can end inside the frame's outer rules. */
function aroundBox(box: OcrBox, size: PageSize, type: number): PixelRect {
  const { x, y, width, height } = pixelBox(box, size), left = Math.max(0, x - type), top = Math.max(0, y - type);
  return { x: left, y: top, width: Math.min(size.width, x + width + type) - left, height: Math.min(size.height, y + height + type) - top };
}

/** Inside the rules around a cell as they slope: below the lower side of the one over it, and above the upper side of the next. */
function cellInside(across: number[][], down: number[][], row: number, column: number, type: number): PixelRect {
  const inset = Math.max(2, type * .15), x = Math.max(...down[column]) + inset, y = Math.max(...across[row]) + inset;
  return { x, y, width: Math.min(...down[column + 1]) - inset - x, height: Math.min(...across[row + 1]) - inset - y };
}

/** What is printed in a cell; `drawn` where something larger than words is. */
function cellPrint(inner: PixelRect, shapes: readonly InkShape[], type: number): { rect: PixelRect; drawn: boolean } | undefined {
  const inside = shapes.filter(shape => shape.ink >= 12 && centredIn(shape, inner) && shape.width <= inner.width && shape.height <= inner.height);
  if (!inside.length) return undefined;
  const rect = unionRect(inside);
  // A few words that were left out are no picture.
  return { rect, drawn: rect.height >= type * 2.5 && rect.width >= type * 1.5 && inside.some(shape => Math.max(shape.width, shape.height) >= type * 1.6) };
}

/** A picture in a cell, with its labels and a little room, inside the cell's rules. */
function cellPicture(inner: PixelRect, print: PixelRect, size: PageSize, type: number): OcrBox {
  const margin = type * .3, x = Math.max(inner.x, print.x - margin), y = Math.max(inner.y, print.y - margin);
  return layoutBox({ x, y, width: Math.min(inner.x + inner.width, print.x + print.width + margin) - x, height: Math.min(inner.y + inner.height, print.y + print.height + margin) - y }, size);
}

const tableMarkdown = (rows: string[][]) => {
  const line = (row: string[]) => `| ${row.join(" | ")} |`;
  return [line(rows[0]), line(rows[0].map(() => "---")), ...rows.slice(1).map(line)].join("\n");
};

/** The rows of a table in Markdown, without the line under the first. */
const tableRows = (markdown: string) => markdown.trim().split("\n").filter(line => line.includes("|") && !/^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line))
  .map(line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(cell => cell.trim()));

const overlap = (a: OcrBox, b: OcrBox) => {
  const width = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]), height = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
  return width > 0 && height > 0 ? width * height / (a[2] * a[3] + b[2] * b[3] - width * height) : 0;
};
const tableText = (reading: OcrReference, layout: OcrLayout) => {
  const table = reading.tables.find(item => (item as { id?: string }).id === layout.id) as { markdown?: string } | undefined;
  return table?.markdown ?? layout.text ?? "";
};
/** A table whose words can be used: rows alike, with words in them, and no picture written out as a tag. */
function usableTable(reading: OcrReference, layout: OcrLayout): boolean {
  if (layout.type !== "table") return false;
  const text = tableText(reading, layout), rows = tableRows(text);
  return !/<img\b/i.test(text) && rows.length > 1 && rows[0].length > 1 && rows.every(row => row.length === rows[0].length)
    && rows.flat().filter(cell => /[\p{L}\p{N}]/u.test(cell)).length >= 2;
}

/**
 * The first reading with the second's tables where it has a picture in their place, or a table of no use: what OCR
 * takes a table with pictures in it for changes from one reading to the next, and the words of one taken for a
 * picture could no longer be edited.
 */
export function tablesOfEither(first: OcrReference, second: OcrReference | undefined): OcrReference {
  if (!second) return first;
  let changed = false;
  const layouts = first.layouts.map(layout => {
    if (!["image", "chart", "table"].includes(layout.type) || usableTable(first, layout)) return layout;
    const other = second.layouts.find(item => overlap(layout.box, item.box) >= .7 && usableTable(second, item));
    if (!other) return layout;
    changed = true;
    // Its words are in the block itself, so nothing of the other reading's ids is needed.
    return { id: `${layout.id}_table`, type: "table", box: other.box, text: tableText(second, other) };
  });
  return changed ? { ...first, layouts } : first;
}

/**
 * The pictures in the cells of ruled tables that were read as empty, as a row of apparatus over the names of what it is
 * for. OCR gives a table its words alone, so the page went to the model for the pictures. A table is cut at its rules,
 * so nothing of the next cell comes with one; it is done only where the rules make as many cells as there are in each
 * row of the table. `pictures` are their boxes, as the table's are from now on.
 */
export function placeTableDrawings(recognition: OcrReference, pixels: Uint8Array, shapes: readonly InkShape[], size: PageSize, type: number): { recognition: OcrReference; pictures: OcrBox[] } {
  const pictures: OcrBox[] = [];
  if (pixels.length < size.width * size.height * 4) return { recognition, pictures };
  const tables = [...recognition.tables];
  const layouts = recognition.layouts.map(layout => {
    if (layout.type !== "table" || layout.pictures?.length) return layout;
    const at = tables.findIndex(table => (table as { id?: string }).id === layout.id && typeof (table as { markdown?: string }).markdown === "string");
    const markdown = at >= 0 ? String((tables[at] as { markdown?: string }).markdown) : layout.text ?? "";
    const rows = tableRows(markdown), columns = rows[0]?.length ?? 0;
    if (markdown.includes("\uFFFC") || rows.length < 2 || columns < 2 || rows.some(row => row.length !== columns) || !rows.some(row => row.some(cell => !cell))) return layout;
    const rect = aroundBox(layout.box, size, type);
    const across = frameRules(pixels, size, rect, type, false), down = frameRules(pixels, size, rect, type, true);
    if (across.length !== rows.length + 1 || down.length !== columns + 1) return layout;
    const placed: OcrBox[] = [];
    const cells = rows.map((row, rowAt) => row.map((cell, columnAt) => {
      if (cell) return cell;
      const inner = cellInside(across, down, rowAt, columnAt, type), print = cellPrint(inner, shapes, type);
      if (!print?.drawn) return cell;
      placed.push(cellPicture(inner, print.rect, size, type));
      return "\uFFFC";
    }));
    if (!placed.length) return layout;
    const written = tableMarkdown(cells);
    if (at >= 0) tables[at] = { ...(tables[at] as object), markdown: written };
    pictures.push(...placed);
    return { ...layout, ...(at >= 0 ? {} : { text: written }), pictures: placed };
  });
  return pictures.length ? { recognition: { ...recognition, layouts, tables }, pictures } : { recognition, pictures };
}

/** A framed picture is a table of cells only up to this many; a page of squares to write in, or a grid, has more. */
const MOST_CELLS = 24;

/**
 * Ruled tables that OCR takes for one picture, as it now and then does where some of their cells hold drawings, with the
 * words of each cell read on their own (`readCell`, given the cell's place on the page). At least one cell has a drawing
 * and two have words: a grid, a magic square or a chart is a picture. A table with cells put together is left as it is,
 * as is one with a cell that cannot be read. `pictures` are the boxes of those in its cells.
 */
export async function readFramedTables(recognition: OcrReference, pixels: Uint8Array, shapes: readonly InkShape[], size: PageSize, type: number,
  readCell: (box: OcrBox) => Promise<string | undefined>): Promise<{ recognition: OcrReference; pictures: OcrBox[] }> {
  const pictures: OcrBox[] = [];
  if (pixels.length < size.width * size.height * 4) return { recognition, pictures };
  const layouts = await Promise.all(recognition.layouts.map(async (layout): Promise<OcrLayout> => {
    if (!["image", "chart"].includes(layout.type)) return layout;
    const rect = aroundBox(layout.box, size, type), rules = (down: boolean) => frameRules(pixels, size, rect, type, down);
    const across = rules(false), down = rules(true), rows = across.length - 1, columns = down.length - 1;
    if (rows < 2 || columns < 2 || rows * columns > MOST_CELLS) return layout;
    const cells = Array.from({ length: rows }, (_, row) => Array.from({ length: columns }, (_item, column) => {
      const inner = cellInside(across, down, row, column, type);
      return { inner, print: cellPrint(inner, shapes, type) };
    }));
    const printed = cells.flat().flatMap(({ inner, print }) => print ? [{ inner, print }] : []);
    if (!printed.some(({ print }) => print.drawn) || printed.filter(({ print }) => !print.drawn).length < 2 || cells.flat().some(({ inner }) => inner.width < type || inner.height < type)) return layout;
    // A rule that crosses only some rows or columns parts what would be taken for one cell.
    if (cells.flat().some(({ inner }) => isParted(pixels, size, inner))) return layout;
    const placed: OcrBox[] = [];
    const written = await Promise.all(cells.map(row => Promise.all(row.map(async ({ inner, print }) => {
      if (!print) return "";
      if (print.drawn) return "\uFFFC";
      return (await readCell(layoutBox(inner, size)))?.replace(/\s*\n\s*/g, "").replace(/(?<!\\)\|/g, "\\|").trim();
    }))));
    if (written.some(row => row.some(cell => cell === undefined)) || written.flat().filter(cell => /\p{Script=Han}{2}|[A-Za-z]{3}/u.test(cell!)).length < 2) return layout;
    for (const { inner, print } of cells.flat()) if (print?.drawn) placed.push(cellPicture(inner, print.rect, size, type));
    pictures.push(...placed);
    return { id: `${layout.id}_table`, type: "table", box: layout.box, text: tableMarkdown(written as string[][]), pictures: placed };
  }));
  return pictures.length ? { recognition: { ...recognition, layouts }, pictures } : { recognition, pictures };
}
