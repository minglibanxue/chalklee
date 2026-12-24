import type { TikzChange, TikzPart } from "@chalklee/tikz";
import type { FigureLine } from "../../../../shared/redraw/figureFindings";
import { away, circle, cross, ends, isClosed, isLine, minus, mix, moved, nearestOnSide, on, plus, roundOf, stretches, unit, type Path, type Place } from "./geometry";
import { endMoved, holds, pulled } from "./reshaping";
import { clearOf, letterAt, sizeOf, type Sheet } from "./sheet";
import { DOT, snapped, type Corner, type Snap } from "./snapping";
import { traceOf } from "./tracing";

/** Something of a selected line to pull at. */
export type Hold = { key: string; at: Place } & ({ kind: "end"; end: "start" | "end" } | { kind: "along"; along: number } | { kind: "rim" } | { kind: "center" });

export function holdsOf({ key, kind, path }: TikzPart, rim?: Place): Hold[] {
  if (kind !== "path" || path.length < 2) return [];
  const round = roundOf(path);
  if (round) return round.r < DOT ? [] : [{ key, kind: "rim", at: rim ?? { x: round.center.x + round.r, y: round.center.y } }, { key, kind: "center", at: round.center }];
  if (isLine(path)) return ends(path).map((at, i) => ({ key, kind: "end", end: i ? "end" : "start", at }));
  const all = stretches(path), closed = isClosed(path), places = holds(path), at = (k: number) => k % 1 ? on(all[Math.floor(k)], k % 1) : k < all.length ? all[k].from : all[all.length - 1].to;
  return places.filter((_, i) => !(closed && i === places.length - 1)).map((k, i): Hold => !closed && (i === 0 || i === places.length - 1) ? { key, kind: "end", end: i ? "end" : "start", at: at(k) } : { key, kind: "along", along: k, at: at(k) });
}

export interface Drag { changes: TikzChange[]; /** What to show at once. */ paths: Path[]; snap: Snap | null }
interface Reach { reach: number; free: boolean }

/** Pulls at one hold of a line. */
export function pull(sheet: Sheet, part: TikzPart, hold: Hold, to: Place, { reach, free }: Reach): Drag {
  const without = new Set([part.key]), { path } = part;
  if (hold.kind === "center") {
    const snap = free ? null : snapped(sheet.guides, to, reach, { without }), by = minus(snap ?? to, hold.at);
    return { changes: [{ kind: "move", key: part.key, by }], paths: [moved(path, by)], snap };
  }
  if (hold.kind === "rim") {
    const { center } = roundOf(path)!, found = free ? null : snapped(sheet.guides, to, reach, { without }), snap = found && ["end", "crossing", "middle"].includes(found.kind) ? found : null;
    const next = circle(center, Math.max(0.5, away(center, snap ?? to)));
    return { changes: [{ kind: "path", key: part.key, path: next }], paths: [next], snap };
  }
  const other = hold.kind === "end" && isLine(path) ? ends(path)[hold.end === "start" ? 1 : 0] : undefined;
  const snap = free ? null : snapped(sheet.guides, to, reach, { without, from: other, directions: true });
  const next = hold.kind === "end" ? endMoved(path, hold.end, snap ?? to) : pulled(path, hold.along, snap ?? to);
  return { changes: [{ kind: "path", key: part.key, path: next }], paths: [next], snap };
}

/** The dots on a corner and the letter that names it. */
const marksAt = (sheet: Sheet, at: Place) => {
  const dots = sheet.parts.filter(({ kind, path }) => { const round = kind === "path" ? roundOf(path) : null; return round && round.r < DOT && away(round.center, at) < 0.4; }), letter = letterAt(sheet, at);
  return { dots, letter };
};
/** Puts a line where the original has it. What else ends there goes along, so that nothing comes apart. */
export function mended(sheet: Sheet, part: TikzPart, original: FigureLine): TikzChange[] {
  const own = ends(part.path), corners = own.map(end => sheet.corners.find(({ at, held }) => held.length > 1 && away(at, end) < 0.4)), points = original.points, size = sizeOf(sheet.frame);
  const same = away(points[0], own[0]) + away(points[points.length - 1], own[1]) <= away(points[0], own[1]) + away(points[points.length - 1], own[0]), meant = same ? original : { ...original, points: [...points].reverse() };
  // Where an end hardly moves it stays. So does one that others share when the other end is what is wrong. Where it moves, nothing there is lined up with.
  const targets = [meant.points[0], meant.points[meant.points.length - 1]], off = own.map((end, i) => corners[i] && meant.straight ? Math.abs(cross(unit(targets[0], targets[1]), minus(end, targets[0]))) : away(end, targets[i]));
  const goes = off.map((by, i) => by > 0.012 * size && (!corners[i] || by > 0.03 * size || by >= off[1 - i])), without = new Set([part.key, ...corners.flatMap((corner, i) => corner && goes[i] ? [...corner.held.map(({ key }) => key), ...marksAt(sheet, corner.at).dots.map(({ key }) => key)] : [])]);
  let path = traceOf(meant, sheet.guides, size, without);
  if (isClosed(path)) return [{ kind: "path", key: part.key, path }];
  own.forEach((end, i) => { if (!goes[i]) path = endMoved(path, i ? "end" : "start", end); });
  const lines = new Map<string, Path>([[part.key, path]]), shifts = new Map<string, Place>(), kept = new Set<Corner>();
  corners.forEach((corner, i) => { if (corner && goes[i]) carried(sheet, corner, ends(path)[i], lines, shifts, kept); });
  return changesOf(sheet, lines, shifts, kept);
}

