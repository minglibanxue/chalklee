import { describe, expect, it } from "vitest";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { layoutLatex, rebuildPdfFormulas, type PdfRule, type PdfRun } from "./pdfFormulaLayout";

/** A printed run in page points, `y` its baseline from the top. */
const run = (str: string, x: number, y: number, width: number, height = 10.4): PdfRun => ({
  item: { str, dir: "ltr", width, height, transform: [height, 0, 0, height, x, 800 - y], fontName: "font", hasEOL: false } as TextItem, x, y, width, height
});
const italic = () => false;
const rebuild = (runs: PdfRun[], rules: PdfRule[], drawn: PdfRule[] = []) => rebuildPdfFormulas(runs, rules, 10.4, italic, 600, drawn);
const formulas = (runs: PdfRun[]) => runs.filter(found => found.math).map(found => found.math!.latex);

describe("formulas rebuilt from what a PDF prints", () => {
  it("reads a narrow numerator over the bar of a wider denominator as a fraction", () => {
    const { runs } = rebuild([run("k", 131.5, 725.7, 4.6), run("2", 127.5, 738.7, 5.2), run("m", 132.9, 738.7, 7.5)], [[127.5, 728.2, 12.6, 0]]);
    expect(formulas(runs)).toEqual(["\\dfrac{k}{2m}"]);
  });

  it("reads a drawn root over a fraction after the fraction it holds, its strokes and all", () => {
    const strokes: PdfRule[] = [[112.4, 727.5, 2.5, 1.4], [114.9, 727.5, 6.8, 13.7], [121.8, 716.3, 4.3, 24.9]];
    const bars: PdfRule[] = [[126.1, 716.3, 13, 0], [127.5, 728.2, 12.6, 0]];
    const result = rebuild([run("r", 108.1, 732.9, 4.1), run("k", 131.5, 725.7, 4.6), run("2", 127.5, 738.7, 5.2), run("m", 132.9, 738.7, 7.5)], bars, [...strokes, ...bars]);
    expect(formulas(result.runs)).toEqual(["\\sqrt{\\dfrac{k}{2m}}"]);
    expect(result.rules).toEqual(new Set([0, 1]));
    // The whole sign is given back, so that it is not taken for a figure.
    expect(result.marks[0][0]).toBeCloseTo(112.4);
  });

  it("leaves the bar of a root it cannot make out alone instead of reading an overline", () => {
    // A tick meeting another line, as in a figure, is no root; its bar is no overline either.
    const bar: PdfRule = [255.7, 336.4, 5.4, 0];
    const { runs, rules } = rebuild([run("2", 256.9, 346.5, 5.2)], [bar], [[253.6, 336.4, 2.2, 11.9], [240, 340, 14, 8], bar]);
    expect(formulas(runs)).toEqual([]);
    expect(rules.size).toBe(0);
  });

  it("cuts a root sign printed in one run with what it covers where its bar begins", () => {
    const { runs } = rebuild([run("√r", 357.5, 677.6, 12), run(":", 369.7, 676.9, 2.8)], [[364.4, 667.9, 5.3, .7]]);
    expect(formulas(runs)).toEqual(["\\sqrt{r}"]);
  });

  it("reads a system of equations with subscripts in its rows", () => {
    const small = (str: string, x: number, y: number) => run(str, x, y, 4.3, 7.5);
    const { runs } = rebuild([run("{", 154.2, 577.5, 4.1),
      run("x", 158.2, 570.6, 5.6), run("+", 166.5, 570.6, 7.8), run("y", 176.6, 570.6, 5.9), run("=", 185.6, 570.6, 7.8), run("c", 196.3, 570.6, 4.8), small("1", 200.7, 572.8),
      run("3", 158.2, 583.3, 5.8), run("x", 164, 583.3, 5.6), run("−", 172.3, 583.3, 7.8), run("4", 182.4, 583.3, 5.8), run("y", 188.2, 583.3, 5.9), run("=", 197.2, 583.3, 7.8),
      run("c", 208, 583.3, 4.8), small("2", 212.6, 585.5)], []);
    expect(formulas(runs)).toEqual(["\\begin{cases}x+y=c_{1}\\\\3x-4y=c_{2}\\end{cases}"]);
  });

  it("takes smaller type set right on the line after a letter for its subscript", () => {
    expect(layoutLatex([run("R", 164.3, 194.9, 6.4), run("2", 170.7, 195.2, 3.4, 6.8), run("3", 174.3, 191.3, 3.4, 6.8)], italic)).toBe("R_{2}^{3}");
  });
});

it("names a root sign drawn whole whose radicand runs on past its bar", () => {
  const bar: PdfRule = [250, 336.4, 6, 0], tick: PdfRule = [244, 336.4, 6, 11.9];
  const read = rebuild([run("5", 250.5, 346.5, 5.2)], [bar], [tick, bar]);
  expect(formulas(read.runs)).toEqual(["\\sqrt{5}"]);
  expect(read.unsettled).toEqual([]);
  // "5)" printed as one run: the root cannot be told from its words, which would lose it.
  const left = rebuild([run("5)", 250.5, 346.5, 8.7)], [bar], [tick, bar]);
  expect(formulas(left.runs)).toEqual([]);
  expect(left.unsettled.map(box => box.map(value => Math.round(value * 10) / 10))).toEqual([[244, 336.4, 12, 11.9]]);
});
