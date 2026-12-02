import { arcCurves, point, polar, type Point, type Segment } from "./geometry";

/** The marks of plots, around the origin for a size of 1. Their shapes were measured from TikZ's output. */
const corners = (...angles: number[]): Segment[][] => [closed(angles.map(angle => polar(angle, 1)))];
const closed = (spots: Point[]): Segment[] => [{ type: "M", to: spots[0] }, ...spots.slice(1).map(to => ({ type: "L" as const, to })), { type: "Z", to: spots[0] }];
const rays = (through: boolean, ...angles: number[]): Segment[][] => angles.map(angle => [{ type: "M", to: through ? polar(angle + 180, 1) : point(0, 0) }, { type: "L", to: polar(angle, 1) }]);
const ring: Segment[][] = [[{ type: "M", to: point(1, 0) }, ...arcCurves(point(0, 0), 1, 1, 0, 360).map(part => ({ type: "C" as const, ...part })), { type: "Z", to: point(1, 0) }]];

const OUTLINES: Record<string, Segment[][]> = {
  o: ring, square: [closed([point(-1, -1), point(1, -1), point(1, 1), point(-1, 1)])], triangle: corners(90, -30, 210),
  diamond: [closed([point(0, 1), point(0.75, 0), point(0, -1), point(-0.75, 0)])], pentagon: corners(90, 18, -54, 234, 162)
};
const LINES: Record<string, Segment[][]> = {
  x: rays(true, 45, -45), "+": rays(true, 0, 90), "|": rays(true, 90), "-": rays(true, 0), asterisk: rays(true, 90, 30, -30), star: rays(false, 90, 18, -54, 234, 162)
};

/** What a mark draws, and whether it is filled; nothing when there is no such mark. */
export function markShape(kind: string): { paths: Segment[][]; filled: boolean; round: boolean } | undefined {
  const filled = kind.endsWith("*"), name = kind === "*" ? "o" : filled ? kind.slice(0, -1) : kind;
  if (Object.hasOwn(OUTLINES, name) && kind !== "o*") return { paths: OUTLINES[name], filled, round: name === "o" };
  return !filled && Object.hasOwn(LINES, name) ? { paths: LINES[name], filled: false, round: false } : undefined;
}