/** Moves the lines that end at a corner there, with its dots and its letter. */
function carried(sheet: Sheet, corner: Corner, to: Place, lines: Map<string, Path>, shifts: Map<string, Place>, kept: Set<Corner>) {
  const { dots, letter } = marksAt(sheet, corner.at), known = new Set(lines.keys());
  kept.add(corner);
  for (const { key, end } of corner.held) {
    const path = lines.get(key) ?? sheet.parts.find(part => part.key === key)!.path as Path;
    if (!known.has(key) || away(ends(path)[end === "start" ? 0 : 1], to) > 1e-3) lines.set(key, endMoved(path, end, to));
  }
  for (const { key } of [...dots, ...(letter ? [letter] : [])]) shifts.set(key, minus(to, corner.at));
}
/** What ends on a straight line that moved stays on it, as far along as it was. */
function changesOf(sheet: Sheet, lines: Map<string, Path>, shifts: Map<string, Place>, kept: Set<Corner>): TikzChange[] {
  for (const [key, next] of [...lines]) {
    const before = sheet.parts.find(part => part.key === key)!.path as Path;
    if (!isLine(before) || !isLine(next)) continue;
    const [a, b] = ends(before), [c, d] = ends(next), length = away(a, b);
    for (const corner of sheet.corners) {
      if (kept.has(corner) || corner.held.some(one => one.key === key) || away(corner.at, a) < 0.4 || away(corner.at, b) < 0.4 || nearestOnSide(corner.at, a, b).away > 0.4) continue;
      carried(sheet, corner, mix(c, d, away(a, corner.at) / length), lines, shifts, kept);
    }
  }
  return [...[...lines].map(([key, path]): TikzChange => ({ kind: "path", key, path })), ...[...shifts].map(([key, by]): TikzChange => ({ kind: "move", key, by }))];
}

/** Moves a corner with all lines that end there, the dot on it and the letter that names it. */
export function pullCorner(sheet: Sheet, corner: Corner, to: Place, { reach, free }: Reach): Drag {
  const { dots } = marksAt(sheet, corner.at), without = new Set([...corner.held, ...dots].map(({ key }) => key)), snap = free ? null : snapped(sheet.guides, to, reach, { without });
  const lines = new Map<string, Path>(), shifts = new Map<string, Place>(), kept = new Set<Corner>();
  carried(sheet, corner, snap ?? to, lines, shifts, kept);
  const changes = changesOf(sheet, lines, shifts, kept);
  return { changes, paths: [...lines.values(), ...dots.map(({ key, path }) => moved(path, shifts.get(key)!))], snap };
}

/** Moves parts as they are. What of them comes near something goes there; one letter is kept off the lines once it is let go. */
export function move(sheet: Sheet, parts: readonly TikzPart[], by: Place, { reach, free }: Reach, done = false): Drag {
  const keys = new Set(parts.map(({ key }) => key));
  let snap: Snap | null = null, shift = by;
  if (!free) {
    let best = Infinity;
    for (const { kind, path } of parts) {
      if (kind !== "path" || !path.length) continue;
      const round = roundOf(path);
      for (const spot of round ? [round.center] : isClosed(path) ? path.slice(0, 8).map(({ to }) => to) : ends(path)) {
        const wanted = plus(spot, by), found = snapped(sheet.guides, wanted, reach, { without: keys });
        if (found && away(found, wanted) < best) { best = away(found, wanted); snap = found; shift = minus(found, spot); }
      }
    }
    // Straight along, when it nearly is.
    if (!snap && Math.hypot(by.x, by.y) > 3 * reach) shift = Math.abs(by.y) < 0.05 * Math.abs(by.x) ? { x: by.x, y: 0 } : Math.abs(by.x) < 0.05 * Math.abs(by.y) ? { x: 0, y: by.y } : by;
    if (done && parts.length === 1 && parts[0].kind === "label") shift = clearOf(sheet.parts, parts[0], by, sheet.text);
  }
  return { changes: parts.map(({ key }) => ({ kind: "move", key, by: shift })), paths: parts.flatMap(part => part.kind === "path" ? [moved(part.path, shift)] : part.outlines.map(({ spots }) => outline(spots.map(spot => plus(spot, shift))))), snap };
}

export const outline = (spots: readonly Place[]): Path => spots.length ? [...spots.map((to, i) => ({ type: i ? "L" as const : "M" as const, to })), { type: "Z", to: spots[0] }] : [];
