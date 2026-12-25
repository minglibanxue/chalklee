import { describe, expect, it } from "vitest";
import type { WhiteboardAxesItem, WhiteboardAxesRow } from "../../../../shared/whiteboard/types";
import { axesScene, countsInPi, extended, fitted, newAxes, onAxes, onBoard, showsAll, ticksOf, withLetters } from "./axes";

const row = (latex: string, more: Partial<WhiteboardAxesRow> = {}): WhiteboardAxesRow => ({ id: latex, latex, hue: "blue", ...more });
const plane = (...rows: WhiteboardAxesRow[]): WhiteboardAxesItem => withLetters({ ...newAxes("a", false, { x: 100, y: 50, width: 400, height: 400 }, { color: "#111", grid: true, numbers: true }), rows });
const line = (...rows: WhiteboardAxesRow[]): WhiteboardAxesItem => withLetters({ ...newAxes("l", true, { x: 100, y: 50, width: 480, height: 96 }, { color: "#111", grid: false, numbers: true }), rows });
const parts = (latex: string, params: Record<string, number> = {}) => axesScene({ ...line(row(latex)), ...(Object.keys(params).length ? { params } : {}) }).rows[0].stretches.map(({ from, to, closedFrom, closedTo }) => `${closedFrom ? "[" : "("}${Number(from.toFixed(4))},${Number(to.toFixed(4))}${closedTo ? "]" : ")"}`);

describe("number lines", () => {
  it.each([
    ["x>2", ["(2,Infinity)"]], ["-1\\le x<3", ["[-1,3)"]], ["2\\ge x", ["(-Infinity,2]"]], ["x<-1,x>3", ["(-Infinity,-1)", "(3,Infinity)"]], ["x\\ne1", ["(-Infinity,1)", "(1,Infinity)"]],
    ["x^2-2x-3>0", ["(-Infinity,-1)", "(3,Infinity)"]], ["x^2-2x-3\\le0", ["[-1,3]"]], ["x^2\\le0", ["[0,0]"]], ["x^2>0", ["(-Infinity,0)", "(0,Infinity)"]], ["x^2\\ge0", ["(-Infinity,Infinity)"]], ["x^2<-1", []],
    ["|x-1|<2", ["(-1,3)"]], ["\\frac{x-1}{x+2}\\ge0", ["(-Infinity,-2)", "[1,Infinity)"]], ["\\sqrt{x}<2", ["[0,4)"]], ["x^2\\ge2", ["(-Infinity,-1.4142]", "[1.4142,Infinity)"]]
  ])("solves %s", (latex, expected) => { expect(parts(latex)).toEqual(expected); });

  it("moves with a letter", () => {
    expect(parts("x>a", { a: -2 })).toEqual(["(-2,Infinity)"]);
    expect(axesScene(line(row("x<-5,x>-6,x^2<0"))).rows[0].error).toBeNull();
    expect(axesScene(line(row("x^2<0"))).rows[0].error).toMatch("没有数");
  });

  it("shows all that is on it", () => {
    const far = line(row("20<x\\le35"));
    expect(showsAll(far)).toBe(false);
    expect(showsAll(fitted(far))).toBe(true);
  });
});

describe("coordinate systems", () => {
  it("turns its numbers into places on the board and back", () => {
    const item = plane();
    expect(onBoard(item, [0, 0])).toEqual([300, 250]);
    expect(onBoard(item, [1, 1])).toEqual([340, 210]);
    expect(onAxes(item, [340, 210])).toEqual([1, 1]);
  });

  it("gives new letters a value and keeps the ones there are", () => {
    const item = plane(row("y=ax^2+bx+c"));
    expect(item.params).toEqual({ a: 1, b: -2, c: -3 });
    expect(withLetters({ ...item, params: { ...item.params, a: 5 }, rows: [row("y=ax^2")] }).params).toEqual({ a: 5 });
    expect(withLetters({ ...item, params: { a: 5 }, rows: [row("y=ax^")] }).params).toEqual({ a: 5 });
    expect(plane(row("y=a^x")).params).toEqual({ a: 2 });
    expect(plane(row("\\frac{x^2}{a^2}+\\frac{y^2}{b^2}=1")).params).toEqual({ a: 3, b: 2 });
  });

  it("writes the marks asked for, a meeting point once", () => {
    const { rows } = axesScene(plane(row("y=x^2", { marks: ["vertex", "crossing"] }), row("y=x+2", { marks: ["crossing"] })));
    expect(rows[0].dots.map(({ at }) => at)).toEqual([[0, 0], [-1, 1], [2, 4]]);
    expect(rows[1].dots).toEqual([]);
  });

  it("uses a function of another row, wherever that row is", () => {
    const { rows } = axesScene(plane(row("y=f(x-2)"), row("f(x)=x^2")));
    expect(rows[0].error).toBeNull();
    expect(rows[0].curve!.as!.at(2)).toBe(0);
    expect(axesScene(plane(row("f(x)=f(x)+1"))).rows[0].error).toMatch("自己");
  });

  it("fits what matters into view, with equal units where it can", () => {
    const item = fitted(plane(row("y=x^2-10x+30"))), { width, height, xMin, xMax, yMin, yMax } = item;
    expect(showsAll(plane(row("y=x^2-2x-3")))).toBe(true);
    expect(showsAll(plane(row("y=x^2-10x+30")))).toBe(false);
    expect(showsAll(item)).toBe(true);
    expect(xMax).toBeGreaterThan(5);
    const steep = fitted(plane(row("y=20x+300")));
    expect((steep.yMax - steep.yMin) / (steep.xMax - steep.xMin)).toBeGreaterThan(4);
    const even = fitted(plane(row("\\frac{x^2}{100}+\\frac{y^2}{64}=1")));
    expect(even.width / (even.xMax - even.xMin)).toBeCloseTo(even.height / (even.yMax - even.yMin));
    expect(width / (xMax - xMin) / (height / (yMax - yMin))).toBeGreaterThan(0.99);
  });

  it("shows more of the plane without moving what is there", () => {
    const item = plane(row("y=x")), wider = extended(extended(item, "right", 620), "top", -30);
    expect(onBoard(wider, [2, 3])[0]).toBeCloseTo(onBoard(item, [2, 3])[0]);
    expect(onBoard(wider, [2, 3])[1]).toBeCloseTo(onBoard(item, [2, 3])[1]);
    expect(wider.xMax).toBeCloseTo(8);
  });

  it("numbers its axes at even steps, also in parts of π", () => {
    expect(ticksOf(-5, 5, 40, 26).ticks.map(({ latex }) => latex)).toEqual(["−5", "−4", "−3", "−2", "−1", "0", "1", "2", "3", "4", "5"]);
    expect(ticksOf(0, 1, 100, 26).ticks.map(({ latex }) => latex)).toEqual(["0.0", "0.5", "1.0"]);
    expect(ticksOf(-4, 4, 30, 34, true).ticks.map(({ latex, over }) => over ? `${latex}/${over}` : latex)).toEqual(["−π", "−π/2", "π/2", "π"]);
    expect(countsInPi(plane(row("y=2\\sin(2x)")))).toBe(true);
    expect(countsInPi(plane(row("y=x\\sin a")))).toBe(false);
  });
});
