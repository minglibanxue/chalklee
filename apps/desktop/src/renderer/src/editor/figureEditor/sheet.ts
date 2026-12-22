import { renderTikz, tikzLineWidth, tikzParts, tikzPoints, type TikzOptions, type TikzPart } from "@chalklee/tikz";
import { away, boxOf, centerOf, inside, nearest, nearestOnSide, roundOf, sidesOf, type Box, type Place } from "./geometry";
import { cornersOf, guidesOf, DOT, type Corner, type Guides } from "./snapping";

/** A drawing taken apart for changing it. All of it follows from the source. */
export interface Sheet {
  tikz: string;
  svg: string;
  /** What of the drawing the SVG shows. */
  frame: Box;
  parts: TikzPart[];
  points: (Place & { name: string })[];
  guides: Guides;
  corners: Corner[];
  /** How large most letters are, and how wide most lines, in pt. */
  text: number;
  width: number;
}

const ORDINARY_TEXT = 10;

export function sheetOf(tikz: string, options: TikzOptions): Sheet {
  const { svg, origin, textPt } = renderTikz(tikz, options), [, , width, height] = /viewBox="([^"]+)"/.exec(svg)![1].split(" ").map(Number);
  const parts = tikzParts(tikz, options), points = tikzPoints(tikz, options);
  return {
    tikz, svg, frame: { x0: origin.x, y0: origin.y, x1: origin.x + width, y1: origin.y + height }, parts, points, guides: guidesOf(parts, points), corners: cornersOf(parts),
    text: Math.max(6, textPt || ORDINARY_TEXT), width: tikzLineWidth(tikz, options)
  };
}

/** The drawing as it is kept: in the middle of a page that is as high for its width as the original, `ratio`. */
export function pageOf({ x0, y0, x1, y1 }: Box, ratio: number): Box {
  const wide = Math.max(x1 - x0, (y1 - y0) * ratio), high = Math.max(y1 - y0, (x1 - x0) / ratio), x = (x0 + x1) / 2, y = (y0 + y1) / 2;
  return { x0: x - wide / 2, y0: y - high / 2, x1: x + wide / 2, y1: y + high / 2 };
}
export const sizeOf = ({ x0, y0, x1, y1 }: Box) => Math.max(x1 - x0, y1 - y0);
export const boxOfPart = ({ outlines }: TikzPart) => boxOf(outlines.flatMap(({ spots }) => spots));
export const partsBox = (parts: readonly TikzPart[]) => boxOf(parts.flatMap(({ outlines }) => outlines.flatMap(({ spots }) => spots)));

/** The part at a place: a letter there, else the nearest line within `reach`, else the smallest area around it. */
export function partAt(parts: readonly TikzPart[], spot: Place, reach: number): TikzPart | null {
  let best: { part: TikzPart; cost: number } | null = null;
  const offer = (part: TikzPart, cost: number) => { if (!best || cost <= best.cost) best = { part, cost }; };
  for (const part of parts) {
    if (part.kind === "label") {
      for (const { spots } of part.outlines) {
        if (spots.length < 3) continue;
        if (inside(spot, spots)) offer(part, 0.2 * reach);
        else { const off = Math.min(...spots.map((a, i) => nearestOnSide(spot, a, spots[(i + 1) % spots.length]).away)); if (off < 0.6 * reach) offer(part, off + 0.3 * reach); }
      }
      continue;
    }
    const off = part.width > 0 || roundOf(part.path) && roundOf(part.path)!.r < DOT ? Math.max(0, (nearest(part.path, spot)?.away ?? Infinity) - part.width / 2) : Infinity;
    if (off < reach) offer(part, off);
    else if (part.outlines.some(({ spots, filled }) => filled && spots.length > 2 && inside(spot, spots))) { const box = boxOfPart(part); offer(part, reach + (box.x1 - box.x0) * (box.y1 - box.y0) * 1e-6); }
  }
  return (best as { part: TikzPart } | null)?.part ?? null;
}

/** The parts that lie wholly within a box. */
export const partsIn = (parts: readonly TikzPart[], { x0, y0, x1, y1 }: Box) => parts.filter(part => { const box = boxOfPart(part); return box.x0 >= x0 && box.x1 <= x1 && box.y0 >= y0 && box.y1 <= y1; });

/** The letter that names a corner: the short label nearest to it for which no other corner is nearer. */
export function letterAt({ parts, corners, text }: Sheet, corner: Place): TikzPart | null {
  let best: { part: TikzPart; away: number } | null = null;
  for (const part of parts) {
    if (part.kind !== "label" || (part.words ?? "").replace(/[^A-Za-z0-9\u3400-\u9fff]/g, "").length > 3) continue;
    const center = centerOf(boxOfPart(part)), off = away(center, corner);
    if (off > 2.2 * text || best && best.away <= off || corners.some(({ at, held }) => held.length > 1 && away(at, center) < off - 0.5)) continue;
    best = { part, away: off };
  }
  return best?.part ?? null;
}

/** A place near where a letter was put that is clear of the lines, or where it is when there is none. */
export function clearOf(parts: readonly TikzPart[], letter: TikzPart, by: Place, text: number): Place {
  const box = boxOfPart(letter), half = { x: (box.x1 - box.x0) / 2, y: (box.y1 - box.y0) / 2 }, center = centerOf(box), GAP = 0.08 * text;
  const sides = parts.flatMap(part => part.key !== letter.key && part.kind === "path" && part.width > 0 ? sidesOf(part.path, 8) : []);
  const others = parts.filter(part => part.kind === "label" && part.key !== letter.key).map(boxOfPart);
  const touches = ({ x, y }: Place) => {
    const x0 = x - half.x - GAP, x1 = x + half.x + GAP, y0 = y - half.y - GAP, y1 = y + half.y + GAP;
    return others.some(other => other.x0 < x1 && other.x1 > x0 && other.y0 < y1 && other.y1 > y0) || sides.some(({ a, b }) => {
      // The stretch of the line within the box, if there is one.
      let t0 = 0, t1 = 1;
      for (const [p, d, low, high] of [[a.x, b.x - a.x, x0, x1], [a.y, b.y - a.y, y0, y1]]) {
        if (Math.abs(d) < 1e-9) { if (p < low || p > high) return false; continue; }
        const one = (low - p) / d, other = (high - p) / d;
        t0 = Math.max(t0, Math.min(one, other)); t1 = Math.min(t1, Math.max(one, other));
      }
      return t0 < t1;
    });
  };
  const wanted = { x: center.x + by.x, y: center.y + by.y };
  if (!touches(wanted)) return by;
  for (let r = 0.06 * text; r <= 0.6 * text; r += 0.06 * text) for (let k = 0; k < 16; k++) {
    const angle = k * Math.PI / 8, x = r * Math.cos(angle), y = r * Math.sin(angle);
    if (!touches({ x: wanted.x + x, y: wanted.y + y })) return { x: by.x + x, y: by.y + y };
  }
  return by;
}
