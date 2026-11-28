import { describe, expect, it } from "vitest";
import {
  applyTrimToOverlayBox,
  captureBarPosition,
  captureBoxFromDrag,
  intersectWithPage,
  resizeCaptureBox
} from "./sourceCapture";

describe("sourceCapture geometry", () => {
  it("builds a normalized clamped box regardless of drag direction", () => {
    expect(captureBoxFromDrag(220, 180, 60, 40, 400, 300)).toEqual({
      left: 60,
      top: 40,
      width: 160,
      height: 140
    });
    expect(captureBoxFromDrag(-20, 50, 500, 400, 400, 300)).toEqual({
      left: 0,
      top: 50,
      width: 400,
      height: 250
    });
  });

  it("moves and resizes a box while staying inside bounds and above minimum size", () => {
    const start = { left: 100, top: 80, width: 120, height: 90 };
    expect(resizeCaptureBox(start, "move", 400, -200, 400, 300)).toEqual({
      left: 280,
      top: 0,
      width: 120,
      height: 90
    });
    expect(resizeCaptureBox(start, "nw", -30, 20, 400, 300)).toEqual({
      left: 70,
      top: 100,
      width: 150,
      height: 70
    });
    // Cannot shrink past minimum size.
    const shrunk = resizeCaptureBox(start, "e", -500, 0, 400, 300, 12);
    expect(shrunk).toEqual({ left: 100, top: 80, width: 12, height: 90 });
  });

  it("picks the page with largest overlap and clips selection to page and viewport", () => {
    const pages = [
      { pageNumber: 1, rect: { left: 50, top: 20, width: 300, height: 400 } },
      { pageNumber: 2, rect: { left: 50, top: 440, width: 300, height: 400 } }
    ];
    // Selection overhangs the left gutter and crosses slightly into page 2.
    const hit = intersectWithPage(
      { left: 20, top: 320, width: 180, height: 150 },
      pages,
      { left: 0, top: 0, width: 400, height: 600 }
    );
    expect(hit).not.toBeNull();
    expect(hit!.pageNumber).toBe(1);
    expect(hit!.clipped).toEqual({ left: 50, top: 320, width: 150, height: 100 });
    expect(hit!.fraction).toEqual({ x: 0, y: 0.75, width: 0.5, height: 0.25 });
  });

  it("returns null when selection lies outside every page", () => {
    const pages = [{ pageNumber: 1, rect: { left: 50, top: 20, width: 300, height: 400 } }];
    expect(intersectWithPage({ left: 0, top: 0, width: 40, height: 40 }, pages)).toBeNull();
  });

  it("maps normalized white-margin trim bounds back to overlay-local coordinates", () => {
    const trimmed = applyTrimToOverlayBox(
      { left: 150, top: 200, width: 200, height: 100 },
      { left: 100, top: 100 },
      { x: 0.1, y: 0.2, width: 0.7, height: 0.6 },
      440,
      600
    );
    expect(trimmed).toEqual({ left: 70, top: 120, width: 140, height: 60 });
  });

  it("positions the floating bar below or above the box without overflowing container edges", () => {
    // Fits below, clamped on left edge.
    expect(captureBarPosition({ left: 4, top: 50, width: 60, height: 80 }, 400, 500, 220, 34)).toEqual({
      left: 8,
      top: 140
    });
    // Near bottom: flips above the box.
    expect(captureBarPosition({ left: 120, top: 400, width: 160, height: 80 }, 400, 500, 220, 34)).toEqual({
      left: 90,
      top: 356
    });
  });
});
