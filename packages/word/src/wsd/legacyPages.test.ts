import { describe, expect, it } from "vitest";
import { Binary } from "./binary";
import { readStyleSheet } from "./styleSheet";
import { parseWsd } from "./document";

const word = (n: number) => [n & 255, n >>> 8 & 255];
const int = (n: number) => [...word(n), ...word(n >>> 16)];
const zeros = (n: number) => Array(n).fill(0);
const text = (s: string) => [...Buffer.from(s, "utf16le")];
const str = (s: string) => [255, 254, 255, s.length, ...text(s)];
const margins = [5000, 6000, 5000, 6000].flatMap(int);
const fonts = [...zeros(33), ...Array(18).fill(word(100)).flat(), ...zeros(22), ...word(1), ...word(500), ...zeros(9)];
const dictionaries = [...zeros(12), ...word(1), ...word(4), ...word(3), 3, ...word(0x1e0), 2, ...zeros(4)];
const line = (s: string) => [...word(0), ...int(s.length), ...text(s), ...s ? [...word(s.length), ...word(0)] : [],
  ...word(3), ...word(50)];

function dotCanvas(version: number, x = 300) {
  const role = version >= 0x0106060a ? word(65535) : [];
  return [...word(0x2020), ...role, ...zeros(10), ...word(0x1005), ...int(1),
    ...word(0x3109), 7, 0, 2, 4, ...role, ...word(0x6001), 0, ...word(1), ...int(x), ...int(400),
    ...int(-16777216), ...int(0), ...int(80), ...[0, 0, 1000, 900].flatMap(int)];
}

const guides = [...zeros(9), ...word(1), ...word(2), ...[150, 300, 400].flatMap(int)];

function groupedDrawing(version: number, type: number) {
  return [...word(type), ...type === 0x2040 ? word(0x2010) : [], ...int(0),
    ...version === 0x0106060a ? [...zeros(6), 2, ...text("插图")] : [], ...guides, ...word(1), ...dotCanvas(version)];
}

const running = (value: string) => [...word(0x180), ...int(1), ...word(1), ...word(1), ...word(0), ...int(1), ...line(value),
  ...[0, 0, 0, 1, 1, 0, 0].flatMap(word), 0, ...zeros(22), ...zeros(4)];

const counter = (flags: number) => [...word(6), flags, ...str("Test"), ...int(1200), 3, ...int(0), ...str(" 页"), ...str("第 ")];

function early(version: number, background = 0, count = 2, middle?: number[], variants: number[] = [], bits = 0) {
  const named = version === 0x0106060a;
  const roles = [...int(1), ...int(5), ...word(1), ...word(92), ...int(0x10005), ...int(0), 1, ...text("段"),
    ...word(1), ...word(3), ...int(0), ...int(10), ...word(1), ...word(1), ...int(0), ...int(5), ...int(3),
    ...word(7), ...int(0), ...int(0), 0];
  const page = (type: number, ...lines: string[]) => [
    ...word(type), ...int(1), ...named ? [...zeros(14), 2, ...text("页名")] : [],
    ...word(0x380), ...int(1), ...word(1), ...word(1), ...word(0), ...int(lines.length), ...lines.flatMap(line),
    ...[0, 0, 0, 1, 1, 0, 0].flatMap(word), 0, ...zeros(22)
  ];
  const paper = (width: number, n: number) => [...word(2), 0, ...int(width === 84000 ? bits : 0), ...int(width), ...int(118800), ...margins,
    ...int(2000), 4, 2, ...int(-16777216), ...zeros(12), ...width === 84000 ? [background, ...variants] : [0], ...word(n)];
  return Uint8Array.from([0, ...Buffer.from("WSTUDIO"), ...int(version), ...zeros(8),
    ...["标题", "作者", "", "", "", "", ""].flatMap(str), ...int(84000), ...int(118800), ...int(0), ...margins,
    ...zeros(named ? 5 : 0), ...fonts, ...named ? roles : [], ...dictionaries,
    ...(bits ? counter(0x19) : [...zeros(3), ...str(""), ...zeros(9), ...str("页眉"), ...str("")]), ...zeros(12), ...word(2),
    ...paper(84000, count), ...page(0x2001, "第一个段落", "第二个段落"), ...middle ?? page(0x2002, "下一页"),
    ...paper(65000, 1), ...page(0x2004, "另一种纸张"), ...zeros(28)]);
}

