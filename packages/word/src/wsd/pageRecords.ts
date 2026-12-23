import type { TextStyle, WordAsset, WordBlock, WordInline, WordPageSettings, WordPrintColumns, WordSection } from "../model";
import { guideGridEnd, isCanvas, type Binary } from "./binary";
import { draw, readLayer, type DrawingStyles, type Layer, type PageArtwork } from "./drawing";
import { paperScale } from "./metrics";
import { paperGeometry } from "./paperGeometry";
import { StyleReader } from "./styleReader";
import type { PageFill } from "./styleSheet";
import { paperRectangle, printColor, type paperSettings } from "./styles";
import { readTable, type TableStyles } from "./table";

type Fills = ReadonlyMap<number, PageFill | undefined>;
interface Background { layer?: Layer; fill?: PageFill }
interface Format {
  page: WordPageSettings;
  runningGap?: WordSection["printRunningGap"];
  pair?: WordSection["printPair"];
  mirrorVertical?: boolean;
  primary: Background;
  cover?: Background;
  facing?: Background;
  mirror: boolean;
  design: Background;
  styles: DrawingStyles;
  number: number;
}
export interface PageRecord extends Format {
  legacyNumber?: { flags: number; format: string; font: TextStyle };
  identity?: { id: number; skip: number; name?: string };
  graphic: boolean;
  body: number;
  canvasPage?: { drawing: NonNullable<ReturnType<typeof draw>>; end: number };
  layers?: number;
  columns?: WordPrintColumns;
  columnRanges?: WordSection["printColumnRanges"];
  inset?: WordSection["printInset"];
  key: number;
  fillKey: number;
  local: Background;
  start: number;
  firstNumber: number;
  flags: number;
  header?: RunningPart;
  footer?: RunningPart;
}
interface RunningPart { regular?: WordBlock[]; first?: WordBlock[]; even?: WordBlock[] }

function pageNumber(reader: StyleReader) {
  const at = reader.take(8);
  reader.skipString();
  return at;
}

type Papers = ReturnType<typeof paperSettings>;

/** The default font ink is the first palette color. Light text on a
 * dark design may have no explicit color in any of its character runs. */
function paletteStyles(styles: DrawingStyles, palette: string[]): DrawingStyles {
  const result = { ...styles, palette };
  if (!styles.inks) return result;
  const fonts = new Map(styles.fonts);
  for (const [key, font] of fonts) {
    const ink = styles.inks.get(key);
    if (ink === undefined && (font.color || !palette.length || palette[0] === "#000000")) continue;
    const color = printColor(ink ?? 0xff01, result);
    if (color !== font.color) fonts.set(key, { ...font, color });
  }
  result.fonts = fonts;
  return result;
}

/** Multiple paper entries can share one set of font colors. */
function paperStyles(palettes: Map<number, string[]>, fallback: DrawingStyles) {
  const cache = new Map<string[], DrawingStyles>();
  return (key: number) => {
    const palette = palettes.get(key) ?? fallback.palette;
    let styles = cache.get(palette);
    if (!styles) cache.set(palette, styles = paletteStyles(fallback, palette));
    return styles;
  };
}

/** Early pages carry one separate guide grid for the whole canvas list. */
export function readGuideGrid(reader: StyleReader) {
  reader.take(guideGridEnd(reader.data, reader.pos) - reader.pos);
}

/** Read every canvas so the following field is at the correct offset.
 * A normal paper background paints the fixed first layer. The body of
 * a graphic page paints the whole list, including all ordinary layers. */
export function canvasList(reader: StyleReader, styles: DrawingStyles, images: Map<number, WordAsset>, background = false): Layer | undefined {
  const count = reader.word(), start = reader.pos;
  if (count > 64) throw new RangeError();
  if (!count) return;
  let first: Layer | undefined;
  for (let i = 0; i < count; i++) {
    const { end, layer } = readLayer(reader.data, reader.pos, reader.limit, images, styles);
    if (!i && layer) first = { ...layer, count: 1 };
    reader.take(end - reader.pos);
  }
  return background ? first : { start, end: reader.pos, count };
}

/** Each paper has its own palette and may have several formats. A page
 * selects the format key, which need not match the key of the paper. */
