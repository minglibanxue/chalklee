import type { WhiteboardSolidItem, WhiteboardSolidKind } from "../../../../shared/whiteboard/types";
import { freshNames, lettersOf, type Letter } from "./names";

type Spot = [number, number];
export interface SolidParts {
  front: Spot[][];
  /** Edges behind the solid, drawn dashed. */
  back: Spot[][];
  corners: Spot[];
  /** The middles of its round faces, or of a sphere. */
  centers: Spot[];
  middle: Spot;
}

const plus = (a: Spot, b: Spot, k = 1): Spot => [a[0] + b[0] * k, a[1] + b[1] * k];
const minus = (a: Spot, b: Spot): Spot => [a[0] - b[0], a[1] - b[1]];
const mean = (spots: readonly Spot[]): Spot => [spots.reduce((sum, [x]) => sum + x, 0) / spots.length, spots.reduce((sum, [, y]) => sum + y, 0) / spots.length];
const away = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** How flat a circle that lies level looks. */
const FLAT = 0.28;
const ROUND: ReadonlySet<WhiteboardSolidKind> = new Set(["cylinder", "cone", "frustum", "sphere"]);
export const isRound = (kind: WhiteboardSolidKind) => ROUND.has(kind);

/** The corners of a solid with flat faces: its base in turn, then what is above it. */
function cornersOf(kind: WhiteboardSolidKind, p: readonly Spot[]): { base: Spot[]; top: Spot[] } {
  const four = (a: Spot, b: Spot, d: Spot): Spot[] => [a, b, plus(b, minus(d, a)), d];
  switch (kind) {
    case "box": { const base = four(p[0], p[1], p[2]), up = minus(p[3], p[0]); return { base, top: base.map(corner => plus(corner, up)) }; }
    case "prism3": { const base = [p[0], p[1], p[2]], up = minus(p[3], p[0]); return { base, top: base.map(corner => plus(corner, up)) }; }
    case "pyramid3": return { base: [p[0], p[1], p[2]], top: [p[3]] };
    case "pyramid4": return { base: four(p[0], p[1], p[2]), top: [p[3]] };
    default: { const base = four(p[0], p[1], p[2]), share = shareOf(p); return { base, top: base.map(corner => plus(p[3], minus(corner, p[0]), share)) }; }
  }
}
/** How large the upper face of a frustum is, as a share of its base. */
const shareOf = (p: readonly Spot[]) => away(p[3], p[4]) / Math.max(1e-6, away(p[0], p[1]));

/**
 * What of a solid is seen and what is behind it. Its base lies level and is seen from a little above, so what is higher up
 * in the drawing is further away; from there each face turns out to be in front or behind, however corners are dragged.
 */
function flatParts(kind: WhiteboardSolidKind, points: readonly Spot[]): SolidParts {
  const { base, top } = cornersOf(kind, points), n = base.length, middle = mean(base), far = ([, y]: Spot) => (middle[1] - y) * 2;
  const share = top.length === 1 ? 0 : kind === "frustum4" ? shareOf(points) : 1, corners = [...base, ...top];
  const places = [...base.map((spot): [number, number, number] => [...spot, far(spot)]), ...top.map((spot, i): [number, number, number] => [...spot, share * far(base[i] ?? middle)])];
  const faces = [base.map((_, i) => i), ...(top.length > 1 ? [top.map((_, i) => n + i)] : []), ...base.map((_, i) => top.length > 1 ? [i, (i + 1) % n, n + (i + 1) % n, n + i] : [i, (i + 1) % n, n])];
  const center = [0, 1, 2].map(axis => places.reduce((sum, place) => sum + place[axis], 0) / places.length);
  const seen = faces.map(face => {
    // The sum over all corners holds for faces that are not quite flat as well.
    const normal = [0, 0, 0];
    face.forEach((corner, i) => { const a = places[corner], b = places[face[(i + 1) % face.length]]; normal[0] += (a[1] - b[1]) * (a[2] + b[2]); normal[1] += (a[2] - b[2]) * (a[0] + b[0]); normal[2] += (a[0] - b[0]) * (a[1] + b[1]); });
    const out = normal.reduce((sum, along, axis) => sum + along * (face.reduce((all, corner) => all + places[corner][axis], 0) / face.length - center[axis]), 0);
    return normal[2] * Math.sign(out) < -1e-6 * Math.hypot(...normal);
  });
  const edges = [...base.map((_, i) => [i, (i + 1) % n]), ...(top.length > 1 ? top.map((_, i) => [n + i, n + (i + 1) % n]) : []), ...base.map((_, i) => [i, top.length > 1 ? n + i : n])];
  const front: Spot[][] = [], back: Spot[][] = [];
  for (const [a, b] of edges) (faces.some((face, i) => seen[i] && face.includes(a) && face.includes(b)) ? front : back).push([corners[a], corners[b]]);
  return { front, back, corners, centers: [], middle: mean(corners) };
}

