import type { ParagraphStyle, WordAsset } from "../model";
import type { Binary } from "./binary";
import { readBrush, type Brush } from "./brush";
import { cellStyles, readCellStyles } from "./cellStyles";
import { readDimensionStyles } from "./dimensionStyles";
import { readLineBreaks } from "./lineBreaks";
import { readPictures } from "./pictures";
import { readLegacyHeader } from "./legacyPages";
import { readRoles } from "./roles";
import { readBoxStyles } from "./equationBox";
import { readEdgeSheet } from "./edge";
import { indentStyles, paragraphBreak, paragraphDetails, readAnswerSpaces, readIndents, readParagraphDetails, type AnswerSpace } from "./metrics";
import { StyleReader } from "./styleReader";
import { bullets, characterStyles, readBullets, readPalettes, readDocumentFields, readFontSettings, type Bullet } from "./styles";

export interface Style {
  type: number; series: number; example: boolean; pageBreak: boolean; columnBreak?: boolean; align?: ParagraphStyle["align"];
  tabs?: number; edge?: number; indent?: number; indents?: number[]; frame?: number; dropCap?: number; columns?: number;
  bullet?: number; illustrated?: boolean; ordinal?: boolean; topic?: boolean; spacing?: number;
  pagination?: number; distributed?: boolean; vertical?: typeof verticalAlign[number];
  header?: number;
  numbering?: Bullet;
}

// A non-final row is expanded in justified paragraphs. Distributed
// paragraphs expand the last row as well, including a one-line title.
const verticalAlign = [undefined, "top", "middle", "bottom"] as const;
const paragraphAlign = ["left", "justify", "center", "right", "justify"] as const;

/** Earlier paragraphs store the role last. Bit 7 of the role enables
 * numbering and adds a reserved word. The indent level distinguishes
 * ordinary questions from their nested series. */
function earlyParagraph(reader: StyleReader): Style {
  const flags = reader.byte();
  let spacing = flags & 1 ? reader.word() : 0x1e4;
  if (reader.data.int(8) <= 0x01060007) spacing |= 4;
  const layout = flags & 2 ? reader.byte() : 1, align = layout & 7;
  const indent = flags & 4 ? reader.word() : undefined;
  const tabs = flags & 8 ? reader.word() : undefined;
  const bullet = flags & 16 ? reader.word() : undefined;
  const frame = flags & 32 ? reader.word() : undefined;
  const level = flags & 64 ? reader.byte() & 7 : 0;
  const role = flags & 128 ? reader.byte() : 0;
  if (role & 128) reader.word();
  let type = role & 15;
  if (type > 10) type = 0;
  else if (type >= 1 && type <= 4) type = type === 4 ? 1 : type + 1;
  const series = !(role & 128) ? 0 : type < 8 || !level ? 1 : level === 1 ? 2 : 3;
  // A level also belongs to an unnumbered paragraph. Explicit tab stops
  // take precedence over the old automatic choice columns.
  return { type: type | level << 4, series, example: false, spacing, indent, tabs, bullet, frame, dropCap: frame,
    columns: tabs ? 0 : role >> 4 & 7, vertical: verticalAlign[layout >> 4 & 3],
    align: paragraphAlign[align], distributed: align === 4, ...paragraphBreak(spacing) };
}

function paragraphs(reader: StyleReader) {
  if (reader.data.int(8) < 0x0109082b) return reader.list(() => earlyParagraph(reader));
  return reader.list(() => {
    const flags = reader.byte(), type = reader.byte(), layout = reader.byte(), composition = reader.word();
    const series = composition & 3, pagination = composition >>> 2;
    const spacing = flags & 1 ? reader.word() : 0x1e4;
    const align = (layout >> 2) & 7;
    const style: Style = { type, series, pagination, example: false, columns: layout >> 5, spacing, vertical: verticalAlign[layout & 3],
      align: paragraphAlign[align], distributed: align === 4, ...paragraphBreak(spacing) };
    if (flags & 2) style.indent = reader.word();
    if (flags & 4) style.tabs = reader.word();
    if (flags & 8) style.bullet = reader.word();
    if (flags & 16) style.frame = reader.word();
    if (flags & 32) style.dropCap = reader.word();
    if (flags & 64) style.header = reader.word();
    return style;
  });
}

export interface PageFill { brush: Brush; alpha: number }

