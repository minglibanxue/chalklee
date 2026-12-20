import { describe, expect, it } from "vitest";
import { wheelZoomPercent } from "../viewers/zoomAnchor";
import { isIPad, pinchWheelDelta } from "./touchScreen";

describe("touch screens", () => {
  it("tells an iPad, which calls itself a Mac, from a Mac", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    expect(isIPad(mac, 5)).toBe(true);
    expect(isIPad(mac, 0)).toBe(false);
    expect(isIPad("Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X)", 5)).toBe(true);
    expect(isIPad("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10)).toBe(false);
  });

  it("zooms by as much as the fingers spread", () => {
    expect(wheelZoomPercent(80, pinchWheelDelta(1, 1.5))).toBeCloseTo(120, 0);
    expect(wheelZoomPercent(80, pinchWheelDelta(2, 1))).toBeCloseTo(40, 0);
  });
});