const arc = ([x, y]: Spot, rx: number, from: number, to: number, ry = rx * FLAT): Spot[] => {
  const count = Math.max(2, Math.ceil(Math.abs(to - from) / (Math.PI / 32)));
  return Array.from({ length: count + 1 }, (_, i): Spot => { const angle = from + (to - from) * i / count; return [x + rx * Math.cos(angle), y - ry * Math.sin(angle)]; });
};

function roundParts(kind: WhiteboardSolidKind, p: readonly Spot[]): SolidParts {
  if (kind === "sphere") {
    const [center, rim] = p, r = Math.max(1, away(center, rim));
    return { front: [arc(center, r, 0, 2 * Math.PI, r), arc(center, r, Math.PI, 2 * Math.PI)], back: [arc(center, r, 0, Math.PI)], corners: [[center[0] - r, center[1]], [center[0] + r, center[1]]], centers: [center], middle: center };
  }
  const low = { at: p[0], r: Math.abs(p[1][0] - p[0][0]) }, high: { at: Spot; r: number } = { at: [p[0][0], p[2][1]], r: kind === "cone" ? 0 : kind === "frustum" ? Math.abs(p[3][0] - p[2][0]) : low.r };
  // Turned upside down, what is higher in the drawing is still what is seen from above.
  const [under, over] = high.at[1] <= low.at[1] ? [low, high] : [high, low], height = under.at[1] - over.at[1], side = (under.r - over.r) * FLAT / Math.max(1e-6, height);
  const front: Spot[][] = [], back: Spot[][] = [];
  if (Math.abs(side) >= 1) for (const { at, r } of [under, over]) { if (r) front.push(arc(at, r, 0, 2 * Math.PI)); }
  else {
    const turn = Math.asin(side), on = ({ at, r }: typeof low, left: boolean): Spot => [at[0] + (left ? -1 : 1) * r * Math.cos(turn), at[1] - r * FLAT * Math.sin(turn)];
    front.push([on(under, true), on(over, true)], [on(under, false), on(over, false)]);
    if (over.r) front.push(arc(over.at, over.r, 0, 2 * Math.PI));
    if (under.r) { front.push(arc(under.at, under.r, Math.PI - turn, 2 * Math.PI + turn)); back.push(arc(under.at, under.r, turn, Math.PI - turn)); }
  }
  const rims = ({ at: [x, y], r }: typeof low): Spot[] => r ? [[x - r, y], [x + r, y]] : [];
  return { front, back, corners: [...(kind === "cone" ? [high.at] : []), ...rims(low), ...rims(high)], centers: [low.at, ...(high.r ? [high.at] : [])], middle: mean([low.at, high.at]) };
}

export const solidParts = ({ solid, points }: Pick<WhiteboardSolidItem, "solid" | "points">): SolidParts => isRound(solid) ? roundParts(solid, points) : flatParts(solid, points);

const USUAL: Record<WhiteboardSolidKind, string> = { box: "ABCD-A₁B₁C₁D₁", prism3: "ABC-A₁B₁C₁", pyramid3: "P-ABC", pyramid4: "P-ABCD", frustum4: "ABCD-A₁B₁C₁D₁", cylinder: "OO₁", cone: "PO", frustum: "OO₁", sphere: "O" };
export const solidNames = (kind: WhiteboardSolidKind, taken: readonly string[]) => freshNames(USUAL[kind], taken);

const offLine = (spot: Spot, a: Spot, b: Spot) => { const along = minus(b, a), long = along[0] ** 2 + along[1] ** 2, t = long ? Math.max(0, Math.min(1, ((spot[0] - a[0]) * along[0] + (spot[1] - a[1]) * along[1]) / long)) : 0; return away(spot, plus(a, along, t)); };
/** How far off its corner a letter stands, and how much room it needs. */
const LETTER_OFF = 17, LETTER_ROOM = 13;

