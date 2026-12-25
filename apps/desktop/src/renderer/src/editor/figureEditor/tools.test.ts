import { describe, expect, it } from "vitest";
import { changeTikz, tikzParts, tikzPoints, type TikzPart } from "@chalklee/tikz";
import { at, away, boxOf, circle, ends, isClosed, lengthOf, line, nearest, parts, roundOf, startingAt, traced, type Path, type Place } from "./geometry";
import { curveAlong, curveThrough, spread } from "./curves";
import { mended, pullCorner } from "./gestures";
import { barPlace } from "./barPlace";
import { headsOf } from "./FigureSelectionBar";
import { gripBox, gripsOf, isBox, resize, wholeOf, type Grip } from "./resizing";
import { colorFor } from "./tools";
import { markAt, markBetween } from "./marks";
import { bridges, netOf, regionAt } from "./regions";
import { endMoved, holds, joined, looseEnds, pulled, smoothed, trimmed } from "./reshaping";
import { clearOf, letterAt, partAt, partsBox, sheetOf } from "./sheet";
import { cornersOf, guidesOf, snapped } from "./snapping";
import { besides, followed, traceOf } from "./tracing";

const CM = 28.45274;
const p = (x: number, y: number) => at(x * CM, -y * CM);
const sheet = (body: string) => { const source = `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`; return { tikz: source, parts: tikzParts(source), points: tikzPoints(source) }; };
const area = (path: Path) => parts(path).map(one => { const spots = traced(one).map(({ place }) => place); return Math.abs(spots.reduce((sum, a, i) => { const b = spots[(i + 1) % spots.length]; return sum + a.x * b.y - a.y * b.x; }, 0) / 2) / CM ** 2; });
const near = (a: { x: number; y: number }, b: { x: number; y: number }, off = 0.05) => expect(away(a, b)).toBeLessThan(off);

const triangle = `\\coordinate (A) at (0,3); \\coordinate (B) at (0,0); \\coordinate (C) at (4,0);\n\\draw (A) -- (B) -- (C) -- cycle;\n\\draw (B) -- (1.44,1.92);`;

describe("lining up", () => {
  const { parts: all, points } = sheet(triangle), guides = guidesOf(all, points);

  it("goes to ends, crossings and middles first and then onto lines", () => {
    expect(snapped(guides, p(0.05, 2.95), 4)).toMatchObject({ kind: "end" });
    near(snapped(guides, p(0.05, 2.95), 4)!, p(0, 3));
    expect(snapped(guides, p(2.03, 0.04), 4)).toMatchObject({ kind: "middle" });
    expect(snapped(guides, p(3, 0.05), 4)).toMatchObject({ kind: "line", with: [expect.anything()] });
    expect(snapped(guides, p(3, 3), 4)).toBeNull();
  });

  it("finds the foot of a perpendicular and lines that are level or parallel", () => {
    expect(snapped(guides, p(1.5, 0.05), 4, { from: p(1.5, 2) })).toMatchObject({ kind: "foot" });
    const level = snapped(guides, p(6, 1.03), 4, { from: p(3, 1) })!;
    expect(level.kind).toBe("level");
    near(level, at(p(6, 1).x, p(3, 1).y), 0.1);
    const parallel = snapped(guides, p(6.02, 1.0), 4, { from: p(2, 4), directions: true })!;
    expect(parallel.kind).toBe("parallel");
    expect((parallel.y - p(2, 4).y) / (parallel.x - p(2, 4).x)).toBeCloseTo(0.75, 3);
  });

  it("does not line up with what is being moved", () => {
    const own = new Set(all.map(({ key }) => key));
    expect(snapped(guidesOf(all, []), p(0.05, 2.95), 4, { without: own })).toBeNull();
  });

  it("knows which lines come together at a corner", () => {
    const corner = cornersOf(all).find(({ at }) => away(at, p(0, 0)) < 0.1)!;
    expect(corner.held).toHaveLength(3);
  });
});

