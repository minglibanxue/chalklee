import { describe, expect, it } from "vitest";
import { bindCaps, lineCap, shaftEnd } from "./lineCaps";
import type { Stroke } from "./geometry";

describe("decorated line bodies", () => {
  it("leaves a short line intact up to the tip inset, including equality", () => {
    for (const length of [0, 1, 1106, 1107]) {
      expect(shaftEnd([0, length], [0, 0], 0x302, 120)).toEqual([0, length]);
    }
    expect(shaftEnd([0, 1108], [0, 0], 0x302, 120)).toEqual([0, 1]);
  });

  it("takes a curve marker's direction independently from the shortened shaft", () => {
    const c: Stroke = { commands: "MC  ", points: [[4000, 2000], [1800, 2000], [0, 1100], [0, 0]] };
    const result = bindCaps(c, 0x303, 0, 80);
    expect(result.stroke.points).toEqual([[3938, 1999], [1766, 1983], [0, 1089], [0, 0]]);
    expect(result.head).toEqual([[4000, 2000], [3642, 1992]]);
    const ink = lineCap(0x30a, [[0, 0], [0, 0]], true, 40, "red", "white", () => {});
    expect(ink).toContain("M120,180L0,0L-120,180");
  });

  it("uses the original direction at both ends and truncates each projected component", () => {
    const segment: Stroke = { commands: "ML", points: [[0, 0], [3000, 4000]] };
    expect(bindCaps(segment, 0x302, 0x302, 120).stroke.points).toEqual([[664, 885], [2336, 3115]]);
    expect(segment.points).toEqual([[0, 0], [3000, 4000]]);
    expect(bindCaps(segment, 0x329, 0x32e, 120).stroke.points).toEqual(segment.points);
  });
});