/** Each letter with its corner, and the way it stands from there: outward, and clear of the edges. A pyramid's or cone's top is named first. */
export function solidLetters(item: WhiteboardSolidItem): { letter: Letter; at: Spot; out: Spot }[] {
  if (!item.names) return [];
  const { front, back, corners, centers, middle } = solidParts(item), edges = [...front, ...back].flatMap(line => line.slice(1).map((end, i) => [line[i], end] as const)), letters = lettersOf(item.names), n = item.solid === "pyramid3" ? 3 : 4;
  const spots = item.solid === "pyramid3" || item.solid === "pyramid4" ? [corners[n], ...corners.slice(0, n)] : item.solid === "cone" ? [corners[0], centers[0], ...corners.slice(1)] : isRound(item.solid) ? [...centers, ...corners] : corners;
  return letters.slice(0, spots.length).map((letter, i) => {
    const at = spots[i], isCenter = centers.includes(at), way = minus(at, middle), length = Math.hypot(...way);
    if (isCenter || length < 1) return { letter, at, out: [1, 0] };
    const outward: Spot = [way[0] / length, way[1] / length], turns = Array.from({ length: 16 }, (_, turn): Spot => [Math.cos(turn * Math.PI / 8), Math.sin(turn * Math.PI / 8)]);
    const suits = (out: Spot) => Math.min(LETTER_ROOM, ...edges.map(([a, b]) => offLine(plus(at, out, LETTER_OFF), a, b))) + 4 * (out[0] * outward[0] + out[1] * outward[1]);
    return { letter, at, out: [outward, ...turns].reduce((best, out) => suits(out) > suits(best) + 1e-6 ? out : best) };
  });
}

/** Which points are dragged to change a solid, as places in `points`. The others follow. */
export function solidHandles({ solid, points }: WhiteboardSolidItem): { point: number; at: Spot }[] {
  const which: Record<WhiteboardSolidKind, number[]> = { box: [1, 2, 3], prism3: [0, 1, 2, 3], pyramid3: [0, 1, 2, 3], pyramid4: [1, 2, 3], frustum4: [1, 2, 3, 4], cylinder: [1, 2], cone: [1, 2], frustum: [1, 2, 3], sphere: [1] };
  return which[solid].map(point => ({ point, at: points[point] }));
}

/** A line made level or upright when it nearly is. */
const straightened = (from: Spot, [x, y]: Spot): Spot => Math.abs(y - from[1]) < 0.045 * Math.abs(x - from[0]) ? [x, from[1]] : Math.abs(x - from[0]) < 0.045 * Math.abs(y - from[1]) ? [from[0], y] : [x, y];

/** The solid with one of its points dragged to a place. What stands upright over the middle of the base stays there. */
export function reshapedSolid(item: WhiteboardSolidItem, point: number, to: Spot): WhiteboardSolidItem {
  const p = item.points.map((spot): Spot => [...spot]), { solid } = item;
  if (solid === "sphere") { p[1] = [p[0][0] + Math.max(6, away(p[0], to)), p[0][1]]; return { ...item, points: p }; }
  if (isRound(solid)) {
    if (point === 2) { const [, y] = to; p[2] = [p[0][0], Math.abs(y - p[0][1]) < 8 ? p[0][1] - 8 : y]; if (solid === "frustum") p[3] = [p[3][0], p[2][1]]; }
    else { const center = p[point === 1 ? 0 : 2]; p[point] = [center[0] + Math.max(6, Math.abs(to[0] - center[0])), center[1]]; }
    return { ...item, points: p };
  }
  const { base } = cornersOf(solid, p), middle = mean(base);
  if (solid === "box" || solid === "prism3") {
    const up = minus(p[3], p[0]);
    if (point === 3) p[3] = straightened(p[0], to);
    else { p[point] = point ? straightened(p[0], to) : to; p[3] = plus(p[0], up); }
    if (away(p[3], p[0]) < 8) return item;
    return { ...item, points: p };
  }
  if (solid === "frustum4") {
    const share = shareOf(p), topMiddle = plus(p[3], minus(middle, p[0]), share), up = minus(topMiddle, middle);
    const place = (size: number, over: Spot) => { const next = mean(cornersOf(solid, p).base); p[3] = plus(plus(next, over), minus(p[0], next), size); p[4] = plus(p[3], minus(p[1], p[0]), size); };
    if (point === 3) place(share, straightened([0, 0], [up[0], up[1] + to[1] - p[3][1]]));
    else if (point === 4) { const reach = away(p[1], middle), way = minus(to, topMiddle), along = minus(p[1], middle); place(Math.max(0.08, Math.min(3, (way[0] * along[0] + way[1] * along[1]) / Math.max(1, reach * reach))), up); }
    else { p[point] = straightened(p[0], to); place(share, up); }
    return { ...item, points: p };
  }
  const upright = Math.abs(p[3][0] - middle[0]) < 1, up = minus(p[3], middle);
  if (point === 3) { p[3] = Math.abs(to[0] - middle[0]) < 6 ? [middle[0], to[1]] : to; return { ...item, points: p }; }
  p[point] = point === 0 ? to : straightened(p[0], to);
  if (upright) p[3] = plus(mean(cornersOf(solid, p).base), up);
  return { ...item, points: p };
}

