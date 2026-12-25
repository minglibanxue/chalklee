import type { WhiteboardItem, WhiteboardStrokeItem } from "../../../shared/whiteboard/types";
import { isBehindInk, itemBounds, rectsIntersect, unionRects, type RectBounds } from "./geometry";

export interface BoardPicture { x: number; y: number; width: number; height: number }

/** A pen stroke at least this long whose ends are nearly as far apart as it is long is a line, not writing. */
const LINE = 40, STRAIGHT = 1.3;
/** Strokes and texts up to this size, this close to each other, are read as one piece of writing. */
const WRITING = 80, WRITING_GAP = 12;
/** A letter this close to the end of a line names that end. */
const LABEL_GAP = 24;

type Spot = readonly [number, number, number?];

const contains = ({ x, y, width, height }: BoardPicture, [px, py]: Spot) => px >= x && px <= x + width && py >= y && py <= y + height;
const centerOf = ({ minX, minY, maxX, maxY }: RectBounds): Spot => [(minX + maxX) / 2, (minY + maxY) / 2];
const sizeOf = ({ minX, minY, maxX, maxY }: RectBounds) => Math.hypot(maxX - minX, maxY - minY);
const grown = ({ minX, minY, maxX, maxY }: RectBounds, by: number): RectBounds => ({ minX: minX - by, minY: minY - by, maxX: maxX + by, maxY: maxY + by });

function strokeEnds({ points }: WhiteboardStrokeItem): [Spot, Spot] | null {
  const first = points[0], last = points[points.length - 1], gap = Math.hypot(last[0] - first[0], last[1] - first[1]);
  if (gap < LINE) return null;
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return length <= gap * STRAIGHT ? [first, last] : null;
}

/** The two ends of a line or an arrow, drawn or made straight. */
function lineEnds(item: WhiteboardItem): [Spot, Spot] | null {
  if (item.kind === "stroke") return strokeEnds(item);
  return item.kind === "shape" && (item.shapeType === "line" || item.shapeType === "arrow") ? [item.points[0], item.points[1]] : null;
}

/** Where something is; a text only as far as its letters go, as its box is wider. */
function extentOf(item: WhiteboardItem): RectBounds {
  const bounds = itemBounds(item);
  if (item.kind !== "text") return bounds;
  const letters = Math.max(1, ...item.text.split("\n").map(line => line.length));
  return { ...bounds, maxX: Math.min(bounds.maxX, bounds.minX + letters * item.fontSize) };
}

/**
 * What was written and drawn on a picture, which goes along when the picture is moved or enlarged: lines that start,
 * end or have their middle on it, writing and shapes centered on it, and the letters at the ends of those lines.
 * Writing is taken as a whole, so no letter is torn apart at the picture's edge.
 */
export function inkOnPicture(picture: BoardPicture, items: readonly WhiteboardItem[]): Set<string> {
  const taken = new Set<string>(), ends: Spot[] = [], writing: { ids: string[]; bounds: RectBounds }[] = [];
  for (const item of items) {
    if (item.kind === "image") continue;
    const line = lineEnds(item);
    if (line) {
      const [a, b] = line;
      if (![a, b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const].some(spot => contains(picture, spot))) continue;
      taken.add(item.id);
      ends.push(a, b);
      continue;
    }
    const bounds = extentOf(item);
    if (sizeOf(bounds) > WRITING || item.kind !== "stroke" && item.kind !== "text") {
      if (contains(picture, centerOf(bounds))) taken.add(item.id);
      continue;
    }
    const piece = { ids: [item.id], bounds }, reach = grown(bounds, WRITING_GAP);
    for (let i = writing.length - 1; i >= 0; i--) if (rectsIntersect(writing[i].bounds, reach)) {
      const [other] = writing.splice(i, 1);
      piece.ids.push(...other.ids);
      piece.bounds = unionRects(piece.bounds, other.bounds);
    }
    writing.push(piece);
  }
  for (const { ids, bounds } of writing) {
    const near = grown(bounds, LABEL_GAP), names = sizeOf(bounds) <= WRITING && ends.some(([x, y]) => x >= near.minX && x <= near.maxX && y >= near.minY && y <= near.maxY);
    if (names || contains(picture, centerOf(bounds))) for (const id of ids) taken.add(id);
  }
  return taken;
}

/** The selected items with what is drawn on the pictures, coordinate systems and solids among them. Ink from before one was put there stays. */
export function withInkOnPictures(selected: ReadonlySet<string>, items: readonly WhiteboardItem[]): Set<string> {
  const all = new Set(selected);
  items.forEach((item, i) => {
    if (!isBehindInk(item) || !selected.has(item.id)) return;
    const { minX, minY, maxX, maxY } = itemBounds(item);
    for (const id of inkOnPicture({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }, items.slice(i + 1))) all.add(id);
  });
  return all;
}