describe("reshaping", () => {
  it("cuts what sticks out up to the line it crosses, and the middle of a line on both sides", () => {
    const { parts: all } = sheet("\\draw (0,0) -- (4,0);\n\\draw (1,-1) -- (1,2);\n\\draw (3,-1) -- (3,2);"), [flat, first] = all;
    const up = trimmed(first, all, p(1, -0.5))!;
    expect(up.rest).toHaveLength(2);
    near(ends(up.rest)[0], p(1, 0));
    const middle = trimmed(flat, all, p(2, 0))!;
    expect(parts(middle.rest).map(lengthOf).map(length => length / CM)).toEqual([expect.closeTo(1, 2), expect.closeTo(1, 2)]);
    expect(trimmed(first, [first], p(1, 1))!.rest).toEqual([]);
  });

  it("cuts an arc out of a circle and leaves the rest of it", () => {
    const { parts: all } = sheet("\\draw (0,0) circle (1);\n\\draw (-2,0) -- (2,0);"), { rest, cut } = trimmed(all[0], all, p(0, 1))!;
    expect(isClosed(rest)).toBe(false);
    expect(lengthOf(rest) / CM).toBeCloseTo(Math.PI, 1);
    expect(boxOf(traced(cut).map(({ place }) => place)).y1).toBeLessThan(0.1);
  });

  it("joins two lines at a corner, shortening one and lengthening the other", () => {
    const found = joined(line(p(0, 0), p(3, 0)), line(p(2, 2), p(2, 0.3)))!;
    near(found.at, p(2, 0));
    expect(found.paths.map(path => lengthOf(path) / CM)).toEqual([expect.closeTo(2, 2), expect.closeTo(2, 2)]);
    expect(joined(line(p(0, 0), p(3, 0)), line(p(0, 1), p(3, 1)))).toBeNull();
  });

  it("bends a curve only around the place it is pulled at", () => {
    const path = curveThrough([p(0, 0), p(1, 1), p(2, 0), p(3, 1), p(4, 0)], false), next = pulled(path, 1, p(1, 1.5));
    expect(holds(path)).toHaveLength(5);
    near(next[1].to, p(1, 1.5));
    [0, 2, 3, 4].forEach(i => near(next[i].to, path[i].to));
    near(ends(endMoved(path, "end", p(4, 1)))[1], p(4, 1));
    near(ends(endMoved(path, "end", p(4, 1)))[0], p(0, 0));
  });

  it("keeps a closed curve closed when it is pulled where it starts", () => {
    const next = pulled(circle(p(0, 0), 20), 0, at(p(0, 0).x + 30, p(0, 0).y));
    expect(isClosed(next)).toBe(true);
    near(next[0].to, next[4].to);
  });

  it("turns a shaky stroke into a line, a circle or a smooth curve", () => {
    const shaky = (n: number, f: (t: number) => [number, number]) => Array.from({ length: n }, (_, i) => { const [x, y] = f(i / (n - 1)); return at(x + Math.sin(i * 7) * 0.6, y + Math.cos(i * 5) * 0.6); });
    expect(smoothed(shaky(40, t => [t * 120, t * 50]), 2)).toHaveLength(2);
    const round = smoothed(shaky(60, t => [60 + 40 * Math.cos(2 * Math.PI * t), 60 + 40 * Math.sin(2 * Math.PI * t)]), 2)!;
    expect(roundOf(round)!.r).toBeCloseTo(40, 0);
    const wave = smoothed(shaky(80, t => [t * 160, 30 * Math.sin(6 * t)]), 2)!;
    expect(wave.length).toBeGreaterThan(3);
    expect(wave.length).toBeLessThan(12);
  });

  it("finds lines that stop short or run past, but not what is meant to stop there", () => {
    const { parts: all } = sheet("\\draw (0,0) -- (4,0);\n\\draw (1,2) -- (1,0.2);\n\\draw (3,2) -- (3,-0.2);\n\\draw (2,2) -- (2,1);"), ends = (i: number) => looseEnds(all, all[i].key, 12).map(({ kind, end }) => [kind, end]);
    expect([ends(1), ends(2), ends(3)]).toEqual([[["gap", "end"]], [["past", "end"]], []]);
    const whole = sheet(triangle).parts;
    expect(whole.flatMap(({ key }) => looseEnds(whole, key, 12))).toEqual([]);
  });
});

