import type { Box, Place } from "./geometry";

/** What of the drawing shows: `k` px for each pt, with its origin at `x`, `y`. */
export interface View { k: number; x: number; y: number }

const LEAST = 0.5, MOST = 40;

export const fitted = ({ x0, y0, x1, y1 }: Box, width: number, height: number, margin: number): View => {
  const k = Math.max(LEAST, Math.min(7, (width - 2 * margin) / Math.max(1, x1 - x0), (height - 2 * margin) / Math.max(1, y1 - y0)));
  return { k, x: width / 2 - k * (x0 + x1) / 2, y: height / 2 - k * (y0 + y1) / 2 };
};
/** Larger or smaller around a place on the screen. */
export const zoomed = ({ k, x, y }: View, by: number, around: Place): View => {
  const next = Math.max(LEAST, Math.min(MOST, k * by)), share = next / k;
  return { k: next, x: around.x - (around.x - x) * share, y: around.y - (around.y - y) * share };
};
export const onDrawing = ({ k, x, y }: View, spot: Place): Place => ({ x: (spot.x - x) / k, y: (spot.y - y) / k });
export const onScreen = ({ k, x, y }: View, spot: Place): Place => ({ x: spot.x * k + x, y: spot.y * k + y });
