import { describe, expect, it } from "vitest";
import type { WhiteboardCurveMark } from "../../../../shared/whiteboard/types";
import { curveOf, heldOn, marksFor, meetings, specialOf, type Curve, type View } from "./curves";
import { exactLatex } from "./exactNumber";
import { namesIn, type Expr } from "./expression";
import { functionNamed, readLineRow, readRow } from "./statements";

const view: View = { xMin: -8, xMax: 8, yMin: -8, yMax: 8, ux: 30, uy: 30 };
function draw(latex: string, params: Record<string, number> = {}, defined: Record<string, string> = {}): Curve {
  const names = new Set(Object.keys(defined)), functions = new Map<string, Expr>();
  for (const [name, source] of Object.entries(defined)) { const row = readRow(source, names); if (row.kind === "function") functions.set(name, row.pieces[0].body); }
  const row = readRow(latex, names);
  if (row.kind !== "function" && row.kind !== "equation") throw new Error(row.kind);
  return curveOf(row, { params, functions }, view);
}
const at = (latex: string, x: number, params?: Record<string, number>) => draw(latex, params).as!.at(x);
const special = (latex: string, mark: WhiteboardCurveMark, params?: Record<string, number>) => specialOf(draw(latex, params), mark, [], view);
const points = (latex: string, mark: WhiteboardCurveMark, params?: Record<string, number>) => special(latex, mark, params).points.map(({ latex }) => latex.replace(/\\left|\\right|\\,/g, ""));
const lines = (latex: string, mark: WhiteboardCurveMark) => special(latex, mark).lines.map(({ latex }) => latex);
const wrong = (latex: string) => { try { readRow(latex); return ""; } catch (error) { return (error as Error).message; } };

describe("reading formulas as teachers write them", () => {
  it.each([
    ["y=x^2-2x-3", 4, 5], ["x^2-2x-3", 4, 5], ["f(x)=2x+1", 3, 7], ["y=\\frac{1}{x}", 4, 0.25], ["y=\\frac12x", 3, 1.5], ["y=x^23", 2, 12], ["y=-x^2", 3, -9],
    ["y=\\left|x-1\\right|", -2, 3], ["y=|x|+1", -2, 3], ["y=||x|-2|", -1, 1], ["y=x|x|", -2, -4], ["y=2|x||x|", 3, 18],
    ["y=\\sqrt{x+1}", 3, 2], ["y=\\sqrt[3]{x}", -8, -2], ["y=x^{\\frac{1}{3}}", -8, -2], ["y=x^{\\frac{2}{3}}", -8, 4], ["y=2^x", 3, 8], ["y=e^{x}", 0, 1], ["y=\\left(\\frac{1}{2}\\right)^x", 2, 0.25],
    ["y=\\log_2x", 8, 3], ["y=\\log_{2}\\left(x+1\\right)", 7, 3], ["y=\\ln x", 1, 0], ["y=\\lg x", 100, 2], ["y=\\ln x^2", Math.E, 2],
    ["y=\\sin2x", Math.PI / 4, 1], ["y=2\\sin\\left(2x+\\frac{\\pi}{3}\\right)", Math.PI / 12, 2], ["y=\\sin^2x+\\cos^2x", 1.3, 1], ["y=\\sin x\\cos x", Math.PI / 4, 0.5], ["y=\\sin(x)^2", Math.PI / 2, 1], ["y=sinx", Math.PI / 2, 1],
    ["y=（x-1）（x+2）", 3, 10], ["y=x²−1", 3, 8], ["y=2\\cdot x\\div4", 6, 3], ["y=(x+1)^2(x-1)", 2, 9], ["y=\\operatorname{lg}x", 10, 1]
  ])("%s", (latex, x, y) => { expect(at(latex, x)).toBeCloseTo(y, 9); });

  it("leaves other letters open, and lets rows use each other", () => {
    const row = readRow("y=ax^2+b_1x+c");
    expect(row.kind === "function" && [...namesIn(row.pieces[0].body)].sort()).toEqual(["a", "b_1", "c", "x"]);
    expect(at("y=ax^2+c", 2, { a: 3, c: -1 })).toBe(11);
    expect(at("y=a(x-h)^2+k", 4, { a: 2, h: 1, k: 5 })).toBe(23);
    expect(functionNamed("f\\left(x\\right)=x^2")).toBe("f");
    expect(functionNamed("y=x^2")).toBeNull();
    expect(draw("y=f(x-1)+2", {}, { f: "f(x)=x^2" }).as!.at(3)).toBe(6);
  });

  it("says in plain words what is wrong", () => {
    expect(wrong("y=")).toBe("还没有写完");
    expect(wrong("y=x+")).toBe("还没有写完");
    expect(wrong("y=(x+1")).toBe("少了一个右括号");
    expect(wrong("y=x+1)")).toBe("多了一个右括号");
    expect(wrong("y>x")).toMatch("不等式");
    expect(wrong("y=f(x)+1")).toBe("还没有写 f(x) 是什么");
    expect(wrong("a=2")).toMatch("滑块");
    expect(wrong("y=\\log x")).toMatch("底数");
    expect(wrong("y=\\frac{\\placeholder{}}{x}")).toBe("还没有写完");
  });

  it("reads points, one or more", () => {
    const row = readRow("A\\left(1,2\\right),B_1(-3,\\frac{1}{2}),(0,t)");
    expect(row.kind === "points" && row.points.map(({ name }) => name)).toEqual(["A", "B_1", undefined]);
    expect(readRow("(x+1)(x-2)").kind).toBe("function");
  });

  it("reads what stands on a number line", () => {
    expect(readLineRow("-1\\le x<3").kind).toBe("ranges");
    const either = readLineRow("x<-1,x>3");
    expect(either.kind === "ranges" && either.any.length).toBe(2);
    const numbers = readLineRow("A=-2,\\sqrt{2},x=3");
    expect(numbers.kind === "numbers" && numbers.numbers.map(({ name }) => name)).toEqual(["A", undefined, undefined]);
  });
});