/** Page fills have their own keys. An empty entry inherits the fill
 * below it, including when that lower layer is a picture. */
export function readPageFills(reader: StyleReader) {
  return reader.list((): PageFill | undefined => {
    const type = reader.byte();
    if (!type) return;
    const alpha = reader.byte() / 255;
    return { alpha, brush: readBrush(reader.data, type, n => reader.take(n)) };
  });
}

function directoryMask(reader: StyleReader) {
  const version = reader.data.int(8);
  // The first layout places the animation roles before the font list
  // and stores palettes after pictures. The string pool comes last.
  if (version < 0x0107020f) {
    if (version >= 0x0106060a) readRoles(reader);
    return reader.data.legacyPages ? 0x0ff4 : 0x03001ff4;
  }
  let flags = 0xf311ffff;
  if (version >= 0x01090528) {
    flags = reader.int();
    if (flags !== reader.int()) throw new RangeError();
  }
  // The same bits were reserved in earlier revisions. An old file can
  // have them set even though it contains no corresponding records.
  return flags & (version < 0x01070614 ? 0x13103ffe : version < 0x0109082c ? 0x13103fff
    : version < 0x0200012f ? 0x33103fff : 0xf311ffff);
}

/** Resource strings use 32-bit counts and store the length before the
 * 16-bit key. Empty pools carry no high key. */
export function readStrings(reader: StyleReader) {
  const count = reader.int();
  if (!count) return;
  const last = reader.int();
  if (count < 0 || count > last + 1 || last > 65535) throw new RangeError();
  const entries = new Map<number, number>();
  let previous = -1;
  for (let i = 0; i < count; i++) {
    const length = reader.int(), key = reader.word();
    if (key <= previous || key > last) throw new RangeError();
    previous = key;
    entries.set(key, reader.take(length * 2));
  }
  // Resolve only requested text. Unused resources (including action
  // parameters) are neither printed nor copied to the converted document.
  return (key: number) => {
    const p = entries.get(key);
    if (p === undefined) return;
    const length = reader.data.int(p - 6);
    if (length > 65535) return;
    try { return reader.data.text(p, length).replace(/\0+$/, "") || undefined; }
    catch { return; }
  };
}

/** The order of the sheets differs from the order of the mask bits.
 * A failed record must not supply offsets to another dictionary. */
export function readStyleSheet(data: Binary) {
  const version = data.int(8);
  if (version < 0x0106070b && !data.legacyPages) return;
  try {
    const reader = new StyleReader(data, 20, data.byteLength - 8);
    const getAutoText = readDocumentFields(reader);
    const legacyPaper = data.legacyPages ? readLegacyHeader(reader) : undefined;
    const typography = readFontSettings(reader);
    if (version >= 0x01060208) typography.lineBreaks = readLineBreaks(reader);
    const flags = directoryMask(reader);
    // A graphics-only document can omit either text dictionary.
    // A missing resource contributes no count word to the stream.
    if (!flags) return;
    // In older revisions the picture pool follows the paragraph styles.
    let images = !(flags & 0x800) ? new Map<number, WordAsset>() :
      version >= 0x02000230 ? readPictures(reader) : undefined;
    const spaces = flags & 1 ? readAnswerSpaces(reader) : new Map<number, AnswerSpace>();
    const getString = flags & 2 ? readStrings(reader) : undefined;
    const fonts = characterStyles(data, reader.limit, reader, !!(flags & 8), !!(flags & 4));
    const boxes = flags & 0x4000 ? readBoxStyles(reader) : undefined;
    const edges = flags & 0x8000 ? readEdgeSheet(reader, images) : undefined;
    const cells = flags & 16 ? readCellStyles(reader) : undefined;
    const indents = flags & 32 ? readIndents(reader) : new Map<number, number[]>();
    const details = readParagraphDetails(reader, flags);
    const bullets = flags & 256 ? readBullets(reader) : { markers: new Map<number, Bullet>(), legacyQuestions: false };
    const boundary = reader.pos;
    const table = flags & 512 ? paragraphs(reader) : new Map<number, Style>();
    const { markers } = bullets;
    applyReferences(table, indents, bullets, version);
    let after = reader.pos, fills: ReturnType<typeof readPageFills> | undefined;
    let dimensions: ReturnType<typeof readDimensionStyles> | undefined;
    let paperDirectory: { start: number; flags: number } | undefined;
    try {
      if (flags & 0x400) dimensions = readDimensionStyles(reader);
      if (!images) images = readPictures(reader);
      if (!data.legacyPages && version < 0x0107020f) fonts.palettes = readPalettes(reader);
      if (flags & 0x1000) fills = readPageFills(reader);
      if (flags & 0x100000) readRoles(reader);
      after = reader.pos;
      if (flags & 0x02000000) paperDirectory = { start: after, flags };
    } catch {
      // Earlier paper groups have no independent directory to resynchronize on.
      if (data.legacyPages) return;
    }
    return { table, cells, details, boundary, after, typography, legacyPaper, getString, getAutoText, spaces, images, boxes, fills, dimensions, paperDirectory, markers,
      sheetStyles: { ...fonts, edgeStart: 0, edges } };
  } catch { return; }
}