function readPaper(reader: StyleReader, key: number, result: Map<number, Format>, images: Map<number, WordAsset>,
  fills: Fills, resolve: ReturnType<typeof paperStyles>, fallback: DrawingStyles) {
  const { data } = reader;
  const code = reader.word();
  if (code !== 0x2080 && code !== 0x2081) throw new RangeError();
  const rectangle = reader.take(28);
  const sheet = paperRectangle(data, rectangle);
  const runningGap = {
    header: data.signedWord(rectangle + 24) * paperScale,
    footer: data.signedWord(rectangle + 26) * paperScale
  };
  if (!sheet) throw new RangeError();
  const background = (): Background => {
    if (data.firstSlides) readGuideGrid(reader);
    const layer = canvasList(reader, fallback, images, true);
    return { layer, fill: fills.get(reader.word()) };
  };
  const start = reader.pos + 2;
  const primary = background();
  reader.take(2 * reader.word());
  const styles = resolve(reader.word());
  const oldNumber = data.int(8) < 0x0109092d ? pageNumber(reader) : undefined;
  const settings = code === 0x2080 ? reader.take(18) : undefined;
  const mask = settings === undefined ? 0 : reader.byte();
  if (mask & ~3) throw new RangeError();
  const cover = mask & 1 ? background() : undefined;
  const facing = mask & 2 ? background() : undefined;
  const geometry = settings === undefined ? { page: sheet, mirror: false } : paperGeometry(key, sheet, {
    options: data.int(settings), gutter: data.int(settings + 4), gap: data.int(settings + 8),
    dash: data.byte(settings + 12), weight: data.byte(settings + 13), ink: data.int(settings + 14)
  }, styles);
  const n = reader.word();
  if (n + result.size > 4096) throw new RangeError();
  for (let j = 0; j < n; j++) {
    const id = reader.word(), design = background();
    reader.take(4);
    const number = oldNumber ?? pageNumber(reader);
    if (result.has(id)) throw new RangeError();
    result.set(id, { ...geometry, runningGap, primary, cover, facing, design, styles, number });
  }
  return { key, page: geometry.page, start };
}

/** Walk the sparse paper dictionary from the end of the resource pools.
 * A canvas can contain text and binary data that resemble a paper header. */
export function readPaperDirectory(data: Binary, directory: { start: number; flags: number },
  images: Map<number, WordAsset>, fills: Fills, palettes: Map<number, string[]>, fallback: DrawingStyles) {
  try {
    const reader = new StyleReader(data, directory.start, data.byteLength - 8);
    const entries = new Map<number, Format>();
    const high = directory.flags & 0x01000000 ? reader.word() : 65535;
    const resolve = paperStyles(palettes, fallback);
    const papers = reader.list(key => readPaper(reader, key, entries, images, fills, resolve, fallback), 256);
    if (!papers.size || [...entries.keys()].some(key => key > high)) return;
    return { entries, papers: [...papers.values()], end: reader.pos };
  } catch { return; }
}

function recoverFormats(data: Binary, papers: Papers, limit: number,
  images: Map<number, WordAsset>, fills: Fills, palettes: Map<number, string[]>, fallback: DrawingStyles) {
  const result = new Map<number, Format>();
  const resolve = paperStyles(palettes, fallback);
  for (const [i, paper] of papers.entries()) {
    const end = i + 1 < papers.length ? papers[i + 1].start - 34 : limit;
    const reader = new StyleReader(data, paper.start - 32, end);
    readPaper(reader, paper.key, result, images, fills, resolve, fallback);
    if (i + 1 < papers.length && reader.pos !== end) throw new RangeError();
  }
  return result;
}

type Figure = (start: number, end: number) => WordInline[];

export function readRunningBlocks(reader: StyleReader, styles: TableStyles, id: string, figure: Figure) {
  if (reader.data.word(reader.pos) !== 0x180) throw new RangeError();
  const { table, geometryEnd } = readTable(reader.data, reader.pos, id, figure, reader.limit, styles);
  reader.take(geometryEnd - reader.pos);
  if (reader.data.int(8) < 0x01070210) reader.take(4);
  const cells = table.rows.flat();
  // A blank table with no visible cell content is an insertion point.
  const ink = cells.some(cell => cell.background || cell.borders || cell.printColumns?.background || cell.printColumns?.rule || cell.blocks.some(block => block.kind === "table" || block.inlines.length));
  if (!ink) return [];
  if (cells.length === 1 && !cells[0].background && !cells[0].borders && !cells[0].printColumns) return cells[0].blocks;
  table.borders = undefined;
  return [table];
}

