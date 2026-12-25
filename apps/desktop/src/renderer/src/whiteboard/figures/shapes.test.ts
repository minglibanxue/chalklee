import { describe, expect, it } from "vitest";
import type { WhiteboardShapeItem, WhiteboardSolidItem } from "../../../../shared/whiteboard/types";
import { reshaped, sectorAngles, shapeCorners, shapeIn, type ShapeChoice } from "./flatShapes";
import { freshNames, lettersOf, tidyNames } from "./names";
import { reshapedSolid, solidIn, solidLetters, solidParts, type SolidChoice } from "./solids";

type Spot = [number, number];
const box = { x: 100, y: 100, width: 200, height: 150 };
const shape = (choice: ShapeChoice): WhiteboardShapeItem => ({ id: "s", kind: "shape", color: "#111", width: 3, ...shapeIn(choice, box) });
const solid = (choice: SolidChoice, names?: string): WhiteboardSolidItem => ({ id: "s", kind: "solid", color: "#111", width: 3, ...solidIn(choice, choice === "cube" || choice === "sphere" ? { ...box, height: 200 } : box), ...(names ? { names } : {}) });
const side = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angle = (a: Spot, at: Spot, b: Spot) => { const u = [a[0] - at[0], a[1] - at[1]], v = [b[0] - at[0], b[1] - at[1]]; return Math.acos((u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v)) * 180 / Math.PI; };
const isParallel = (a: Spot, b: Spot, c: Spot, d: Spot) => Math.abs((b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0])) < 1e-6 * side(a, b) * side(c, d) + 1e-6;

describe("flat shapes keep what they are while dragged", () => {
  const places: Spot[] = [[57, 83], [340, 260], [210, 33], [131, 287]];
  it.each([0, 1, 2])("a right triangle at corner %s", corner => {
    for (const place of places) { const { points } = reshaped(shape("right"), corner, place); expect(angle(points[0], points[2], points[1])).toBeCloseTo(90, 6); if (corner < 2) expect(points[corner]).toEqual(place); }
  });
  it.each([0, 1, 2])("an isosceles triangle at corner %s", corner => {
    for (const place of places) { const { points: [a, b, c] } = reshaped(shape("isosceles"), corner, place); expect(side(a, b)).toBeCloseTo(side(a, c), 6); }
  });
  it.each([0, 1, 2, 3])("four-cornered shapes at corner %s", corner => {
    for (const place of places) {
      const [a, b, c, d] = reshaped(shape("parallelogram"), corner, place).points;
      expect(isParallel(a, b, d, c) && isParallel(a, d, b, c)).toBe(true);
      const rhombus = reshaped(shape("rhombus"), corner, place).points, sides = rhombus.map((spot, i) => side(spot, rhombus[(i + 1) % 4]));
      for (const one of sides) expect(one).toBeCloseTo(sides[0], 6);
      const trapezoid = reshaped(shape("trapezoid"), corner, place).points;
      expect(isParallel(trapezoid[0], trapezoid[3], trapezoid[1], trapezoid[2])).toBe(true);
      expect(trapezoid[corner]).toEqual(place);
      expect(reshaped(shape("rect"), corner, place).points).toHaveLength(2);
    }
  });
  it("regular shapes", () => {
    for (const choice of ["equilateral", "pentagon", "hexagon"] as const) {
      const { points } = reshaped(shape(choice), 1, [80, 300]), sides = points.map((spot, i) => side(spot, points[(i + 1) % points.length]));
      for (const one of sides) expect(one).toBeCloseTo(sides[0], 6);
    }
  });
  it("circles about their middle, ellipses one way at a time, squares with Shift", () => {
    expect(reshaped({ ...shape("circle"), points: [[0, 0], [100, 100]] }, 0, [120, 50]).points).toEqual([[-20, -20], [120, 120]]);
    expect(reshaped({ ...shape("ellipse"), points: [[0, 0], [100, 60]] }, 1, [50, -20]).points).toEqual([[0, -20], [100, 80]]);
    expect(shapeCorners(reshaped({ ...shape("rect"), points: [[0, 0], [100, 60]] }, 2, [80, 50], true))[2]).toEqual([80, 80]);
  });
  it("a sector with equal radii", () => {
    const { points } = reshaped(shape("sector"), 2, [100, 50]);
    expect(side(points[0], points[1])).toBeCloseTo(side(points[0], points[2]), 6);
    expect(sectorAngles(points).turn * 180 / Math.PI).toBeCloseTo(90, 6);
  });
});

