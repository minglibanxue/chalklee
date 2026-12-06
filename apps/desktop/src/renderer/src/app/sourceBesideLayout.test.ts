import { describe, expect, it } from "vitest";
import { fitSidebarWidths, SIDEBAR_LIMITS } from "./sidebarSizing";
import {
  canFitSourceBeside,
  clampSourceSplitRatio,
  planSourceBesideSidebar,
  SOURCE_BESIDE_MIN_TOTAL,
  SOURCE_SPLIT_DEFAULT
} from "./sourceBesideLayout";

describe("source beside layout", () => {
  it("judges side-by-side capacity after both sidebars step aside", () => {
    expect(canFitSourceBeside(840)).toBe(true);
    expect(canFitSourceBeside(839)).toBe(false);
    expect(canFitSourceBeside(1100)).toBe(true);
  });

  it("clamps split ratios to readable bounds on both sides", () => {
    expect(clampSourceSplitRatio(0.1)).toBe(0.28);
    expect(clampSourceSplitRatio(0.9)).toBe(0.72);
    expect(clampSourceSplitRatio(Number.NaN)).toBe(SOURCE_SPLIT_DEFAULT);
    // In an 800px combined area, each pane keeps at least 320px (0.4 .. 0.6).
    expect(clampSourceSplitRatio(0.28, 800)).toBe(0.4);
    expect(clampSourceSplitRatio(0.72, 800)).toBe(0.6);
  });

  it("lets one on-demand sidebar coexist on standard laptops and swaps the opposite one before closing the original", () => {
    // 1280px laptop: document + original + right pane fit together.
    expect(planSourceBesideSidebar({
      bodyWidth: 1280,
      openedSide: "right",
      leftVisible: false,
      rightVisible: true,
      leftWidth: 248,
      rightWidth: 380
    })).toBe("keep");

    // 1440px laptop: opening the right pane while the left pane is already open collapses the left pane.
    expect(planSourceBesideSidebar({
      bodyWidth: 1440,
      openedSide: "right",
      leftVisible: true,
      rightVisible: true,
      leftWidth: 248,
      rightWidth: 380
    })).toBe("collapse-other");

    // 1920px display: all four panes fit comfortably together.
    expect(planSourceBesideSidebar({
      bodyWidth: 1920,
      openedSide: "right",
      leftVisible: true,
      rightVisible: true,
      leftWidth: 248,
      rightWidth: 380
    })).toBe("keep");

    // Narrow 960px window: even one sidebar leaves less than the minimum for both cards.
    expect(planSourceBesideSidebar({
      bodyWidth: 960,
      openedSide: "right",
      leftVisible: false,
      rightVisible: true,
      leftWidth: 248,
      rightWidth: 380
    })).toBe("close-beside");
  });

  it("shrinks an oversized sidebar to keep both comparison cards readable", () => {
    const fitted = fitSidebarWidths({ left: 248, right: 500 }, 1280, { left: false, right: true }, SIDEBAR_LIMITS, SOURCE_BESIDE_MIN_TOTAL);
    expect(fitted.right).toBe(440);
  });
});
