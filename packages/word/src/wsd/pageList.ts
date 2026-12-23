import type { Binary } from "./binary";
import { choiceSettings } from "./choices";
import { readRoleList } from "./roles";
import { readStrings, type Style } from "./styleSheet";
import type { Bullet } from "./styles";
import { StyleReader } from "./styleReader";

function paragraphModels(reader: StyleReader, count: number) {
  if (reader.data.int(8) <= 0x01080318) {
    reader.take(4 * count);
    return;
  }
  for (let i = 0; i < count; i++) {
    reader.take(6);
    reader.skipString();
    reader.take(4);
  }
}

/** Earlier keyed templates can promote an automatic numbering style
 * into a caption for a whole level and role. They do not change the
 * original paragraph style shared by the rest of the document. */
function paragraphTemplates(reader: StyleReader, headers: Map<number, number>,
  markers?: ReadonlyMap<number, Bullet>, paragraphs?: ReadonlyMap<number, Pick<Style, "bullet">>) {
  const version = reader.data.int(8);
  const count = reader.word();
  if (version >= 0x0200012f) {
    // Two style keys and two or three signed settings, followed by
    // four composition bytes. These are insertion presets only.
    reader.take(count * (version >= 0x02000432 ? 14 : 12));
    return;
  }
  if (count) reader.word();
  for (let i = 0; i < count; i++) {
    reader.word();
    const paragraph = reader.word();
    reader.take(6);
    const value = reader.int();
    const marker = paragraphs?.get(paragraph)?.bullet;
    if (!marker || markers?.get(marker)?.format !== 31) continue;
    const role = value & 15, series = value >>> 16 & 3, old = value >>> 28;
    const kind = role !== 8 ? role : series ? 15 :
      old === 6 || old === 12 || (value >>> 18 & 7) === 2 ? 12 : role;
    const family = role > 0 && role < 8 ? 1 : series ? series + 1 : value >>> 21 & 7;
    const feature = family << 12 | (value & 0x70) << 4 | kind;
    headers.set(feature, marker);
  }
}

/** Older automatic answer and solution captions have separate
 * marker keys, plus one enable bit per question family. */
function migrateHeaders(data: Binary, at: number, headers: Map<number, number>, markers?: ReadonlyMap<number, Bullet>) {
  const families = data.int(at) >>> 29;
  for (const role of [9, 10]) {
    const id = data.word(at + (role === 9 ? 26 : 28));
    if (!id || markers?.get(id)?.format !== 31) continue;
    for (let i = 0; i < 3; i++) {
      if (!(families & (1 << i))) continue;
      const key = ((i + 2) << 12) | role;
      if (!headers.has(key)) headers.set(key, id);
    }
  }
}

function questionStyle(reader: StyleReader, headers: Map<number, number>, markers?: ReadonlyMap<number, Bullet>) {
  const version = reader.data.int(8);
  const size = version >= 0x02000432 ? 46 : version >= 0x0109092d ? 50 : version >= 0x01090326 ? 36 : 12;
  const start = reader.take(size);
  const tokens: string[] = [];
  for (let i = 0; i < (version >= 0x01090326 ? 6 : 4); i++) tokens.push(reader.string());
  if (size === 50) migrateHeaders(reader.data, start, headers, markers);
  return choiceSettings(reader.data, start, tokens, size);
}

/** The document-level pools follow the last paper, before the page
 * list. Their order and sizes changed independently of body paragraphs. */
export function readPageList(data: Binary, start: number, flags: number, markers?: ReadonlyMap<number, Bullet>,
  paragraphs?: ReadonlyMap<number, Pick<Style, "bullet">>) {
  const version = data.int(8);
  const reader = new StyleReader(data, start, data.byteLength - 8);
  // Early documents place their string resources after the masters.
  const getString = version < 0x0107020f && version >= 0x0107010e ? readStrings(reader) : undefined;
  const headers = new Map<number, number>();
  if (flags & 0x20000000) paragraphTemplates(reader, headers, markers, paragraphs);
  if (flags & 0x40000000) readRoleList(reader);
  if (flags & 0x80000000) {
    for (let n = 0; ; n++) {
      const marker = reader.word();
      if (!marker) break;
      if (n > 65535) throw new RangeError();
      let key = reader.word();
      if (version <= 0x02000836) {
        if ((key & 255) === 0x18) key = (key & 0xff00) | 15;
        if ((key & 255) === 0x28) key = (key & 0xff00) | 12;
      }
      headers.set(key, marker);
    }
  }
  let exam;
  if (flags & 0x10000000) {
    if (version >= 0x01090326) {
      exam = questionStyle(reader, headers, markers);
      if (version <= 0x0109072a) paragraphModels(reader, 11);
    } else if (version >= 0x01080319 && version <= 0x01080923) {
      const size = version < 0x01080620 ? 8 : 12;
      const at = reader.take(size);
      const tokens = size === 8 ? [] : [reader.string(), reader.string()];
      exam = choiceSettings(data, at, tokens, size);
    }
    if (version >= 0x0109082c) reader.take(4);
  }
  const hidden = flags & 0x10000 ? data.bytes(reader.take(32), 32) : undefined;
  if (version >= 0x01080317 && version < 0x01090326) {
    if (version >= 0x01090124) exam = questionStyle(reader, headers, markers);
    paragraphModels(reader, 9);
  }
  if (version <= 0x01080621) {
    reader.take(reader.word() * 2);
    if (version < 0x0107000d) reader.take(reader.word() * 2);
  }
  if (version < 0x01090125) reader.take(4);
  reader.take(6);
  const current = reader.word(), count = reader.word();
  if (!count || count > 5000 || count * 18 > reader.limit - reader.pos) throw new RangeError();
  return { start: reader.pos, current, count, exam, headers, hidden, getString };
}

/** The print log and document-wide page number follow the last page.
 * The number format is an arbitrary string, including the empty string. */
export function hasDocumentEnd(data: Binary, start: number) {
  const version = data.int(8);
  const legacy = version < 0x02000000;
  const reader = new StyleReader(data, start, data.byteLength - (legacy ? 0 : 8));
  try {
    if (version < 0x01090528) reader.take(4);
    reader.take(24 + 8);
    reader.skipString();
    if (version === 0x02000836 || version === 0x02000837) {
      const count = reader.int();
      if (count < 0 || count > 65536) return false;
      for (let i = 0; i < count; i++) {
        reader.skipString();
        reader.take(8);
      }
    }
    if (legacy && reader.limit - reader.pos === 4 && reader.int() !== 0) return false;
    return reader.pos === reader.limit;
  } catch { return false; }
}

/** With a damaged directory the last page offset is unavailable.
 * Require a complete trailing print record before recovering content. */
export function hasLegacyPrintRecord(data: Binary) {
  const offset = data.int(8) < 0x01090528 ? 36 : 32;
  const lower = Math.max(20 + offset, data.byteLength - 2 * 65535 - 14);
  for (let i = data.byteLength - 4; i >= lower; i -= 2) {
    if (data.word(i) === 0xfeff && data.byte(i + 2) === 255 && hasDocumentEnd(data, i - offset)) return true;
  }
  return false;
}
