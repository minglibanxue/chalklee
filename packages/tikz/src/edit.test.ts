import { describe, expect, it } from "vitest";
import { changeTikz, tikzChanges, tikzLineWidth, tikzParts, tikzPoints, type TikzChange, type TikzLook, type TikzOptions, type TikzPlace, type TikzSegment } from "./index";

const CM = 72.27 / 2.54;
const picture = (body: string, options = "") => `\\begin{tikzpicture}${options}\n${body}\n\\end{tikzpicture}`;
/** A place of the drawing in cm, with y pointing up. */
const p = (x: number, y: number): TikzPlace => ({ x: x * CM, y: -y * CM });
const line = (...places: TikzPlace[]): TikzSegment[] => places.map((to, i) => ({ type: i ? "L" : "M", to }));
const key = (source: string, at: number) => tikzParts(source)[at].key;
const change = (source: string, ...changes: TikzChange[]) => changeTikz(source, changes)?.source.split("\n").slice(1, -1).join("\n") ?? null;
/** What the first source draws that the other does not, and the other way round. */
const marks = (before: string, after: string) => tikzChanges(before, after)!.match(/#[0-9a-f]{6}/g);

const triangle = picture("\\coordinate (A) at (0,0); \\coordinate (B) at (4,0); \\coordinate (C) at (1,3);\n\\draw[thick] (A)--(B)--(C)--cycle;\n\\node[below left] at (A) {$A$};");
const [NAMES, SHAPE, LETTER] = triangle.split("\n").slice(1, -1);
const written = (...lines: string[]) => lines.join("\n");

describe("the parts of a drawing", () => {
  it("are lines, sides of shapes and words, with how they look and where they are", () => {
    const parts = tikzParts(triangle);
    expect(parts.map(({ kind, words, dashed, width, fill }) => [kind, words, dashed, width, fill])).toEqual([["path", null, false, 0.8, "none"], ["path", null, false, 0.8, "none"], ["path", null, false, 0.8, "none"], ["label", "$A$", false, 0, "none"]]);
    expect(new Set(parts.slice(0, 3).map(({ shape }) => shape)).size).toBe(1);
    expect(parts[1].path.map(({ type, to }) => [type, Math.round(to.x / CM), Math.round(-to.y / CM) + 0])).toEqual([["M", 4, 0], ["L", 1, 3]]);
    expect(tikzPoints(triangle).map(({ name }) => name)).toEqual(["A", "B", "C"]);
    expect(tikzLineWidth(triangle)).toBeCloseTo(0.8);
  });

  it("keep small signs and curves in one piece, and tell arrows and patterns", () => {
    const signs = tikzParts(picture("\\draw (0,0)--(4,0);\\draw (0.2,0)--(0.2,0.2)--(0,0.2);\\draw (0,1) .. controls (1,2) .. (2,1);\\draw[->,dashed] (0,3)--(2,3);\\fill[pattern=north east lines] (0,4)--(2,4)--(2,5)--cycle;"));
    expect(signs.map(({ path }) => path.length)).toEqual([2, 3, 2, 2, 4]);
    expect([signs[3].arrows, signs[3].dashed, signs[4].fill]).toEqual([{ start: false, end: true }, true, "north east lines"]);
  });
});

describe("changing one part", () => {
  it("takes a side out of a shape and leaves the others where they are", () => {
    expect(change(triangle, { kind: "remove", key: key(triangle, 0) })).toBe(written(NAMES, "\\draw[thick] (B) -- (C) -- (A);", LETTER));
    expect(tikzParts(changeTikz(triangle, [{ kind: "remove", key: key(triangle, 0) }])!.source).map(({ kind }) => kind)).toEqual(["path", "path", "label"]);
  });

  it("gives a side its own look, and new ends by the names of points", () => {
    expect(change(triangle, { kind: "look", key: key(triangle, 1), look: { dash: "dashed" } })).toBe(written(NAMES, "\\draw[thick] (C) -- (A) -- (B);", "\\draw[thick,dashed] (B) -- (C);", LETTER));
    expect(change(triangle, { kind: "look", key: key(triangle, 0), look: { arrows: { start: false, end: true } } })).toContain("\\draw[thick,-Stealth] (A) -- (B);");
    expect(change(triangle, { kind: "path", key: key(triangle, 0), path: line(p(0, 0), p(3, 0)) })).toContain("\\draw[thick] (A) -- (3,0);");
  });

  it("moves, copies and rewords", () => {
    expect(change(triangle, { kind: "move", key: key(triangle, 3), by: { x: 5, y: 3 } })).toBe(written(NAMES, SHAPE, "\\node[below left,xshift=5pt,yshift=-3pt] at (A) {$A$};"));
    expect(change(triangle, { kind: "copy", key: key(triangle, 0), by: p(0, 1) })).toBe(written(NAMES, SHAPE, "\\draw[thick] (0,1) -- (4,1);", LETTER));
    const words = (body: string, text: string) => { const source = picture(`\\draw (0,0)--(5,0);\n${body}`), part = tikzParts(source).find(({ kind }) => kind === "label")!; return change(source, { kind: "words", key: part.key, words: text })!.split("\n")[1]; };
    expect(words("\\node at (1,1) {$A$};", "B1")).toBe("\\node at (1,1) {$B_{1}$};");
    expect(words("\\node at (1,1) {\\small 甲};", "乙")).toBe("\\node at (1,1) {\\small 乙};");
    expect(words("\\node at (1,1) {$30^\\circ$};", "60°")).toBe("\\node at (1,1) {$60°$};");
    expect(words("\\draw (0,2)--(3,2) node[midway,above] {$x$};", "√3")).toBe("\\draw (0,2)--(3,2) node[midway,above] {$\\sqrt{3}$};");
    expect(() => words("\\node at (1,1) {A};", "א")).toThrow("标注里的“א”还画不了。");
  });

  it("makes words larger or smaller where they are, whatever set their size before", () => {
    const larger = (node: string, by = 1.2, other = "") => { const source = picture(`\\draw (0,0)--(5,0);\n${node}\n${other}`), label = tikzParts(source).find(({ kind }) => kind === "label")!, made = changeTikz(source, [{ kind: "size", key: label.key, by }]); return made && made.source.split("\n")[2]; };
    expect(larger("\\node[above] at (1,1) {$A$};")).toBe("\\node[above,font=\\fontsize{12.65}{15.18}\\selectfont] at (1,1) {$A$};");
    expect(larger("\\node[font=\\small\\bfseries] at (1,1) {甲};", 1.5)).toMatch(/^\\node\[font=\\bfseries\\fontsize\{[\d.]+\}\{[\d.]+\}\\selectfont\] at \(1,1\) \{甲\};$/);
    expect(larger("\\node at (1,1) {\\small 甲};", 0.8)).toBe("\\node[scale=0.8] at (1,1) {\\small 甲};");
    expect(larger("\\node[scale=2] at (1,1) {\\small 甲};", 0.8)).toBe("\\node[scale=1.6] at (1,1) {\\small 甲};");
    const big = picture("\\node[font=\\fontsize{32}{38}\\selectfont] at (4,2.65) {5’-AGCT-3’};\n\\node[font=\\fontsize{32}{38}\\selectfont] at (4,1.5) {3’-TCGA-5’};");
    expect(change(big, ...tikzParts(big).map((part): TikzChange => ({ kind: "size", key: part.key, by: 1.15 })))!.match(/fontsize\{36.8\}/g)).toHaveLength(2);
    // A line that ends at its frame would end elsewhere.
    expect(larger("\\node[draw] (a) at (1,1) {甲};", 1.5, "\\draw (0,3) -- (a);")).toBeNull();
  });

  it("writes places in the axes of the statement, and bends, cuts and fills", () => {
    const turned = picture("\\begin{scope}[rotate=90]\\draw (0,0)--(2,0);\\end{scope}\\draw (0,0)--(3,0);");
    expect(change(turned, { kind: "path", key: key(turned, 0), path: line(p(0, 0), p(1, 2)) })).toContain("\\draw (0,0) -- (2,-1);");
    const shapes = picture("\\draw (0,0) .. controls (1,2) and (2,2) .. (3,0);\\draw (0,0)--(3,0);\\draw (1,1) circle (1);");
    expect(change(shapes, { kind: "path", key: key(shapes, 0), path: [{ type: "M", to: p(0, 0) }, { type: "C", c1: p(1, 3), c2: p(2, 3), to: p(3, 0) }] })).toContain("\\draw (0,0) .. controls (1,3) and (2,3) .. (3,0);");
    expect(change(shapes, { kind: "path", key: key(shapes, 1), path: [...line(p(0, 0), p(1, 0)), ...line(p(2, 0), p(3, 0))] })).toContain("\\draw (0,0) -- (1,0) (2,0) -- (3,0);");
    expect(change(shapes, { kind: "look", key: key(shapes, 2), look: { fill: "solid" } })).toContain("\\draw[fill=black!20] (1,1) circle (1);");
    expect(change(shapes, { kind: "look", key: key(shapes, 1), look: { width: 1.2 } })).toContain("\\draw[line width=1.2pt] (0,0)--(3,0);");
    // Another fill takes the place of a shading, also when the command itself shades.
    const shaded = picture("\\shade[top color=gray!20,bottom color=gray!70] (0,2)--(4,0)--(2,0)--cycle;\n\\shadedraw[ball color=gray] (1,4) circle (1);");
    for (const at of [0, 1]) for (const fill of ["solid", "dots"] as const) { const made = changeTikz(shaded, [{ kind: "look", key: key(shaded, at), look: { fill } }])!; expect(tikzParts(made.source).find(part => part.key === made.keys[0])?.fill).toBe(fill); expect(made.source.match(/shade=none/g)).toHaveLength(1); }
    expect(change(shaded, { kind: "look", key: key(shaded, 1), look: { fill: "none" } })).toContain("\\shadedraw[shade=none] (1,4) circle (1);");
  });

  it("colors lines with their heads, words and fills, and nothing beside them", () => {
    const RED = "#e5484d", INK = "{rgb,255:red,229;green,72;blue,77}", look = (source: string, at: number, wanted: TikzLook) => change(source, { kind: "look", key: key(source, at), look: wanted });
    expect(look(triangle, 1, { color: RED })).toBe(written(NAMES, "\\draw[thick] (C) -- (A) -- (B);", `\\draw[thick,draw=${INK}] (B) -- (C);`, LETTER));
    expect(look(triangle, 3, { color: RED })).toBe(written(NAMES, SHAPE, `\\node[below left,text=${INK}] at (A) {$A$};`));
    // A name that colors all there is goes, unless something else is in that color as well.
    const several = picture("\\draw[red,->] (0,0)--(3,0);\n\\draw[blue] (0,1)--(3,1) node[right] {$x$};\n\\filldraw[fill=yellow,draw=red] (1,3) circle (1);\n\\node[draw,red] at (5,5) {$P$};");
    const parts = tikzParts(several), at = (kind: string, words: string | null = null, n = 0) => parts.indexOf(parts.filter(part => part.kind === kind && part.words === words)[n]);
    expect(parts.map(({ color, fillColor }) => [color, fillColor])).toEqual([["#ff0000", null], ["#0000ff", null], ["#0000ff", null], ["#ff0000", "#ffff00"], ["#ff0000", null]]);
    expect(look(several, 0, { color: "#000000" })).toContain("\\draw[->] (0,0)--(3,0);");
    expect(look(several, 1, { color: RED })).toContain(`\\draw[blue,draw=${INK}] (0,1)--(3,1) node[right] {$x$};`);
    expect(look(several, at("label", "$x$"), { color: "#000000" })).toContain("\\draw[blue] (0,1)--(3,1) node[right,text=black] {$x$};");
    expect(look(several, at("label", "$P$"), { color: "#000000" })).toContain("\\node[draw,red,text=black] at (5,5) {$P$};");
    expect(look(several, 3, { fill: "north east lines", fillColor: RED })).toContain(`\\filldraw[draw=red,pattern=north east lines,pattern color=${INK}] (1,3) circle (1);`);
    expect(look(several, 3, { fill: "solid", fillColor: "#ffffff" })).toContain("\\filldraw[draw=red,fill=white] (1,3) circle (1);");
    const dash = changeTikz(triangle, [{ kind: "look", key: key(triangle, 0), look: { dash: "dash dot", color: RED } }])!;
    expect(tikzParts(dash.source).find(part => part.key === dash.keys[0])).toMatchObject({ dash: "dash dot", dashed: true, color: RED });
    expect(tikzParts(picture("\\draw[dashed,line width=3pt] (0,0)--(3,0);\\draw[dotted,line width=3pt] (0,1)--(3,1);\\draw[dotted] (0,2)--(3,2);")).map(part => part.dash)).toEqual(["dashed", "dotted", "dotted"]);
  });

  it("keeps a shape in one piece while its sides stay joined", () => {
    const sides = [0, 1, 2].map(i => key(triangle, i)), all = (make: (key: string) => TikzChange) => change(triangle, ...sides.map(make));
    expect(all(key => ({ kind: "move", key, by: p(1, 0) }))).toBe(written(NAMES, "\\draw[thick] (1,0) -- (5,0) -- (2,3) -- cycle;", LETTER));
    expect(all(key => ({ kind: "look", key, look: { dash: "dashed" } }))).toBe(written(NAMES, "\\draw[thick,dashed] (A)--(B)--(C)--cycle;", LETTER));
    expect(all(key => ({ kind: "copy", key, by: p(1, 0) }))).toBe(written(NAMES, "\\draw[thick] (A)--(B)--(C)--cycle;", "\\draw[thick] (1,0) -- (5,0) -- (2,3) -- cycle;", LETTER));
    // One corner is the end of two sides, and those are what changed.
    const corner = changeTikz(triangle, [{ kind: "path", key: sides[1], path: line(p(4, 0), p(2, 3)) }, { kind: "path", key: sides[2], path: line(p(2, 3), p(0, 0)) }])!;
    expect(corner.source).toContain("\\draw[thick] (A) -- (B) -- (2,3) -- cycle;");
    expect(corner.keys).toEqual(tikzParts(corner.source).slice(1, 3).map(part => part.key));
    // Two sides that go away from the third come off.
    expect(tikzParts(changeTikz(triangle, sides.slice(0, 2).map(key => ({ kind: "move", key, by: p(1, 0) })))!.source).filter(({ kind }) => kind === "path")).toHaveLength(3);
  });

  it("reaches single lines of a loop, and leaves what others start from in its place", () => {
    const loop = picture("\\foreach \\x in {1,2} \\draw (\\x,0)--(\\x,1);\n\\draw (0,0) node (N) {N} -- (1,0);\n\\draw (N)--(2,2);"), without = changeTikz(loop, [{ kind: "remove", key: key(loop, 0) }])!.source;
    expect([without.includes("\\draw (2,0)--(2,1);"), marks(loop, without)]).toEqual([true, ["#e5484d"]]);
    const word = tikzParts(loop).find(({ kind }) => kind === "label")!, unnamed = changeTikz(loop, [{ kind: "remove", key: word.key }])!.source;
    expect(tikzParts(unnamed).map(({ kind }) => kind)).toEqual(["path", "path", "path", "path"]);
  });

  it("makes several changes together, and nothing at all when one cannot be made", () => {
    const made = changeTikz(triangle, [{ kind: "remove", key: key(triangle, 0) }, { kind: "move", key: key(triangle, 3), by: { x: 5, y: 3 } }, { kind: "dot", at: p(1, 1) }])!;
    expect(made.source.split("\n").slice(1, -1).join("\n")).toBe(written(NAMES, "\\draw[thick] (B) -- (C) -- (A);", "\\node[below left,xshift=5pt,yshift=-3pt] at (A) {$A$};", "\\fill (1,1) circle (1.2pt);"));
    expect(made.keys.every(one => tikzParts(made.source).some(part => part.key === one))).toBe(true);
    expect(changeTikz(triangle, [{ kind: "remove", key: key(triangle, 0) }, { kind: "remove", key: "gone" }])).toBeNull();
  });
});

describe("adding to a drawing", () => {
  const last = (source: string, addition: TikzChange, options?: TikzOptions) => changeTikz(source, [addition], options)!.source.split("\n").at(-2);

  it("draws lines like those that are there, ending at points by name", () => {
    expect(last(triangle, { kind: "add", path: line(p(1, 3), p(2, 0)) })).toBe("\\draw[line width=0.8pt] (C) -- (2,0);");
    expect(last(triangle, { kind: "add", path: line(p(1, 3), p(2, 0.5)), look: { dash: "dashed", arrows: { start: false, end: true } } })).toBe("\\draw[line width=0.8pt,dashed,-Stealth] (C) -- (2,0.5);");
    // Widened lines are written as wide as they were before that.
    expect(last(triangle, { kind: "add", path: line(p(1, 3), p(2, 0)) }, { lineScale: 1.5 })).toBe("\\draw[line width=0.8pt] (C) -- (2,0);");
    expect(last(picture("\\draw (0,0)--(10,0);\\draw (0,0)--(0,8);", "[scale=0.5]"), { kind: "add", path: line(p(1, 1), p(2, 0)) })).toBe("\\draw (2,2) -- (4,0);");
  });

  it("draws in another color when told", () => {
    const INK = "{rgb,255:red,229;green,72;blue,77}", color = "#e5484d";
    expect(last(triangle, { kind: "add", path: line(p(1, 3), p(2, 0)), look: { color, dash: "dotted" } })).toBe(`\\draw[line width=0.8pt,dotted,draw=${INK}] (C) -- (2,0);`);
    expect(last(triangle, { kind: "dot", at: p(0, 0), color })).toBe(`\\fill[fill=${INK}] (A) circle (1.2pt);`);
    expect(last(triangle, { kind: "label", at: p(2, 1), words: "D1", color })).toBe(`\\node[text=${INK}] at (2,1) {$D_{1}$};`);
  });

  it("puts dots and words, as large as the others", () => {
    expect(last(triangle, { kind: "dot", at: p(0, 0) })).toBe("\\fill (A) circle (1.2pt);");
    expect(last(triangle.replace(LETTER, `\\fill (B) circle (0.05);\n${LETTER}`), { kind: "dot", at: p(1, 1) })).toBe("\\fill (1,1) circle (0.05);");
    expect(last(triangle, { kind: "label", at: p(2, 1), words: "D1" })).toBe("\\node at (2,1) {$D_{1}$};");
    const small = changeTikz(triangle.replace("{$A$}", "{\\small $A$}"), [{ kind: "label", at: p(2, 1), words: "A" }])!.source;
    const heights = tikzParts(small).filter(({ kind }) => kind === "label").map(({ outlines }) => { const ys = outlines[0].spots.map(({ y }) => y); return Math.max(...ys) - Math.min(...ys); });
    expect(heights[1]).toBeCloseTo(heights[0], 1);
  });

  it("fills an area behind the lines, before its corners have names", () => {
    const path: TikzSegment[] = [...line(p(0, 0), p(4, 0), p(1, 3)), { type: "Z", to: p(0, 0) }];
    expect(change(triangle, { kind: "add", path, look: { fill: "north east lines" }, behind: true })).toBe(written("\\path[pattern=north east lines] (0,0) -- (4,0) -- (1,3) -- cycle;", NAMES, SHAPE, LETTER));
  });

  it("stays outside of what cuts the rest off", () => {
    const clipped = picture("\\draw (0,0)--(4,0);\n\\clip (0,0) rectangle (2,2);\n\\draw (0,0)--(4,4);"), added = changeTikz(clipped, [{ kind: "add", path: line(p(3, 1), p(3.5, 1.5)) }])!.source;
    expect(added).toMatch(/\\end\{scope\}\n\\draw \(3,1\) -- \(3.5,1.5\);\n\\end\{tikzpicture\}$/);
    expect(marks(clipped, added)).toHaveLength(1);
  });
});