function runningPart(reader: StyleReader, styles: TableStyles, id: string, figure: Figure) {
  const mask = reader.byte(), result: RunningPart = {};
  if (mask & ~7) throw new RangeError();
  // Stored in mask order. A separate first page takes priority
  // over the even variant, including on a first page numbered 2.
  for (const [i, name] of (["regular", "even", "first"] as const).entries()) {
    if (!(mask & (1 << i))) continue;
    result[name] = readRunningBlocks(reader, styles, id + "-" + name, figure);
  }
  return result;
}

/** A standalone embedded page serializes the active canvas directly.
 * There is no paper index, background layer, or page header. Earlier
 * versions put the reference grid after the list. */
export function readCanvasPage(reader: StyleReader, start: number, styles: DrawingStyles, images: Map<number, WordAsset>): PageRecord {
  const count = reader.word(), body = reader.pos;
  if (!count || count > 64) throw new RangeError();
  let drawing: ReturnType<typeof draw> = null;
  for (let i = 0; i < count; i++) {
    const cursor = { end: 0 };
    // The list restores each record to the same canvas. Only the final
    // state is displayed, even when earlier states contain visible shapes.
    drawing = draw(reader.data, reader.pos, reader.limit, images, styles, { stream: "floating", cursor, keepFrame: true });
    if (cursor.end <= reader.pos) throw new RangeError();
    reader.take(cursor.end - reader.pos);
  }
  if (reader.data.firstSlides) readGuideGrid(reader);
  if (!drawing) throw new RangeError();
  const page = { width: drawing.paperWidth, height: drawing.paperHeight, left: 0, right: 0, top: 0, bottom: 0 };
  return { start, body, graphic: true, canvasPage: { drawing, end: reader.pos }, page, styles, key: -1,
    fillKey: -1, flags: 0, number: -1, firstNumber: 0, primary: {}, local: {}, design: {}, mirror: false };
}

/** The main table has two independent sets of insets. The local
 * rectangle precedes the grid, the cell margins and gap follow all
 * cells. Neither changes the size of the master or running heads. */
export function mainTableInset(data: Binary, record: Pick<PageRecord, "body" | "page">, tail: number) {
  const { page, body } = record;
  const half = data.word(tail + 12) >> 1;
  const [left, top, right, bottom] = [0, 1, 2, 3].map(i => {
    const local = data.int(8) >= 0x01070210 ? data.int(body - 16 + i * 4) : 0;
    return (local + data.word(tail + 4 + 2 * i) + half) * paperScale;
  });
  if (Math.min(left, top, right, bottom) < 0 ||
      left + right > page.width - page.left - page.right - 16 ||
      top + bottom > page.height - page.top - page.bottom - 16) return;
  return { left, top, right, bottom };
}

export function validateMainTable(reader: StyleReader) {
  const { data, pos } = reader;
  if (pos + 10 > reader.limit || data.word(pos) !== 0x380) throw new RangeError();
  const count = data.int(pos + 2), columns = data.word(pos + 6), rows = data.word(pos + 8);
  if (count <= 0 || count > 10000 || count > columns * rows || !columns || columns > 100 ||
      columns === 1 && rows !== count) throw new RangeError();
}

/** Navigation records use a byte count of UTF-16 code units. The
 * old four-byte reference is narrowed before looking up a page. */
export function readPageIdentity(reader: StyleReader): NonNullable<PageRecord["identity"]> {
  const skip = reader.word();
  const id = reader.data.int(8) <= 0x0107010e ? reader.int() & 65535 : reader.word();
  const count = reader.byte();
  const name = count ? reader.data.text(reader.take(count * 2), count).split("\0", 1)[0].trim() : "";
  return { id, skip, name: name || undefined };
}

/** Read the type of each page independently. A text document may
 * include full-page graphics, including between two text sections. */
