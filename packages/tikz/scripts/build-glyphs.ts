/**
 * Writes src/glyphs.ts: outlines and TeX metrics of the characters labels may use, taken from the fonts KaTeX ships.
 * Run `npm run glyphs -w @chalklee/tikz` after changing the character lists or updating KaTeX.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const katex = join(dirname(createRequire(import.meta.url).resolve("katex/package.json")));
const metrics = (await import(pathToFileURL(join(katex, "src/fontMetricsData.js")).href)).default as Record<string, Record<string, number[]>>;

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const codes = (text: string) => [...text].map(c => c.codePointAt(0)!);
const ASCII = range(0x21, 0x7e);
const LETTERS = [...range(0x41, 0x5a), ...range(0x61, 0x7a)];
const GREEK = [...range(0x3b1, 0x3c9), 0x3d1, 0x3d5, 0x3d6, 0x3f1, 0x3f5];
const FONTS: Record<string, number[]> = {
  "Main-Regular": [...ASCII, ...codes("ΓΔΘΛΞΠΣΥΦΨΩ°±·×÷–—‘’“”…′∂∅∇∈∉∋−∓∗∘∙√∝∞∠∣∥∧∨∩∪∫∼≃≅≈≠≡≤≥≪≫⊂⊃⊆⊇⊕⊖⊗⊘⊙⊥♠♡♢♣♭♮♯†‡ℓℏ˙⋅⋆⋮⋯⋱△▽◯←↑→↓↔⇐⇒⇔⇌⟵⟶⟹⟨⟩")],
  "Main-Bold": [...ASCII, ...codes("−×÷±")],
  "Main-Italic": ASCII,
  "Math-Italic": [...LETTERS, ...GREEK],
  "Size1-Regular": codes("∑∏∐∫∬∭∮⋂⋃"),
  "AMS-Regular": codes("∠∁∅∦∴∵∽≜⊮⋟⩽⩾■□▲△▼▽◊★✓↺↻")
};

interface Font { unitsPerEm: number; names: Record<number, string>; outline(code: number): string | undefined }

/** Reads the TrueType tables an outline needs; KaTeX's fonts have neither hinting nor variations to honour. */
function readFont(file: string): Font {
  const bytes = readFileSync(file), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at), i16 = (at: number) => view.getInt16(at), u32 = (at: number) => view.getUint32(at);
  const tables: Record<string, number> = {};
  for (let i = 0; i < u16(4); i++) { const at = 12 + i * 16; tables[bytes.toString("latin1", at, at + 4)] = u32(at + 8); }
  const { head, loca, glyf, cmap, name } = tables;
  const long = i16(head + 50) === 1;
  const offset = (glyph: number) => glyf + (long ? u32(loca + glyph * 4) : u16(loca + glyph * 2) * 2);

  const glyphs = new Map<number, number>();
  for (let t = 0; t < u16(cmap + 2); t++) {
    const at = cmap + u32(cmap + 4 + t * 8 + 4);
    if (u16(at) === 4) {
      const n = u16(at + 6) / 2, ends = at + 14, starts = ends + n * 2 + 2, deltas = starts + n * 2, ranges = deltas + n * 2;
      for (let s = 0; s < n; s++) for (let code = u16(starts + s * 2); code <= u16(ends + s * 2) && code < 0xffff; code++) {
        const shift = u16(ranges + s * 2);
        const raw = shift ? u16(ranges + s * 2 + shift + (code - u16(starts + s * 2)) * 2) : code;
        const glyph = raw ? (raw + i16(deltas + s * 2)) & 0xffff : 0;
        if (glyph && !glyphs.has(code)) glyphs.set(code, glyph);
      }
    } else if (u16(at) === 12) {
      for (let g = 0; g < u32(at + 12); g++) {
        const from = at + 16 + g * 12;
        for (let code = u32(from); code <= u32(from + 4); code++) if (!glyphs.has(code)) glyphs.set(code, u32(from + 8) + code - u32(from));
      }
    }
  }

  type Dot = { x: number; y: number; on: boolean };
  const contours = (glyph: number): Dot[][] => {
    let at = offset(glyph);
    if (offset(glyph + 1) === at) return [];
    const count = i16(at); at += 10;
    if (count < 0) {
      const parts: Dot[][] = [];
      for (let flags = 0x20; flags & 0x20;) {
        flags = u16(at); const part = u16(at + 2); at += 4;
        const dx = flags & 1 ? i16(at) : view.getInt8(at), dy = flags & 1 ? i16(at + 2) : view.getInt8(at + 1);
        at += flags & 1 ? 4 : 2;
        if (flags & 0xc8) throw new Error(`${file}: scaled composite glyph ${glyph}`);
        parts.push(...contours(part).map(dots => dots.map(dot => ({ ...dot, x: dot.x + dx, y: dot.y + dy }))));
      }
      return parts;
    }
    const ends = range(0, count - 1).map(i => u16(at + i * 2)); at += count * 2;
    at += 2 + u16(at);
    const total = ends[count - 1] + 1, flags: number[] = [];
    while (flags.length < total) { const flag = bytes[at++]; flags.push(flag); if (flag & 8) for (let n = bytes[at++]; n > 0; n--) flags.push(flag); }
    const axis = (short: number, same: number) => {
      let value = 0;
      return flags.map(flag => {
        if (flag & short) value += flag & same ? bytes[at++] : -bytes[at++];
        else if (!(flag & same)) { value += i16(at); at += 2; }
        return value;
      });
    };
    const xs = axis(2, 16), ys = axis(4, 32);
    return ends.map((end, i) => range(i ? ends[i - 1] + 1 : 0, end).map(k => ({ x: xs[k], y: ys[k], on: !!(flags[k] & 1) })));
  };

  const middle = (a: Dot, b: Dot): Dot => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
  const spot = (dot: Dot) => `${Math.round(dot.x)} ${Math.round(dot.y)}`;
  const names: Record<number, string> = {};
  for (let i = 0; i < u16(name + 2); i++) {
    const at = name + 6 + i * 12, text = name + u16(name + 4) + u16(at + 10), raw = bytes.subarray(text, text + u16(at + 8));
    names[u16(at + 6)] ??= (u16(at) === 1 ? raw.toString("latin1") : Buffer.from(raw).swap16().toString("utf16le"));
  }
  return {
    unitsPerEm: u16(head + 18), names,
    outline(code) {
      const glyph = glyphs.get(code);
      if (glyph === undefined) return undefined;
      return contours(glyph).filter(dots => dots.length > 1).map(dots => {
        const first = dots.findIndex(dot => dot.on);
        const start = first >= 0 ? dots[first] : middle(dots[0], dots[dots.length - 1]);
        const rest = first >= 0 ? [...dots.slice(first + 1), ...dots.slice(0, first), start] : [...dots, start];
        let path = `M${spot(start)}`, control: Dot | undefined;
        for (const dot of rest) {
          if (dot.on) { path += control ? `Q${spot(control)} ${spot(dot)}` : `L${spot(dot)}`; control = undefined; }
          else { if (control) path += `Q${spot(control)} ${spot(middle(control, dot))}`; control = dot; }
        }
        if (control) path += `Q${spot(control)} ${spot(start)}`;
        return `${path}Z`;
      }).join("");
    }
  };
}

