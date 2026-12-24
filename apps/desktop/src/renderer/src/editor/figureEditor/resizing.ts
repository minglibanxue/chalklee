import type { TikzPart } from "@chalklee/tikz";
import { away, boxOf, centerOf, circle, isClosed, minus, moved, plus, roundOf, stretches, traced, type Box, type Path, type Place } from "./geometry";
import { holdsOf, outline, type Drag } from "./gestures";
import { boxOfPart, partsBox } from "./sheet";
import { DOT, type Snap } from "./snapping";

/** What to pull at to make several parts larger or smaller together: a side or a corner of the box around them, or what turns them. */
export type Grip = "turn" | { x: -1 | 0 | 1; y: -1 | 0 | 1 };

/** The least a part may become, and how near to a multiple of 15° a turn goes to it. */
const LEAST = 0.05, STEP = Math.PI / 12, NEAR = Math.PI / 60;
/** On a screen: how far apart grips are at least, and how far above the box the one that turns is. */
const APART = 34, ABOVE = 26;

/** Whether a path is one ellipse, which is stretched rather than bent. */
export function isOval(path: Path): boolean {
  if (!isClosed(path) || stretches(path).length < 4 || stretches(path).some(({ c1 }) => !c1)) return false;
  const spots = traced(path).map(({ place }) => place), xs = spots.map(({ x }) => x), ys = spots.map(({ y }) => y), x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2, a = Math.max(...xs) - x, b = Math.max(...ys) - y;
  return a > 0 && b > 0 && spots.every(spot => Math.abs(Math.hypot((spot.x - x) / a, (spot.y - y) / b) - 1) < 0.03);
}

/** Whether these are an upright rectangle and nothing else, in one piece or as its four sides. */
export function isBox(parts: readonly TikzPart[]): boolean {
  const sides = parts.length === 1 || parts.length === 4 ? parts.flatMap(({ kind, path }) => kind === "path" ? stretches(path) : []) : [];
  if (sides.length !== 4 || sides.some(({ c1 }) => c1)) return false;
  const { x0, y0, x1, y1 } = boxOf(sides.flatMap(({ from, to }) => [from, to])), near = (a: number, b: number) => Math.abs(a - b) < 0.1;
  return x1 - x0 > 0.5 && y1 - y0 > 0.5 && [["x", x0], ["x", x1], ["y", y0], ["y", y1]].every(([axis, at]) => sides.some(({ from, to }) => near(from[axis as "x"], at as number) && near(to[axis as "x"], at as number) && near(away(from, to), axis === "x" ? y1 - y0 : x1 - x0)));
}
/** A line, or all of the rectangle it is a side of. */
export function wholeOf(part: TikzPart, all: readonly TikzPart[]): readonly TikzPart[] { const shape = all.filter(one => one.shape === part.shape); return shape.length === 4 && isBox(shape) ? shape : [part]; }

/** The box to pull at around what is selected, or nothing when it has holds of its own or is only words. */
export function gripBox(parts: readonly TikzPart[]): Box | null {
  const [one] = parts, some = parts.length > 1 ? parts.some(({ kind }) => kind === "path") : Boolean(one) && one.kind === "path" && !roundOf(one.path) && (isOval(one.path) || isBox(parts) || !holdsOf(one).length);
  return some ? partsBox(parts) : null;
}

/** Where the grips of a box are, in px, when it shows from `x0`, `y0` to `x1`, `y1`. */
export function gripsOf({ x0, y0, x1, y1 }: Box): { grip: Grip; at: Place }[] {
  const wide = x1 - x0 > 4, high = y1 - y0 > 4, middle = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, at = (x: number, y: number): Place => ({ x: x < 0 ? x0 : x > 0 ? x1 : middle.x, y: y < 0 ? y0 : y > 0 ? y1 : middle.y });
  const sides = [...(wide && y1 - y0 > APART ? [[-1, 0], [1, 0]] : []), ...(high && x1 - x0 > APART ? [[0, -1], [0, 1]] : [])], corners = wide && high ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : wide ? [[-1, 0], [1, 0]] : [[0, -1], [0, 1]];
  return [...[...corners, ...sides].map(([x, y]) => ({ grip: { x, y } as Grip, at: at(x, y) })), { grip: "turn", at: { x: middle.x, y: y0 - ABOVE } }];
}

type Map = (spot: Place) => Place;
const mapped = (path: Path, map: Map): Path => path.map(segment => segment.type === "C" ? { type: "C", c1: map(segment.c1), c2: map(segment.c2), to: map(segment.to) } : { ...segment, to: map(segment.to) });