export function readPageRecord(reader: StyleReader, index: number, entries: Map<number, Format>, tableStyles: TableStyles,
  images: Map<number, WordAsset>, fills: Fills, figure: Figure = () => { throw new RangeError(); }): PageRecord {
  const { data, pos: start } = reader;
  const type = reader.word(), early = data.int(8) < 0x0107000d;
  if (type === (early ? 0x2040 : 0x200f)) return readCanvasPage(reader, start, tableStyles.colors, images);
  const graphic = early ? type === 0x2010 || type === 0x2020 : type === 0x2002;
  if (!graphic && type !== 0x2001 && !(early && (type === 0x2002 || type === 0x2004))) throw new RangeError();
  const flags = reader.int();
  if (flags & 4) reader.take(8);
  const key = reader.word(), fillKey = reader.word(), format = entries.get(key);
  if (!format) throw new RangeError();
  const identity = readPageIdentity(reader);
  const mask = reader.byte();
  if (mask & ~3) throw new RangeError();
  const colors = { ...tableStyles.colors, palette: format.styles.palette, fonts: format.styles.fonts };
  const styles = { ...tableStyles, colors };
  const header = mask & 1 ? runningPart(reader, styles, "ee-header-" + index, figure) : undefined;
  const footer = mask & 2 ? runningPart(reader, styles, "ee-footer-" + index, figure) : undefined;
  const firstNumber = reader.word();
  const local: Background = { fill: fills.get(fillKey) };
  let layers: number | undefined;
  if (graphic) {
    if (data.firstSlides) readGuideGrid(reader);
    else reader.word(); // Saved list type. The page class determines the loading mode.
    layers = reader.word();
    if (layers > 64 || layers && !isCanvas(data, reader.pos)) throw new RangeError();
  } else {
    // The first top-table records added only a four-byte property.
    // The local background canvas and the rectangle came later.
    if (data.int(8) >= 0x01070210) {
      const { layer, end } = readLayer(data, reader.pos, reader.limit, images, colors);
      reader.take(end - reader.pos + 20);
      local.layer = layer;
    } else if (!early) reader.take(4);
    validateMainTable(reader);
  }
  return { ...format, styles: colors, graphic, identity, body: reader.pos, layers,
    cover: flags & 8 ? format.cover : undefined, facing: flags & 16 ? format.facing : undefined,
    local, key, fillKey, start, flags, firstNumber, header, footer };
}

/** Recovery for incomplete directories. Validate the stream between
 * the page tag and the body before using any candidate metadata. */
export function pageRecords(data: Binary, papers: ReturnType<typeof paperSettings>, starts: number[], graphic: boolean,
  palettes: Map<number, string[]>, tableStyles: TableStyles, images: Map<number, WordAsset>, fills: Fills) {
  try {
    const entries = recoverFormats(data, papers, starts[0], images, fills, palettes, tableStyles.colors);
    if (!entries.size) return;
    const pages: PageRecord[] = [];
    for (const [index, body] of starts.entries()) {
      const lower = Math.max(starts[index - 1] ?? papers.at(-1)!.start, body - 8 * 1024 * 1024);
      let attempts = 0;
      for (let start = body - 18; start >= lower && attempts < 512; start--) {
        if (data.word(start) !== (graphic ? 0x2002 : 0x2001)) continue;
        attempts++;
        try {
          const reader = new StyleReader(data, start, body);
          const record = readPageRecord(reader, index, entries, tableStyles, images, fills);
          if (record.body !== body) continue;
          pages.push(record);
          break;
        } catch { /* Continue to the enclosing page record. */ }
      }
      if (pages.length !== index + 1) return;
    }
    return pages;
  } catch { return; }
}

/** Page, format and paper fills are composited from bottom to top,
 * followed by the actual shapes on those canvases. */
export function pageArtwork(page: PageRecord, paper: Background, body?: Layer): PageArtwork {
  return collectArtwork([paper, page.design, page.local], body);
}

export function collectArtwork(parts: Background[], body?: Layer): PageArtwork {
  const layers = parts.flatMap(part => part.layer ?? []);
  if (body) layers.push(body);
  const fills = parts.flatMap(part => part.fill ?? []);
  return { layers, fills };
}
