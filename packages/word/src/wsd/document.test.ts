import { describe, expect, it } from "vitest";
import { parseWsd } from "./document";
import { Binary } from "./binary";
import { framePadding, indentStyles, mixedLineHeight, paragraphMetrics } from "./metrics";
import { characterStyles, schemeColor } from "./styles";

const u16 = (value: number) => [value & 255, value >>> 8 & 255];
const i32 = (value: number) => [...u16(value), ...u16(value >>> 16)];
function line(text: string, objects: number[] = []) {
  const characters = text.replace(/[\x05\x06\x08]/g, "").length;
  return [...u16(1), ...i32(text.length), ...Buffer.from(text, "utf16le"), ...(characters ? [...u16(characters), ...u16(1)] : []), ...objects];
}
function original(...lines: number[][]) {
  const bytes = [0, ...Buffer.from("WSTUDIO7"), 8, 0, 2, 0, 1, ...Array(18).fill(0),
    0x80, 3, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, ...i32(lines.length),
    ...lines.flatMap(row => [...row, ...u16(0), ...u16(50), ...u16(150), ...i32(0), 0]), ...u16(65535), ...i32(0)];
  return Uint8Array.from([...bytes, ...i32(bytes.length + 8), ...i32(-1)]);
}
function styledOriginal(styles: number[], lines: [number, number[]][]) {
  const bytes = [...original().slice(0, 32), ...styles, ...u16(65535), ...u16(0x380), ...i32(1), ...u16(1), ...u16(1),
    ...u16(0), ...i32(lines.length), ...lines.flatMap(([key, row]) => [...row, ...u16(key), ...u16(50), ...u16(150), ...i32(0), 0]),
    ...u16(65535), ...i32(0)];
  return Uint8Array.from([...bytes, ...i32(bytes.length + 8), ...i32(-1)]);
}
const slot = (text: string, objects?: number[]) => [...u16(16), ...i32(1), ...line(text, objects), ...u16(0), ...u16(65535), ...u16(0)];