describe("solids", () => {
  const dashed = (item: WhiteboardSolidItem) => { const { back, corners } = solidParts(item); return back.map(([a, b]) => [a, b].map(end => corners.findIndex(corner => side(corner, end) < 1e-6)).sort().join("-")).sort(); };
  it("dashes the edges a textbook dashes", () => {
    // Corner 3 is D, behind; for a prism and a pyramid on a triangle the side at the back is AC.
    expect(dashed(solid("cube"))).toEqual(["0-3", "2-3", "3-7"]);
    expect(dashed(solid("box"))).toEqual(["0-3", "2-3", "3-7"]);
    expect(dashed(solid("prism3"))).toEqual(["0-2"]);
    expect(dashed(solid("pyramid3"))).toEqual(["0-2"]);
    expect(dashed(solid("pyramid4"))).toEqual(["0-3", "2-3", "3-4"]);
    expect(dashed(solid("frustum4"))).toEqual(["0-3", "2-3", "3-7"]);
  });
  it("finds the edges behind anew when a corner is dragged", () => {
    // With the depth going to the left, the corner behind is C.
    expect(dashed(reshapedSolid(solid("cube"), 2, [60, 250]))).toEqual(["1-2", "2-3", "2-6"]);
  });
  it("draws round solids with the far half of the base dashed", () => {
    for (const choice of ["cylinder", "cone", "frustum"] as const) {
      const { front, back } = solidParts(solid(choice));
      expect(back).toHaveLength(1);
      const [, y] = solid(choice).points[0];
      expect(back[0].slice(3, -3).every(spot => spot[1] < y)).toBe(true);
      expect(front.length).toBeGreaterThan(2);
    }
    expect(solidParts(solid("sphere")).back).toHaveLength(1);
  });
  it("keeps an apex over the middle as the base grows, and the shares of a frustum", () => {
    const { points: [a, b, d, p] } = reshapedSolid(solid("pyramid4"), 1, [500, 250]);
    expect(p[0]).toBeCloseTo((b[0] + d[0]) / 2, 6);
    expect(a).toEqual([100, 250]);
    const { points } = reshapedSolid(solid("frustum4"), 1, [500, 250]);
    expect(side(points[3], points[4]) / side(points[0], points[1])).toBeCloseTo(0.5, 6);
    expect(reshapedSolid(solid("cone"), 2, [900, 20]).points[2]).toEqual([200, 20]);
  });
  it("names corners in the usual order", () => {
    const named = solidLetters(solid("pyramid4", "P-ABCD"));
    expect(named.map(({ letter }) => letter.base).join("")).toBe("PABCD");
    expect(named[0].at).toEqual([200, 100]);
    expect(solidLetters(solid("cube", "ABCD-A₁B₁C₁D₁")).map(({ letter: { base, sub } }) => base + sub).join(" ")).toBe("A B C D A1 B1 C1 D1");
  });
});

describe("letters", () => {
  it("reads and tidies what is typed", () => {
    expect(lettersOf("A1B'C")).toEqual([{ base: "A", sub: "1", prime: "" }, { base: "B", sub: "", prime: "′" }, { base: "C", sub: "", prime: "" }]);
    expect(tidyNames("ABC-A1B1C1")).toBe("ABC-A₁B₁C₁");
  });
  it("takes the next free letters for another figure", () => {
    expect(freshNames("ABC", [])).toBe("ABC");
    expect(freshNames("ABC", ["ABC"])).toBe("DEF");
    expect(freshNames("O", ["O"])).toBe("A");
    expect(freshNames("ABCD-A₁B₁C₁D₁", ["ABC"])).toBe("DEFG-D₁E₁F₁G₁");
  });
});
