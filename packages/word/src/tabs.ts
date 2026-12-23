import type { WordTabStop } from "./model";

/** Stops are measured in CSS pixels from the paragraph origin. An
 * explicit list takes precedence over a run's right margin tab. */
export function nextTabStop(position: number, stops: readonly WordTabStop[], step: number, rightEdge?: number): WordTabStop {
  if (rightEdge !== undefined && !stops.length) return { position: rightEdge, align: "right" };
  return stops.find(s => s.position > position + .5)
    ?? { position: (Math.floor((position + .5) / step) + 1) * step, align: "left" };
}

/** Position the following segment's leading edge, midpoint or trailing edge on its tab stop. */
export function tabSpacing(position: number, stop: WordTabStop, followingWidth: number): number {
  const adjustment = stop.align === "right" ? followingWidth : stop.align === "center" ? followingWidth / 2 : 0;
  return Math.max(0, stop.position - position - adjustment);
}
