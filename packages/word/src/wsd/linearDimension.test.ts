import { describe, expect, it } from "vitest";
import { dimensionLeader, dimensionProjection, fitDimension } from "./linearDimension";

describe("linear dimension geometry", () => {
  it("cuts the line at the text box even when the measurement runs backwards", () => {
    const vertical = dimensionProjection(740, 1400, 90);
    expect(vertical).toMatchObject({ width: 1400, half: 700 });
    const diagonal = dimensionProjection(1600, 1200, 45);
    expect(diagonal.width).toBe(1980);
    expect(diagonal.half).toBe(848);
    expect(fitDimension(9400, 600, vertical.width, 1200, 0x280010, true, true, vertical.half, true))
      .toMatchObject({ x: 5000, start: 5700, end: 4300, bridge: false });
  });

  it("distinguishes a shared dot from the two outside arrows", () => {
    const interval = (first: boolean, last: boolean) =>
      fitDimension(0, 1800, 740, 1200, 0x280050, first, last, 370, false);
    expect(interval(true, true)).toMatchObject({ start: -1680, end: 3480, bridge: true, dotStart: false, dotEnd: false });
    expect(interval(true, false)).toMatchObject({ start: -1680, end: 900, dotStart: false, dotEnd: true });
    expect(interval(false, true)).toMatchObject({ start: 900, end: 3480, dotStart: true, dotEnd: false });
  });

  it("uses the closer side of a displaced label and respects a hidden leader", () => {
    expect(dimensionLeader(500, 700, false, [0, 0], 600, 600, 1000, 0, true)).toEqual({
      center: [1800, -800], points: [[500, 700], [1000, -800], [1500, -800]]
    });
    expect(dimensionLeader(500, 700, true, [-2000, 1800], 600, 600, 1000, 0, true)).toEqual({
      center: [-2000, 1800], points: [[500, 700], [-1200, 1800], [-1700, 1800]]
    });
    expect(dimensionLeader(500, 700, true, [0, 0], 600, 600, 1000, 0, false))
      .toEqual({ center: [500, 2200], points: [] });
  });
});
