/** WSTUDIO uses little-endian integers and UTF-16 code units, including at odd offsets. */
export class Binary {
  private view: DataView;
  constructor(bytes: Uint8Array) { this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  /** Some early brush and cell fields accepted plain RGB, including
   * black. Text, strokes and page styles reserved those values for no
   * ink. The two tagged palette entries retain their own opacity. */
  ink(at: number, legacy?: "rgb") {
    const raw = this.int(at);
    const version = this.byteLength >= 12 ? this.int(8) : 0;
    if (version < 0x01000202 || version > 0x01070310) return raw;
    if (version < 0x0106070b) {
      if ((raw >>> 0) === 0xff000000) return 0xff01;
      if (raw === -1) return 0xff02;
      if (raw >>> 24) return raw;
      const key = raw & 0xffff00ff;
      if (key === 0x10001 || key === 0x20002) return raw & 0xff0f;
      if (legacy !== "rgb" || version >= 0x01060308) return 0;
      return !raw ? 0xff01 : raw === 0xffffff ? 0xff02 : raw | 0xff000000;
    }
    const slot = raw & 15;
    return raw >>> 24 || (slot && slot <= 12) ? raw : 0;
  }
  get singlePaper() {
    const version = this.int(8);
    return version >= 0x01000202 && version < 0x01060509 && this.byte(8) >= 2 && this.byte(8) <= 8;
  }
  get legacyPages() { return this.singlePaper || this.int(8) === 0x01060509 || this.int(8) === 0x0106060a; }
  // Canvases and their shapes gained role references one revision
  // before the text and cell records did.
  get shapeHeaderBytes() { return this.legacyPages && this.int(8) < 0x0106060a ? 6 : 8; }
  get firstSlides() { return this.int(8) === 0x0106070b || this.int(8) === 0x0106080c; }
  get extendedPictures() { return this.byteLength >= 12 && this.int(8) === 0x02000938; }
  get equationLineTail() { return this.int(8) >= 0x01080621 ? 2 : 0; }
  get tabReferences() { return this.int(8) < 0x02000634; }
  // Before tabs were included in character runs, each control stored
  // the extra font's attributes directly, without a dictionary lookup.
  tabMask(p: number) {
    const value = this.word(p), version = this.int(8);
    if (version > 0x0200002e) return value;
    const leader = value & 15;
    return (version < 0x01070614 ? 0 : value & 0xf000) | (leader < 5 || leader === 15 ? leader : 0);
  }
  controlBytes(text: string) {
    return this.tabReferences ? (text.match(/[\t\n]/g)?.length ?? 0) * 2 : 0;
  }
  // Minimum size, excluding a marked style's extra byte and optional references.
  get trailerLength() {
    const version = this.int(8);
    if (this.legacyPages) return 4;
    if (version < 0x01080621) return 6;
    if (version < 0x0109082b) return 8;
    if (version < 0x0200012f) return 10;
    return version < 0x02000432 ? 7 : 11;
  }
  paragraphStyle(p: number) { return this.word(p) & 0x7fff; }
  private paragraphMark(p: number) {
    return this.int(8) >= 0x01070614 && this.word(p) & 0x8000 ? 1 : 0;
  }
  paragraphPitch(p: number) {
    return this.int(8) >= 0x01080621 ? this.signedWord(p + 4 + this.paragraphMark(p)) : 150;
  }
  // A formatting model uses the common paragraph line and a four-byte
  // composition record. It has no answer, role or style reference mask.
  paragraphModelEnd(p: number) {
    return p + (this.int(8) >= 0x02000432 ? 14 : 10) + this.paragraphMark(p);
  }
  // The word after the last row is an optional role key. Both assigned
  // keys and the null key occupy one word in versions that store roles.
  lineBoxEnd(p: number) {
    return this.legacyPages ? p : p + 2;
  }
  paragraphBoxEnd(p: number) {
    const flags = this.lineBoxEnd(p);
    if (this.int(8) < 0x02000331) return flags;
    return flags + (this.byte(flags) & 2 ? 5 : 1);
  }
  paragraphTrailer(p: number) {
    const length = this.trailerLength;
    let end = p + length + this.paragraphMark(p);
    let question: number | undefined, header: number | undefined;
    if (length === 10) {
      const key = this.word(end - 2);
      // Early question references use the high bit for an unassigned key.
      question = this.int(8) <= 0x0109092d && key & 0x8000 ? 0 : key;
    }
    if (length & 1) {
      // Each set bit adds one 16-bit reference, in role, question, style order.
      const flags = this.byte(end - 1);
      if (flags & ~7) throw new RangeError();
      if (flags & 1) end += 2;
      if (flags & 2) { question = this.word(end); end += 2; }
      if (flags & 4) { header = this.word(end); end += 2; }
    }
    if (end > this.byteLength) throw new RangeError();
    return { end, question, header };
  }
  paragraphEnd(p: number) { return this.paragraphTrailer(p).end; }
  get byteLength() { return this.view.byteLength; }
  byte(p: number) { return this.view.getUint8(p); }
  signedWord(p: number) { return this.view.getInt16(p, true); }
  word(p: number) { return this.view.getUint16(p, true); }
  int(p: number) { return this.view.getInt32(p, true); }
  float(p: number) { return this.view.getFloat32(p, true); }
  bytes(p: number, count: number) {
    if (p < 0 || count < 0 || count > this.byteLength - p) throw new RangeError();
    return new Uint8Array(this.view.buffer, this.view.byteOffset + p, count);
  }
  text(p: number, count: number) { return utf16.decode(this.bytes(p, count * 2)); }
}
const utf16 = new TextDecoder("utf-16le", { fatal: true, ignoreBOM: true });
export const escapeXml = (text: string) => text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export type StringLookup = (key: number) => string | undefined;

/** Bookmarks have a string reference but no glyph or character style. */
export function bookmarkEnd(data: Binary, at: number, paragraph?: { bookmarks?: string[] }, lookup?: StringLookup) {
  if (data.word(at) !== 0x82 || at + 4 > data.byteLength) throw new RangeError();
  const name = lookup?.(data.word(at + 2));
  if (paragraph && name) (paragraph.bookmarks ??= []).push(name);
  return at + 4;
}

/** A text box stores at least one line. Before the fixed six-byte
 * header, bit 3 signalled a line count other than the default of one. */
export function readBoxHeader(data: Binary, at: number) {
  if (data.singlePaper && data.int(8) < 0x01050005) {
    const flags = data.byte(at);
    return { flags: flags & ~8, alignment: flags & 0x30, count: flags & 8 ? data.int(at + 1) : 1, start: at + (flags & 8 ? 5 : 1) };
  }
  const flags = data.word(at);
  return { flags, alignment: flags & 0x30, count: data.int(at + 2), start: at + 6 };
}

/** The original line arrangement was encoded in the low nibble. */
export function equationFlags(version: number, flags: number) {
  if (version < 0x01050005) {
    if ((flags & 15) === 7) return (flags & ~7) | 8;
    if ((flags & 15) === 6) return (flags & ~7) | 0x100;
  }
  return flags;
}

/** A run counts only characters. Floating figures (05) and embedded objects (08) have
 * their own styles. Their records follow the last character run, in insertion order. */
export function readLine(data: Binary, at: number) {
  const count = data.int(at + 2);
  if (count < 0 || count > 100_000) throw new RangeError();
  // The engineering faces use these two positions for parallel and
  // perpendicular. Keep one UTF-16 unit per character for the run table.
  const text = data.text(at + 6, count).replaceAll("⎳", "∥").replaceAll("⏊", "⊥");
  if (/[\x00-\x03\x0b\x0c\x0e-\x1f]/.test(text)) throw new RangeError();
  let end = at + 6 + 2 * count;
  // In early revisions a tab has no character style.
  const controls = data.tabReferences ? /[\x04-\x08\t\n]/g : /[\x04-\x08]/g;
  let remaining = text.replace(controls, "").length;
  while (remaining) {
    const length = data.word(end);
    if (!length || length > remaining) throw new RangeError();
    remaining -= length;
    end += 4;
  }
  return { text, end };
}

/** Graphic records can hold a paragraph stream of their own. The padding following
 * its terminator belongs to the frame, never to the outer text. */
export function frameEnd(data: Binary, at: number, limit: number) {
  let nested = 0;
  for (let p = at; p + 10 <= limit; p++) {
    if (data.word(p) === 0x3908 && data.word(p + 6) === 0xffff && data.word(p + 8) === 0xa004) nested++;
    if (data.word(p) === 0xffff && data.byte(p + 2) === 0) {
      const size = data.int(p + 4) === 0xc80190 ? 8 : data.int(p + 3) === 0xc80190 ? 7 : 0;
      if (!size) continue;
      if (nested === 0) return p + size;
      nested--;
    }
  }
  return undefined;
}

export function isCanvas(data: Binary, p: number) {
  // At a known object boundary a canvas can have any role key.
  return p + 20 <= data.byteLength && data.word(p) === 0x2020;
}

/** Guide lines are editing aids. Their coordinate arrays are stored
 * independently. A nonpositive count contributes no elements. */
export function guideGridEnd(data: Binary, start: number) {
  const version = data.int(8);
  const p = start + (version >= 0x0107000d ? 12 : version >= 0x01060509 ? 9 : 0);
  const count = Math.max(0, data.signedWord(p)) + Math.max(0, data.signedWord(p + 2));
  return p + 4 + 4 * count;
}

/** The reference grid precedes the wrap flags. Each user-defined
 * horizontal or vertical guide consumes a further coordinate. */
export function canvasFlags(data: Binary, start: number) {
  if (data.firstSlides || data.legacyPages) return start + data.shapeHeaderBytes + 6;
  return guideGridEnd(data, start + 4);
}

/** Floating positions precede the canvas. The two low bits initially
 * held unrelated flags. A later layout used an aligned outline as the
 * origin, also available through bit 31 of a full canvas flag word. */
export function readCanvasAnchor(data: Binary, canvas: number) {
  const flags = canvasFlags(data, canvas), version = data.int(8);
  const old = version < 0x01070210, mask = old ? ~3 : -1;
  const state = version >= 0x01090629 ? data.int(flags) : data.word(flags);
  return { x: data.int(canvas - 8) & mask, y: data.int(canvas - 4) & mask,
    horizontal: state & 15, align: state >> 8 & 3, relativeToOutline: state < 0 || !old && version < 0x0200002e };
}

/** A table or text box can retain a reference and the holder's original
 * two corners and transform for resetting its placement. Its segment
 * already describes the current position used when printing. */
export function holderEnd(data: Binary, p: number) {
  if (data.int(8) < 0x0106070b) return p + 12;
  const flags = data.int(p + 12);
  return p + 16 + (flags & 0x20000000 ? 2 : 0) + (flags & 0x80000000 ? 40 : 0);
}

export type Matrix = [number, number, number, number, number, number];

/** Absent transform entries retain their identity values. A brush can
 * use a larger coordinate range than the geometry it paints. */
export function readMatrix(data: Binary, take: (count: number) => number, brush = false) {
  const mask = data.byte(take(1)), values: Matrix = [1, 0, 0, 1, 0, 0];
  if (mask > 63) throw new RangeError();
  for (let i = 0; i < 6; i++) if (mask & (1 << i)) {
    const value = data.float(take(4));
    const max = i < 4 ? 100 : 1e7;
    if (!Number.isFinite(value) || (brush ? Math.abs(value) >= max * 10 : Math.abs(value) > max)) throw new RangeError();
    values[i] = value;
  }
  return values;
}

/** Only inline frames have the extra baseline field. */
export function canvasTail(data: Binary, properties: number, p: number, limit: number, inline: boolean) {
  const flags = data.word(properties);
  let margins: number[] | undefined;
  let frame: number[] | undefined, contour: [number, number][] | undefined;
  if (flags & 0x1000) {
    frame = Array.from({ length: 4 }, (_, i) => data.int(p + 4 * i));
    p += 16;
    margins = [400, 400, 400, 400];
  } else if (flags & 0x2000) {
    const count = data.word(p);
    p += 2;
    if (p + count * 8 > limit) throw new RangeError();
    if (count >= 3) contour = Array.from({ length: count }, (_, i) =>
      [data.int(p + 8 * i), data.int(p + 8 * i + 4)]);
    p += count * 8;
  } else {
    margins = Array.from({ length: 4 }, (_, i) => data.signedWord(p + i * 2) * 4);
    if (margins.some(v => Math.abs(v) > 20000)) throw new RangeError();
    p += 8;
  }
  const transform = data.int(8) >= 0x0107000d
    ? readMatrix(data, n => { const at = p; p += n; return at; }) : undefined;
  if (inline) p += 4;
  if (p > limit) throw new RangeError();
  return { end: p, margins, frame, contour, transform, baseline: inline ? data.int(p - 4) : undefined };
}

/** The first label format has a sixteen-position anchor and no
 * independent offsets. A low nibble of 15 also identifies saved legacy
 * anchors in newer drawings. */
export function labelAnchor(data: Binary, payload: number) {
  const old = data.int(8) < 0x01000303;
  const flags = data.byte(payload + 2);
  return { mode: old ? (flags & 15) << 4 | 15 : flags,
    x: data.int(payload + 7), y: data.int(payload + 11),
    ax: old ? 0 : data.float(payload + 15), ay: old ? 0 : data.float(payload + 19),
    end: payload + (old ? 15 : 23) };
}

export function nextDrawing(data: Binary, from: number, until: number) {
  for (let p = from; p + 38 < until; p++) {
    const type = data.word(p);
    if (type === 0x3908 && data.word(p + data.shapeHeaderBytes) === 0xa002) {
      // A label can have an embedded icon of its own.
      try {
        let q = labelAnchor(data, p + data.shapeHeaderBytes).end;
        readMatrix(data, bytes => { q += bytes; return q - bytes; });
        if (q >= until) continue;
        const line = readLine(data, readBoxHeader(data, q).start);
        if (line.text.startsWith("\x08") && line.end + 12 < until && data.word(line.end) === 0x40 && isCanvas(data, line.end + 6)) {
          p = line.end + 6;
          continue;
        }
      } catch { /* A byte sequence inside a path. */ }
    }
    if (type === 0x40 && isCanvas(data, p + 6) || type === 0x81 && isCanvas(data, p + 10)) return p;
  }
}
