import { describe, expect, it } from "vitest";
import type { WhiteboardItem, WhiteboardShapeItem, WhiteboardSolidItem } from "../../../../shared/whiteboard/types";
import { translateItem } from "../geometry";
import { shapeIn, shapeSides, type ShapeChoice } from "./flatShapes";
import { newAxes } from "./axes";
import { wordsOn } from "./axesLabels";
import { LETTER_REACH, letterAt, lettersOn, withLetterAt, type PlacedLetter } from "./letters";
import { solidIn, solidParts } from "./solids";

type Spot = [number, number];
const box = { x: 100, y: 100, width: 220, height: 170 };
const shape = (choice: ShapeChoice, names: string, id: string = choice): WhiteboardShapeItem => ({ id, kind: "shape", color: "#111", width: 3, ...shapeIn(choice, box), names });
const segment = (from: Spot, to: Spot, names?: string): WhiteboardShapeItem => ({ id: "segment", kind: "shape", shapeType: "line", color: "#111", width: 3, points: [from, to], ...(names ? { names } : {}) });
const written = (letters: readonly PlacedLetter[]) => letters.map(({ letter: { base, sub, prime } }) => base + sub + prime).join("");
const find = (letters: readonly PlacedLetter[], base: string) => letters.find(({ letter }) => letter.base === base)!;
/** The share of a letter, across or down, that a line runs into; it may brush the edge. */
const crosses = ({ x, y, w, h }: PlacedLetter, [[ax, ay], [bx, by]]: [Spot, Spot]) => Array.from({ length: 401 }, (_, i) => i / 400).some(t => Math.abs(ax + (bx - ax) * t - x) < w * 0.9 && Math.abs(ay + (by - ay) * t - y) < h * 0.9);
const sidesOf = (item: WhiteboardItem): [Spot, Spot][] => item.kind === "shape" ? shapeSides(item) : item.kind === "solid" ? [...solidParts(item).front, ...solidParts(item).back].flatMap(line => line.slice(1).map((end, i): [Spot, Spot] => [line[i], end])) : [];

