import { describe, expect, it } from "vitest";
import type { WhiteboardFigureGuides, WhiteboardItem } from "../../../shared/whiteboard/types";
import { newAxes } from "./figures/axes";
import { guidesOnBoard, lineEnd, lineStart, lineUpShape } from "./lineUp";

/** Triangle A(100, 100), B(100, 300), C(400, 300) on a figure at (50, 50), 400 by 300. */
const triangle: WhiteboardFigureGuides = {
  points: [[0.125, 1 / 6], [0.125, 5 / 6], [0.875, 5 / 6]],
  lines: [[0.125, 1 / 6, 0.125, 5 / 6], [0.125, 5 / 6, 0.875, 5 / 6], [0.875, 5 / 6, 0.125, 1 / 6]]
};
const figure = (ink: WhiteboardItem[] = [], guides: WhiteboardFigureGuides | null = triangle) => guidesOnBoard([{ x: 50, y: 50, width: 400, height: 300, guides }], ink);
const near = (spot: readonly number[] | undefined, x: number, y: number) => { expect(spot?.[0]).toBeCloseTo(x, 1); expect(spot?.[1]).toBeCloseTo(y, 1); };
const free = { onFigure: true, steps: false };

describe("lining up lines with a figure", () => {
  it("joins two points of a figure", () => {
    const start = lineStart(figure(), [105, 94], 10);
    near(start?.at, 100, 100);
    near(lineEnd(figure(), start!.at, [393, 306], 10, free).end, 400, 300);
    // With Shift held, a point still comes before the steps of 15°.
    near(lineEnd(figure(), start!.at, [393, 306], 10, { onFigure: true, steps: true }).end, 400, 300);
  });

  it("finds the middle of a side and the foot of a perpendicular, and names them", () => {
    const middle = lineEnd(figure(), [100, 100], [253, 296], 10, free);
    near(middle.end, 250, 300);
    expect(middle.mark?.name).toBe("中点");
    const foot = lineEnd(figure(), [320, 120], [323, 305], 10, free);
    near(foot.end, 320, 300);
    expect(foot.mark?.name).toBe("垂直");
  });

  it("goes on from a side, and runs parallel to one", () => {
    const further = lineEnd(figure(), [400, 300], [520, 303], 10, free);
    near(further.end, 520, 300);
    expect(further.mark?.name).toMatch(/延长线|水平/);
    const beyond = lineEnd(figure(), [400, 300], [483, 354], 10, free);
    expect(beyond.mark?.name).toBe("延长线");
    expect((beyond.end[1] - 300) / (beyond.end[0] - 400)).toBeCloseTo(200 / 300, 2);
    expect(lineEnd(figure(), [100, 300], [31, 253], 10, free).mark?.name).toBe("平行");
  });

  it("leaves lines alone away from figures", () => {
    expect(lineStart(figure(), [700, 500], 10)).toBeNull();
    expect(lineEnd(figure(), [700, 500], [800, 502], 10, { onFigure: false, steps: false })).toEqual({ end: [800, 502], mark: null });
    expect(lineEnd(guidesOnBoard([]), [0, 0], [100, 3], 10, { onFigure: false, steps: true }).end[1]).toBeCloseTo(0);
  });

  it("lines up with lines, shapes, solids and coordinate systems drawn before", () => {
    const line = (id: string, points: [number, number][]): WhiteboardItem => ({ id, kind: "shape", shapeType: "line", color: "#fff", width: 3, points });
    const guides = figure([line("on", [[150, 100], [600, 200]]), line("off", [[700, 100], [900, 100]])], null);
    near(lineStart(guides, [604, 195], 10)?.at, 600, 200);
    near(lineStart(guides, [703, 103], 10)?.at, 700, 100);
    const cone: WhiteboardItem = { id: "c", kind: "solid", solid: "cone", color: "#fff", width: 3, points: [[1000, 300], [1080, 300], [1000, 120]] };
    near(lineEnd(guidesOnBoard([], [cone]), [1000, 120], [1004, 293], 10, free).end, 1000, 300);
    const axes: WhiteboardItem = { ...newAxes("a", false, { x: 0, y: 0, width: 400, height: 400 }, { color: "#fff", grid: true, numbers: true }), rows: [{ id: "r", latex: "y=x^2-1", hue: "blue" }] };
    const plotted = lineStart(guidesOnBoard([], [axes]), [283, 156], 10);
    near(plotted?.at, 280, 160);
    expect(plotted?.name).toBe("(2, 1)");
    // Between whole numbers, on the curve.
    const [x, y] = lineStart(guidesOnBoard([], [axes]), [256, 178], 8)!.at;
    expect((200 - y) / 40).toBeCloseTo(((x - 200) / 40) ** 2 - 1, 0);
  });

  it("puts a recognized line and triangle on the points, and keeps a level line level", () => {
    near(lineUpShape(figure(), { shapeType: "line", points: [[104, 296], [394, 304]] }, 10).shape.points[1], 400, 300);
    const level = lineUpShape(figure(), { shapeType: "line", points: [[96, 104], [600, 104]] }, 10).shape.points;
    near(level[0], 100, 100);
    near(level[1], 600, 100);
    const { shape } = lineUpShape(figure(), { shapeType: "triangle", points: [[95, 104], [106, 295], [395, 305]] }, 10);
    near(shape.points[0], 100, 100); near(shape.points[1], 100, 300); near(shape.points[2], 400, 300);
    const circle = { shapeType: "circle" as const, points: [[100, 100], [200, 200]] as [number, number][] };
    expect(lineUpShape(figure(), circle, 10).shape).toBe(circle);
  });
});
