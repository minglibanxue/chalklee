import type { TikzPart } from "@chalklee/tikz";
import { away, cross, inside, line, minus, mix, nearestOnSide, roundOf, sidesOf, slice, stretches, type Path, type Place } from "./geometry";
import { looseEnds } from "./reshaping";
import { DOT } from "./snapping";

interface Edge { a: number; b: number; path: Path; from: number; to: number }
/** The lines of a drawing cut wherever they meet, to find the areas between them. */
export interface Net { places: Place[]; edges: Edge[]; out: Map<number, { to: number; edge: Edge; forth: boolean; angle: number }[]> }

/** Ends this close to a line, in pt, close an area. */
const CLOSE = 0.6;
const MOST = 5_000;

/** What would join sides that nearly meet, up to `reach` apart. */
export const bridges = (all: readonly TikzPart[], reach: number): Path[] => all.flatMap(({ key }) => looseEnds(all, key, reach).flatMap(({ kind, from, to }) => kind === "gap" ? [line(from, to)] : []));

export function netOf(all: readonly TikzPart[], more: readonly Path[] = []): Net {
  const places: Place[] = [], cells = new Map<string, number[]>(), cell = (v: number) => Math.floor(v / 2);
  const put = (spot: Place) => {
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (const i of cells.get(`${cell(spot.x) + x},${cell(spot.y) + y}`) ?? []) if (away(places[i], spot) < CLOSE / 2) return i;
    const key = `${cell(spot.x)},${cell(spot.y)}`;
    cells.set(key, [...(cells.get(key) ?? []), places.push(spot) - 1]);
    return places.length - 1;
  };
  const lines = all.filter(({ kind, path, width }) => kind === "path" && width > 0 && path.length > 1 && (roundOf(path)?.r ?? DOT) >= DOT).map(({ path }) => path).concat(more);
  const sides = lines.flatMap(path => sidesOf(path).map(side => ({ ...side, path, cuts: [0, 1] })));
  if (sides.length > MOST) return { places: [], edges: [], out: new Map() };
  sides.forEach((one, i) => {
    const u = minus(one.b, one.a), x0 = Math.min(one.a.x, one.b.x) - CLOSE, x1 = Math.max(one.a.x, one.b.x) + CLOSE, y0 = Math.min(one.a.y, one.b.y) - CLOSE, y1 = Math.max(one.a.y, one.b.y) + CLOSE;
    for (let k = i + 1; k < sides.length; k++) {
      const other = sides[k];
      if (Math.max(other.a.x, other.b.x) < x0 || Math.min(other.a.x, other.b.x) > x1 || Math.max(other.a.y, other.b.y) < y0 || Math.min(other.a.y, other.b.y) > y1) continue;
      const v = minus(other.b, other.a), turn = cross(u, v), w = minus(other.a, one.a);
      if (Math.abs(turn) > 1e-6 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) {
        const t = cross(w, v) / turn, s = cross(w, u) / turn;
        if (t >= 0 && t <= 1 && s >= 0 && s <= 1) { one.cuts.push(t); other.cuts.push(s); }
      }
      for (const end of [other.a, other.b]) { const near = nearestOnSide(end, one.a, one.b); if (near.away < CLOSE) one.cuts.push(near.t); }
      for (const end of [one.a, one.b]) { const near = nearestOnSide(end, other.a, other.b); if (near.away < CLOSE) other.cuts.push(near.t); }
    }
  });
  const edges: Edge[] = [], known = new Set<string>(), out: Net["out"] = new Map();
  for (const { a, b, from, to, path, cuts } of sides) {
    const sorted = cuts.sort((x, y) => x - y);
    sorted.slice(1).forEach((t, i) => {
      const p = put(mix(a, b, sorted[i])), q = put(mix(a, b, t)), key = `${Math.min(p, q)},${Math.max(p, q)}`;
      if (p === q || known.has(key)) return;
      known.add(key);
      const edge = { a: p, b: q, path, from: from + (to - from) * sorted[i], to: from + (to - from) * t }, angle = Math.atan2(places[q].y - places[p].y, places[q].x - places[p].x);
      edges.push(edge);
      out.set(p, [...(out.get(p) ?? []), { to: q, edge, forth: true, angle }]);
      out.set(q, [...(out.get(q) ?? []), { to: p, edge, forth: false, angle: angle > 0 ? angle - Math.PI : angle + Math.PI }]);
    });
  }
  for (const ways of out.values()) ways.sort((x, y) => x.angle - y.angle);
  return { places, edges, out };
}

type Walk = { at: number; edge: Edge; forth: boolean }[];
const areaOf = (spots: readonly Place[]) => spots.reduce((sum, spot, i) => sum + cross(spot, spots[(i + 1) % spots.length]), 0) / 2;