describe("letters at corners", () => {
  it("move off a side that the end of a segment lies on", () => {
    const triangle = shape("triangle", "ABC"), [a, b, c] = triangle.points;
    for (const [from, to] of [[a, b], [b, c], [a, c]] as const) for (const share of [0.25, 0.5, 0.75]) {
      const on: Spot = [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share], items = [triangle, segment([210, 190], on, "ED")], letters = lettersOn(items);
      expect(written(letters)).toBe("ABCED");
      for (const letter of letters) for (const side of items.flatMap(sidesOf)) expect(crosses(letter, side)).toBe(false);
      // Still beside its own corner.
      expect(Math.hypot(find(letters, "D").x - on[0], find(letters, "D").y - on[1])).toBeLessThan(30);
    }
  });

  it("make way for a line that is drawn later, by hand as well", () => {
    const triangle = shape("triangle", "ABC"), before = find(lettersOn([triangle]), "A"), across: [Spot, Spot] = [[before.x - 40, before.y], [before.x + 40, before.y]];
    const stroke: WhiteboardItem = { id: "stroke", kind: "stroke", tool: "pen", color: "#111", width: 3, points: Array.from({ length: 41 }, (_, i): Spot => [across[0][0] + 2 * i, before.y]) };
    for (const line of [segment(...across), stroke]) expect(crosses(find(lettersOn([triangle, line]), "A"), across)).toBe(false);
    expect(find(lettersOn([triangle, { ...stroke, tool: "highlighter" }]), "A")).toEqual(before);
  });

  it("keep off the lines of a redrawn picture", () => {
    const de = segment([200, 200], [300, 200], "DE"), before = find(lettersOn([de]), "E"), picture = { x: 100, y: 100, width: 400, height: 200 };
    const across: [Spot, Spot] = [[before.x - 60, before.y], [before.x + 60, before.y]], share = ([x, y]: Spot): Spot => [(x - 100) / 400, (y - 100) / 200];
    const guides = { points: [], lines: [[...share(across[0]), ...share(across[1])] as [number, number, number, number]] };
    expect(crosses(find(lettersOn([de], [{ ...picture, guides }]), "E"), across)).toBe(false);
    expect(crosses(find(lettersOn([de, { id: "image", kind: "image", assetId: "a", ...picture, guides }]), "E"), across)).toBe(false);
  });

  it("stay where they are while nothing is in the way", () => {
    const triangle = shape("triangle", "ABC"), alone = lettersOn([triangle]);
    expect(lettersOn([triangle, segment([600, 100], [700, 200], "DE")]).slice(0, 3)).toEqual(alone);
    const middle = triangle.points.reduce(([x, y], [px, py]) => [x + px / 3, y + py / 3], [0, 0]);
    // Outside the figure, each on its own side.
    for (const { x, y, corner } of alone) expect((x - corner[0]) * (corner[0] - middle[0]) + (y - corner[1]) * (corner[1] - middle[1])).toBeGreaterThan(0);
  });

  it("are clear of the edges of solids and of each other", () => {
    for (const choice of ["cube", "box", "prism3", "pyramid3", "pyramid4", "frustum4"] as const) {
      const names = { cube: "ABCD-A1B1C1D1", box: "ABCD-A1B1C1D1", prism3: "ABC-A1B1C1", pyramid3: "P-ABC", pyramid4: "P-ABCD", frustum4: "ABCD-A1B1C1D1" }[choice], item: WhiteboardSolidItem = { id: "s", kind: "solid", color: "#111", width: 3, ...solidIn(choice, box), names };
      const letters = lettersOn([item]);
      letters.forEach((one, i) => { for (const other of letters.slice(i + 1)) expect(Math.abs(one.x - other.x) < (one.w + other.w) * 0.9 && Math.abs(one.y - other.y) < (one.h + other.h) * 0.9).toBe(false); });
    }
  });

  it("keep off the numbers and names of a coordinate system", () => {
    const axes = newAxes("axes", false, { x: 0, y: 0, width: 400, height: 400 }, { color: "#111", grid: true, numbers: true }), o: Spot = [200, 200];
    for (const to of [[330, 200], [290, 260], [120, 200]] as Spot[]) {
      const triangle: WhiteboardShapeItem = { ...shape("triangle", "ABC"), points: [[260, 90], o, to] };
      for (const { x, y, w, h } of lettersOn([axes, triangle])) for (const word of wordsOn(axes)) expect(Math.abs(x - word.x - word.w / 2) < (w + word.w / 2) * 0.85 && Math.abs(y - word.y - word.h / 2) < (h + word.h / 2) * 0.85).toBe(false);
    }
  });

  it("are written once where two figures share a corner and its name", () => {
    const triangle = shape("triangle", "ABC"), [a] = triangle.points;
    expect(written(lettersOn([triangle, segment(a, [210, 270], "AD")]))).toBe("ABCD");
    expect(written(lettersOn([triangle, segment([a[0] + 40, a[1]], [210, 270], "AD")]))).toBe("ABCAD");
  });

  it("stay where they were dragged, go along with the figure and make others give way", () => {
    const triangle = shape("triangle", "ABC"), b = find(lettersOn([triangle]), "B"), to: Spot = [b.corner[0] + 20, b.corner[1] + 24], moved = withLetterAt(triangle, b, to);
    expect(moved.lettersAt).toEqual([null, [20, 24]]);
    expect(find(lettersOn([moved, segment([to[0] - 40, to[1]], [to[0] + 40, to[1]])]), "B")).toMatchObject({ x: to[0], y: to[1] });
    expect(find(lettersOn([translateItem(moved, 50, -30)]), "B")).toMatchObject({ x: to[0] + 50, y: to[1] - 30 });
    // Another letter that would stand there goes elsewhere.
    const near = segment([to[0] - 60, to[1] + 10], [to[0] - 11, to[1] + 10], "EF"), f = find(lettersOn([moved, near]), "F");
    expect(Math.abs(f.x - to[0]) < (f.w + b.w) * 0.9 && Math.abs(f.y - to[1]) < (f.h + b.h) * 0.9).toBe(false);
  });

  it("cannot be dragged away from their corner", () => {
    const triangle = shape("triangle", "ABC"), a = find(lettersOn([triangle]), "A"), [x, y] = withLetterAt(triangle, a, [a.corner[0] + 300, a.corner[1] - 400]).lettersAt![0]!;
    expect(Math.hypot(x, y)).toBeCloseTo(LETTER_REACH, 0);
    expect(x / y).toBeCloseTo(-300 / 400, 1);
  });

  it("are found at a place, the nearest first", () => {
    const letters = lettersOn([shape("triangle", "ABC")]), a = find(letters, "A");
    expect(letterAt(letters, [a.x + 2, a.y], 0)?.letter).toBe(a);
    expect(letterAt(letters, [a.x + a.w + 6, a.y], 2)).toBeNull();
  });
});