function single(version: number, span = 0, canvas = 0, content?: number[], graphic = false, bits = 0, format = 0) {
  const old = version < 0x01050005;
  const body = content ?? [
    ...word(canvas), ...word(0x380), ...int(2), ...word(1), ...word(2),
    ...old ? [8, ...int(2)] : [...word(0), ...int(2)], ...line("引言"), ...line("第二段"),
    span, ...word(0), 0,
    ...old ? [0] : [...word(0), ...int(1)], ...line("下一行"),
    0x33, ...[1, 1, 0, 0, 0].flatMap(word), 0,
    ...zeros(26), ...word(0), ...zeros(28)
  ];
  return Uint8Array.from([0, ...Buffer.from("WSTUDIO"), ...int(version), ...int(bits | (graphic ? 1 : 0)), ...zeros(4),
    ...Array(7).fill(str("")).flat(), ...int(80000), ...int(104000), ...word(1), ...int(4000), ...margins,
    ...int(-16777216), 3, 1, 0, 3, ...int(500), ...int(1000),
    ...counter(format), ...zeros(old ? 36 : 4),
    ...(version < 0x01060208 ? fonts.slice(0, -13) : fonts), ...dictionaries, ...body]);
}

function navigationSheet(version: number, truncated = false) {
  const canvas = (shapes: number[][]) => [...word(0x2020), ...word(65535), ...zeros(10), ...word(0x1005), ...int(shapes.length),
    ...shapes.flat(), ...[0, 0, 54000, 38000].flatMap(int)];
  const master = [...guides, ...word(1), ...canvas([]), ...word(0)];
  const paper = [...word(42), ...word(1), ...word(6), ...word(6), ...word(0x2081),
    ...[61000, 44000, 5000, 4000, 5000, 4000].flatMap(int), ...word(1200), ...word(1200),
    ...master, ...word(0), ...word(0), ...zeros(8), ...str(""), ...word(1), ...word(42), ...master, ...int(0)];
  const page = (layer: number[]) => [...word(0x2010), ...int(0), ...word(42), ...word(0),
    ...zeros(8), ...word(1), ...guides, ...word(1), ...layer];
  const child = (x: number) => [...word(0x3908), 7, 16, 0, 4, ...word(65535), ...word(0xa020), 0, ...word(2),
    ...[x, 100, x + 12000, 9600].flatMap(int), ...zeros(7), ...page(dotCanvas(version, x)),
    ...int(0xff01), ...int(0), ...int(80), ...int(0)];
  const cover = page(canvas([child(500), truncated ? child(17000).slice(0, -42) : child(17000)]));
  return Uint8Array.from([0, ...Buffer.from("WSTUDIO"), ...int(version), ...zeros(8), ...Array(8).fill(str("")).flat(),
    ...zeros(5), ...fonts.slice(0, -13), ...zeros(4), ...fonts.slice(-13), ...zeros(4), ...dictionaries, ...zeros(4), ...paper,
    ...zeros(16), ...word(2), ...cover, ...page(dotCanvas(version, 9100)), ...zeros(36), ...str("")]);
}

