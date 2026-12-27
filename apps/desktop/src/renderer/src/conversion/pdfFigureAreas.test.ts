import { describe, expect, it } from "vitest";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { pdfFigureAreas, pdfFrameAreas, pdfTableAreas } from "./pdfFigureAreas";
import type { PdfRule, PdfRun } from "./pdfFormulaLayout";

const run = (str: string, x: number, y: number, width = str.length * 10.5): PdfRun => ({
  item: { str, dir: "ltr", width, height: 10.5, transform: [10.5, 0, 0, 10.5, x, 842 - y], fontName: "font", hasEOL: false } as TextItem, x, y, width, height: 10.5
});
const page = { width: 595, height: 842 };
const areas = (paths: PdfRule[], runs: PdfRun[]) => pdfFigureAreas(paths, [], runs, page, 10.5);
/** A triangle drawn as three lines, A, B and C at its corners. */
const triangle: PdfRule[] = [[400, 120, 60, 50], [400, 170, 80, 1], [460, 120, 20, 50]];

describe("figures of a page with a text layer", () => {
  it("keeps a drawn figure with its labels, not the words beside it", () => {
    const words = run("如图，在三角形 ABC 中，点 D 在边上", 60, 150, 300);
    const found = areas(triangle, [words, run("A", 456, 116, 7), run("B", 390, 182, 7), run("C", 482, 182, 7)]);
    expect(found).toHaveLength(1);
    expect(found[0].labels.map(label => label.item.str)).toEqual(["A", "B", "C"]);
    expect(found[0].box[0]).toBeLessThan(391);
    expect(found[0].inline).toBeUndefined();
  });

  it("takes no frame round words for a figure, Chinese or English", () => {
    const frame: PdfRule[] = [[50, 100, 480, 1], [50, 100, 1, 80], [530, 100, 1, 80], [50, 180, 480, 1]];
    expect(areas(frame, [run("阅读下面的材料，完成后面的题目。材料中的人物和事件都来自课文。", 60, 130, 460), run("材料二：同学们在课后整理了笔记。", 60, 150, 300)])).toEqual([]);
    expect(areas(frame, [run("In my ninth-grade writing class last year, I met a cowboy who saved his town.", 60, 130, 460),
      run("More than once, I found myself wondering just how my students knew their subjects.", 60, 150, 460)])).toEqual([]);
  });

  it("takes the colour behind a solution or a title for no figure, and keeps what is drawn on it", () => {
    const panel: PdfRule = [68, 100, 389, 200], strip: PdfRule = [140, 60, 180, 21], badge: PdfRule = [68, 60, 72, 21];
    const paints = new Map<PdfRule, string>([[panel, "#dbeef4"], [strip, "#24a3c7"], [badge, "#24a3c7"]]);
    const runs = [run("专题5", 72, 75, 40), run("勾股定理", 150, 75, 42), run("【解析】", 71, 116, 42), run("a+b=c", 120, 116, 40), run("A", 356, 146, 7), run("B", 290, 212, 7), run("C", 382, 212, 7)];
    const drawn: PdfRule[] = [[300, 150, 60, 50], [300, 200, 80, 1], [360, 150, 20, 50]];
    const found = pdfFigureAreas([panel, strip, badge, ...drawn], [], runs, page, 10.5, undefined, paints);
    expect(found).toHaveLength(1);
    expect(found[0].labels.map(label => label.item.str)).toEqual(["A", "B", "C"]);
    expect(found[0].box[2]).toBeLessThan(110);
    // A tinted chart with its labels is still one figure.
    const chart = pdfFigureAreas([panel, ...drawn], [], [run("时间", 400, 290, 21), run("A", 356, 146, 7)], page, 10.5, undefined, paints);
    expect(chart).toHaveLength(1);
    expect(chart[0].box[2]).toBeGreaterThan(380);
  });

  it("takes a paragraph shaded line by line for no figure, its short last line included, and keeps the figure in it", () => {
    const shades: PdfRule[] = [[34, 100, 526, 15], [34, 115, 526, 15], [34, 130, 526, 90], [34, 220, 526, 15]];
    const paints = new Map<PdfRule, string>(shades.map(shade => [shade, "#ffffcc"]));
    const drawn: PdfRule[] = [[300, 150, 60, 50], [300, 200, 80, 1], [360, 150, 20, 50]];
    const runs = [run("【详解】由图可知，两个力的方向相反，", 40, 112, 200), run("大小相等，作用在同一条直线上，物体保持静止，A 正", 40, 127, 480), run("F", 356, 148, 7), run("确。", 40, 232, 21), run("故选 A。", 70, 232, 40)];
    const found = pdfFigureAreas([...shades, ...drawn], [], runs, page, 10.5, undefined, paints);
    expect(found).toHaveLength(1);
    expect(found[0].labels.map(label => label.item.str)).toEqual(["F"]);
  });

  it("takes a formula set in pieces between two structures whole", () => {
    const small = (str: string, x: number, width: number) => ({ ...run(str, x, 252, width), height: 7 });
    const formula = [run("+P(OC", 162, 250, 30), small("2", 192, 4), run("H", 196, 250, 8), small("5", 204, 4), run(")", 208, 250, 4), small("3", 212, 4), run("→", 216, 250, 12)];
    const comma = run(",", 330.5, 250, 3);
    const found = pdfFigureAreas([], [[60, 180, 100, 75], [230, 180, 100, 75]], [run("(4)", 40, 250, 14), ...formula, comma, run("H", 380, 250, 8)], page, 10.5);
    expect(found).toHaveLength(1);
    expect(found[0].labels.map(label => label.item.str).filter(text => text !== "(4)").sort()).toEqual(formula.map(piece => piece.item.str).sort());
  });

  it("leaves the exponent of the line under a figure to its words", () => {
    const square = { ...run("2", 300, 190, 4), height: 7.7 };
    const found = areas(triangle.map(([x, y, w, h]) => [x - 120, y, w, h] as PdfRule), [run("B", 270, 182, 7), run("假设关于 x 的方程 ax", 180, 194, 120), square, run("+ 2ax = 0 有实数根", 306, 194, 120)]);
    expect(found).toHaveLength(1);
    expect(found[0].labels.map(label => label.item.str)).toEqual(["B"]);
  });

  it("marks a formula drawn in a line of text, the words running up to it, as no figure", () => {
    const root: PdfRule[] = [[204.7, 260.3, 1.2, 1.6], [205.9, 260.3, 2.9, 12.2], [208.8, 240.5, 3.2, 32], [204.6, 240.2, 44.7, 32.3]];
    const found = areas(root, [run("B.", 54, 259.9, 9.6), run("速率达到最大值时的位置", 68.9, 260, 115.5), run("x", 186.8, 259.6, 5.3), run("=", 195, 259.6, 6.6), run("kQq", 220.6, 252, 19.9), run("mg", 213.4, 269, 14.6)]);
    expect(found).toHaveLength(1);
    expect(found[0].inline).toBe(true);
  });
  it("takes a caption naming its question under a figure as the figure's, out of the cut", () => {
    const found = areas(triangle, [run("A", 456, 116, 7), run("B", 390, 182, 7), run("C", 482, 182, 7), run("第5题图", 415, 205, 42)]);
    expect(found).toHaveLength(1);
    expect(found[0].caption).toMatchObject({ number: "5" });
    expect(found[0].labels.map(label => label.item.str)).toEqual(["A", "B", "C"]);
    expect(found[0].box[1] + found[0].box[3]).toBeLessThan(205 - 10.5);
  });

  it("parts figures side by side that came together, by the caption under each, every label to the corner it is set by", () => {
    // P stands between the two, at the top corner of the left one, and joins them.
    const left: PdfRule = [100, 120, 50, 50], right: PdfRule = [162, 120, 50, 50];
    const corners = new Map<PdfRule, [number, number][]>([[left, [[100, 170], [150, 120]]], [right, [[162, 170], [212, 120]]]]);
    const runs = [run("P", 151, 125, 5), run("Q", 214, 125, 6), run("第1题图", 100, 200, 42), run("第2题图", 165, 200, 42)];
    const found = pdfFigureAreas([left, [100, 170, 50, 1], right, [162, 170, 50, 1]], [], runs, page, 10.5, corners);
    expect(found.map(area => [area.caption?.number, area.labels.map(label => label.item.str)])).toEqual([["1", ["P"]], ["2", ["Q"]]]);
    expect(found[0].box[0] + found[0].box[2]).toBeLessThan(162);
    expect(pdfFigureAreas([left, [100, 170, 50, 1], right, [162, 170, 50, 1]], [], runs.slice(0, 2), page, 10.5, corners)).toHaveLength(1);
  });
  it("cuts a ruled table whole with its words, and lines to write on, but no frame round words", () => {
    const rules: PdfRule[] = [[60, 300, 400, .5], [60, 330, 400, .5], [60, 360, 400, .5]];
    const cells = [run("物质", 70, 320, 21), run("性质", 270, 320, 21), run("氢气", 70, 350, 21), run("可燃性", 270, 350, 31.5)];
    const [table] = pdfTableAreas(rules, [[260, 300, .5, 60], [60, 300, .5, 60], [460, 300, .5, 60]], cells, 10.5);
    expect(table).toMatchObject({ table: true });
    expect(table.labels).toHaveLength(4);
    // The same rules round a passage, sides only, are a frame: its words are read as lines.
    expect(pdfTableAreas(rules, [[60, 300, .5, 60], [460, 300, .5, 60]], cells, 10.5)).toEqual([]);
    const [writing] = pdfTableAreas(rules, [], [], 10.5);
    expect(writing.table).toBeUndefined();
    expect(writing.box[3]).toBeGreaterThan(60);
  });
});