describe("drawing curves", () => {
  it("parts a curve where it runs off, jumps or is not defined", () => {
    expect(draw("y=\\frac{1}{x}").lines).toHaveLength(2);
    expect(draw("y=\\tan x").lines).toHaveLength(7);
    const root = draw("y=\\sqrt{x-1}").lines;
    expect(root).toHaveLength(1);
    expect(root[0][0][0]).toBeCloseTo(1, 9);
    expect(draw("y=x^9").lines).toHaveLength(1);
  });

  it("ends a curve given on part of the axis with a dot or a ring", () => {
    const { lines, ends } = draw("y=x^2(0\\le x<2)");
    expect(lines[0][0]).toEqual([0, 0]);
    expect(lines[0].at(-1)![0]).toBeCloseTo(2, 6);
    expect(ends).toEqual([{ at: [0, 0], closed: true }, { at: [2, 4], closed: false }]);
    expect(draw("y=x+1,x\\ne1").ends).toEqual([{ at: [1, 2], closed: false }]);
    expect(draw("y=\\frac{x^2-1}{x-1},x\\ne1").ends[0].at[1]).toBeCloseTo(2, 5);
  });

  it("joins the pieces of a function where one goes on from the other", () => {
    const joined = draw("f(x)=\\begin{cases}x^2&x\\ge0\\\\-x&x<0\\end{cases}");
    expect(joined.as!.at(-3)).toBe(3);
    expect(joined.ends).toEqual([]);
    expect(draw("y=\\begin{cases}x+2,&x>0\\\\x,&x\\le0\\end{cases}").ends).toEqual([{ at: [0, 2], closed: false }, { at: [0, 0], closed: true }]);
  });

  it("draws equations, and none where there is nothing", () => {
    const ellipse = draw("\\frac{x^2}{9}+\\frac{y^2}{4}=1");
    expect(ellipse.lines).toHaveLength(1);
    for (const [x, y] of ellipse.lines[0]) expect(x * x / 9 + y * y / 4).toBeCloseTo(1, 9);
    expect(draw("x^2+y^2=-1").lines).toEqual([]);
    expect(draw("x^2+y^2=4,y\\ge0").lines[0].every(([, y]) => y >= -1e-6)).toBe(true);
    expect(draw("xy=1").lines).toHaveLength(2);
    expect(draw("2x+3y=6").as!.at(3)).toBeCloseTo(0);
    const heart = draw("\\left(x^2+y^2-1\\right)^3=x^2y^3").lines;
    expect(heart.length).toBeGreaterThan(0);
    for (const [x, y] of heart[0]) expect(Math.abs((x * x + y * y - 1) ** 3 - x * x * y ** 3)).toBeLessThan(0.05);
    expect(draw("x=2").lines).toEqual([[[2, -8], ...draw("x=2").lines[0].slice(1)]]);
  });
});

