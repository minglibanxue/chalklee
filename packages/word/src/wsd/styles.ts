import type { TextStyle, WordPageSettings, WordPrintMathRun } from "../model";
import type { Binary } from "./binary";
import { paperScale } from "./metrics";

interface Bullet {
  format?: number;
  prefix: string;
  suffix: string;
  illustrated: boolean;
  edge?: number;
  font?: number;
}

/** The bullet dictionary immediately precedes the paragraph dictionary.
 * Keys are sparse. Only use a complete sequence ending at that boundary. */
export function bullets(data: Binary, end: number) {
  let budget = 16384;
  for (let start = end - 7; start >= Math.max(0, end - 65536) && budget > 0; start--) {
    if (data.word(start + 4) !== 0) continue;
    const count = data.word(start), last = data.word(start + 2);
    if (!count || count > last + 1 || last > 4096 || start + 4 + count * 3 > end) continue;
    const result = new Map<number, Bullet>();
    let p = start + 4, previous = -1;
    const string = () => {
      if (p + 4 > end || data.word(p) !== 0xfeff || data.byte(p + 2) !== 255) { p = end + 1; return ""; }
      const length = data.byte(p + 3);
      p += 4 + length * 2;
      return p <= end && length < 255 ? data.text(p - length * 2, length) : "";
    };
    try {
      while (result.size < count && p + 3 <= end && --budget >= 0) {
        const key = data.word(p), flags = data.byte(p + 2);
        if (key <= previous || key > last) break;
        previous = key;
        p += 3;
        const font = flags & 1 ? data.word(p) : undefined;
        if (flags & 1) p += 2;
        const format = flags & 2 ? data.word(p) : undefined;
        if (flags & 2) p += 2;
        if (flags & 4) p++;
        if (flags & 8) p += 2;
        if (flags & 16) p++;
        const prefix = flags & 32 ? string() : "";
        const suffix = flags & 64 ? string() : "";
        const edge = flags & 128 ? data.word(p) : 65535;
        if (flags & 128) p += 2;
        result.set(key, { font, format, prefix, suffix, illustrated: edge !== 65535, edge: edge === 65535 ? undefined : edge });
      }
    } catch { continue; }
    if (result.size === count && previous === last && p === end) return { markers: result, start };
  }
  return { markers: new Map<number, Bullet>(), start: 0 };
}

export function chineseOrdinal(value: number) {
  const digits = "零一二三四五六七八九";
  if (value >= 100) return String(value);
  if (value < 10) return digits[value];
  return (value < 20 ? "" : digits[Math.floor(value / 10)]) + "十" + (value % 10 ? digits[value % 10] : "");
}

