import type { Binary } from "./binary";
import type { WordAsset, WordInline } from "../model";
import type { DrawingStyles } from "./drawing";
import { canvasList, readCanvasPage, readGuideGrid, readPageIdentity, readRunningBlocks, validateMainTable, type PageRecord } from "./pageRecords";
import type { TableStyles } from "./table";
import { StyleReader } from "./styleReader";
import { paperRectangle } from "./styles";
import { paperScale } from "./metrics";
import { paperGeometry } from "./paperGeometry";

type Binding = { mode: number; parity?: number; gap: number; ink: number; dash: number; weight: number };
type Paper = Pick<PageRecord, "page" | "firstNumber" | "legacyNumber"> & { binding: Binding };

function readNumbering(reader: StyleReader) {
  const firstNumber = reader.word(), options = reader.byte(), family = reader.string();
  const size = reader.int(), emphasis = reader.byte();
  reader.take(4);
  const suffix = reader.string(), prefix = reader.string();
  // Horizontal placement was in the low three bits. Later versions
  // move it to bits 5..7, with the two visibility bits at the bottom.
  const flags = (options >> 7) | ((options & 8) >> 2) | ((options & 0x70) >> 2) | ((options & 7) << 5);
  const font = { font: family || undefined, size: size >= 500 && size <= 7200 ? size / 75 : undefined,
    bold: !!(emphasis & 1), italic: !!(emphasis & 2) };
  return { firstNumber, legacyNumber: { flags, format: prefix + "#n" + suffix, font } };
}

// The old twin and mirror bits are independent. The mirror bit
// changes the binding side on the back of a twin sheet.
function bindingMode(flags: number) {
  return flags & 1 ? (flags & 2 ? 4 : 3) : flags & 2 ? 1 : 0;
}

/** The first generation stores the paper inline, before the font
 * settings. Later page groups carry their own margins and numbering. */
export function readLegacyHeader(reader: StyleReader): Paper | undefined {
  const { data } = reader;
  if (!data.singlePaper) {
    reader.take(28);
    if (data.int(8) >= 0x0106060a) reader.take(5);
    return;
  }
  const width = reader.int() * paperScale, height = reader.int() * paperScale;
  const guides = reader.word(), gap = reader.int();
  const [left, top, right, bottom] = Array.from({ length: 4 }, () => reader.int() * paperScale);
  if (width < 96 || height < 96 || width > 2200 || height > 2200 || Math.min(left, top, right, bottom) < 0 ||
      left + right >= width || top + bottom >= height) throw new RangeError();
  const ink = reader.ink(), dash = reader.byte(), weight = reader.byte();
  reader.take(1 + guides * 9);
  const number = readNumbering(reader);
  reader.take(data.int(8) < 0x01050005 ? 36 : 4);
  return { page: { width, height, left, top, right, bottom }, ...number,
    binding: { mode: bindingMode(data.int(12) >> 8), gap, ink, dash, weight } };
}

type Figure = (start: number, end: number) => WordInline[];
type Backdrops = Pick<PageRecord, "primary" | "cover" | "facing" | "header" | "footer" | "design">;

/** In paper groups the background of each variant also owns the
 * corresponding running text. The first page precedes the regular one. */
function readBackdrops(reader: StyleReader, styles: TableStyles, images: Map<number, WordAsset>, figure: Figure, key: number) {
  const brush = reader.ink();
  reader.take(8);
  const result: Backdrops = { primary: {}, design: {} };
  if (brush) result.design.fill = { brush, alpha: 1 };
  const mask = reader.byte();
  if (mask & ~7) throw new RangeError();
  const variants = [["cover", "first"], ["primary", "regular"], ["facing", "even"]] as const;
  for (const [i, [art, running]] of variants.entries()) {
    if (!(mask & 1 << i)) continue;
    readGuideGrid(reader);
    result[art] = { layer: canvasList(reader, styles.colors, images, true) };
    const parts = reader.byte();
    if (parts & ~3) throw new RangeError();
    for (const [j, name] of (["header", "footer"] as const).entries()) {
      if (!(parts & 1 << j)) continue;
      const id = `ee-${name}-${key}-${running}`;
      (result[name] ??= {})[running] = readRunningBlocks(reader, styles, id, figure);
    }
  }
  return result;
}

/** The next paper begins exactly after the last page's table or
 * drawing. The earliest format has a second canvas list after the body. */
