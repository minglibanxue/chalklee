import type { WhiteboardAxesItem, WhiteboardItem } from "../../../../shared/whiteboard/types";
import { extended } from "./axes";
import { reshaped, shapeHandles } from "./flatShapes";
import { reshapedSolid, solidHandles } from "./solids";

type Spot = [number, number];
/** How a single selected figure is taken hold of: at these places, and by a frame this far around it where it has one. */
export interface Holds { at: Spot[]; frame: boolean; pad: number }
const NEAR = 6, CLEAR = 16;
const SIDES = ["left", "right", "top", "bottom"] as const;

export function holdsOf(item: WhiteboardItem | undefined, zoom: number): Holds {
  if (item?.kind === "shape") { const at = shapeHandles(item); return { at, frame: !at.length || item.shapeType === "triangle" || item.shapeType === "polygon", pad: at.length ? CLEAR : NEAR }; }
  if (item?.kind === "solid") return { at: solidHandles(item).map(({ at }) => at), frame: true, pad: CLEAR };
  if (item?.kind === "axes") {
    const pad = NEAR / zoom, { x, y, width, height } = item, middle: Spot = [x + width / 2, y + height / 2];
    const at: Spot[] = [[x - pad, middle[1]], [x + width + pad, middle[1]], [middle[0], y - pad], [middle[0], y + height + pad]];
    return { at: item.line ? at.slice(0, 2) : at, frame: true, pad: NEAR };
  }
  return { at: [], frame: true, pad: NEAR };
}

/** The figure with one of those places dragged somewhere. A coordinate system shows more of the plane, at the same scale. */
export function heldAt(item: WhiteboardItem, hold: number, to: Spot, even: boolean, zoom: number): WhiteboardItem {
  if (item.kind === "shape") return reshaped(item, hold, to, even);
  if (item.kind === "solid") return reshapedSolid(item, solidHandles(item)[hold].point, to);
  if (item.kind !== "axes") return item;
  const side = SIDES[hold], pad = NEAR / zoom, inward = side === "left" || side === "top" ? pad : -pad;
  return toWholeUnits(extended(item, side, (hold < 2 ? to[0] : to[1]) + inward), side);
}

/** Ends an axis on half a unit when it is close, so its last number has room and no more. */
function toWholeUnits(item: WhiteboardAxesItem, side: (typeof SIDES)[number]): WhiteboardAxesItem {
  if (item.pi) return item;
  const across = side === "left" || side === "right", unit = across ? item.width / (item.xMax - item.xMin) : item.height / (item.yMax - item.yMin), end = { left: item.xMin, right: item.xMax, top: item.yMax, bottom: item.yMin }[side], half = Math.round(end * 2) / 2;
  if (unit < 16 || Math.abs(half - end) * unit > 5) return item;
  const by = (half - end) * unit;
  return extended(item, side, { left: item.x + by, right: item.x + item.width + by, top: item.y - by, bottom: item.y + item.height - by }[side]);
}