// Each face has optional properties selected by a mask. Size and offset
// share the final offset field. The palette following the last key provides
// an independent check before applying any styles to the text.
interface FontFaces { base: number; cjk?: number; latin?: number }
export function characterStyles(data: Binary, end: number) {
  const empty = { math: new Map<number, WordPrintMathRun["face"]>(), runs: new Map<number, TextStyle>(), fonts: new Map<number, TextStyle>(), palettes: new Map<number, string[]>(), edgeStart: 0, inks: new Map<number, number>() };
  if (data.byte(8) < 0x30) return empty;
  let budget = 16384;
  for (let start = end - 24; start >= Math.max(20, end - 131072) && budget > 0; start--) {
    if (data.word(start + 2) !== 0 || (data.word(start + 4) & ~0x1000) !== 0x800) continue;
    const last = data.word(start);
    if (!last || last > 4096) continue;
    const runs = new Map<number, TextStyle>();
    const math = new Map<number, WordPrintMathRun["face"]>();
    const fonts = new Map<number, TextStyle>();
    const faces = new Map<number, FontFaces>();
    const inks = new Map<number, number>();
    let p = start + 2, previous = -1;
    while (p + 6 <= end && previous < last && --budget >= 0) {
      const key = data.word(p), flags = data.word(p + 2);
      if (key <= previous || key > last || (flags & ~0x1ffe)) break;
      previous = key;
      const face: FontFaces = { base: data.word(p + 4) };
      faces.set(key, face);
      p += 6;
      const style: TextStyle = {}, print: TextStyle = {};
      if (flags & 2) {
        if (p + 4 > end) break;
        const emphasis = data.int(p);
        if ((emphasis & 0x1c0000) === 0x40000) math.set(key, undefined);
        if (emphasis & 1) style.bold = true;
        if (emphasis & 2) style.italic = true;
        if (emphasis & 0x1000) style.underline = true;
        // The high word also specifies inherited emphasis. A math
        // character can explicitly override an italic paragraph font.
        if (emphasis & 0x10000) print.bold = true;
        if (!(emphasis & 0x1c0000) && (emphasis & 0x20000)) print.italic = true;
        p += 4;
      }
      if (flags & 4) {
        if (p + 4 > end) break;
        const color = data.int(p) >>> 0;
        inks.set(key, color);
        if (color === 0xff02) print.color = "#ffffff";
        else if (color > 0xff000000 && color < 0xffffffff) style.color = "#" + color.toString(16).slice(2);
        p += 4;
      }
      if (flags & 8) p += 4;
      if (flags & 16) p += 4;
      if (flags & 32) {
        if (p + 4 > end) break;
        const size = data.int(p);
        if (size >= 500 && size <= 7200) style.size = size / 75;
        p += 4;
      }
      if (flags & 48) p += 2;
      for (let mask = 64; mask <= 2048; mask *= 2) if (flags & mask) {
        if (mask === 1024 && p + 2 <= end) face.cjk = data.word(p);
        if (mask === 2048 && p + 2 <= end) face.latin = data.word(p);
        p += 2;
      }
      if (flags & 4096) p += 4;
      if (Object.keys(style).length) runs.set(key, style);
      fonts.set(key, { ...style, ...print });
    }
    if (previous === last && p + 17 <= end && data.word(p) > 0 && data.int(p + 9) === 0 && data.int(p + 13) === -1) {
      // Preserve direct text formatting for editable runs. Local font
      // substitutions and inherited defaults are specific to rendering.
      const { names, mathFaces } = faceNames(data, start);
      for (const [key, face] of faces) {
        if (math.has(key)) math.set(key, mathFaces.get(face.base));
        const font = names.get(face.cjk ?? face.base);
        const latin = names.get(face.latin ?? face.base);
        const style = fonts.get(key)!;
        if (font) style.font = font;
        if (latin && latin !== font && latin === "Times New Roman") style.latinFont = latin;
        if (!Object.keys(style).length) fonts.delete(key);
      }
      const palettes = colorPalettes(data, p, end);
      return { runs, fonts, palettes, inks, math, edgeStart: palettes.size ? p + 4 + palettes.size * 54 : 0 };
    }
  }
  return empty;
}

/** A text master records its paper rectangle in 1/400 mm, immediately
 * followed by the drawing canvas. Keys need not follow section order. */
export function paperSettings(data: Binary, from: number, end: number) {
  const result: { key: number; start: number; page: WordPageSettings }[] = [];
  if (!from) return result;
  for (let p = Math.max(4, from + 2); p + 36 <= end; p++) {
    if (data.word(p - 2) !== 0x2080 || data.word(p + 30) !== 0x2020 || data.word(p + 32) !== 65535) continue;
    const [width, height, left, top, right, bottom] = Array.from({ length: 6 }, (_, i) => data.int(p + 4 * i) * paperScale);
    if (width < 300 || height < 300 || width > 2200 || height > 2200 || Math.min(left, top, right, bottom) < 0
        || left + right > width * 0.6 || top + bottom > height * 0.6) continue;
    if (result.length >= 256) return [];
    result.push({ key: data.word(p - 4), start: p + 30, page: { width, height, left, top, right, bottom } });
  }
  return result;
}