describe("early EE paper groups", () => {
  it.each([0x01000202, 0x01050005])("reads twin paper and the page label from the compact header in %i", version => {
    const open = (bits: number, format: number) => parseWsd(single(version, 0, 0, undefined, false, bits, format)).sections[0];
    const page = open(0x100, 0x19);
    expect(page.printPair).toMatchObject({ mirror: false, rule: { dash: 3 } });
    expect(page.pageNumberStart).toBe(6);
    expect(page.page.width - page.page.left - page.page.right).toBeCloseTo(33000 * 96 / 10160);
    expect(page.footer[0]).toMatchObject({
      printFolio: { edge: "bottom" }, style: { align: "center" },
      inlines: [{ text: "第 " }, { kind: "page-number" }, { text: " 页" }],
      textStyle: { font: "Test", size: 16, bold: true, italic: true }
    });
    expect(open(0x300, 0x99)).toMatchObject({ printPair: { mirror: true }, footer: [] });
    const mirror = open(0x200, 1);
    expect(mirror.printPair).toBeUndefined();
    expect(mirror.paperArt?.mirror).toBe(true);
    expect(mirror.firstFooter).toEqual([]);
  });

  it.each([0x01060509, 0x0106060a])("separates group parity from page extensions in %i", version => {
    const [a, b, c] = parseWsd(early(version, 0, 2, undefined, [], 0x32)).sections;
    expect(a).toMatchObject({ printPair: { mirror: true, rule: { dash: 4 } }, printPageParity: "even", pageNumberStart: 6 });
    expect(b.printPageParity).toBe("even");
    expect(b.pageNumberStart).toBeUndefined();
    expect(c.printPair).toBeUndefined();
    expect(c.printPageParity).toBeUndefined();
    expect(c.footer[0]).toMatchObject({ printFolio: { edge: "bottom" } });
  });

  it.each([0x0106070b, 0x0106080c])("resumes after nested slide frames and keeps their full pages in order in %i", version => {
    const bytes = navigationSheet(version);
    const doc = parseWsd(bytes);
    expect(doc.sections).toHaveLength(4);
    const pages = doc.sections.map(section => {
      const image = section.blocks[0];
      if (image.kind !== "paragraph" || image.inlines[0].kind !== "image") throw new Error("Expected a page image");
      return new TextDecoder().decode(doc.assets[image.inlines[0].asset].bytes);
    });
    expect(pages[0].match(/<image /g)).toHaveLength(2);
    for (const [index, x] of [500, 17000, 9100].entries()) expect(pages[index + 1]).toContain('cx="' + x + '"');
  });

  it.each([0x0106070b, 0x0106080c])("rejects a truncated nested slide before the last page in %i", version => {
    expect(() => parseWsd(navigationSheet(version, true))).toThrow("EE 文档");
  });

  it.each([0x01000202, 0x01000303, 0x01020104, 0x01050005, 0x01050206, 0x01060007, 0x01060208, 0x01060308])(
    "reads a single paper with compact cell spans in revision %i", version => {
      const bytes = single(version);
      expect(readStyleSheet(new Binary(bytes))?.table.get(3)?.spacing).toBe(version <= 0x01060007 ? 0x1e4 : 0x1e0);
      const doc = parseWsd(bytes);
      expect(doc.sections).toHaveLength(1);
      expect(doc.sections[0].blocks.map(b => b.kind === "paragraph" && b.inlines.map(i => i.kind === "text" ? i.text : "").join("")))
        .toEqual(["引言", "第二段", "下一行"]);
      expect(() => parseWsd(bytes.subarray(0,-1))).toThrow();
      expect(() => parseWsd(single(version, 1))).toThrow();
      expect(() => parseWsd(single(version, 0, 1))).toThrow();
    });

  it("moves old break marks forward and binds a continuation only to a preceding exercise", () => {
    const start = single(0x01060308, 0, 0, []).slice(0, -dictionaries.length);
    const styles = [...zeros(12), ...word(3), ...word(5),
      ...word(3), 0x80, 8, ...word(4), 0x81, ...word(0x41e4), 9, ...word(5), 0, ...zeros(4)];
    const rows = [[3, "题干"], [3, "续段"], [4, "结果"], [5, "分隔"], [3, "下一题"]] as const;
    const content = [...word(0), ...word(0x380), ...int(1), ...word(1), ...word(1),
      ...word(0), ...int(rows.length), ...rows.flatMap(([key, s]) => [...line(s).slice(0, -4), ...word(key), ...word(50)]),
      0x33, ...[1, 1, 0, 0, 0].flatMap(word), 0, ...zeros(22), ...word(0), ...zeros(28)];
    const bytes = Uint8Array.from([...start, ...styles, ...content]);
    const blocks = parseWsd(bytes).sections[0].blocks;
    expect(blocks.map(b => b.kind === "paragraph" && b.styleId)).toEqual([
      "ee-question", "ee-continuation", "ee-answer", "ee-prose", "ee-question"
    ]);
    expect(blocks.map(b => b.kind === "paragraph" && !!b.pageBreakBefore)).toEqual([false, false, false, true, false]);
    expect(blocks[0]).toMatchObject({ marker: "1．" });
    expect(blocks[4]).toMatchObject({ marker: "2．" });
  });

  it.each([0x01060509, 0x0106060a])("keeps paragraphs and successive papers in revision %i", version => {
    const bytes = early(version), source = bytes.slice();
    const doc = parseWsd(bytes);
    expect(bytes).toEqual(source);
    const blocks = doc.sections.flatMap(section => section.blocks);
    expect(blocks.map(b => b.kind === "paragraph" && b.inlines.map(i => i.kind === "text" ? i.text : "").join("")))
      .toEqual(["第一个段落", "第二个段落", "下一页", "另一种纸张"]);
    expect(blocks[0]).toMatchObject({ style: { align: "center" } });
    expect(doc.sections[0].page.width).toBeCloseTo(84000 * 96 / 10160);
    expect(doc.sections.at(-1)?.page.width).toBeCloseTo(65000 * 96 / 10160);
  });

  it.each([0x01060509, 0x0106060a])("reads successive drawing and text pages in revision %i", version => {
    for (const type of [0x2010, 0x2020, 0x2040]) {
      const middle = groupedDrawing(version, type);
      const doc = parseWsd(early(version, 0, 2, middle));
      expect(doc.sections.map(s => !!s.fullPageImages)).toEqual([false, true, false]);
      const image = doc.sections[1].blocks[0];
      if (image.kind !== "paragraph") throw new Error("Missing image");
      expect(image.printPageName).toBe(version === 0x0106060a ? "插图" : undefined);
      expect(doc.sections[0].blocks[0]).toMatchObject({ inlines: [{ text: "第一个段落" }] });
      expect(doc.sections[2].blocks[0]).toMatchObject({ inlines: [{ text: "另一种纸张" }] });
      expect(Buffer.from(doc.assets[0].bytes).toString()).toContain("<circle");
      expect(() => parseWsd(early(version, 0, 2, middle.slice(0, -1)))).toThrow();
    }
  });

  it.each([0x01060509, 0x0106060a])("binds guides, stationery and running text to each paper variant in revision %i", version => {
    const parts = ["首页", "正面", "背面"].flatMap((name, i) => [...guides, ...word(1), ...dotCanvas(version, 200 * (1 + i)),
      3, ...running(name), ...running(i === 0 ? "" : name + "页脚")]);
    const doc = parseWsd(early(version, 7, 2, undefined, parts));
    const first = doc.sections[0];
    expect(first.header[0]).toMatchObject({ inlines: [{ text: "正面" }] });
    expect(first.firstHeader?.[0]).toMatchObject({ inlines: [{ text: "首页" }] });
    expect(first.evenHeader?.[0]).toMatchObject({ inlines: [{ text: "背面" }] });
    expect(first.firstFooter).toEqual([]);
    expect(first.evenFooter?.[0]).toMatchObject({ inlines: [{ text: "背面页脚" }] });
    expect(first.paperArt?.first).toBeTruthy();
    expect(first.paperArt?.odd).toBeTruthy();
    expect(first.paperArt?.even).toBeTruthy();
    expect(doc.sections.at(-1)?.header).toEqual([]);
    expect(() => parseWsd(early(version, 7, 2, undefined, parts.slice(0, -4)))).toThrow();
  });

  it("reads foreground and background canvases on either side of a compact grid", () => {
    const version = 0x01060308;
    const cell = (value: string, span: number[]) => [...word(0), ...int(1), ...line(value), ...span, ...word(0), 0];
    const grid = [...word(0x380), ...int(3), ...word(2), ...word(2),
      ...cell("标题", [1, ...word(2)]), ...cell("左", [0]), ...cell("右", [0]), ...zeros(30)];
    const content = [...word(1), ...dotCanvas(version), ...grid, ...word(1), ...dotCanvas(version, 670), ...zeros(28)];
    const doc = parseWsd(single(version, 0, 0, content));
    const section = doc.sections[0];
    const block = section.blocks[0];
    if (block.kind !== "table") throw new Error("missing table");
    expect(block.rows[0]).toMatchObject([{ span: 2, blocks: [{ inlines: [{ text: "标题" }] }] }]);
    expect(block.rows[1]).toMatchObject([{ blocks: [{ inlines: [{ text: "左" }] }] }, { blocks: [{ inlines: [{ text: "右" }] }] }]);
    const layer = section.paperArt?.odd;
    if (!layer) throw new Error("missing artwork");
    expect(Buffer.from(doc.assets[layer.asset].bytes).toString().match(/<circle/g)).toHaveLength(2);
    expect(() => parseWsd(single(version, 0, 0, content.slice(0, -1)))).toThrow();
  });

  it.each([0x01000202, 0x01000303])("reads the original bond length independently of the following pen in %i", version => {
    const bond = [...word(0x3109), 7, 0, 2, 0, ...word(0x6010), 0, ...word(2), ...[0,0,4000,0].flatMap(int),
      1, ...version === 0x01000202 ? [] : word(10), ...int(-16777216), ...int(0), ...int(80)];
    const dot = dotCanvas(version);
    const layer = [...dot.slice(0, 14), ...int(2), ...bond, ...dot.slice(18)];
    const bytes = single(version, 0, 0, [...word(1), ...layer, ...word(0), ...zeros(28)], true);
    const doc = parseWsd(bytes);
    const source = Buffer.from(doc.assets[0].bytes).toString();
    const offset = version === 0x01000202 ? 200 : 50;
    expect(source).toContain(`M0,-${offset}L4000,-${offset}M0,${offset}L4000,${offset}`);
    expect(source).toContain('cx="300"');
  });

  it.each([0x01000202, 0x01050005])("reads a text holder without the later constraints or prompt in %i", version => {
    const holder = [...word(0x3908), 7, 16, 0, 4, ...word(0xa004), 0, ...word(2), ...[0,0,3000,2500].flatMap(int), 0,
      ...word(7), ...version < 0x01050005 ? [0] : [...word(0), ...int(1)],
      ...word(1), ...int(1), ...word(65), ...word(1), ...word(1), ...zeros(4), 0, ...word(400), ...word(200), ...zeros(12)];
    const dot = dotCanvas(version);
    const layer = [...dot.slice(0, 14), ...int(2), ...holder, ...dot.slice(18)];
    const bytes = single(version, 0, 0, [...word(1), ...layer, ...word(0), ...zeros(28),
      ...version >= 0x01020104 ? zeros(14) : []], true);
    const doc = parseWsd(bytes);
    const source = Buffer.from(doc.assets[0].bytes).toString();
    expect(source).toMatch(/>A<.*cx="300"/);
  });

  it.each([0x01000202, 0x01000303])("keeps the next primitive after a compact formula label in %i", version => {
    const label = [...word(0x3908), 7, 16, 0, 4, ...word(0xa002), version === 0x01000202 ? 7 : 3,
      ...int(-1), ...int(3400), ...int(2800), ...zeros(version === 0x01000202 ? 0 : 8), 0,
      7, ...word(0), ...int(1), ...word(90), ...word(1), ...word(0), ...word(200), ...zeros(12)];
    const dot = dotCanvas(version);
    const layer = [...dot.slice(0, 14), ...int(2), ...label, ...dot.slice(18)];
    const bytes = single(version, 0, 0, [...word(1), ...layer, ...word(0), ...zeros(28)], true);
    const doc = parseWsd(bytes);
    const source = Buffer.from(doc.assets[0].bytes).toString();
    expect(source).toMatch(/>Z<.*cx="300"/);
    expect(source).not.toMatch(/NaN|Infinity/);
  });

  it.each([0x01000202, 0x01020104, 0x01060308])("reads both single-page drawing lists and the trailing guides in revision %i", version => {
    const graphic = [...word(1), ...dotCanvas(version), ...word(1), ...dotCanvas(version, 650), ...zeros(28),
      ...version >= 0x01020104 ? [...zeros(10), ...word(1), ...word(1), ...int(120), ...int(500)] : []];
    const bytes = single(version, 0, 0, graphic, true);
    const doc = parseWsd(bytes);
    expect(doc.sections[0].fullPageImages).toBe(true);
    expect(Buffer.from(doc.assets[0].bytes).toString().match(/<circle/g)).toHaveLength(2);
    expect(() => parseWsd(bytes.slice(0,-1))).toThrow();
    expect(() => parseWsd(Uint8Array.from([...bytes, 0]))).toThrow();
  });

  it("requires complete groups and the exact print boundary", () => {
    const input = early(0x0106060a);
    for (const broken of [input.slice(0,-1), Uint8Array.from([...input, 0]), early(0x01060509, 0, 0),
      early(0x0106060a, 0, 1), early(0x01060509, 1), early(0x01060509, 0, 4)]) {
      expect(() => parseWsd(broken)).toThrow();
    }
  });
});