describe("frames round words", () => {
  const frames = (rules: PdfRule[], paths: PdfRule[]) => pdfFrameAreas(rules, paths, page, 10.5);
  it("finds a frame of two rules and two sides, as Word prints a table of one cell, and one painted round words", () => {
    expect(frames([[53, 349, 479, 0], [53, 790, 479, 0]], [[54, 349, 0, 441], [532, 349, 0, 441]])).toEqual([[53, 349, 479, 441]]);
    // A box with a coloured edge and a tint on it is one frame.
    expect(frames([], [[51, 149, 493, 63], [52, 150, 492, 62]])).toEqual([[51, 149, 493, 63]]);
  });
  it("leaves tables: a column line between the sides, rows one under another, a frame round the page", () => {
    expect(frames([[53, 100, 479, 0], [53, 200, 479, 0]], [[54, 100, 0, 100], [285, 100, 0, 100], [532, 100, 0, 100]])).toEqual([]);
    expect(frames([[53, 100, 479, 0], [53, 150, 479, 0], [53, 200, 479, 0]], [[54, 100, 0, 100], [532, 100, 0, 100]])).toEqual([]);
    expect(frames([[53, 100, 479, 0], [53, 150, 479, 0], [53, 200, 479, 0]], [[54, 100, 0, 50], [532, 100, 0, 50], [54, 150, 0, 50], [532, 150, 0, 50]])).toEqual([]);
    expect(frames([], [[45, 45, 505, 752]])).toEqual([]);
    // Two rows, the rule between them closer than the gap a frame needs, and columns drawn a piece a row.
    expect(frames([[53, 100, 479, 0], [53, 114, 479, 0], [53, 128, 479, 0]], [[54, 100, 0, 28], [532, 100, 0, 28]])).toEqual([]);
    expect(frames([[53, 100, 479, 0], [53, 130, 479, 0]], [[54, 100, 0, 30], [532, 100, 0, 30], [200, 100, 0, 14], [200, 114, 0, 16]])).toEqual([]);
    // Cells ruled one by one, each with its own rules and sides.
    expect(frames([[53, 100, 240, 0], [293, 100, 240, 0], [53, 200, 240, 0], [293, 200, 240, 0]], [[54, 100, 0, 100], [293, 100, 0, 100], [532, 100, 0, 100]])).toEqual([]);
  });
  it("leaves lines shaded one under another in one colour, and takes a title strip in another colour into its box", () => {
    const strips: PdfRule[] = [[35, 193, 526, 15], [35, 208, 526, 31], [35, 239, 526, 31]];
    expect(pdfFrameAreas([], strips, { ...page, paints: new Map(strips.map(strip => [strip, "#f2f2f2"])) }, 10.5)).toEqual([]);
    const title: PdfRule = [54, 100, 487, 20], box: PdfRule = [54, 120, 487, 120];
    expect(pdfFrameAreas([], [title, box], { ...page, paints: new Map([[title, "#0d74ce"], [box, "#eef6fd"]]) }, 10.5)).toEqual([[54, 100, 487, 140]]);
    // Shaded cells side by side are a table's, a circle's bounds no box, and a line down the middle makes a table.
    expect(frames([], [[54, 100, 240, 60], [294, 100, 240, 60]])).toEqual([]);
    const circle: PdfRule = [200, 300, 120, 120];
    expect(pdfFrameAreas([], [circle], { ...page, boxes: new Set() }, 10.5)).toEqual([]);
    expect(frames([], [[54, 100, 480, 60], [290, 100, 0, 60]])).toEqual([]);
  });
  it("keeps a table above a frame to its own rules, not the frame's edge or a line under its words", () => {
    const rules: PdfRule[] = [[53, 41, 480, 0], [53, 80, 480, 0], [53, 120, 480, 0], [53, 149, 479, 0], [101, 193, 47, 0], [53, 349, 479, 0]];
    const paths: PdfRule[] = [[54, 41, 0, 79], [285, 41, 0, 79], [533, 41, 0, 79], [54, 149, 0, 200], [532, 149, 0, 200]];
    const words = [run("我们", 60, 60, 21), run("We", 300, 60, 21), run("分类：定冠词", 60, 190, 63)];
    const found = frames(rules, paths);
    expect(found).toEqual([[53, 149, 479, 200]]);
    expect(pdfTableAreas(rules, paths, words, 10.5, found).map(table => Math.round(table.box[1] + table.box[3]))).toEqual([121]);
  });
});
