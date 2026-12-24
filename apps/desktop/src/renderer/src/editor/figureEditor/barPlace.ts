import { inside, type Box, type Place } from "./geometry";

export interface BarSize { width: number; height: number }
/** All on the screen, in px. */
export interface BarSurroundings {
  /** What was pointed at. */
  at: Place;
  /** Places along what is selected, along everything else, and the outlines of what is selected as an area. */
  own: readonly Place[]; others: readonly Place[]; areas: readonly (readonly Place[])[];
  /** Where it has to stay. */
  sight: Box;
  /** Where it was before a change that left the selection in its place. */
  last?: Place | null;
}

/** Room around what is selected, so that its ends can still be taken hold of, and around the rest. */
const CLEAR = 10, CLOSE = 3;
/** What covering a place costs, for what is selected and for the rest; and what going `FAR` px away does. */
const OWN = 4, OTHER = 1, WITHIN = 2, FAR = 10;
/** Moving away for less than this is not worth having to look for it again. */
const STAY = 6;
const REACH_X = 420, REACH_Y = 260, STEP_X = 20, STEP_Y = 10;

/** The left top corner for the bar: beside what was pointed at, where the least of the drawing is covered. */
export function barPlace({ width, height }: BarSize, { at, own, others, areas, sight, last }: BarSurroundings): Place {
  const within = (value: number, from: number, to: number) => Math.max(from, Math.min(Math.max(from, to), value));
  const put = ({ x, y }: Place): Place => ({ x: Math.round(within(x, sight.x0, sight.x1 - width)), y: Math.round(within(y, sight.y0, sight.y1 - height)) });
  const near = { x: within(at.x, sight.x0, sight.x1), y: within(at.y, sight.y0, sight.y1) };
  const going = ({ x, y }: Place) => Math.max(0, Math.hypot(Math.max(0, x - near.x, near.x - x - width), Math.max(0, y - near.y, near.y - y - height)) - CLEAR) / FAR;
  const covered = (spots: readonly Place[], { x, y }: Place, room: number) => { let n = 0; for (const spot of spots) if (spot.x > x - room && spot.x < x + width + room && spot.y > y - room && spot.y < y + height + room) n++; return n; };
  const cost = (place: Place) => going(place) + OWN * covered(own, place, CLEAR) + OTHER * covered(others, place, CLOSE)
    + WITHIN * [0, 0.25, 0.5, 0.75, 1].filter(share => { const spot = { x: place.x + share * width, y: place.y + height / 2 }; return areas.some(area => inside(spot, area)); }).length;

  // Above before below, and in the middle before the sides, when that is all there is between them.
  const places: { place: Place; least: number }[] = [];
  for (let dy = -REACH_Y; dy <= REACH_Y; dy += STEP_Y) for (let dx = -REACH_X; dx <= REACH_X; dx += STEP_X) {
    const place = put({ x: near.x - width / 2 + dx, y: near.y - height / 2 + dy });
    places.push({ place, least: going(place) + Math.abs(dx) / 200 + (dy > 0 ? 0.5 : 0) });
  }
  places.sort((a, b) => a.least - b.least);
  let best = put({ x: near.x - width / 2, y: near.y - CLEAR - height }), least = Infinity;
  for (const one of places) {
    if (one.least >= least) break;
    const whole = one.least - going(one.place) + cost(one.place);
    if (whole < least) { least = whole; best = one.place; }
  }
  if (last) { const stayed = put(last); if (cost(stayed) < least + STAY) return stayed; }
  return best;
}