export function readPaperGroups(data: Binary, after: number, images: Map<number, WordAsset>, single?: Paper) {
  const limit = data.byteLength - 28;
  const reader = new StyleReader(data, after, limit);
  let groups = 0, key = 0, remaining = 0, total = 0;
  const number = single ?? readNumbering(reader);
  if (single) key = remaining = 1;
  else {
    reader.take(12);
    groups = reader.word();
    if (!groups || groups > 256) throw new RangeError();
  }
  const start = reader.pos;
  let page = single?.page, binding = single?.binding, graphicEnd: number | undefined;
  let backdrops: Backdrops = { primary: {}, design: {} };

  function finishSingle(record: PageRecord) {
    record.primary.layer = canvasList(reader, record.styles, images);
    const end = new StyleReader(data, reader.pos, data.byteLength);
    end.take(28);
    if (record.graphic && data.int(8) >= 0x01020104) {
      end.take(10);
      readGuideGrid(end);
    }
    if (end.pos !== end.limit) throw new RangeError();
  }

  const group = {
    limit,
    hasNext: () => remaining > 0 || key < groups,
    next(offset: number, styles: TableStyles, figure: Figure): PageRecord {
      if (offset < reader.pos || offset >= limit) throw new RangeError();
      reader.pos = offset;
      if (!remaining) {
        if (++key > groups || reader.word() !== 2) throw new RangeError();
        reader.byte();
        const bits = reader.int();
        const mode = bindingMode(bits >> 4);
        page = paperRectangle(data, reader.take(24));
        if (!page) throw new RangeError();
        binding = { mode, parity: bits & 3, gap: reader.int(), dash: reader.byte(), weight: reader.byte(), ink: reader.ink() };
        backdrops = readBackdrops(reader, styles, images, figure, key);
        remaining = reader.word();
        if (!remaining || (total += remaining) > 10000) throw new RangeError();
      }
      if (!page || !binding) throw new RangeError();
      const pageStart = reader.pos;
      const type = single ? ((data.int(12) & 15) === 1 ? 0x2010 : 0x2002) : reader.word();
      const graphic = type === 0x2010 || type === 0x2020 || type === 0x2040;
      if (!graphic && type !== 0x2001 && type !== 0x2002 && type !== 0x2004) throw new RangeError();
      if (type === 0x2040 && reader.word() !== 0x2010) throw new RangeError();
      // The per-page bit only announces an extension. The group
      // supplies the starting parity, independently of that bit.
      const properties = single ? 0 : reader.int();
      let identity: PageRecord["identity"];
      if (data.int(8) === 0x0106060a) {
        if (properties & 1) reader.take(8);
        identity = readPageIdentity(reader);
      }
      remaining--;
      const options = binding.mode << 3 | (binding.ink ? 4 : 0);
      const geometry = paperGeometry(key, page, { ...binding, options, gutter: 0 }, styles.colors);
      const record: PageRecord = { ...backdrops, primary: { ...backdrops.primary }, ...geometry, key, styles: styles.colors,
        start: pageStart, identity, flags: binding.parity ?? 0, body: reader.pos, graphic, number: -1,
        firstNumber: single || total - remaining === 1 ? number.firstNumber || 1 : 0,
        legacyNumber: number.legacyNumber, local: {}, fillKey: 0 };
      if (single) {
        const list = canvasList(reader, styles.colors, images);
        if (graphic) {
          record.layers = list?.count ?? 0;
          record.body = list?.start ?? reader.pos;
          graphicEnd = reader.pos;
          finishSingle(record);
          return record;
        }
        record.local.layer = list;
      } else if (graphic) {
        readGuideGrid(reader);
        if (type === 0x2040) return { ...readCanvasPage(reader, pageStart, styles.colors, images), identity };
        record.layers = reader.word();
        if (record.layers > 64 || record.layers && data.word(reader.pos) !== 0x2020) throw new RangeError();
      }
      record.body = reader.pos;
      if (!graphic) validateMainTable(reader);
      return record;
    },
    finish(offset: number, record: PageRecord) {
      if (single && !record.graphic) {
        if (offset < reader.pos || offset > limit) throw new RangeError();
        reader.pos = offset;
        finishSingle(record);
      } else if (offset !== (graphicEnd ?? limit)) throw new RangeError();
    }
  };
  return { start, group, count: 0, library: undefined, exam: undefined, headers: new Map<number, number>(), hidden: undefined };
}