describe("areas", () => {
  it("fills what lines enclose, along curves as they are", () => {
    const { parts: all } = sheet(triangle), net = netOf(all);
    expect(area(regionAt(net, p(0.3, 1.5))!)).toEqual([expect.closeTo(2.16, 1)]);
    expect(area(regionAt(net, p(2, 0.5))!)).toEqual([expect.closeTo(3.84, 1)]);
    expect(regionAt(net, p(3, 3))).toBeNull();
    const half = regionAt(netOf(sheet("\\draw (0,0) circle (1);\n\\draw (-2,0) -- (2,0);").parts), p(0, 0.4))!;
    expect(area(half)[0]).toBeCloseTo(Math.PI / 2, 1);
    expect(half.filter(({ type }) => type === "C")).toHaveLength(2);
  });

  it("leaves out what lies inside, whether it touches the outside or not", () => {
    const inner = regionAt(netOf(sheet("\\draw (-2,-2) rectangle (2,2);\n\\draw (0,0) circle (1);").parts), p(1.8, 1.8))!;
    expect(area(inner)).toEqual([expect.closeTo(16, 1), expect.closeTo(Math.PI, 1)]);
    const corner = regionAt(netOf(sheet("\\draw (-1,-1) rectangle (1,1);\n\\draw (0,0) circle (1);").parts), p(0.95, 0.95))!;
    expect(area(corner)[0]).toBeCloseTo((4 - Math.PI) / 4, 1);
  });
});

describe("signs", () => {
  const { parts: all, points } = sheet(triangle);
  it("puts a right angle where lines are square, whatever else goes through the corner", () => {
    const mark = markAt("right", 1, all, points, p(0.3, 0.3), 4, 10)!;
    expect(mark.paths).toHaveLength(1);
    near(mark.paths[0].path[1].to, at(6.5, -6.5), 0.2);
    expect(markAt("right", 1, all, points, p(3.6, 0.1), 4, 10)).toBeNull();
  });
  it("puts arcs into the angle the pointer is in and strokes on the side it is at", () => {
    expect(markAt("angle", 2, all, points, p(3.4, 0.2), 4, 10)!.paths).toHaveLength(2);
    const ticks = markAt("ticks", 2, all, points, p(0.02, 1), 4, 10)!;
    expect(ticks.paths).toHaveLength(2);
    near(at((ticks.paths[0].path[0].to.x + ticks.paths[1].path[1].to.x) / 2, (ticks.paths[0].path[0].to.y + ticks.paths[1].path[1].to.y) / 2), p(0, 1.5), 0.2);
  });
  it("puts a brace and a measure on the side the pointer is at", () => {
    const below = markAt("brace", 1, all, points, p(2, -0.4), 4, 10)!, above = markAt("measure", 1, all, points, p(-0.4, 1.5), 4, 10)!;
    expect(below.label!.at.y).toBeGreaterThan(p(0, 0).y);
    expect(above.label!.at.x).toBeLessThan(0);
    expect(above.paths[0].look).toEqual({ arrows: { start: true, end: true } });
  });
});

describe("signs beside others", () => {
  it("measures the whole side, not from one sign on it to the next", () => {
    const { parts: all, points } = sheet("\\draw (0,0) -- (4,0);\n\\draw (0,0) -- (4,3);\n\\draw (2,0.1) -- (2,-0.1);\n\\draw (0.6,0) arc (0:36.87:0.6);\n\\draw (3,0) -- (3,2.25);"), mark = markAt("brace", 1, all, points, p(2, -0.5), 10, 10)!;
    near(ends(mark.with[0])[0], p(0, 0));
    near(ends(mark.with[0])[1], p(3, 0));
  });
  it("measures up to the corner, not to the sign of the right angle in it", () => {
    const { parts: all, points } = sheet("\\draw (0,0) -- (4,0) -- (4,3) -- cycle;\n\\draw (3.6,0) -- (3.6,0.4) -- (4,0.4);"), spans = (kind: "measure" | "brace", x: number, y: number) => ends(markAt(kind, 1, all, points, p(x, y), 10, 10)!.with[0]);
    for (const spot of spans("measure", 4.3, 1.5)) expect(Math.min(...[p(4, 0), p(4, 3)].map(corner => Math.hypot(corner.x - spot.x, corner.y - spot.y)))).toBeLessThan(0.2);
    for (const spot of spans("brace", 2, -0.3)) expect(Math.min(...[p(0, 0), p(4, 0)].map(corner => Math.hypot(corner.x - spot.x, corner.y - spot.y)))).toBeLessThan(0.2);
  });
});