const lines: string[] = [];
for (const [font, wanted] of Object.entries(FONTS)) {
  const source = readFont(join(katex, `dist/fonts/KaTeX_${font}.ttf`));
  if (source.unitsPerEm !== 1000) throw new Error(`${font}: ${source.unitsPerEm} units per em`);
  console.log(font, JSON.stringify({ copyright: source.names[0], license: source.names[13], url: source.names[14] }));
  const missing: string[] = [];
  lines.push(`  "${font}": {`);
  for (const code of [...new Set(wanted)]) {
    const path = source.outline(code), metric = metrics[font][code];
    if (path === undefined || !metric) { missing.push(String.fromCodePoint(code)); continue; }
    const [depth, height, italic, , width] = metric;
    lines.push(`    ${JSON.stringify(String.fromCodePoint(code))}: [${width}, ${height}, ${depth}, ${italic}, ${JSON.stringify(path)}],`);
  }
  lines.push("  },");
  if (missing.length) console.log(`  not in ${font}: ${missing.join(" ")}`);
}

const out = join(dirname(fileURLToPath(import.meta.url)), "../src/glyphs.ts");
writeFileSync(out, `// Generated by scripts/build-glyphs.ts from the fonts of KaTeX ${JSON.parse(readFileSync(join(katex, "package.json"), "utf8")).version}; do not edit. Their outlines stay under the SIL Open Font License, see glyphs-OFL.txt.

/** Width, height, depth and italic correction in em, then the outline in 1/1000 em with y pointing up. */
export type Glyph = readonly [width: number, height: number, depth: number, italic: number, path: string];
export type GlyphFont = ${Object.keys(FONTS).map(font => `"${font}"`).join(" | ")};

export const GLYPHS: Record<GlyphFont, Record<string, Glyph>> = {
${lines.join("\n")}
};
`);