export interface Resized extends Drag { /** Where the pointer is. */ at: Place; /** How much, in words. */ said: string; name: string }

/**
 * Pulls at a grip. Corners keep the proportions, except those of a rectangle on its own, which lines up with what is there by `snapping`.
 * Words and dots go along and stay as large as they are.
 */
export function resize(parts: readonly TikzPart[], box: Box, grip: Grip, from: Place, to: Place, free: boolean, snapping?: (spot: Place) => Snap | null): Resized {
  const center = centerOf(box), alone = isBox(parts);
  let snap: Snap | null = null;
  /** How many times as large a circle gets, or nothing when it does not stay one. */
  let map: Map, times: number | null, said: string, name: string;
  if (grip === "turn") {
    const angle = (spot: Place) => Math.atan2(spot.y - center.y, spot.x - center.x), turn = angle(to) - angle(from), whole = Math.round(turn / STEP) * STEP, by = !free && Math.abs(turn - whole) < NEAR ? whole : turn, cos = Math.cos(by), sin = Math.sin(by);
    map = spot => { const { x, y } = minus(spot, center); return { x: center.x + x * cos - y * sin, y: center.y + x * sin + y * cos }; };
    times = 1;
    const degrees = Math.round(Math.atan2(sin, cos) * 180 / Math.PI);
    said = `${degrees < 0 ? "逆时针" : "顺时针"} ${Math.abs(degrees)}°`;
    name = "转动";
  } else {
    const fixed = { x: grip.x < 0 ? box.x1 : box.x0, y: grip.y < 0 ? box.y1 : box.y0 }, corner = { x: grip.x < 0 ? box.x0 : box.x1, y: grip.y < 0 ? box.y0 : box.y1 }, pulledTo = plus(corner, minus(to, from));
    if (alone && !free && snapping) snap = snapping({ x: grip.x ? pulledTo.x : to.x, y: grip.y ? pulledTo.y : to.y });
    const wanted = snap ?? pulledTo, slanted = Boolean(grip.x && grip.y && !alone);
    const along = (axis: "x" | "y") => corner[axis] === fixed[axis] ? 1 : Math.max(LEAST, (wanted[axis] - fixed[axis]) / (corner[axis] - fixed[axis]));
    const whole = { x: corner.x - fixed.x, y: corner.y - fixed.y }, both = Math.max(LEAST, ((wanted.x - fixed.x) * whole.x + (wanted.y - fixed.y) * whole.y) / Math.max(1e-9, whole.x * whole.x + whole.y * whole.y));
    const x = slanted ? both : grip.x ? along("x") : 1, y = slanted ? both : grip.y ? along("y") : 1;
    map = spot => ({ x: fixed.x + (spot.x - fixed.x) * x, y: fixed.y + (spot.y - fixed.y) * y });
    times = x === y ? x : null;
    const share = Math.round((grip.x ? x : y) * 100);
    said = grip.x && grip.y && !slanted ? `宽 ${share}%，高 ${Math.round(y * 100)}%` : `${share}%`;
    name = grip.x && grip.y ? !slanted ? "改大小" : share < 100 ? "缩小" : "放大" : grip.x ? "改宽度" : "改高度";
  }
  const paths: Path[] = [], changes = parts.map((part): Drag["changes"][number] => {
    const round = part.kind === "path" ? roundOf(part.path) : null;
    if (part.kind === "path" && !(round && round.r < DOT)) { const path = round && times ? circle(map(round.center), round.r * times) : mapped(part.path, map); paths.push(path); return { kind: "path", key: part.key, path }; }
    const middle = round?.center ?? centerOf(boxOfPart(part)), by = minus(map(middle), middle);
    paths.push(...(part.kind === "path" ? [moved(part.path, by)] : part.outlines.map(({ spots }) => outline(spots.map(spot => plus(spot, by))))));
    return { kind: "move", key: part.key, by };
  });
  return { changes, paths, snap, at: to, said, name };
}

/** The grip at a place on the screen. */
export const gripAt = (box: Box, spot: Place, reach: number): Grip | null => gripsOf(box).map(({ grip, at }) => ({ grip, off: away(at, spot) })).filter(({ off }) => off < reach).sort((a, b) => a.off - b.off)[0]?.grip ?? null;
export const gripCursor = (grip: Grip) => grip === "turn" ? "grab" : grip.x && grip.y ? grip.x === grip.y ? "nwse-resize" : "nesw-resize" : grip.x ? "ew-resize" : "ns-resize";
