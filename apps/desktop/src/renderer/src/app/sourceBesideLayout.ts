import { FIXED_LAYOUT_WIDTH, SIDEBAR_LIMITS, type SidebarSide } from "./sidebarSizing";

/** Each side keeps at least this width; below this the original opens in its own tab. */
export const SOURCE_BESIDE_MIN_WIDTH = 400;
/** Width of the 8px drag gutter between the document and its original beside it. */
export const SOURCE_BESIDE_GUTTER = 8;
/** Minimum center width reserved for both cards and the gutter between them. */
export const SOURCE_BESIDE_MIN_TOTAL = SOURCE_BESIDE_MIN_WIDTH * 2 + SOURCE_BESIDE_GUTTER;

export const SOURCE_SPLIT_RATIO_KEY = "chalklee.sourceSplitRatio";
export const SOURCE_SPLIT_DEFAULT = 0.5;
export const SOURCE_SPLIT_MIN_RATIO = 0.28;
export const SOURCE_SPLIT_MAX_RATIO = 0.72;
export const SOURCE_SPLIT_MIN_PANE = 320;

/**
 * Whether the window can hold the document and its original side by side once both sidebars step aside.
 */
export function canFitSourceBeside(bodyWidth: number): boolean {
  return bodyWidth - FIXED_LAYOUT_WIDTH >= SOURCE_BESIDE_MIN_TOTAL;
}

/**
 * Clamps the document's share of the combined document + original width, keeping both sides readable.
 */
export function clampSourceSplitRatio(ratio: number, availableWidth?: number): number {
  const safe = Number.isFinite(ratio) ? ratio : SOURCE_SPLIT_DEFAULT;
  let min = SOURCE_SPLIT_MIN_RATIO;
  let max = SOURCE_SPLIT_MAX_RATIO;
  if (typeof availableWidth === "number" && Number.isFinite(availableWidth) && availableWidth > 0) {
    const bound = Math.min(0.5, SOURCE_SPLIT_MIN_PANE / availableWidth);
    min = Math.max(min, bound);
    max = Math.min(max, 1 - bound);
    if (min > max) return SOURCE_SPLIT_DEFAULT;
  }
  return Math.round(Math.min(max, Math.max(min, safe)) * 1000) / 1000;
}

export function loadSourceSplitRatio(): number {
  try {
    const raw = localStorage.getItem(SOURCE_SPLIT_RATIO_KEY);
    if (!raw) return SOURCE_SPLIT_DEFAULT;
    return clampSourceSplitRatio(Number(raw));
  } catch {
    return SOURCE_SPLIT_DEFAULT;
  }
}

export function saveSourceSplitRatio(ratio: number): void {
  try {
    localStorage.setItem(SOURCE_SPLIT_RATIO_KEY, String(clampSourceSplitRatio(ratio)));
  } catch {
    // Ratio still works for the current session when storage is unavailable.
  }
}

export type SourceBesideSidebarAction = "keep" | "collapse-other" | "close-beside";

/**
 * Decides how sidebars and the side-by-side original coexist after the teacher opens a sidebar during comparison.
 * The sidebar just opened stays: both sidebars stay if all four panes fit at minimum sidebar widths; otherwise the
 * opposite sidebar steps aside; only when even one sidebar leaves too little room does the original close.
 */
export function planSourceBesideSidebar({
  bodyWidth,
  openedSide,
  leftVisible,
  rightVisible,
  leftWidth,
  rightWidth
}: {
  bodyWidth: number;
  openedSide: SidebarSide;
  leftVisible: boolean;
  rightVisible: boolean;
  leftWidth: number;
  rightWidth: number;
}): SourceBesideSidebarAction {
  const available = bodyWidth - FIXED_LAYOUT_WIDTH;
  const otherSide: SidebarSide = openedSide === "left" ? "right" : "left";
  const otherVisible = otherSide === "left" ? leftVisible : rightVisible;
  const openedMin = SIDEBAR_LIMITS[openedSide].min;

  if (otherVisible) {
    const bothWidth = Math.min(leftWidth, SIDEBAR_LIMITS.left.max) + Math.min(rightWidth, SIDEBAR_LIMITS.right.max);
    if (available - bothWidth >= SOURCE_BESIDE_MIN_TOTAL) {
      return "keep";
    }
    if (available - openedMin >= SOURCE_BESIDE_MIN_TOTAL) {
      return "collapse-other";
    }
    return "close-beside";
  }

  return available - openedMin >= SOURCE_BESIDE_MIN_TOTAL ? "keep" : "close-beside";
}
