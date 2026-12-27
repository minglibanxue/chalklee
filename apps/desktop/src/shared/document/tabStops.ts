import type { ChalkLeeTabStop } from "@chalklee/format";

/** In centred and right-aligned paragraphs the line origin moves with its text. */
export const usesTabStops = (align?: string) => align !== "center" && align !== "right" && align !== "end";

/** Narrowing a column or changing alignment suspends stops without changing the saved paragraph.
 * Allow for the rounding of hundredths of a point and fractional layout pixels at the right edge. */
export function lineTabStops(stops: readonly ChalkLeeTabStop[], align: string | undefined, rightPt: number) {
  return usesTabStops(align) ? stops.filter(stop => stop.positionPt <= rightPt + .015) : [];
}
