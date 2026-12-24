import { describe, expect, it } from "vitest";
import { Binary } from "./binary";
import { formulaLabel, readFormulaLabel } from "./formulaLabels";
import { paperScale } from "./metrics";
import { circled } from "./circled";
import { pinyin } from "./pinyin";
import { literal } from "./formula";
import { chemistry } from "./chemistry";
import { mathLabel } from "./mathLabel";
import { grid } from "./mathTemplates";
import { treeExpression } from "./tree";
import { treeGeometry } from "./treeGeometry";

function measure(lines: string[], alignment: number, inner = true) {
  const value = grid(lines.map(line => [literal(line)]), 20, alignment, inner);
  return mathLabel(value.ml, 100, "#000", { fonts: new Map(), palette: [], theme: "#000" });
}

describe("equation boxes inside drawing labels", () => {
  it("draws the bonds and enclosures in formula labels as well as the text", () => {
    const style = { fonts: new Map(), palette: [], theme: "#000" };
    const render = (flags: number, records: number[], rows: string[][]) =>
      mathLabel(chemistry(flags, records, rows.map(row => row.map(s => literal(s))), 0x02000938).ml, 20, "#122334", style);
    const molecule = render(0x130, [0, 0x0102, 0x0200], [["C"], ["O"]]);
    expect(molecule.svg).toContain(">C</text>");
    expect(molecule.svg).toContain(">O</text>");
    expect(molecule.svg).toMatch(/<path d="M[^"]*LM?[^"]*M[^"]*L/);
    const mapped = render(0x6010, [0x6021], [["甲", "乙"], ["一", "二"], ["左", "右"]]);
    for (const text of "甲乙一二左右") expect(mapped.svg).toContain(">" + text + "</text>");
    expect(mapped.svg.match(/stroke-dasharray/g)).toHaveLength(2);
    expect(mapped.svg.match(/<path /g)).toHaveLength(6);
    expect(mapped.width).toBeGreaterThan(molecule.width);
    const ring = render(0x2000, [0x79], []);
    expect(ring.svg).toContain("<path");
    for (const box of [molecule, mapped, ring]) {
      expect(box.svg).not.toMatch(/Infinity|NaN/);
      expect(box.above + box.below).toBeGreaterThan(0);
    }
  });


  it("keeps the same circle around a long number and a tall fraction", () => {
    const style = { fonts: new Map(), palette: [], theme: "#000" };
    for (const item of ["<mn>1234</mn>", "<mfrac><mn>2</mn><mn>3</mn></mfrac>"]) {
      const box = mathLabel(circled(item), 30, "#445566", style);
      expect(box).toMatchObject({ width: 30, above: 15, below: 15 });
      expect(box.svg).toContain('<circle cx="15" cy="-1" r="14"');
      expect(box.svg).toContain(item.includes("1234") ? "1234" : ">3<");
    }
  });

  it("keeps the reading and writing grid together in drawing labels", () => {
    const style = { fonts: new Map(), palette: [], theme: "#000" };
    const hidden = mathLabel(pinyin(1, "户", "hù", 1, true).ml, 20, "#445566", style);
    expect(hidden.width).toBe(66);
    expect(hidden.svg).toContain("hù");
    expect(hidden.svg).not.toContain("户");
    expect(hidden.svg).toContain("<rect ");
  });

  it("lays out rectangular branches from the first, middle or last child and respects the row gap", () => {
    const labels = Array.from({ length: 3 }, () => ({ width: 800, height: 1000, axis: 500 }));
    const horizontal = (mode: number) => treeGeometry(mode, 1000, 500, labels);
    expect(horizontal(0x1001)).toMatchObject({ width: 2550, height: 4000, axis: 2000,
      children: [{ x: 1750, y: 0 }, { x: 1750, y: 1500 }, { x: 1750, y: 3000 }] });
    expect(horizontal(0x1011).axis).toBe(500);
    expect(horizontal(0x1021).axis).toBe(3500);
    const top = treeGeometry(0x2812, 1000, 700, labels, { width: 3000, height: 1000, axis: 500 });
    expect(top).toMatchObject({ width: 4900, height: 3600, link: 1500,
      children: [{ x: 1100, y: 2600 }, { x: 2600, y: 2600 }, { x: 4100, y: 2600 }] });
    expect(top.tips.match(/Z/g)).toHaveLength(3);
  });

  it("keeps the root of each nested diagram tree connected and fits all of its labels", () => {
    const render = (ml: string) => mathLabel(ml, 100, "#111", { theme: "#111", fonts: new Map(), palette: [] });
    const sub = treeExpression(0x12, 0x28, literal("甲"), [literal("乙"), literal("丙")], 25);
    const tree = treeExpression(2, 0x21, literal("根"), [sub, literal("丁")], 25);
    const branch = render(sub.ml);
    expect(branch).toMatchObject({ width: 250, above: 50, below: 310, treeRoot: 50 });
    const box = render(tree.ml);
    expect(box).toMatchObject({ width: 440, above: 50, below: 550, treeRoot: 220 });
    expect(box.svg).toMatch(/>根<.*>甲<.*>乙<.*>丙<.*>丁</);
    expect(box.svg).toContain("M210,100L70,240M230,100L370,240");
    expect(box.svg).not.toMatch(/NaN|Infinity/);
  });

  function annotation(rows: string[], flags: number, gap: number) {
    const word = (value: number) => [value & 255, value >>> 8 & 255];
    const int = (value: number) => [...word(value), ...word(value >>> 16)];
    const line = (text: string) => [...word(1), ...int(text.length), ...Buffer.from(text, "utf16le"),
      ...(text ? [...word(text.length), ...word(1)] : []), ...word(0)];
    const data = new Binary(Uint8Array.from([...Array(8).fill(0), ...int(0x02000837),
      ...word(flags), ...int(rows.length), ...rows.flatMap(line), ...word(65535), ...word(gap)]));
    const fonts = new Map([[1, { size: 100 * paperScale }]]);
    const read = (limit: number) => readFormulaLabel(data, 12, limit, { fonts, theme: "#000", palette: [] }, () => { throw new RangeError(); });
    expect(() => read(data.byteLength - 1)).toThrow(RangeError);
    const label = read(data.byteLength);
    return (mode: number, dx = 0, dy = 0, inset = 0) => formulaLabel(label, 0, 0, mode, dx, dy, inset);
  }

  it("aligns multi-line labels to a character or a paper edge, including a blank middle row", () => {
    const place = annotation(["甲乙", "", "丙丁戊"], 0x20, 20);
    const corner = place(9);
    expect(corner.left).toBeCloseTo(-150);
    expect(corner.top).toBeCloseTo(-50);
    expect(place(12).left).toBeCloseTo(-250);
    expect(place(12).top).toBeCloseTo(-330);
    expect(place(0x19, 1, 2).left).toBeCloseTo(-150);
    expect(place(0x19, 1, 2).top).toBeCloseTo(-330);
    expect(place(0x19, 20, 1).top).toBeCloseTo(-190);
    expect(place(0x14, .25).left).toBeCloseTo(-75);
    expect(place(0x14, .25).top).toBeCloseTo(-190);
    expect(place(0x1f).left).toBeCloseTo(-150);
    expect(place(0x3f).left).toBeCloseTo(-250);
    expect(place(0x3f).top).toBeCloseTo(0);
    expect(place(0xcf).top).toBeCloseTo(-380);
    expect(place(0x7f)).toEqual(place(3));
    expect(place(4, 0, 0, 50).width).toBeCloseTo(400);
    expect(place(4, 0, 0, 50).height).toBeCloseTo(480);
  });

  it("shares label spacing with the same rows nested inside an equation", () => {
    for (const [flags, align, inner] of [[0, 0, false], [256, 0, true], [112, 7, false], [368, 7, true]] as const) {
      const value = annotation(["甲", "乙"], flags, 20)(4);
      const box = measure(["甲", "乙"], align, inner);
      expect(value.height).toBeCloseTo(box.above + box.below);
      expect(value.width).toBeCloseTo(box.width);
    }
  });

  it("reserves equal height with margins at both ends of fixed rows", () => {
    expect(measure(["x", "y"], 0)).toMatchObject({ above: 200, below: 200 });
    expect(measure(["x", "y"], 0, false)).toMatchObject({ above: 120, below: 120 });
  });

  it("centers interior entries and keeps the first and last outside edges flush", () => {
    expect(measure(["a", "b", "c"], 7)).toMatchObject({ width: 452, above: 50, below: 50 });
    expect(measure(["a", "b", "c"], 7, false).width).toBe(196);
  });

  it("only aligns a trailing decimal, leaving rows without a marker at the left edge", () => {
    expect(measure(["1.23", "45.6"], 4).width).toBe(236);
    const mixed = measure(["1.23", "45.6", "1.2+a"], 4);
    expect(mixed.width).toBe(269);
    expect(mixed.svg).toContain("translate(0 200)");
    expect(measure(["x=123", "abc=4"], 3).width).toBe(397);
  });
});