describe("signs on a figure on squared paper", () => {
  const corners = { A: p(0, 0), B: p(2, 4), C: p(4, 3) }, shape = "\\draw[line width=1.6pt] (0,0) -- (2,4) -- (4,3) -- cycle;";
  const ruled = [0, 1, 2, 3, 4].map(i => `\\draw[dashed] (${i},0) -- (${i},4);\n\\draw[dashed] (0,${i}) -- (4,${i});`).join("\n");
  const papers = {
    "dashed lines": ruled,
    "a grid": "\\draw (0,0) grid (4,4);",
    "a grid in a heavier frame": "\\draw[line width=1.6pt] (0,0) rectangle (4,4);\n\\foreach \\i in {1,2,3} { \\draw (\\i,0) -- (\\i,4); \\draw (0,\\i) -- (4,\\i); }"
  };
  /** The corner a sign is in and the ways its sides go, as names. */
  const angleOf = (mark: ReturnType<typeof markAt>) => {
    const name = (spot: { x: number; y: number }) => Object.entries(corners).find(([, corner]) => Math.hypot(corner.x - spot.x, corner.y - spot.y) < 0.5)?.[0] ?? "?";
    return mark && [name(ends(mark.with[0])[0]), ...mark.with.map(side => name(ends(side)[1])).sort()].join("");
  };

  for (const [name, paper] of Object.entries(papers)) it(`marks the angles of the triangle over ${name}`, () => {
    const { parts: all, points } = sheet(`${paper}\n${shape}`), at = (kind: "right" | "angle", x: number, y: number) => angleOf(markAt(kind, 1, all, points, p(x, y), 6, 15));
    expect(at("right", 2.2, 3.4)).toBe("BAC");
    expect(at("right", 1.9, 3.2)).toBe("BAC");
    expect(at("angle", 2.5, 3.3)).toBe("BAC");
    expect(at("angle", 3.4, 2.9)).toBe("CAB");
    // Both vertices are within reach. The nearer acute angle cannot take a right-angle mark.
    expect(at("right", 3.4, 2.9)).toBeNull();
    expect(at("angle", 0.6, 0.8)).toBe("ABC");
    // Not right, and the right angles of the paper are not meant.
    expect(at("right", 0.6, 0.8)).toBeNull();
    // Outside of the triangle there is only the paper.
    expect(at("right", 0.3, 3.3)).toMatch(/\?/);
  });
  it("marks a whole side of the triangle, and one square of the paper", () => {
    const { parts: all, points } = sheet(`${ruled}\n${shape}`), middle = (x: number, y: number) => { const { path } = markAt("ticks", 1, all, points, p(x, y), 6, 15)!.paths[0]; return at((path[0].to.x + path[1].to.x) / 2, (path[0].to.y + path[1].to.y) / 2); };
    near(middle(0.75, 1.5), p(1, 2));
    near(middle(3.5, 0), p(3.5, 0));
  });
  it("keeps to the sides of the triangle where equal ones are marked", () => {
    const { parts: all, points } = sheet(`${shape}\n\\draw (0.82,2.09) -- (1.18,1.91);`);
    expect(markAt("right", 1, all, points, p(1.2, 2.2), 6, 15)?.with.map(side => ends(side)[0])).toEqual([p(2, 4), p(2, 4)].map(({ x, y }) => ({ x: expect.closeTo(x, 1), y: expect.closeTo(y, 1) })));
  });
  it("marks the angle from one side to another with a line between them", () => {
    const { parts: all, points } = sheet("\\draw (0,0) -- (4,0);\n\\draw (0,0) -- (3,2);\n\\draw (0,0) -- (0,4);"), wide = markBetween("angle", 1, all, p(2, 0), p(0, 2), 6, 10)!;
    near(ends(wide.with[0])[1], p(4, 0));
    near(ends(wide.with[1])[1], p(0, 4));
    expect(markBetween("right", 1, all, p(2, 0), p(0, 2), 6, 10)!.paths[0].path).toHaveLength(3);
    near(ends(markAt("angle", 1, all, points, p(1, 0.3), 6, 10)!.with[1])[1], p(3, 2));
    expect(markBetween("angle", 1, all, p(2, 0), p(3, 0), 6, 10)).toBeNull();
  });
});