describe("special points and lines", () => {
  it("finds those of a quadratic function exactly", () => {
    expect(points("y=x^2-2x-3", "vertex")).toEqual(["(1,-4)"]);
    expect(points("y=x^2-2x-3", "xAxis")).toEqual(["(-1,0)", "(3,0)"]);
    expect(points("y=x^2-2x-3", "yAxis")).toEqual(["(0,-3)"]);
    expect(lines("y=x^2-2x-3", "symmetry")).toEqual(["x=1"]);
    expect(points("y=x^2-2x-1", "xAxis")).toEqual(["(1-\\sqrt{2},0)", "(1+\\sqrt{2},0)"]);
    expect(points("y=x^2-2x+1", "xAxis")).toEqual(["(1,0)"]);
    expect(points("y=x^2+1", "xAxis")).toEqual([]);
    expect(points("y=ax^2+x", "vertex", { a: 3 })).toEqual(["(-\\frac{1}{6},-\\frac{1}{12})"]);
  });

  it("finds turns, and does not take a jump for a crossing", () => {
    expect(points("y=x^3-3x", "vertex")).toEqual(["(-1,2)", "(1,-2)"]);
    expect(points("y=x+\\frac{1}{x}", "vertex")).toEqual(["(-1,-2)", "(1,2)"]);
    expect(points("y=|x-2|", "vertex")).toEqual(["(2,0)"]);
    expect(points("y=\\frac{1}{x}", "xAxis")).toEqual([]);
    expect(points("y=\\frac{1}{x}", "vertex")).toEqual([]);
    expect(points("y=\\frac{1}{x^2}", "vertex")).toEqual([]);
    expect(specialOf(draw("y=\\sin x"), "vertex", [], view, { pi: true }).points.map(({ latex }) => latex)).toContain("\\left(\\frac{\\pi}{2},\\,1\\right)");
  });

  it("finds foci, asymptotes and directrices", () => {
    expect(points("\\frac{x^2}{25}+\\frac{y^2}{16}=1", "focus")).toEqual(["F_1(-3,0)", "F_2(3,0)"]);
    expect(points("\\frac{x^2}{4}+\\frac{y^2}{9}=1", "focus")).toEqual(["F_1(0,-\\sqrt{5})", "F_2(0,\\sqrt{5})"]);
    expect(lines("\\frac{x^2}{9}-\\frac{y^2}{4}=1", "asymptote").sort()).toEqual(["y=-\\frac{2}{3}x", "y=\\frac{2}{3}x"]);
    expect(points("y^2=4x", "focus")).toEqual(["F(1,0)"]);
    expect(lines("y^2=4x", "directrix")).toEqual(["x=-1"]);
    expect(lines("x^2=4y", "directrix")).toEqual(["y=-1"]);
    expect(points("x^2+y^2-2x+4y=4", "center")).toEqual(["(1,-2)"]);
    expect(lines("y=\\frac{2x+1}{x-1}", "asymptote")).toEqual(["x=1", "y=2"]);
    expect(lines("y=x+\\frac{1}{x}", "asymptote")).toEqual(["x=0", "y=x"]);
    expect(lines("y=2^x", "asymptote")).toEqual(["y=0"]);
    expect(lines("y=\\ln x", "asymptote")).toEqual(["x=0"]);
    expect(lines("y=\\log_2(x+1)", "asymptote")).toEqual(["x=-1"]);
    expect(lines("y=\\sqrt{x-1}", "asymptote")).toEqual([]);
    expect(lines("y=x^3", "asymptote")).toEqual([]);
  });

  it("finds where curves meet, also where they only touch", () => {
    const met = (a: string, b: string) => meetings(draw(a), draw(b), view).map(([x, y]) => [Number(x.toFixed(6)), Number(y.toFixed(6))]);
    expect(met("y=x^2", "y=x+2")).toEqual([[-1, 1], [2, 4]]);
    expect(met("y=x^2", "y=2x-1")).toEqual([[1, 1]]);
    expect(met("x^2+y^2=25", "y=x+1")).toEqual([[-4, -3], [3, 4]]);
    expect(met("x^2+y^2=4", "x=2")).toEqual([[2, 0]]);
    expect(met("x^2+y^2=25", "\\frac{x^2}{50}+\\frac{y^2}{20}=1").length).toBe(4);
    expect(met("y=x^2", "y=-1")).toEqual([]);
  });

  it("offers what fits the curve", () => {
    expect(marksFor(draw("y=x^2"), 0)).toEqual(["vertex", "symmetry", "xAxis", "yAxis"]);
    expect(marksFor(draw("y=2x+1"), 1)).toEqual(["xAxis", "yAxis", "crossing"]);
    expect(marksFor(draw("x^2+y^2=1"), 0)).toEqual(["center", "xAxis", "yAxis"]);
    // Only a function that turns or comes near a line is asked about it.
    expect(marksFor(draw("y=\\sin x"), 0)).toEqual(["vertex", "xAxis", "yAxis"]);
    expect(marksFor(draw("y=x^3"), 0)).toEqual(["xAxis", "yAxis"]);
    expect(marksFor(draw("y=\\frac{1}{x}"), 0)).toEqual(["xAxis", "yAxis", "asymptote"]);
    expect(marksFor(draw("y=\\begin{cases}x^2,&x\\le0\\\\2x,&x>0\\end{cases}"), 0)).toEqual(["vertex", "xAxis", "yAxis"]);
  });

  it("keeps a place marked by hand on the curve as it changes", () => {
    expect(heldOn(draw("y=ax^2", { a: 2 }), [1, 1])).toEqual([1, 2]);
    const [x, y] = heldOn(draw("x^2+y^2=9"), [3, 3])!;
    expect(x).toBeCloseTo(3 / Math.SQRT2, 9);
    expect(y).toBeCloseTo(3 / Math.SQRT2, 9);
  });
});

describe("numbers as teachers write them", () => {
  it.each([[3, "3"], [-0.5, "-\\frac{1}{2}"], [0.3, "0.3"], [1 / 3, "\\frac{1}{3}"], [Math.SQRT2, "\\sqrt{2}"], [-Math.sqrt(12), "-2\\sqrt{3}"], [Math.sqrt(3) / 2, "\\frac{\\sqrt{3}}{2}"], [(1 + Math.sqrt(5)) / 2, "\\frac{1+\\sqrt{5}}{2}"], [1.2345678, null]])("%s", (value, latex) => { expect(exactLatex(value)).toBe(latex); });
  it("counts in parts of π", () => { expect(exactLatex(-3 * Math.PI / 4, true)).toBe("-\\frac{3\\pi}{4}"); });
});
