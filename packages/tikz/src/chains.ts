import { TikzError } from "./error";
import { distance, type Point } from "./geometry";
import type { Element, Picture, Stroke } from "./picture";
import { readNode } from "./picture";
import { groupEnd, skipSpace } from "./read";
import { subpaths } from "./trace";

/** A place a path goes to, as written, with the nodes that follow it. */
interface Stop { text: string; relative: boolean; after: string }
interface Run { stops: Stop[]; closed: boolean }
/** A path of straight sides only, which can do without one of them. */
export interface Chain { runs: Run[] }
/** One straight side as drawn. */
export interface Side { a: Point; b: Point; stroke: Stroke }

/** Shorter sides, in pt, are parts of a sign such as a right angle, and more of them mean a curve. */
const SHORTEST = 12, MOST_SIDES = 12;

/** Reads `(A) -- (B) -- cycle (C) -- (D) node {…}`, or nothing when there is anything else on the path. */
export function chainOf(text: string, from: number, to: number): Chain | null {
  const runs: Run[] = [];
  let at = from, joined = false;
  try {
    while ((at = skipSpace(text, at)) < to) {
      const run = runs[runs.length - 1];
      if (text.startsWith("--", at)) {
        if (!run || joined || run.closed) return null;
        joined = true;
        at += 2;
      } else if (/^cycle(?![A-Za-z])/.test(text.slice(at))) {
        if (!joined) return null;
        run.closed = true;
        joined = false;
        at += "cycle".length;
      } else if (/^(?:node|coordinate)(?![A-Za-z])/.test(text.slice(at))) {
        // One before the end of a side would go with it.
        if (!run || joined || run.closed) return null;
        const { end } = readNode(text, at);
        run.stops[run.stops.length - 1].after += ` ${text.slice(at, end)}`;
        at = end;
      } else {
        const plus = /^\+{0,2}/.exec(text.slice(at))![0].length;
        if (text[at + plus] !== "(") return null;
        const end = groupEnd(text, at + plus), stop = { text: text.slice(at, end), relative: plus > 0, after: "" };
        if (joined) run.stops.push(stop); else runs.push({ stops: [stop], closed: false });
        joined = false;
        at = end;
      }
    }
  } catch (error) { if (error instanceof TikzError) return null; throw error; }
  return joined || !runs.length ? null : { runs };
}

const sideCount = ({ stops, closed }: Run) => stops.length - (closed ? 0 : 1);

/** The straight sides of a line that is only stroked, or nothing for any other. */
export function sidesOf(element: Element): Side[] | null {
  if (element.type !== "path" || element.tip || !element.stroke || element.fill || element.path.some(segment => segment.type === "C")) return null;
  const { stroke } = element;
  return subpaths(element.path).flatMap(part => part.slice(1).map((segment, i) => ({ a: part[i].to, b: segment.to, stroke })));
}

/** The sides of a chain that a teacher would see as lines of their own. */
export function separateSides(chain: Chain, element: Element): Side[] | null {
  const sides = sidesOf(element), count = chain.runs.reduce((sum, run) => sum + sideCount(run), 0);
  return sides && sides.length === count && count > 1 && count <= MOST_SIDES && sides.every(({ a, b }) => distance(a, b) >= SHORTEST) ? sides : null;
}

/** The chain with every place it goes to written on its own, so that they can be put in another order. */
function settled({ runs }: Chain, element: Element, picture: Picture): Chain {
  if (element.type !== "path" || !runs.some(({ stops }) => stops.some(stop => stop.relative))) return { runs };
  const parts = subpaths(element.path);
  let next = 0;
  return { runs: runs.map(run => {
    const part = sideCount(run) ? parts[next++] : null;
    return { ...run, stops: run.stops.map((stop, i) => stop.relative && part?.[i] ? { ...stop, relative: false, text: `(${picture.coordinates(part[i].to, 5)})` } : stop) };
  }) };
}

const written = ({ stops, closed }: Run) => `${stops.map(({ text, after }) => text + after).join(" -- ")}${closed ? " -- cycle" : ""}`;

/**
 * The path without its side `index`, and that side as a path of its own. The rest stays joined where it was. Nothing for
 * the first when no side is left and nothing else is on the path.
 */
export function apart(chain: Chain, index: number, element: Element, picture: Picture): { rest: string | null; side: string } {
  const { runs } = settled(chain, element, picture), out: Run[] = [];
  let before = index, side = "";
  for (const run of runs) {
    const count = sideCount(run), { stops, closed } = run;
    if (before < 0 || before >= count) { out.push(run); before -= count; continue; }
    side = `${stops[before].text} -- ${stops[(before + 1) % stops.length].text}`;
    if (closed) out.push({ stops: [...stops.slice(before + 1), ...stops.slice(0, before + 1)], closed: false });
    else out.push({ stops: stops.slice(0, before + 1), closed: false }, { stops: stops.slice(before + 1), closed: false });
    before = -1;
  }
  // A place nothing is drawn from only matters for what stands there.
  const kept = out.filter(run => run.stops.length > 1 || run.stops[0].after);
  return { rest: kept.length ? kept.map(written).join(" ") : null, side };
}
