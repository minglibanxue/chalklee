/** WSTUDIO uses little-endian integers and UTF-16 code units, including at odd offsets. */
export class Binary {
  private view: DataView;
  constructor(bytes: Uint8Array) { this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  // Earlier revisions store a fixed-size paragraph trailer without the reference length.
  get firstSlides() { return this.int(8) === 0x0106070b; }
  get tabReferences() { return this.byte(8) >= 0x2a && this.byte(8) <= 0x32; }
  controlBytes(text: string) {
    return (this.firstSlides || this.tabReferences) ? (text.match(/[\t\n]/g)?.length ?? 0) * 2 : 0;
  }
  get trailerLength() {
    const version = this.byte(8);
    return this.firstSlides ? 6 : version === 0x2a ? 8 : version <= 0x2e ? 10 : version === 0x30 ? 7 : 11;
  }
  paragraphEnd(p: number) {
    const length = this.trailerLength;
    if (length === 6 || length === 8 || length === 10) return p + length;
    const extra = this.byte(p + length - 1);
    if (extra > 16) throw new RangeError();
    return p + length + extra;
  }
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

/** A run counts only characters. Floating figures (05) and embedded objects (08) have
 * their own styles. Their records follow the last character run, in insertion order. */
export function readLine(data: Binary, at: number) {
  const count = data.int(at + 2);
  if (count < 0 || count > 100_000) throw new RangeError();
  const text = data.text(at + 6, count);
  if (/[\x00-\x04\x07\x0b\x0c\x0e-\x1f]/.test(text)) throw new RangeError();
  let end = at + 6 + 2 * count;
  // In early revisions a tab has no character style.
  const controls = data.byte(8) <= 0x32 ? /[\x05\x06\x08\t\n]/g : /[\x05\x06\x08]/g;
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
