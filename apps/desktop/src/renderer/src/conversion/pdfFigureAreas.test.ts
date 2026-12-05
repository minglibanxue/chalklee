import { describe, expect, it } from "vitest";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { pdfFigureAreas, pdfTableAreas } from "./pdfFigureAreas";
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