describe("curves", () => {
  const bends = (path: Path) => path.flatMap((one, i) => { const next = path[i + 1]; return one.type === "C" && next?.type === "C" ? [Math.abs(Math.atan2((one.to.x - one.c2.x) * (next.c1.y - one.to.y) - (one.to.y - one.c2.y) * (next.c1.x - one.to.x), (one.to.x - one.c2.x) * (next.c1.x - one.to.x) + (one.to.y - one.c2.y) * (next.c1.y - one.to.y)))] : []; });

  it("goes through every place without a corner, and a parabola through three of its places", () => {
    const wave = curveThrough([p(0, 0), p(1, 1.2), p(1.4, 0.3), p(3, 1)], false);
    expect(wave.map(({ to }) => to)).toEqual([p(0, 0), p(1, 1.2), p(1.4, 0.3), p(3, 1)]);
    expect(Math.max(...bends(wave))).toBeLessThan(1e-6);
    for (const { place } of traced(curveThrough([p(-1, 1), p(0, 0), p(1, 1)], false))) near(place, p(place.x / CM, (place.x / CM) ** 2), 0.02 * CM);
  });

  it("runs along a drawn line in a few even pieces", () => {
    const wave = Array.from({ length: 120 }, (_, i) => p(i / 20, Math.sin(i / 20))), path = curveAlong(wave, 0.6, false);
    expect(path.length).toBeLessThan(7);
    expect(Math.max(...bends(path))).toBeLessThan(1e-3);
    for (const spot of wave) expect(nearest(path, spot)!.away).toBeLessThan(0.7);
    const oval = curveAlong(Array.from({ length: 90 }, (_, i) => p(3 * Math.cos(i / 90 * 2 * Math.PI), Math.sin(i / 90 * 2 * Math.PI))), 0.6, true);
    expect(isClosed(oval)).toBe(true);
    expect(area(oval)[0]).toBeCloseTo(3 * Math.PI, 0);
  });

  it("spreads places evenly", () => { expect(spread([p(0, 0), p(1, 0), p(1, 1)], CM / 2)).toHaveLength(5); });
});