/** What can be picked: the solids, and a cube, which is a box with even sides. */
export type SolidChoice = WhiteboardSolidKind | "cube";
/** Those whose drawing keeps its proportions when dragged out. */
export const isEvenSolid = (choice: SolidChoice) => choice === "cube" || choice === "sphere";
export const solidSize = (choice: SolidChoice): Spot => ({ cube: [150, 150], box: [210, 150], prism3: [170, 180], pyramid3: [190, 170], pyramid4: [200, 180], frustum4: [200, 140], cylinder: [130, 170], cone: [150, 170], frustum: [150, 140], sphere: [150, 150] } satisfies Record<SolidChoice, Spot>)[choice];

/** The points of a solid that fills a box. */
export function solidIn(choice: SolidChoice, { x, y, width: w, height: h }: { x: number; y: number; width: number; height: number }): { solid: WhiteboardSolidKind; points: Spot[] } {
  const floor = y + h, right = x + w, middle = x + w / 2;
  switch (choice) {
    // Depth goes up and to the right at 45°, drawn half as long as it is.
    case "cube": { const side = w / (1 + Math.SQRT1_2 / 2), back = w - side; return { solid: "box", points: [[x, floor], [x + side, floor], [x + back, floor - back], [x, y + back]] }; }
    case "box": { const back = Math.min(w, h) * 0.3; return { solid: "box", points: [[x, floor], [right - back, floor], [x + back, floor - back], [x, y + back]] }; }
    case "prism3": { const rise = Math.min(w * 0.24, h * 0.3); return { solid: "prism3", points: [[x, floor - rise], [x + w * 0.36, floor], [right, floor - rise], [x, y]] }; }
    case "pyramid3": { const rise = Math.min(w * 0.26, h * 0.32); return { solid: "pyramid3", points: [[x, floor - rise], [x + w * 0.36, floor], [right, floor - rise], [x + w * 0.4533, y]] }; }
    case "pyramid4": case "frustum4": {
      const back = Math.min(w * 0.28, h * 0.4), base: Spot[] = [[x, floor], [right - back, floor], [x + back, floor - back]], over: Spot = [middle, y];
      if (choice === "pyramid4") return { solid: choice, points: [...base, over] };
      const share = 0.5, center: Spot = [middle, y + back * share / 2], from: Spot = [center[0] + (x - middle) * share, center[1] + back * share / 2];
      return { solid: choice, points: [...base, from, [from[0] + (w - back) * share, from[1]]] };
    }
    case "cylinder": case "cone": case "frustum": {
      const r = w / 2, low: Spot = [middle, floor - Math.min(h / 3, r * FLAT)], share = choice === "frustum" ? 0.55 : 1, high: Spot = [middle, choice === "cone" ? y : y + Math.min(h / 3, r * share * FLAT)];
      return { solid: choice, points: [low, [right, low[1]], high, ...(choice === "frustum" ? [[middle + r * share, high[1]] as Spot] : [])] };
    }
    case "sphere": return { solid: "sphere", points: [[middle, y + h / 2], [right, y + h / 2]] };
  }
}
