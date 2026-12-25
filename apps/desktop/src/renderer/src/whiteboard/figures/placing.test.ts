import { describe, expect, it } from "vitest";
import type { WhiteboardAxesItem, WhiteboardItem } from "../../../../shared/whiteboard/types";
import { curveSpotNear, newAxes, onBoard, withLetters } from "./axes";
import { axesLabels, sizeOf, withValues } from "./axesLabels";
import { axesScene } from "./axes";
import { numberIn } from "./AxesPanel";
import { shapeCorners } from "./flatShapes";
import { heldAt, holdsOf } from "./holds";
import { FIGURE_NAMES, FLAT_CHOICES, SOLID_CHOICES, figureAt, figureBetween, isFigureChoice, lettersTaken, namesFor, usualSize, type FigureChoice } from "./placing";

const look = { color: "#1c2024", width: 3, dashed: false, grid: true, numbers: true };
const seen = { x: 0, y: 0, width: 1200, height: 800 };
const axes = (...latex: string[]): WhiteboardAxesItem => withLetters({ ...newAxes("axes", false, { x: 100, y: 100, width: 400, height: 400 }, look), rows: latex.map((latex, i) => ({ id: `r${i}`, latex, hue: "blue" as const })) });

describe("putting figures on the board", () => {
  const choices = Object.keys(FIGURE_NAMES) as FigureChoice[];

  it("puts every figure down in its usual size, around the place clicked", () => {
    expect(new Set(choices)).toEqual(new Set(["axes", "numberLine", ...FLAT_CHOICES, ...SOLID_CHOICES]));
    for (const choice of choices) {
      const item = figureAt(choice, "id", [600, 400], look, seen), holds = holdsOf(item!, 1);
      expect(item, choice).not.toBeNull();
      expect(holds.at.every(([x, y]) => Math.abs(x - 600) <= usualSize(choice)[0] && Math.abs(y - 400) <= usualSize(choice)[1]), choice).toBe(true);
    }
  });

  it("keeps a figure put down by the edge on the board", () => {
    const item = figureAt("axes", "id", [5, 795], look, seen) as WhiteboardAxesItem;
    expect([item.x >= 0, item.y + item.height <= 800]).toEqual([true, true]);
  });

  it("draws nothing until a drag is long enough to be a figure", () => {
    expect(figureBetween("rect", "id", [0, 0], [4, 4], look, false)).toBeNull();
    expect(figureBetween("line", "id", [0, 0], [2, 1], look, false)).toBeNull();
    expect(figureBetween("axes", "id", [0, 0], [60, 60], look, false)).toBeNull();
  });

  it("follows a drag to any side, a circle staying round and a rectangle becoming a square with Shift", () => {
    const circle = figureBetween("circle", "id", [300, 300], [200, 240], look, false), square = figureBetween("rect", "id", [100, 100], [180, 150], look, true);
    expect(circle?.kind === "shape" && circle.points).toEqual([[200, 200], [300, 300]]);
    expect(square?.kind === "shape" && square.points).toEqual([[100, 100], [180, 180]]);
  });

  it("names a figure with the letters still free on the page", () => {
    const first = figureAt("triangle", "a", [200, 200], look, seen) as WhiteboardItem & { kind: "shape" }, named = { ...first, names: namesFor(first, []) };
    expect(named.names).toBe("ABC");
    expect(namesFor(first, lettersTaken([named]))).not.toMatch(/[ABC]/);
  });

  it("knows only its own choices", () => { expect([isFigureChoice("cube"), isFigureChoice("toString"), isFigureChoice(3)]).toEqual([true, false, false]); });
});

describe("taking hold of a figure", () => {
  it("moves one corner of a triangle", () => {
    const triangle = figureAt("triangle", "id", [400, 400], look, seen)!, [first, ...rest] = triangle.kind === "shape" ? shapeCorners(triangle) : [], moved = heldAt(triangle, 0, [first[0] + 30, first[1] - 20], false, 1);
    expect(moved.kind === "shape" && shapeCorners(moved)).toEqual([[first[0] + 30, first[1] - 20], ...rest]);
  });

  it("shows more of the plane when a side of the axes is dragged, at the same scale", () => {
    const item = axes("y=x^2"), wider = heldAt(item, 1, [586, 300], false, 1) as WhiteboardAxesItem;
    expect([wider.width, wider.xMin, wider.xMax, wider.yMax]).toEqual([480, -5, 7, 5]);
  });
});

describe("marking a place on a curve", () => {
  const near = (item: WhiteboardAxesItem, spot: [number, number], off: [number, number] = [0, 0]) => { const [x, y] = onBoard(item, spot); return curveSpotNear(item, [x + off[0], y + off[1]], 10); };

  it("takes the special point or whole coordinate close by", () => {
    const item = axes("y=x^2-2x-3");
    expect(near(item, [1, -4], [4, 3])?.spot).toEqual([1, -4]);
    expect(near(item, [2, -3], [2, 4])?.spot.map(value => Number(value.toFixed(9)))).toEqual([2, -3]);
    expect(near(item, [-4, -4])).toBeNull();
  });

  it("finds the mark already there", () => {
    const item = axes("y=x"), marked = { ...item, rows: [{ ...item.rows[0], spots: [[1, 1], [3, 3]] as [number, number][] }] };
    expect(near(marked, [3, 3], [3, 2])).toMatchObject({ row: 0, marked: 1 });
  });
});

describe("what is written beside curves", () => {
  it("keeps labels within the axes and off each other", () => {
    const item = axes("y=x^2-2x-3", "y=x+1"), marked = { ...item, rows: item.rows.map(row => ({ ...row, marks: ["xAxis", "yAxis", "vertex", "crossing"] as const })) } as unknown as WhiteboardAxesItem;
    const boxes = axesLabels(marked).map(({ latex, x, y, back }) => { const [w, h] = sizeOf(latex); return { latex, x: x + back[0] * w, y: y + back[1] * h, w, h }; });
    expect(boxes.length).toBeGreaterThan(5);
    for (const box of boxes) expect(box.x > -12 && box.y > -12 && box.x + box.w < 412 && box.y + box.h < 412, box.latex).toBe(true);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => {
      const across = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), down = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(across > 6 && down > 6, `${a.latex} on ${b.latex}`).toBe(false);
    }));
  });

  it("says what letters stand for", () => {
    const item = axes("y=ax^2");
    expect(withValues("y=ax^2", axesScene(item), item)[0]).toBe("y=ax^2\\quad(a=1)");
    expect(withValues("y=x^2", axesScene(axes("y=x^2")), item)).toEqual(["y=x^2"]);
  });
});

it("reads a number as it is typed", () => {
  expect(["2", " -0.5 ", "−3", "3/2", "2π"].map(numberIn)).toEqual([2, -0.5, -3, 1.5, 2 * Math.PI]);
  expect(["", "x", "1+"].map(numberIn)).toEqual([null, null, null]);
});