/** Around the area on one side of an edge. */
function around({ out }: Net, edge: Edge, forth: boolean, limit: number): Walk | null {
  const walk: Walk = [], [first, second] = forth ? [edge.a, edge.b] : [edge.b, edge.a];
  let from = first, to = second, now = edge, way = forth;
  do {
    walk.push({ at: from, edge: now, forth: way });
    const ways = out.get(to)!, i = ways.findIndex(other => other.edge === now && other.to === from), next = ways[(i + ways.length - 1) % ways.length];
    from = to; to = next.to; now = next.edge; way = next.forth;
    if (walk.length > limit) return null;
  } while (from !== first || to !== second);
  return walk;
}
/** Without lines that lead into the area and end there. */
function closedOnly(walk: Walk): Walk {
  const out: Walk = [];
  for (const step of walk) if (out.length && out[out.length - 1].edge === step.edge) out.pop(); else out.push(step);
  while (out.length > 1 && out[0].edge === out[out.length - 1].edge) { out.shift(); out.pop(); }
  return out;
}

/** The outline of a walk, with the curves that are along it. */
function outline(walk: Walk, places: readonly Place[]): Path {
  const runs: { path: Path; from: number; to: number }[] = [];
  const goesOn = (one: Walk[number], next: Walk[number]) => one.edge.path === next.edge.path && one.forth === next.forth && Math.abs((one.forth ? one.edge.to : one.edge.from) - (next.forth ? next.edge.from : next.edge.to)) < 1e-6;
  // Starting where one line gives way to another keeps each of them in one piece.
  const first = Math.max(0, walk.findIndex((step, i) => !goesOn(walk[(i + walk.length - 1) % walk.length], step))), walked = [...walk.slice(first), ...walk.slice(0, first)];
  for (const { edge, forth } of walked) {
    const [from, to] = forth ? [edge.from, edge.to] : [edge.to, edge.from], last = runs[runs.length - 1];
    if (last && last.path === edge.path && Math.abs(last.to - from) < 1e-6 && Math.sign(last.to - last.from) === Math.sign(to - from)) last.to = to; else runs.push({ path: edge.path, from, to });
  }
  const start = places[walked[0].at], out: Path = [{ type: "M", to: start }];
  for (const { path, from, to } of runs) {
    const some = slice(path, Math.min(from, to), Math.max(from, to));
    const forth = stretches(some), steps = to > from ? forth : forth.map(({ from: a, to: b, c1, c2 }) => ({ from: b, to: a, c1: c2, c2: c1 })).reverse();
    for (const { to: end, c1, c2 } of steps) out.push(c1 && c2 ? { type: "C", c1, c2, to: end } : { type: "L", to: end });
  }
  return [...out, { type: "Z", to: start }];
}

/** The area around a place that lines enclose, without what lies in it on its own, or nothing when it is open. */
export function regionAt(net: Net, spot: Place): Path | null {
  const { places, edges } = net, limit = 2 * edges.length + 2;
  // The first line to the right that has the place inside of what it goes around.
  const hits = edges.flatMap(edge => {
    const a = places[edge.a], b = places[edge.b];
    if (a.y > spot.y === b.y > spot.y) return [];
    const x = a.x + (b.x - a.x) * (spot.y - a.y) / (b.y - a.y);
    return x > spot.x ? [{ x, edge }] : [];
  }).sort((a, b) => a.x - b.x);
  const done = new Set<Edge>();
  for (const { edge } of hits) {
    if (done.has(edge)) continue;
    for (const forth of [true, false]) {
      const walk = around(net, edge, forth, limit);
      if (!walk) return null;
      const closed = closedOnly(walk), spots = closed.map(({ at }) => places[at]);
      walk.forEach(step => { if (step.forth === forth || closed.length < 3) done.add(step.edge); });
      const area = closed.length > 2 ? areaOf(spots) : 0;
      if (area <= 1 || !inside(spot, spots)) continue;
      const mine = new Set(walk.map(({ at }) => at)), linked = connected(net, walk[0].at), holes: Walk[] = [], seen = new Set<number>(linked);
      for (const other of edges) {
        if (seen.has(other.a) || !inside(places[other.a], spots)) continue;
        const group = connected(net, other.a);
        group.forEach(at => seen.add(at));
        if (mine.has(other.a)) continue;
        // What goes around all of it the other way.
        const outer = outside(net, group, limit);
        if (outer && outer.length > 2 && !holes.some(hole => inside(places[outer[0].at], hole.map(({ at }) => places[at])))) holes.push(outer);
      }
      return [outline(closed, places), ...holes.filter(hole => !inside(spot, hole.map(({ at }) => places[at]))).map(hole => outline(hole, places))].flat();
    }
  }
  return null;
}
function connected({ out }: Net, from: number): Set<number> {
  const seen = new Set([from]), next = [from];
  for (let at = next.pop(); at !== undefined; at = next.pop()) for (const { to } of out.get(at) ?? []) if (!seen.has(to)) { seen.add(to); next.push(to); }
  return seen;
}
function outside(net: Net, group: ReadonlySet<number>, limit: number): Walk | null {
  const right = [...group].reduce((best, at) => net.places[at].x > net.places[best].x ? at : best), ways = net.out.get(right)!;
  for (const { edge, forth } of ways) for (const way of [forth, !forth]) {
    const walk = around(net, edge, way, limit), closed = walk && closedOnly(walk);
    if (closed && closed.length > 2 && areaOf(closed.map(({ at }) => net.places[at])) < -1) return closed;
  }
  return null;
}
