/** Preset zoom factors for inspecting redrawn figures in the enlarged view. */
export const FIGURE_ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4] as const;
export const FIGURE_ZOOM_MIN = FIGURE_ZOOM_STEPS[0];
export const FIGURE_ZOOM_MAX = FIGURE_ZOOM_STEPS[FIGURE_ZOOM_STEPS.length - 1];
const MAX_BASE_FIT_SCALE = 5;

export interface FigureDimensions {
  width: number;
  height: number;
}

/** Moves to the next preset zoom stop above or below `current`. */
export function stepFigureZoom(current: number, direction: 1 | -1): number {
  if (direction > 0) {
    return FIGURE_ZOOM_STEPS.find(step => step > current + 0.001) ?? FIGURE_ZOOM_MAX;
  }
  for (let i = FIGURE_ZOOM_STEPS.length - 1; i >= 0; i--) {
    if (FIGURE_ZOOM_STEPS[i] < current - 0.001) return FIGURE_ZOOM_STEPS[i];
  }
  return FIGURE_ZOOM_MIN;
}

/** Smoothly adjusts zoom from a pinch or Ctrl/Cmd + wheel gesture. */
export function wheelFigureZoom(current: number, deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return current;
  const clampedDelta = Math.max(-120, Math.min(120, deltaY));
  const next = current * Math.exp(-clampedDelta * 0.003);
  return Math.round(Math.min(FIGURE_ZOOM_MAX, Math.max(FIGURE_ZOOM_MIN, next)) * 100) / 100;
}

/**
 * Fits a picture inside the enlarged viewing stage at `zoom = 1` (scaling up small originals so labels are readable)
 * and multiplies by `zoom` for closer inspection while keeping the exact aspect ratio.
 */
export function fittedFigureSize(
  natural: FigureDimensions,
  stage: FigureDimensions,
  zoom: number,
  maxBaseScale = MAX_BASE_FIT_SCALE
): FigureDimensions | null {
  if (!(natural.width > 0 && natural.height > 0 && stage.width > 0 && stage.height > 0 && zoom > 0)) return null;
  const baseScale = Math.min(stage.width / natural.width, stage.height / natural.height, maxBaseScale);
  const scale = baseScale * zoom;
  return {
    width: Math.max(1, Math.round(natural.width * scale)),
    height: Math.max(1, Math.round(natural.height * scale))
  };
}
