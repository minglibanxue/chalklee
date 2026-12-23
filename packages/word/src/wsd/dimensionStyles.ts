import type { StyleReader } from "./styleReader";

export interface DimensionStyle {
  type: number;
  pattern: number;
  ink: number;
  width: number;
  text: number;
  background: number;
  tip?: number;
  secondTip?: number;
  extension?: { flags: number; ink: number; width: number; spacing: number; offset: number; overhang: number };
}

/** Each subclass reads only its own part of the presence mask. An
 * unused bit in a short style cannot move the next dictionary key. */
export function readDimensionStyles(reader: StyleReader) {
  return reader.list((): DimensionStyle => {
    const type = reader.byte(), flags = reader.word();
    if (!type || type === 5 || type > 15) throw new RangeError();
    const pattern = flags & 1 ? reader.byte() : 0;
    const ink = flags & 2 ? reader.ink() : 0xff01;
    let width = flags & 4 ? reader.word() : 40;
    if (width > 40 && reader.data.int(8) < 0x01070613) width = Math.max(40, width >> 1);
    const text = flags & 16 ? reader.int() : 0x280050;
    const background = flags & 32 ? reader.ink() : 0;
    const result: DimensionStyle = { type, pattern, ink, width, text, background };
    if (type === 11 || type === 13) return result;
    result.tip = flags & 64 ? reader.word() : 0x301;
    if (type > 3) return result;
    result.secondTip = flags & 128 ? reader.byte() : 1;
    if (type === 3) return result;
    const mode = flags & 256 ? reader.byte() : 0;
    const color = flags & 512 ? reader.ink() : 0xff01;
    const spacing = flags & 1024 ? reader.word() : 1600;
    const weight = flags & 2048 ? reader.word() : 40;
    const offset = flags & 4096 ? reader.word() : 252;
    const overhang = flags & 8192 ? reader.word() : 500;
    result.extension = { flags: mode, ink: color, width: weight, spacing, offset, overhang };
    return result;
  });
}