// The font table ends in a sequence of paired localized and Latin names.
// Only use known local font families. Never load a font from the document.
const familyNames: Record<string, string> = {
  "宋体": "宋体", "SimSun": "宋体", "黑体": "黑体", "SimHei": "黑体",
  "仿宋": "仿宋", "华文仿宋": "仿宋", "楷体": "楷体", "KaiTi": "楷体",
  "微软雅黑": "微软雅黑", "微软雅黑 Light": "微软雅黑", "Microsoft YaHei": "微软雅黑",
  "方正大黑简体": "黑体", "Times New Roman": "Times New Roman"
};
function faceNames(data: Binary, end: number) {
  const names = new Map<number, string>();
  const mathFaces = new Map<number, WordPrintMathRun["face"]>();
  let p = end;
  const prev = () => {
    for (let n = 0; n <= 100 && p >= n * 2 + 4; n++) {
      const at = p - 4 - n * 2;
      if (data.word(at) !== 0xfeff || data.byte(at + 2) !== 255 || data.byte(at + 3) !== n) continue;
      p = at;
      return data.text(at + 4, n);
    }
  };
  try {
    for (let i = 0; i < 512 && p > 10; i++) {
      const latin = prev(), local = prev();
      if (latin === undefined || local === undefined || p < 2) break;
      p -= 2;
      const id = data.word(p);
      for (const name of [local, latin]) {
        if (name === "FS Math Type" || name === "fzletter" || name === "PM Extra") mathFaces.set(id, name);
      }
      const font = [local, latin].find(n => Object.hasOwn(familyNames, n));
      if (font) names.set(id, familyNames[font]);
    }
  } catch { /* The optional name list is independent of run formatting. */ }
  return { names, mathFaces };
}

function colorPalettes(data: Binary, p: number, end: number) {
  const count = data.word(p), last = data.word(p + 2);
  const palettes = new Map<number, string[]>();
  if (!count || count > 256 || last < count - 1 || p + 4 + count * 54 > end) return palettes;
  let previous = -1;
  for (let i = 0; i < count; i++) {
    const key = data.word(p + 4 + i * 54);
    if (key <= previous || key > last) return new Map<number, string[]>();
    previous = key;
    const colors: string[] = [];
    for (let j = 0; j < 12; j++) {
      const value = data.int(p + 10 + i * 54 + j * 4) >>> 0;
      if (value >>> 24 !== 255) return new Map<number, string[]>();
      colors.push("#" + value.toString(16).slice(2));
    }
    palettes.set(key, colors);
  }
  return previous === last ? palettes : new Map<number, string[]>();
}

export function schemeColor(base: string, adjustment: number) {
  const amount = Math.min(100, adjustment & 127);
  return base.replace(/[0-9a-f]{2}/gi, channel => {
    const value = parseInt(channel, 16);
    const adjusted = adjustment & 128 ? value * (100 - amount) / 100 : value + (255 - value) * amount / 100;
    return Math.floor(adjusted).toString(16).padStart(2, "0");
  });
}

/** A nonzero high byte denotes an explicit ARGB value. Only palette
 * references move opacity to byte one and use byte two for shading. */
export function inkOpacity(ink: number) {
  return ((ink >>> 24) || ((ink >>> 8) & 255)) / 255;
}

export function printColor(ink: number, { palette, theme }: { palette: string[]; theme: string }) {
  if (ink >>> 24) return "#" + (ink & 0xffffff).toString(16).padStart(6, "0");
  const slot = ink & 15;
  if (!(ink & 0xff00) || slot < 1 || slot > 12) return "#171717";
  const base = palette[slot - 1] ?? (slot === 1 ? "#000000" : slot === 2 ? "#ffffff" : slot === 10 ? theme : "#171717");
  return schemeColor(base, (ink >>> 16) & 255);
}