describe("EE originals", () => {
  it("matches text sections to their own paper, paints a facing grid and reuses the master", () => {
    const dictionary = [...u16(1), ...u16(0), ...u16(0), 1, 0, 0, 0, 0, 0xe4, 0];
    const canvas = [...u16(1), ...u16(0x2020), ...u16(65535), ...u16(16), ...Array(22).fill(0), ...i32(1),
      ...u16(0x3109), 7, 0, 2, 4, ...u16(65535), ...u16(0x6002), 0, ...u16(2), ...i32(0), ...i32(0), ...i32(4000), ...i32(4000),
      0, ...i32(0x3f800000), 4, 4, ...u16(0xff0a), ...i32(40), ...i32(0), 0];
    const master = (key: number, height: number) => [...u16(key), ...u16(0x2080), ...i32(84000), ...i32(height),
      ...i32(6000), ...i32(7000), ...i32(12000), ...i32(9000), ...u16(1200), ...u16(1200), ...canvas, ...u16(key === 5 ? 768 : 512), ...canvas, ...(key === 5 ? [...u16(0), ...canvas] : [])];
    const section = (key: number, start: number) => [...u16(start ? 0 : 3), ...u16(0x2001), ...Array(12).fill(0),
      ...u16(key), ...Array(8).fill(0), ...u16(start), ...u16(0x2020), ...u16(65535), ...Array(65).fill(0),
      ...original(line(""), line("条目\t1")).slice(32, -8)];
    const input = [...original().slice(0, 32), ...dictionary, ...master(2, 118800), ...master(5, 108000),
      ...section(5, 0), ...section(2, 1), ...section(2, 3)];
    const bytes = Uint8Array.from([...input, ...i32(input.length + 8), ...i32(-1)]);
    const source = bytes.slice(), doc = parseWsd(bytes);
    expect(bytes).toEqual(source);
    expect(doc.sections).toHaveLength(3);
    expect(doc.sections.map(s => s.pageNumberStart)).toEqual([undefined, 1, 3]);
    expect(doc.sections.map(s => Math.round(s.page.height))).toEqual([1020, 1123, 1123]);
    expect(doc.sections.map(s => s.blocks.length)).toEqual([1, 1, 1]);
    expect(doc.sections[0].blocks[0]).toMatchObject({ print: { blankLines: 1 } });
    expect(doc.assets).toHaveLength(5);
    const cover = doc.sections[0].paperArt!;
    expect(cover.first).toBeDefined();
    expect(new Set([cover.first!.asset, cover.odd!.asset, cover.even!.asset]).size).toBe(3);
    const art = doc.sections[1].paperArt!;
    expect(art.mirror).toBe(true);
    expect(art.first).toBeUndefined();
    expect(doc.sections[2].paperArt).toEqual(art);
    expect(art.odd!.asset).not.toBe(art.even!.asset);
    const svg = new TextDecoder().decode(doc.assets[art.even!.asset].bytes);
    expect(svg).toContain("M1000 0V4000");
    expect(svg).toContain("M0 3000H4000");
  });
  it("reads per-question answer areas and a page number on otherwise blank stationery", () => {
    const record = (id: number, height: number) => [...u16(id), ...u16(7), ...Array(7).fill(0), ...u16(100),
      ...Array(6).fill(0), ...u16(1), ...u16(height), ...u16(100)];
    const spaces = [...u16(2), ...u16(12), ...record(7, 500), ...record(12, 100)];
    const styles = [...u16(2), ...u16(1), ...u16(0), 1, 8, 4, 1, 0, 0xe4, 0, ...u16(1), 1, 11, 4, 0, 0, 0xe4, 0];
    const blank = [...u16(0x2020), ...u16(65535), ...u16(16), ...Array(26).fill(0)];
    const paper = [...u16(2), ...u16(0x2080), ...[84000, 118800, 8000, 8000, 8000, 8000].flatMap(i32),
      ...u16(1200), ...u16(1200), ...u16(1), ...blank, ...Array(48).fill(0), ...u16(1), ...blank, ...Array(23).fill(0),
      ...[0x26, 0, 20, 50, 0xfeff].flatMap(u16), 255, 4, ...Buffer.from("第#n页", "utf16le")];
    const section = [...u16(1), ...u16(0x2001), ...Array(12).fill(0), ...u16(2), ...Array(10).fill(0), ...blank, ...Array(37).fill(0)];
    const row = (text: string, id?: number) => [...line(text), ...u16(id ? 0 : 1), ...u16(50), ...u16(200),
      ...i32(0), ...(id ? [2, ...u16(id)] : [0])];
    const raw = [...original().slice(0, 32), ...spaces, ...styles, ...paper, ...section,
      ...original(line("x"), line("x"), line("x")).slice(32, 48), ...row("甲", 7), ...row(""), ...row("乙", 12), ...u16(65535), ...i32(0)];
    const doc = parseWsd(Uint8Array.from([...raw, ...i32(raw.length + 8), ...i32(-1)]));
    expect(doc.sections[0].blocks).toMatchObject([
      { marker: "1．" }, { marker: "2．", print: { blankLines: 1, answerHeight: 140, blankHeight: 140 } }
    ]);
    expect(doc.sections[0].footer[0]).toMatchObject({ inlines: [{ text: "第" }, { kind: "page-number" }, { text: "页" }] });
    expect(doc.assets).toHaveLength(0);
    for (const [flags, odd, even] of [[0x06, "left"], [0x46, "right"], [0x66, "left", "right"], [0x86, "right", "left"]] as const) {
      const copy = Uint8Array.from([...raw, ...i32(raw.length + 8), ...i32(-1)]);
      const footerAt = 32 + spaces.length + styles.length + paper.length - 20;
      copy[footerAt] = flags;
      const printed = parseWsd(copy).sections[0];
      expect(printed.footer[0]).toMatchObject({ kind: "paragraph", style: { align: odd } });
      if (even) expect(printed.evenFooter?.[0]).toMatchObject({ kind: "paragraph", style: { align: even } });
      else expect(printed.evenFooter).toBeUndefined();
    }
  });
  it("reads sparse indents, relative leading and absolute pitch without guessing missing styles", () => {
    const bytes = Uint8Array.from([...original().slice(0, 32), ...u16(2), ...u16(9), ...u16(0), 0,
      ...u16(9), 0b11011, ...u16(-200), ...u16(127), ...u16(-50), ...u16(0)]);
    const data = new Binary(bytes);
    const { table } = indentStyles(data, bytes.length, new Set([9]));
    expect(paragraphMetrics(16, 125, table.get(9))).toEqual({
      indent: 32, left: 48, right: 0, before: 8, after: 0, linePixels: 20
    });
    expect(paragraphMetrics(16, -2540).linePixels).toBe(24);
    expect(paragraphMetrics(16, 100, undefined, 50).linePixels).toBe(24);
    expect(paragraphMetrics(16, 200, undefined, 50).linePixels).toBe(32);
    expect(paragraphMetrics(16, 0, undefined, -1270).linePixels).toBe(28);
    expect(indentStyles(data, bytes.length - 1, new Set([9])).table.size).toBe(0);
    expect(indentStyles(data, bytes.length, new Set([8])).table.size).toBe(0);
  });
  it("reserves both sides of the baseline for a leader and its neighboring typeface", () => {
    expect(mixedLineHeight(14, 21, 760, 240)).toBeCloseTo(2240 * 96 / 10160);
    expect(mixedLineHeight(14, 21, 1005, 216)).toBe(21);
    expect(mixedLineHeight(14, 21, NaN, NaN)).toBe(21);
  });
  it("reserves only the uncovered ascent or descent around a numbered frame", () => {
    expect(framePadding(24, 18, 16, 24, .75)).toEqual({ top: 0, bottom: 2 });
    expect(framePadding(32, 21, 16, 24, .75)).toEqual({ top: 0, bottom: 0 });
    expect(framePadding(24, 13, 16, 24, .75)).toEqual({ top: 3, bottom: 0 });
    expect(mixedLineHeight(14, 28, 760, 240, 7)).toBe(28);
  });
  it("resolves font emphasis and every named color scheme independently of the direct text style", () => {
    const colors = (key: number, accent: number) => [...u16(key), ...i32(0), ...Array.from({ length: 12 }, (_, i) =>
      i === 0 ? 0xff000000 : i === 9 ? accent : 0xffffffff).flatMap(i32)];
    const bytes = Uint8Array.from([...original().slice(0, 32), ...u16(4),
      ...u16(0), ...u16(0x1800), ...u16(0), ...u16(1), ...i32(0),
      ...u16(4), ...u16(0x22), ...u16(1), ...i32(0x11002), ...i32(1200), ...u16(0),
      ...u16(2), ...u16(3), ...colors(0, 0xfff79646), ...colors(3, 0xff306080)]);
    const { fonts, runs, palettes } = characterStyles(new Binary(bytes), bytes.length);
    expect(fonts.get(4)).toMatchObject({ italic: true, bold: true, underline: true, size: 16 });
    expect(runs.get(4)).toEqual({ italic: true, underline: true, size: 16 });
    expect(schemeColor(palettes.get(0)![9], 0x84)).toBe("#ed9043");
    expect(schemeColor(palettes.get(3)![9], 50)).toBe("#97afbf");
  });
  it("reads the origin side, axis legends and pen pattern of a coordinate drawing", () => {
    const float = (n: number) => { const b = Buffer.alloc(4); b.writeFloatLE(n); return [...b]; };
    const labels = ["O", "u", "v"].flatMap(name => [...u16(8), ...i32(1), ...line(name), ...u16(0), ...u16(65535), 0, 0]);
    const canvas = [0x20, 0x20, 255, 255, 16, 0, ...Array(22).fill(0), ...i32(2)];
    const axes = [...u16(0x320b), 183, 0, 7, 4, ...u16(65535), ...u16(0x5006), 0, ...u16(3),
      ...[0, 0, -6000, -4000, 6000, 4000].flatMap(i32), ...Array(27).fill(0), ...u16(120), ...Array(44).fill(0),
      ...u16(39), ...[350, 400, 800, 0, -400, 0].flatMap(float), 7, ...labels];
    const stroke = [...u16(0x330f), 207, 16, 7, 4, ...u16(65535), ...i32(0xffff0000), ...i32(3), ...i32(120),
      0, ...u16(1), ...i32(1), ...u16(0x4701), 0, ...u16(2), ...[0, 0, 5000, -2200].flatMap(i32), 100];
    const model = parseWsd(original(line("图"), line("\x08", [64, 0, 0, 0, 0, 0, ...canvas, ...axes, ...stroke])));
    const svg = new TextDecoder().decode(model.assets[0].bytes);
    expect(svg).toMatch(/<text x="350"[^>]*>O<\/text>/);
    expect(svg).toContain(">u</text>");
    expect(svg).toContain(">v</text>");
    expect(svg).toContain('stroke="#ff0000"');
    expect(svg).toContain("stroke-dasharray");
  });
  it("reads nested equations at their text offsets, without changing the source", () => {
    const power = [...u16(0x16), ...u16(1), 0x41, 0, 1, ...slot("2")];
    const fraction = [...u16(0x11), ...u16(1), 0, 0, 2, ...slot("1"), ...slot("x\x08", power)];
    const data = original(line("求值：\x08。", fraction), line("第二行"));
    const copy = data.slice();
    const doc = parseWsd(data);
    expect(data).toEqual(copy);
    expect(doc.sections[0].blocks).toMatchObject([
      { inlines: [{ text: "求值：" }, { kind: "math", latex: "\\frac{1}{x^{2}}", mathml: expect.stringContaining("<msup>") }, { text: "。" }] },
      { inlines: [{ text: "第二行" }] }
    ]);
  });
  it("escapes markup from math slots and signals unsupported objects in place", () => {
    const root = [...u16(0x12), ...u16(1), 1, 3, 1, ...slot("<a&>")];
    const doc = parseWsd(original(line("\x08", root), line("甲\x08乙", [99,0,1,0,0,0,0]), line("丙")));
    expect(doc.sections[0].blocks).toMatchObject([
      { inlines: [{ mathml: expect.stringContaining("&lt;") }] },
      { inlines: [{ text: expect.stringMatching(/甲.*待核对.*乙/) }] },
      { inlines: [{ text: "丙" }] }
    ]);
  });
  it("preserves a drawing as an image at the original paragraph", () => {
    const canvas = [0x20,0x20,255,255,16,0,...Array(22).fill(0),...i32(1)];
    const path = [15,51,255,0,7,4,255,255,1,255,...Array(6).fill(0),...i32(100),...i32(0),0,...u16(1),...i32(1),
      1,71,0,...u16(2),...i32(0),...i32(0),...i32(12000),...i32(3000),100];
    const doc = parseWsd(original(line("如图"), line("\x08", [64,0,0,0,0,0,...canvas,...path])));
    expect(doc.sections[0].blocks[1]).toMatchObject({ inlines: [{ kind: "image", asset: 0 }] });
    expect(new TextDecoder().decode(doc.assets[0].bytes)).toContain("M0,0L12000,3000");

    const note = original(line("下一份试卷\x08", [0x81, ...Array(9).fill(0), ...canvas, ...path]));
    const styles = [...u16(1), ...u16(0), ...u16(0), 1, 0, 0, 0, 0, 0xe4, 0];
    const bytes = [...note.slice(0, 32), ...styles, ...u16(65535), ...note.slice(32, -8)];
    const title = parseWsd(Uint8Array.from([...bytes, ...i32(bytes.length + 8), ...i32(-1)]));
    expect(title.sections[0].blocks).toMatchObject([
      { styleId: "ee-prose", inlines: [{ text: "下一份试卷" }] },
      { styleId: "ee-prose", inlines: [{ kind: "image" }] }
    ]);
  });
  it("keeps vertical merges and decimal text in older WSTUDIO table documents", () => {
    const cell = (text: string, x: number, y: number, end: number) => [
      ...u16(0), ...i32(1), ...line(text), ...u16(0), ...u16(50), ...u16(100), ...i32(0), 0,
      ...u16(65535), 0, 0, 0, ...u16(x), ...u16(y), ...u16(x + 1), ...u16(end), ...u16(1)
    ];
    const table = [...u16(0), ...i32(1), ...u16(6), ...u16(80), ...i32(3), ...u16(2), ...u16(2),
      ...cell("甲", 0, 0, 2), ...cell("数值", 1, 0, 1), ...cell("1.20", 1, 1, 2), ...u16(65535)];
    const bytes = original(table, line("表后文字"));
    bytes[8] = 0x35;
    const doc = parseWsd(bytes);
    expect(doc.sections[0].blocks).toMatchObject([
      { kind: "table", rows: [[{ merge: "start" }, { span: 1 }], [{ merge: "continue" }, { blocks: [{ inlines: [{ text: "1.20" }] }] }]] },
      { inlines: [{ text: "表后文字" }] }
    ]);
    table[10] = 1;
    expect(() => parseWsd(original(table))).toThrow("EE 文档");
  });
  it("applies exponents to a whole preceding expression and preserves integral limits", () => {
    const pair = [...u16(0x13), ...u16(1), 0xc4, 0x44, 1, ...slot("x+1")];
    const power = [...u16(0x16), ...u16(1), 0x41, 0, 1, ...slot("2")];
    const integral = [...u16(0x19), ...u16(1), 0xc3, 0x1c, 3, ...slot("2"), ...slot("1"), ...slot("x")];
    expect(parseWsd(original(line("\x08\x08", [...pair, ...power]), line("\x08", integral))).sections[0].blocks).toMatchObject([
      { inlines: [{ latex: "{\\left(x+1\\right)}^{2}", mathml: expect.stringContaining("<msup>") }] },
      { inlines: [{ latex: "\\int_{1}^{2} x" }] }
    ]);
  });
  it("rejects unrelated, truncated and inconsistent documents instead of importing empty text", () => {
    const bytes = original(line("练习"));
    for (const input of [new Uint8Array(120), bytes.slice(0, -1), original([0,0,...i32(0x7fffffff)])])
      expect(() => parseWsd(input)).toThrow("EE 文档");
  });

  it("reads inline table captions, multiple figures per cell and the following paragraph", () => {
    const drawing = [
      ...u16(0x40), ...i32(0), ...u16(0x2020), ...u16(65535), ...u16(16), ...Array(22).fill(0), ...i32(1),
      ...u16(0x330f), 207,16,7,132,255,255, ...u16(0xff01), ...Array(6).fill(0), ...i32(80), 0, ...u16(1), ...i32(1),
      ...u16(0x4701), 0, ...u16(2), ...i32(2000), ...i32(100), ...i32(9000), ...i32(8000), 100
    ];
    const cell = [...u16(0), ...i32(1), ...line("\x08\x08", [...drawing, ...drawing]),
      ...u16(0), ...u16(50), ...u16(100), ...i32(0), 0, ...u16(65535), 0,0,0, ...i32(0), ...u16(1), ...u16(1), ...u16(0)];
    const table = [...u16(0x50), ...i32(1), ...u16(1), ...u16(1), ...cell, ...u16(65535)];
    const caption = [...u16(0), ...i32(3), ...Buffer.from("甲\x06乙", "utf16le"), ...u16(2), ...u16(1), ...table];
    const doc = parseWsd(original(caption, line("下一段")));
    expect(doc.assets).toHaveLength(2);
    expect(doc.sections[0].blocks).toMatchObject([
      { inlines: [{ text: "甲" }] },
      { rows: [[{ blocks: [{ inlines: [{ kind: "image", asset: 0 }, { kind: "image", asset: 1 }] }] }]] },
      { inlines: [{ text: "乙" }] }, { inlines: [{ text: "下一段" }] }
    ]);
  });

  it("lays out a two-sided blank form on its bound paper with shared registration coordinates", () => {
    const dictionary = [...u16(1), ...u16(0), ...u16(0), 1, 0, 0, 0, 0, 0xe4, 0];
    const paper = (key: number, width: number) => [...u16(key), ...u16(0x2080), ...i32(width), ...i32(110000),
      ...[3000, 5000, 7000, 5000].flatMap(i32), ...u16(1200), ...u16(1200)];
    const canvas = (count: number) => [...u16(1), ...u16(0x2020), ...u16(65535), ...u16(16), ...Array(22).fill(0), ...i32(count)];
    const cell = [...u16(0x330f), 207, 16, 7, 4, ...u16(65535), ...i32(0xffff0000), ...i32(0), ...i32(80),
      0, ...u16(1), ...i32(1), ...u16(0x4281), 0, ...u16(2), ...[0, 0, 2400, 1100].flatMap(i32), ...Array(5).fill(0)];
    const label = (text: string) => [...u16(0x3908), 7, 16, 0, 4, ...u16(65535), ...u16(0xa002), ...Array(5).fill(0),
      ...i32(1220), ...i32(560), ...Array(15).fill(0), ...line(text)];
    const input = [...original().slice(0, 32), ...dictionary, ...paper(0, 80000), ...canvas(0),
      ...paper(3, 160000), ...canvas(2), ...cell, ...label("X"), ...u16(512), ...canvas(1), ...label("Y"),
      ...u16(1), ...u16(0x2001), ...Array(12).fill(0), ...u16(3), ...Array(10).fill(0),
      ...u16(0x2020), ...u16(65535), ...Array(65).fill(0), ...original(line("")).slice(32, -8)];
    const bytes = Uint8Array.from([...input, ...i32(input.length + 8), ...i32(-1)]);
    const before = bytes.slice(), doc = parseWsd(bytes), section = doc.sections[0];
    expect(bytes).toEqual(before);
    expect(section.page.width).toBeCloseTo(160000 * 96 / 10160);
    expect(section.page.height).toBeCloseTo(110000 * 96 / 10160);
    expect(section.page).toMatchObject({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(section.blocks).toMatchObject([{ inlines: [{ asset: 0 }] }, { pageBreakBefore: true, inlines: [{ asset: 1 }] }]);
    const [front, back] = doc.assets.map(a => new TextDecoder().decode(a.bytes));
    const bounds = (svg: string) => svg.match(/viewBox="([^"]+)"/)![1].split(" ").map(Number).map(Math.round);
    expect(bounds(front)).toEqual([-3000, -5000, 160000, 110000]);
    expect(bounds(back)).toEqual([-7000, -5000, 160000, 110000]);
    expect(front).toMatch(/<text x="1200" y="550"[^>]*font-size="1020"[^>]*>X<\/text>/);
    expect(back).toMatch(/<text x="1220" y="560"[^>]*>Y<\/text>/);
  });

  it("uses the master pages of a blank form without copying unused masters into ordinary text", () => {
    const master = (label: string) => [
      ...u16(1200), ...u16(1), ...u16(0x2020), ...u16(65535), ...u16(16), ...Array(22).fill(0), ...i32(1),
      ...u16(0x3908), 7,16,0,4,255,255, ...u16(0xa004), 0, ...u16(2), ...i32(0), ...i32(0), ...i32(45000), ...i32(3200),
      ...Array(7).fill(0), ...u16(7), ...u16(0), ...i32(1), ...line(label), ...u16(0), ...u16(25), ...u16(100), ...i32(0), 0,
      ...u16(65535), ...u16(0), ...u16(400), ...u16(200), ...Array(16).fill(0)
    ];
    const form = (body: string) => {
      const base = original(line(body));
      const bytes = [...base.slice(0, 32), ...master("第 1 页 <姓名>"), ...master("第 2 页"), ...base.slice(32, -8)];
      return parseWsd(Uint8Array.from([...bytes, ...i32(bytes.length + 8), ...i32(-1)]));
    };
    const sheets = form("");
    expect(sheets.assets).toHaveLength(2);
    expect(new TextDecoder().decode(sheets.assets[0].bytes)).toContain("第 1 页 &lt;姓名&gt;");
    expect(sheets.sections[0].blocks[1]).toMatchObject({ pageBreakBefore: true });
    expect(form("讲义正文").assets).toHaveLength(0);
  });

  it("preserves indexed roots, sums, accents, pinyin and short script records", () => {
    const root = [...u16(0x12), ...u16(0), 2,3,2, ...slot("3"), ...slot("x")];
    const sum = [...u16(0x19), ...u16(0), 131,3,3, ...slot("n"), ...slot("i=1"), ...slot("i")];
    const accent = [...u16(0x22), ...u16(0), ...u16(1), ...u16(122), ...u16(0xf026)];
    const pinyin = [...u16(0x1e), ...u16(0), 3,0,1, ...slot("shū"), ...u16(0x4e66)];
    const script = [...u16(0x21), ...u16(0), 3,2];
    const doc = parseWsd(original(line("\x08\x08\x08\x08x\x08", [...root, ...sum, ...accent, ...pinyin, ...script])));
    expect(doc.sections[0].blocks[0]).toMatchObject({ inlines: [
      { latex: "\\sqrt[3]{x}", mathml: expect.stringContaining("<mroot>") },
      { latex: "\\sum_{i=1}^{n} i" }, { latex: "\\bar{z}" },
      { latex: "\\overset{\\text{shū}}{\\text{书}}" }, { latex: "x_{3}" }
    ] });
  });

  it("keeps nested electron dots, pairs on all sides and the orientation of mixed marks editable", () => {
    const grid = (size: number, labels: number[][], positions: number[]) =>
      [...u16(0x1d), ...u16(0), size, 0x50, labels.length, ...labels.flat(), ...u16(positions.length), ...positions.flatMap(u16)];
    const hydrogen = grid(0x12, [slot("H")], [0x8000, 0x0110]);
    const molecule = grid(0x23, [slot("\x08", hydrogen), slot("Cl")], [0x8000, 0x8113, 0x0230, 0x1103]);
    const mixed = grid(0x11, [slot("S")], [0x8044]);
    const doc = parseWsd(original(line("\x08和\x08", [...molecule, ...mixed])));
    expect(doc.sections[0].blocks[0]).toMatchObject({ inlines: [
      { latex: "\\mathrm{H}{\\cdot}{\\cdot}\\underset{{\\cdot}{\\cdot}}{\\overset{{\\cdot}{\\cdot}}{\\mathrm{Cl}}}{:}",
        mathml: expect.stringContaining('<munder><mover><mi mathvariant="normal">Cl</mi><mo>⋅⋅</mo></mover><mo>⋅⋅</mo></munder>') },
      { text: "和" },
      { latex: "\\begin{smallmatrix}{\\times}\\\\{\\cdot}\\end{smallmatrix}\\overset{{\\cdot}{\\times}}{\\mathrm{S}}" }
    ] });
  });

  it("keeps a label for unsupported electronic notation without losing the next expression", () => {
    const sites = [...u16(0x1d), ...u16(0), 36,80,2, ...slot("C"), ...slot("O"), ...u16(1), ...u16(0x8000)];
    const equation = [...u16(0x12), ...u16(0), 1,3,1, ...slot("9")];
    const doc = parseWsd(original(line("甲\x08乙\x08", [...sites, ...equation])));
    expect(doc.sections[0].blocks[0]).toMatchObject({ inlines: [
      { text: "甲" }, { text: expect.stringMatching(/待核对.*C、O.*乙/) }, { latex: "\\sqrt{9}" }
    ] });
  });

  it("reads the marked answers of early choice controls after their options without dropping punctuation", () => {
    const styles = [...u16(3), ...u16(2), ...u16(0), 1, 0xe4, 0,
      ...u16(1), 0x81, 2, 0, 0x88, ...u16(1), ...u16(2), 0x81, 2, 0, 8];
    const key = [...u16(0x26), ...i32(0), 3, 32, 3, 2, ...Buffer.from("ABCAC", "utf16le")];
    const option = [...u16(0x27), ...i32(0)];
    const row = (id: number, body: number[]) => [...body, ...u16(id), ...u16(50), ...u16(150), ...u16(65535)];
    const data = Uint8Array.from([0, ...Buffer.from("WSTUDIO"), 0x2a, 7, 9, 1, 0, 1, ...Array(18).fill(0),
      ...styles, ...u16(65535), ...u16(0x380), ...i32(1), ...u16(1), ...u16(1), ...u16(0), ...i32(3),
      ...row(1, line("请选择\x08。", key)), ...row(2, line("\x08甲\x08乙\x08丙", [...option, ...option, ...option])),
      ...row(0, line("后记")), ...u16(65535), ...i32(0), ...i32(0x2300b7), ...i32(0xb7006e)]);
    expect(parseWsd(data).sections[0].blocks).toMatchObject([
      { marker: "1．", inlines: [{ text: "请选择" }, { text: "（　　）。" }] },
      { inlines: [{ text: "A．甲　B．乙　C．丙" }] },
      { marker: "【答案】", inlines: [{ text: "AC" }] },
      { inlines: [{ text: "后记" }] }
    ]);
  });

  it("keeps a soft break, a tab and non-centered scripts aligned in the same paragraph", () => {
    const scripts = [...u16(0x16), ...u16(0), 0xd3, 0x20, 3, ...slot("v"), ...slot("2"), ...slot("1")];
    const text = "甲\n\t=\x08";
    const body = [...u16(1), ...i32(text.length), ...Buffer.from(text, "utf16le"), ...u16(2), ...u16(1), ...i32(0), ...scripts];
    const data = original(body, line("下一段"));
    data[8] = 0x32;
    expect(parseWsd(data).sections[0].blocks).toMatchObject([
      { inlines: [{ text: "甲\n\t=" }, { latex: "v_{1}^{2}", mathml: expect.stringContaining("<msubsup>") }] },
      { inlines: [{ text: "下一段" }] }
    ]);
  });

  it("uses the grid geometry after the last cell without swallowing the following paragraph", () => {
    const cell = (col: number, value: string) => [...u16(0), ...i32(1), ...line(value), ...u16(0), ...u16(50), ...u16(100),
      ...i32(0), 0, ...u16(65535), 0, 0, 0, ...u16(col), ...u16(0), ...u16(col + 1), ...u16(1), ...u16(0)];
    const grid = [...u16(0x50), ...i32(2), ...u16(2), ...u16(1), ...cell(0, "甲"), ...cell(1, "乙"), ...i32(0),
      ...u16(800), ...u16(200), ...u16(800), ...u16(200), ...u16(0), ...i32(10160), ...i32(20320), ...i32(5080), ...u16(65535)];
    const doc = parseWsd(original(line("\x06", grid), line("接下文")));
    expect(doc.sections[0].blocks).toMatchObject([
      { kind: "table", width: 288, widths: [96, 192], rowProperties: [{ height: 48, heightRule: "atLeast" }] },
      { inlines: [{ text: "接下文" }] }
    ]);
  });

  it("restores Chinese section ordinals, centered titles and per-paper question numbering", () => {
    const markers = [...u16(2), ...u16(1), ...u16(0), 4, 2, ...u16(1), 0x46, ...u16(4), 128, 255, 254, 255, 1, ...u16(0x3001)];
    const style = (key: number, type: number, align: number, series = 0, marker = false) =>
      [...u16(key), marker ? 9 : 1, type, align, series, 0, 0xe4, 0, ...(marker ? u16(1) : [])];
    const dictionary = [...u16(4), ...u16(3), ...style(0, 0, 4), ...style(1, 0x12, 8), ...style(2, 16, 4, 0, true), ...style(3, 8, 4, 1)];
    const master = [...u16(0x2080), ...i32(84000), ...i32(118800), ...i32(8000), ...i32(8000), ...i32(8000), ...i32(8000),
      ...u16(1200), ...u16(1200), ...u16(1), ...u16(0x2020), ...u16(65535), ...i32(0)];
    const body = styledOriginal([...markers, ...dictionary, ...master], [
      [1, line("甲校期末考试")], [2, line("选择题")], [3, line("求和")], [2, line("填空题")], [3, line("作图")],
      [1, line("乙校期末考试")], [2, line("选择题")], [3, line("计算")]
    ]);
    const { blocks, page } = parseWsd(body).sections[0];
    expect(page.left).toBeCloseTo(75.59, 1);
    expect(blocks[0]).toMatchObject({ heading: 2, style: { align: "center" } });
    expect(blocks.map(b => b.kind === "paragraph" && b.marker)).toEqual([undefined, "一、", "1．", "二、", "2．", undefined, "一、", "1．"]);
  });

  it("keeps illustrated tutorial topics and their numbered instructions out of the question bank", () => {
    const markers = [...u16(2), ...u16(1), ...u16(0), 4, 2, ...u16(1), 0x86, ...u16(0), 130, ...u16(1)];
    const dictionary = [...u16(3), ...u16(2), ...u16(0), 1, 1, 8, 0, 0, 0xe4, 0, ...u16(1), 9, 8, 4, 1, 0, 0xe6, 0, ...u16(1),
      ...u16(2), 1, 9, 4, 0, 0, 0xe4, 0];
    const doc = parseWsd(styledOriginal([...markers, ...dictionary], [[0, line("画图教程")], [1, line("调整尺寸")], [2, line("1. 选中图片")]]));
    expect(doc.sections[0].blocks).toMatchObject([{ heading: 1 }, { heading: 3, marker: "1．" }, { styleId: "ee-prose" }]);
  });

  it("tracks native math faces and ruled fields without splitting editable prose", () => {
    const fonts = [...u16(3), ...u16(0), ...u16(0x0800), ...u16(0), ...u16(1),
      ...u16(1), ...u16(0), ...u16(1), ...u16(2), ...u16(2), ...u16(0), ...i32(0x40000),
      ...u16(3), ...u16(4), ...u16(0), ...i32(0xff336699), ...u16(1), ...Array(11).fill(0), ...i32(-1)];
    const dictionary = [...u16(1), ...u16(0), ...u16(0), 1, 8, 0, 0, 0, 0xe4, 0];
    const paper = [...u16(2), ...u16(0x2080), ...[84000, 118800, 8000, 8000, 8000, 8000].flatMap(i32),
      ...u16(1200), ...u16(1200), ...u16(1), ...u16(0x2020), ...u16(65535), ...u16(16), ...Array(26).fill(0)];
    const field = [...u16(16), ...u16(1), ...u16(30), 1, ...u16(120), ...i32(1), ...u16(3), ...i32(0),
      ...u16(0), ...u16(65535), ...u16(0), ...u16(0)];
    const value = [...line("若a+2=\x08。").slice(0, -4), ...[1, 1, 4, 2, 1, 1].flatMap(u16), ...field];
    const bytes = styledOriginal([...fonts, ...dictionary, ...paper], [[0, value]]);
    const before = bytes.slice();
    const doc = parseWsd(bytes);
    expect(doc.sections[0].blocks[0]).toMatchObject({
      inlines: [{ text: "若a+2=", style: {} }, { text: "________。", style: {} }],
      print: { mathRuns: [{ inline: 0, start: 1, end: 5 }, { inline: 1, start: 0, end: 8, blank: { color: "#336699" } }] }
    });
    expect(bytes).toEqual(before);
  });

  it("reads emphasis across objects and separates printed labels split across font runs", () => {
    const fonts = [...u16(2), ...u16(0), ...u16(0x0800), ...u16(4), ...u16(1),
      ...u16(1), ...u16(0), ...u16(4), ...u16(2), ...u16(2), ...u16(0), ...u16(3), ...u16(4),
      ...u16(1), ...Array(11).fill(0), ...i32(-1)];
    const dictionary = [...u16(1), ...u16(0), ...u16(0), 1, 8, 0, 0, 0, 0xe4, 0];
    const labeled = [...line("A. 甲B. 乙").slice(0, -4), ...[1, 3, 1, 3].flatMap((len, i) => [...u16(len), ...u16(i % 2 ? 1 : 2)])];
    const root = [...u16(0x12), ...u16(0), 1, 3, 1, ...slot("2")];
    const styled = [...line("a\x08b").slice(0, -4), ...u16(2), ...u16(2), ...root];
    const doc = parseWsd(styledOriginal([...fonts, ...dictionary], [[0, labeled], [0, styled]]));
    expect(doc.sections[0].blocks).toMatchObject([
      { inlines: [{ text: "A" }, { text: ". 甲　" }, { text: "B" }, { text: ". 乙" }] },
      { inlines: [{ text: "a", style: { bold: true, italic: true } }, { latex: "\\sqrt{2}" }, { text: "b", style: { bold: true, italic: true } }] }
    ]);
  });

  it("reads compact paths on early presentation pages and rejects a truncated page", () => {
    const slide = (index: number) => [
      ...u16(0x2010), ...u16(4), ...Array(39).fill(0), ...u16(0x2020), ...u16(index),
      ...Array(10).fill(0), 5, 16, ...i32(1),
      ...u16(0x330f), 207, 16, 7, 4, ...u16(index), ...u16(0xff01), ...Array(6).fill(0), ...i32(80),
      2, ...u16(0x4702), 0, ...u16(2), ...i32(0), ...i32(0), ...i32(4000), ...i32(2000 + index), 100
    ];
    const data = Uint8Array.from([0, ...Buffer.from("WSTUDIO"), 11, 7, 6, 1, ...Array(20).fill(0),
      ...slide(0), ...slide(1), ...i32(0x2300b7), ...i32(0xb7006e)]);
    const doc = parseWsd(data);
    expect(doc.sections[0].blocks).toMatchObject([
      { inlines: [{ kind: "image" }] }, { pageBreakBefore: true, inlines: [{ kind: "image" }] }
    ]);
    expect(new TextDecoder().decode(doc.assets[1].bytes)).toContain("M0,0L4000,2001");
    expect(() => parseWsd(data.slice(0, -3))).toThrow("EE 文档");
  });
});