/** Compatibility path for older streams without an intact directory.
 * Require an entire dictionary and independent evidence of its type. */
export function findParagraphStyles(data: Binary, until: number) {
  const early = data.int(8) < 0x0109082b;
  let largest = new Map<number, Style>(), boundary = 0, budget = 65536;
  for (let start = 20; start + 13 < until && budget > 0; start++) {
    const heading = !early && data.byte(start + 7) >= 1 && data.byte(start + 7) <= 7 && !data.word(start + 11);
    if ((!heading && (data.byte(start + (early ? 7 : 11)) & 0xfc) !== 0xe4) || !(data.byte(start + 6) & 1)) continue;
    const count = data.word(start), last = data.word(start + 2);
    if (count <= largest.size || last > 4096 || count > last + 1 || start + 4 + count * (early ? 3 : 7) > until) continue;
    const reader = new StyleReader(data, start, until);
    try {
      const table = paragraphs(reader);
      if (table.has(last) && [...table.values()].some(s => (s.spacing! & 0xfc) === 0xe4)) {
        largest = table;
        boundary = start;
      }
    } catch { /* Continue past unrelated records. */ }
    budget -= Math.max(1, (reader.pos - start) / 7);
  }
  const list = bullets(data, boundary), { start } = list;
  const references = new Set([...largest.values()].flatMap(s => s.indent ? [s.indent] : []));
  let indent = indentStyles(data, start || boundary, references);
  // An indent record and a bullet record can have the same field sizes.
  // When there are no bullet references, allow the indent dictionary
  // itself to end at the paragraph dictionary.
  if (start && !indent.start && ![...largest.values()].some(s => s.bullet !== undefined)) {
    indent = indentStyles(data, boundary, references);
  }
  const { table: indents, end, start: indentStart } = indent;
  applyReferences(largest, indents, list, data.int(8));
  return { table: largest, boundary, cells: cellStyles(data, indentStart), details: paragraphDetails(data, end, start) };
}

function applyReferences(table: Map<number, Style>, indents: Map<number, number[]>,
  { markers, legacyQuestions }: ReturnType<typeof readBullets>, version: number) {
  for (const style of table.values()) {
    if (style.indent !== undefined) style.indents = indents.get(style.indent);
    if (style.bullet && version < 0x0200012f) {
      const old = markers.get(style.bullet);
      if (old?.format === 127 && (old.attributes & 16)) {
        style.header = style.bullet;
        style.bullet = undefined;
      } else if (legacyQuestions && old && (old.attributes & 8)) {
        old.attributes &= ~12;
        style.series = 1;
        style.type = (style.type & 128) | 8;
        style.columns = 0;
        if (style.align && style.align !== "left") style.align = "justify";
        style.distributed = false;
      }
    }
    // Keep the complete style byte for recognizing illustrated badges.
    // Only its low two bits select the question numbering family.
    const badgeStyle = style.series === 1;
    style.series &= 3;
    if (style.bullet === undefined) continue;
    const marker = markers.get(style.bullet);
    if (!marker) continue;
    style.illustrated = marker.illustrated;
    style.edge = marker.edge;
    style.numbering = marker;
    style.ordinal = marker.format === 4 && !marker.prefix && marker.suffix === "、";
    if ((style.type & 15) === 8 && style.series) {
      const badge = marker.illustrated && marker.format === 0 && badgeStyle;
      // A decorated number can denote an ordinary exercise. Its font
      // only styles the digits. Use a textual prefix for examples.
      style.example = /^例(?:题)?$/.test(marker.prefix);
      style.topic = badge && marker.font === undefined;
    }
  }
}