describe("what the original shows", () => {
  const sheetIn = (body: string) => sheetOf(`\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`, {}), dashed = false, closed = false;

  it("becomes a clean line that ends on what is there", () => {
    const { guides, parts: all } = sheetIn(triangle), size = 4 * CM;
    const straight = traceOf({ points: [p(0.03, 0.04), p(2.05, 1.52)], straight: true, dashed, closed }, guides, size);
    near(ends(straight)[0], p(0, 0));
    // A dashed line that was first seen after a gap goes on to the side it comes from.
    const gap = traceOf({ points: [p(0.2, 1), p(1, 1)], straight: true, dashed: true, closed }, guides, size);
    near(ends(gap)[0], p(0, 1));
    expect(all).toHaveLength(4);
    const round = traceOf({ points: Array.from({ length: 40 }, (_, i) => p(2 + Math.cos(i / 40 * 2 * Math.PI), 2 + Math.sin(i / 40 * 2 * Math.PI))), straight: false, dashed, closed: true }, guides, size);
    expect(roundOf(round)!.r).toBeCloseTo(CM, 0);
  });

  it("is what a stroke or a line beside it was meant to be", () => {
    const one = { points: [p(0, 0), p(4, 0)], straight: true, dashed, closed }, other = { ...one, points: [p(0, 2), p(4, 2)] };
    expect(followed(Array.from({ length: 30 }, (_, i) => p(0.1 + i * 0.13, 0.05 * Math.sin(i))), [other, one], 4)?.points).toHaveLength(2);
    expect(followed([p(0, 1), p(1, 1), p(2, 1)], [one, other], 4)).toBeNull();
    expect(besides(line(p(0.05, 0.1), p(4, 0.05)), [other, one], 6)).toBe(one);
  });

  it("takes along whatever ends where a line is put right", () => {
    const wrong = sheetIn("\\draw (0,0) -- (4,0);\n\\draw (0,3) -- (2.5,0);\n\\draw (4,3) -- (2.5,0);\n\\node[below] at (2.5,0) {$E$};"), changes = mended(wrong, wrong.parts[1], { points: [p(2, 0), p(0, 3)], straight: true, dashed, closed });
    expect(changes.map(({ kind }) => kind)).toEqual(["path", "path", "move"]);
    for (const change of changes) if (change.kind === "path") expect(ends(change.path as Path).some(end => away(end, p(2, 0)) < 0.1)).toBe(true);
    const alone = sheetIn("\\draw (0,3) -- (2.5,-0.4);\n\\draw (0,3) -- (0,0) -- (4,0);"), [change, ...rest] = mended(alone, alone.parts[0], { points: [p(0.02, 3), p(2, 0)], straight: true, dashed, closed });
    expect(rest).toEqual([]);
    if (change.kind === "path") { near(ends(change.path as Path)[0], p(0, 3)); near(ends(change.path as Path)[1], p(2, 0)); }
    // The corner that is nearly right is left to the lines that share it.
    const shared = sheetIn("\\draw (0,3) -- (2.3,0);\n\\draw (0,3) -- (-2,0);\n\\draw (-2,0) -- (4,0);"), only = mended(shared, shared.parts[0], { points: [p(0.24, 2.66), p(1.9, 0)], straight: true, dashed: true, closed });
    expect(only.map(({ kind }) => kind)).toEqual(["path"]);
  });

  it("keeps what ends on a side on it when a corner is pulled", () => {
    const one = sheetIn("\\draw (0,0) -- (4,0);\n\\draw (4,0) -- (0,3);\n\\draw (0,0) -- (1.6,1.8);\n\\node[right] at (1.6,1.8) {$F$};"), corner = one.corners.find(({ held }) => held.length === 2 && held.some(({ key }) => key === one.parts[1].key))!;
    const { changes } = pullCorner(one, corner, p(5, 0), { reach: 1, free: true }), inner = changes.find(change => change.kind === "path" && change.key === one.parts[2].key);
    expect(changes.map(({ kind }) => kind)).toEqual(["path", "path", "path", "move"]);
    if (inner?.kind === "path") near(ends(inner.path as Path)[1], p(2, 1.8));
  });
});

describe("the sheet", () => {
  it("finds letters before lines, and the letter that names a corner", () => {
    const one = sheetOf("\\begin{tikzpicture}\n\\draw (0,0) -- (4,0) -- (4,3);\n\\node[right] at (4,0) {$B$};\n\\end{tikzpicture}", {}), letter = one.parts.find(({ kind }) => kind === "label")!;
    expect(partAt(one.parts, p(2, 0.03), 3)?.kind).toBe("path");
    expect(letterAt(one, p(4, 0))?.key).toBe(letter.key);
    const onto = { x: -0.75 * one.text, y: -CM }, by = clearOf(one.parts, letter, onto, one.text);
    expect(away(by, onto)).toBeGreaterThan(0.5);
  });

  it("fills an area whose sides nearly meet", () => {
    const { parts: all } = sheet("\\draw (0,0) -- (4,0);\n\\draw (4,0) -- (4,2.85);\n\\draw (0,0) -- (4,3);");
    expect(regionAt(netOf(all), p(3, 1))).toBeNull();
    expect(area(regionAt(netOf(all, bridges(all, 8)), p(3, 1))!)[0]).toBeCloseTo(6, 0);
  });
});

