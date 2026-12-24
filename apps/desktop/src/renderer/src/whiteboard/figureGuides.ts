import type { ChalkLeeImageRedraw } from "@chalklee/format";
import { WHITEBOARD_GUIDE_LINES, WHITEBOARD_GUIDE_POINTS, type WhiteboardFigureGuides } from "../../../shared/whiteboard/types";
import type { Place } from "../editor/figureEditor/geometry";

const round = (share: number) => Math.round(share * 1e5) / 1e5;
/** How far apart, in pt, the kept drawing and the one its source gives now may be. */
const SAME_SIZE = 0.5;

/** What lines can be lined up with on a redrawn figure, or null when its source no longer draws exactly what is shown. */
export async function guidesOfRedraw(redraw: ChalkLeeImageRedraw): Promise<WhiteboardFigureGuides | null> {
  const page = /\sviewBox="([^"]+)"/.exec(redraw.svg)?.[1].trim().split(/[\s,]+/).map(Number);
  if (page?.length !== 4 || !page.every(Number.isFinite)) return null;
  const { sheetOf } = await import("../editor/figureEditor/sheet");
  const { frame, guides: { spots, sides } } = sheetOf(redraw.tikz, redraw);
  const [left, top, width, height] = page, wide = frame.x1 - frame.x0, high = frame.y1 - frame.y0;
  // The drawing is in the middle of a page that is larger one way only.
  if (Math.min(Math.abs(width - wide), Math.abs(height - high)) > SAME_SIZE
    || Math.abs(left + width / 2 - wide / 2) > SAME_SIZE || Math.abs(top + height / 2 - high / 2) > SAME_SIZE) return null;
  const share = ({ x, y }: Place): [number, number] => [round((x - frame.x0 - left) / width), round((y - frame.y0 - top) / height)];
  const long = [...sides].sort((one, other) => Number(other.straight) - Number(one.straight));
  return {
    // Places that are only named in the source cannot be seen.
    points: spots.filter(({ keys }) => [...keys].some(Boolean)).slice(0, WHITEBOARD_GUIDE_POINTS).map(spot => spot.kind === "center" ? [...share(spot), true] : share(spot)),
    lines: long.slice(0, WHITEBOARD_GUIDE_LINES).map(({ a, b, straight }) => straight ? [...share(a), ...share(b)] : [...share(a), ...share(b), true])
  };
}
