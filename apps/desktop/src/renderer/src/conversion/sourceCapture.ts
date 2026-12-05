import type { ChalkLeeCropRect } from "../editor/ChalkLeeImageCrop";

export interface CaptureBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type CaptureHandleEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw" | "move";

export interface CapturePageCandidate {
  pageNumber: number;
  rect: CaptureBox;
}

export interface CapturePageHit {
  pageNumber: number;
  /** Clipped selection rectangle in the same coordinate space as `selection` and `pages`. */
  clipped: CaptureBox;
  /** Clipped rectangle as fractions (0..1) of the matched page's dimensions. */
  fraction: ChalkLeeCropRect;
}

export const MIN_CAPTURE_PX = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Builds a clamped box from a pointer drag inside a container of size `(boundsWidth, boundsHeight)`. */
export function captureBoxFromDrag(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  boundsWidth: number,
  boundsHeight: number
): CaptureBox {
  const x1 = clamp(startX, 0, boundsWidth);
  const y1 = clamp(startY, 0, boundsHeight);
  const x2 = clamp(endX, 0, boundsWidth);
  const y2 = clamp(endY, 0, boundsHeight);
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  return { left, top, width: Math.max(0, Math.max(x1, x2) - left), height: Math.max(0, Math.max(y1, y2) - top) };
}

/** Moves or resizes a capture box in pixel space while keeping it inside the container and above minimum size. */
export function resizeCaptureBox(
  start: CaptureBox,
  edge: CaptureHandleEdge,
  dx: number,
  dy: number,
  boundsWidth: number,
  boundsHeight: number,
  minSize = MIN_CAPTURE_PX
): CaptureBox {
  const minW = Math.min(minSize, boundsWidth);
  const minH = Math.min(minSize, boundsHeight);
  if (edge === "move") {
    return {
      left: clamp(start.left + dx, 0, Math.max(0, boundsWidth - start.width)),
      top: clamp(start.top + dy, 0, Math.max(0, boundsHeight - start.height)),
      width: start.width,
      height: start.height
    };
  }
  let left = start.left;
  let top = start.top;
  let right = start.left + start.width;
  let bottom = start.top + start.height;
  if (edge.includes("w")) left = clamp(left + dx, 0, right - minW);
  if (edge.includes("e")) right = clamp(right + dx, left + minW, boundsWidth);
  if (edge.includes("n")) top = clamp(top + dy, 0, bottom - minH);
  if (edge.includes("s")) bottom = clamp(bottom + dy, top + minH, boundsHeight);
  return { left, top, width: right - left, height: bottom - top };
}

/** Intersects two rectangles, returning null when they do not overlap by at least 1px on both axes. */
export function intersectBoxes(a: CaptureBox, b: CaptureBox): CaptureBox | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  const width = right - left;
  const height = bottom - top;
  if (width < 1 || height < 1) return null;
  return { left, top, width, height };
}

/**
 * Picks the page that overlaps `selection` most and clips `selection` to that page (and optional visible viewport).
 * Returns null if the selection does not overlap any page.
 */
export function intersectWithPage(
  selection: CaptureBox,
  pages: readonly CapturePageCandidate[],
  visibleBounds?: CaptureBox
): CapturePageHit | null {
  const constrained = visibleBounds ? intersectBoxes(selection, visibleBounds) : selection;
  if (!constrained) return null;
  let best: { page: CapturePageCandidate; clipped: CaptureBox; area: number } | null = null;
  for (const page of pages) {
    if (page.rect.width <= 0 || page.rect.height <= 0) continue;
    const clipped = intersectBoxes(constrained, page.rect);
    if (!clipped) continue;
    const area = clipped.width * clipped.height;
    if (!best || area > best.area) best = { page, clipped, area };
  }
  if (!best) return null;
  const { page, clipped } = best;
  return {
    pageNumber: page.pageNumber,
    clipped,
    fraction: {
      x: clamp((clipped.left - page.rect.left) / page.rect.width, 0, 1),
      y: clamp((clipped.top - page.rect.top) / page.rect.height, 0, 1),
      width: clamp(clipped.width / page.rect.width, 0, 1),
      height: clamp(clipped.height / page.rect.height, 0, 1)
    }
  };
}

/** Maps normalized ink bounds inside `clippedScreen` back to overlay-local box coordinates. */
export function applyTrimToOverlayBox(
  clippedScreen: CaptureBox,
  containerOrigin: { left: number; top: number },
  bounds: ChalkLeeCropRect,
  boundsWidth: number,
  boundsHeight: number
): CaptureBox {
  const rawLeft = clippedScreen.left - containerOrigin.left + bounds.x * clippedScreen.width;
  const rawTop = clippedScreen.top - containerOrigin.top + bounds.y * clippedScreen.height;
  const rawRight = rawLeft + bounds.width * clippedScreen.width;
  const rawBottom = rawTop + bounds.height * clippedScreen.height;
  const left = clamp(rawLeft, 0, Math.max(0, boundsWidth - MIN_CAPTURE_PX));
  const top = clamp(rawTop, 0, Math.max(0, boundsHeight - MIN_CAPTURE_PX));
  const right = clamp(Math.max(rawRight, left + MIN_CAPTURE_PX), left + Math.min(MIN_CAPTURE_PX, boundsWidth), boundsWidth);
  const bottom = clamp(Math.max(rawBottom, top + MIN_CAPTURE_PX), top + Math.min(MIN_CAPTURE_PX, boundsHeight), boundsHeight);
  return { left, top, width: right - left, height: bottom - top };
}

/** Places the floating capture action bar cleanly below or above the selection without clipping at pane edges. */
export function captureBarPosition(
  box: CaptureBox,
  containerWidth: number,
  containerHeight: number,
  barWidth: number,
  barHeight: number,
  gap = 10,
  margin = 8
): { left: number; top: number } {
  const centerX = box.left + box.width / 2;
  const maxLeft = Math.max(margin, containerWidth - barWidth - margin);
  const left = clamp(centerX - barWidth / 2, margin, maxLeft);
  const below = box.top + box.height + gap;
  const above = box.top - barHeight - gap;
  let top: number;
  if (below + barHeight + margin <= containerHeight) top = below;
  else if (above >= margin) top = above;
  else top = clamp(box.top + box.height - barHeight - margin, margin, Math.max(margin, containerHeight - barHeight - margin));
  return { left, top };
}

/** A screenshot put on the clipboard, for pasting into a document. */
export async function writePngToClipboard(bytes: Uint8Array): Promise<void> {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  if (window.chalkLee?.copyImagePng) {
    await window.chalkLee.copyImagePng(buffer);
    return;
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([buffer], { type: "image/png" }) })]);
    return;
  }
  throw new Error("当前环境不支持复制图片到剪贴板。");
}
