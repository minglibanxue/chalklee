import { inkOf, type FigurePixels } from "../../../../shared/redraw/figureDifference";
import { closerPlacement, findingsOf, type FigureComparison, type FigurePart, type FigurePlacement } from "../../../../shared/redraw/figureFindings";
import { strokesOf, type FigureInk } from "../../../../shared/redraw/figureStrokes";

export type OriginalTask = { id: number; pixels?: FigurePixels; parts: FigurePart[]; placement: FigurePlacement; letter: number };
/** The placement is as given, or more exact; what was found belongs to that one. */
export type OriginalAnswer = { id: number; comparison: FigureComparison | null; placement: FigurePlacement };

let ink: FigureInk | null = null, closer: FigurePlacement | null = null;

self.onmessage = ({ data: { id, pixels, parts, placement, letter } }: MessageEvent<OriginalTask>) => {
  let comparison: FigureComparison | null = null;
  try {
    if (pixels) { ink = strokesOf(inkOf(pixels), pixels.width, pixels.height, letter); closer = closerPlacement(ink, parts, placement); }
    if (ink) comparison = findingsOf(ink, parts, closer ?? placement, letter);
  } catch { /* The original can still be traced by eye. */ }
  self.postMessage({ id, comparison, placement: closer ?? placement } satisfies OriginalAnswer);
};