describe("the bar beside what is selected", () => {
  it("names the ends of a line as they lie on the drawing, whichever way it was drawn", () => {
    const { parts: all } = sheet("\\draw[->] (0,0) -- (3,3);\n\\draw[->] (3,0) -- (0,0);\n\\draw (0,0) -- (0,3);\n\\draw[->] (5,3) -- (5,0);"), heads = (...some: number[]) => headsOf(some.map(i => all[i])).map(({ name, on, ends }) => [name, on, ends.join()]);
    expect(heads(0)).toEqual([["左下端", false, "start"], ["右上端", true, "end"]]);
    expect(heads(1)).toEqual([["左端", true, "end"], ["右端", false, "start"]]);
    expect(heads(2)).toEqual([["上端", false, "end"], ["下端", false, "start"]]);
    expect(heads(2, 3)).toEqual([["上端", false, "end,start"], ["下端", false, "start,end"]]);
    expect(heads(0, 1)).toEqual([["左端", false, "start,end"], ["右端", false, "end,start"]]);
    expect(headsOf([all[0]]).map(({ turn }) => Math.round(turn))).toEqual([135, -45]);
  });

  it("goes next to what was pointed at, in sight and clear of the line", () => {
    const sight = { x0: 0, y0: 0, x1: 900, y1: 600 }, bar = { width: 240, height: 34 }, own = Array.from({ length: 70 }, (_, i) => ({ x: 20 + i * 12, y: 300 })), around = { at: { x: 450, y: 300 }, own, others: [], areas: [], sight };
    const place = barPlace(bar, around), covers = (spots: readonly { x: number; y: number }[], { x, y }: { x: number; y: number }) => spots.some(spot => spot.x > x && spot.x < x + bar.width && spot.y > y && spot.y < y + bar.height);
    expect([place.x, covers(own, place)]).toEqual([330, false]);
    expect([place.y + bar.height < 300, place.y > 220]).toEqual([true, true]);
    // Letters above it move it below; a small change does not move it back.
    const others = Array.from({ length: 40 }, (_, i) => ({ x: 300 + i * 8, y: 270 })), below = barPlace(bar, { ...around, others });
    expect([below.y > 300, covers(others, below)]).toEqual([true, false]);
    expect(barPlace(bar, { ...around, last: below })).toEqual(below);
    const cornered = barPlace(bar, { ...around, at: { x: 2000, y: -50 } });
    expect([cornered.x + bar.width <= 900, cornered.y >= 0]).toEqual([true, true]);
  });

  it("keeps the color of a fill from one pattern to the next, where it can be seen", () => {
    expect(colorFor("dots", "solid", "#cccccc")).toBe("#000000");
    expect(colorFor("solid", "dots", "#000000")).toBe("#cccccc");
    expect(colorFor("dots", "north east lines", "#c00000")).toBe("#c00000");
    expect(colorFor("dots", "solid", "#fce4d6")).toBe("#000000");
    expect(colorFor("dots", "dots", "#fce4d6")).toBe("#fce4d6");
    expect(colorFor("north east lines", "none", null)).toBe("#000000");
  });

  it("makes what is selected larger, wider and turned, while words and dots keep their size", () => {
    const { parts: all, tikz } = sheet("\\draw (0,0) rectangle (4,2);\n\\fill (1,0.5) circle (1pt);\n\\draw (3,1) circle (0.5);\n\\node at (3,1) {A};"), box = gripBox(all)!, cm = 72.27 / 2.54;
    const after = (grip: Grip, to: Place) => { const { x, y } = gripsOf(box).find(({ grip: one }) => one === grip || one !== "turn" && grip !== "turn" && one.x === grip.x && one.y === grip.y)!.at, { changes, said } = resize(all, box, grip, { x, y }, { x: x + to.x, y: y + to.y }, false), made = changeTikz(tikz, changes)!; return { said, parts: tikzParts(made.source) }; };
    const spans = (some: readonly TikzPart[]) => { const { x0, y0, x1, y1 } = partsBox(some.filter(({ kind, path }) => kind === "path" && path.length < 4)); return [(x1 - x0) / cm, (y1 - y0) / cm].map(one => Math.round(one * 10) / 10); }, width = box.x1 - box.x0, height = box.y1 - box.y0;
    const larger = after({ x: 1, y: 1 }, { x: width / 2, y: height / 2 }), wider = after({ x: 1, y: 0 }, { x: width, y: 40 }), turned = after("turn", { x: (box.y1 - box.y0) / 2 + 26, y: (box.y1 - box.y0) / 2 + 26 });
    expect([larger.said, spans(larger.parts)]).toEqual(["150%", [6, 3]]);
    expect([wider.said, spans(wider.parts)]).toEqual(["200%", [8, 2]]);
    expect([turned.said, spans(turned.parts)]).toEqual(["顺时针 90°", [2, 4]]);
    const size = (some: readonly TikzPart[], kind: TikzPart["kind"]) => { const { x0, x1 } = partsBox(some.filter(part => part.kind === kind && (kind === "label" || (roundOf(part.path)?.r ?? 9) < 2))); return Math.round((x1 - x0) * 10); };
    for (const { parts: now } of [larger, wider, turned]) expect([size(now, "label"), size(now, "path")]).toEqual([size(all, "label"), size(all, "path")]);
  });

  it("has a box for several parts and for an ellipse, and none for words or a line", () => {
    const { parts: all } = sheet("\\draw (0,0) ellipse (2 and 1);\n\\draw (0,3) -- (3,3);\n\\node at (5,5) {A};\n\\node at (6,5) {B};\n\\draw (8,0) circle (1);");
    expect([[0], [1], [2], [2, 3], [4], [1, 2]].map(some => Boolean(gripBox(some.map(i => all[i]))))).toEqual([true, false, false, false, false, true]);
  });

  it("bends a single arc by its middle", () => {
    const arc = curveThrough([p(0, 0), p(2, 1), p(4, 0)], false).slice(0, 2), [, middle] = holds(arc), next = pulled(arc, middle, p(1, 2));
    expect(holds(arc)).toEqual([0, 0.5, 1]);
    expect(nearest(next, p(1, 2))!.away).toBeLessThan(0.01);
    expect(ends(next)).toEqual(ends(arc));
  });

  it("keeps a rectangle one, whatever its new width and height, and lines it up", () => {
    const { tikz, parts: all, points } = sheet("\\draw (0,0) rectangle (4,2);\n\\draw (6,-1) -- (6,4);"), guides = guidesOf(all, points), four = wholeOf(all[0], all), box = gripBox(four)!;
    const from = { x: box.x1, y: box.y0 }, pull = (by: Place, free = false) => resize(four, box, { x: 1, y: -1 }, from, { x: from.x + by.x, y: from.y + by.y }, free, spot => snapped(guides, spot, 6, { without: new Set(four.map(({ key }) => key)) }));
    const size = ({ changes }: ReturnType<typeof resize>) => { const made = tikzParts(changeTikz(tikz, changes)!.source), { x0, y0, x1, y1 } = partsBox(made.slice(0, 4)); expect(isBox(made.slice(0, 4))).toBe(true); return [(x1 - x0) / CM, (y1 - y0) / CM].map(one => Math.round(one * 100) / 100); };
    expect(size(pull({ x: CM, y: -CM }))).toEqual([5, 3]);
    expect(size(pull({ x: 1.9 * CM, y: -CM }))).toEqual([6, 3]);
    expect(size(pull({ x: 1.9 * CM, y: -CM }, true))).toEqual([5.9, 3]);
    expect(pull({ x: CM, y: -CM }).said).toBe("宽 125%，高 150%");
    expect([four.length, wholeOf(all[4], all).length, isBox(sheet("\\draw (0,0) -- (3,0) -- (4,2) -- (1,2) -- cycle;").parts)]).toEqual([4, 1, false]);
  });

  it("turns a line that was traced the way it was drawn", () => {
    const arc = curveThrough([p(0, 0), p(2, 1), p(4, 0)], false);
    expect(startingAt(arc, p(0, 0.2))).toBe(arc);
    near(ends(startingAt(arc, p(4, 0.2)))[0], p(4, 0));
    expect(nearest(startingAt(arc, p(4, 0.2)), p(2, 1))!.away).toBeLessThan(0.05);
  });
});
