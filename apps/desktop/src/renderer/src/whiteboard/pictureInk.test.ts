import { describe, expect, it } from "vitest";
import type { WhiteboardItem } from "../../../shared/whiteboard/types";
import { scaleItem, translateItem } from "./geometry";
import { inkOnPicture, withInkOnPictures } from "./pictureInk";

const picture = { id: "figure", kind: "image" as const, x: 100, y: 100, width: 300, height: 200, assetId: "a" };
const line = (id: string, from: [number, number], to: [number, number], shapeType: "line" | "arrow" = "line"): WhiteboardItem => ({ id, kind: "shape", shapeType, color: "#fff", width: 3, points: [from, to] });
const stroke = (id: string, points: [number, number][]): WhiteboardItem => ({ id, kind: "stroke", tool: "pen", color: "#fff", width: 3, points });
const on = (...items: WhiteboardItem[]) => [...inkOnPicture(picture, items)].sort();

describe("ink on a picture", () => {
  it("takes lines on it and lines that start on it, with the letters at their ends", () => {
    expect(on(line("inside", [120, 120], [380, 280]), line("longer", [380, 280], [520, 280]), line("away", [500, 100], [700, 100]))).toEqual(["inside", "longer"]);
    const letter = [stroke("d1", [[528, 270], [528, 290]]), stroke("d2", [[528, 270], [540, 280], [528, 290]])];
    expect(on(line("longer", [380, 280], [520, 280]), ...letter)).toEqual(["d1", "d2", "longer"]);
    expect(on(...letter)).toEqual([]);
  });

  it("keeps writing together at the picture's edge", () => {
    const word = [[380, 390], [398, 410], [418, 430], [440, 460]].map(([a, b], i) => stroke(`w${i}`, [[a, 150], [b, 170]]));
    expect(on(...word)).toEqual([]);
    expect(on(...word.map(item => translateItem(item, -60, 0)))).toEqual(["w0", "w1", "w2", "w3"]);
  });

  it("takes a short text by its letters, not by the width of its box", () => {
    const text: WhiteboardItem = { id: "t", kind: "text", x: 370, y: 200, width: 260, text: "D", color: "#fff", fontSize: 18 };
    expect(on(text)).toEqual(["t"]);
    expect(on({ ...text, text: "由勾股定理可以得到斜边的长" })).toEqual([]);
  });

  it("leaves what was there before the picture, and other pictures", () => {
    const before = line("before", [150, 150], [300, 150]), after = line("after", [150, 200], [300, 200]), other = { ...picture, id: "other", x: 120 };
    expect([...withInkOnPictures(new Set(["figure"]), [before, picture, after, other])].sort()).toEqual(["after", "figure"]);
    expect([...withInkOnPictures(new Set(["after"]), [before, picture, after])]).toEqual(["after"]);
  });

  it("stays on the same place of the picture when both are enlarged", () => {
    const share = (item: typeof picture, x: number, y: number) => [(x - item.x) / item.width, (y - item.y) / item.height];
    const ink = scaleItem(line("l", [175, 150], [325, 250]), 94, 94, 1.7, 1.7), large = scaleItem(picture, 94, 94, 1.7, 1.7) as typeof picture;
    if (ink.kind !== "shape") throw new Error();
    ink.points.forEach(([x, y], i) => share(large, x, y).forEach((value, axis) => expect(value).toBeCloseTo([[0.25, 0.25], [0.75, 0.75]][i][axis], 6)));
  });
});
