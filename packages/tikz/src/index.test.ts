import { describe, expect, it } from "vitest";
import { chalkLeeGraphicIssues } from "@chalklee/format";
import { addToTikz, arrowTikzPart, clearTikzLabels, coveredTikzLabels, crowdedTikzLabels, dashTikzPart, fitTikzLineScale, moveTikzPart, removeTikzPart, rewordTikzPart, snapTikz, tikzCurve, tikzGuides, tikzPart, tikzPartAt, tikzParts, renderTikz, tikzChanges, TikzError, type TikzAddition, type TikzOptions } from "./index";

const picture = (body: string, options = "") => `\\begin{tikzpicture}${options}\n${body}\n\\end{tikzpicture}`;
const svg = (body: string, options = "", settings?: TikzOptions) => renderTikz(picture(body, options), settings).svg;
const failure = (source: string, settings?: TikzOptions): TikzError => {
  try { renderTikz(source, settings); } catch (error) { if (error instanceof TikzError) return error; throw error; }
  throw new Error("expected a TikzError");
};
/** What a picture draws, leaving out how big the page around it is. */
const same = (a: string, b: string) => expect(svg(a)).toBe(svg(b));

describe("construction", () => {
  const triangle = "\\coordinate (A) at (0,0); \\coordinate (B) at (4,0); \\coordinate (C) at (1,3); \\draw (A)--(B)--(C)--cycle;";

  it("computes midpoints, feet, intersections and distances", () => {
    same(`${triangle}\\draw (A)--($(B)!0.5!(C)$);`, `${triangle}\\draw (0,0)--(2.5,1.5);`);
    same(`${triangle}\\draw (C)--($(A)!(C)!(B)$);`, `${triangle}\\draw (1,3)--(1,0);`);
    same(`${triangle}\\draw (A)--(intersection of A--C and 0,1--4,1);`, `${triangle}\\draw (0,0)--({1/3},1);`);
    same(`${triangle}\\draw (A)--($(A)!1cm!90:(B)$);`, `${triangle}\\draw (0,0)--(0,1);`);
    same(`${triangle}\\draw (A)--($0.5*(B)+(0,1)$);`, `${triangle}\\draw (0,0)--(2,1);`);
    same(`${triangle}\\draw (A |- C)--(B -| C);`, `${triangle}\\draw (0,3)--(1,0);`);
  });

  it("calculates in the axes of the scope it is in", () => {
    same(
      "\\coordinate (P) at (1,1); \\draw (0,0)--(1,0); \\begin{scope}[shift={(1,0)},rotate=90,scale=2] \\draw (P)--($(P)+(1,0)$); \\end{scope}",
      "\\draw (0,0)--(1,0); \\draw (1,1)--(1,3);"
    );
  });

  it("keeps relative points and named points apart", () => {
    same("\\draw (0,0) ++(1,0) -- +(0,1) ++(1,0) -- +(0,1);", "\\draw (0,0) (1,0) -- (1,1) (2,0) -- (2,1);");
    same("\\coordinate (A) at (1,1); \\draw (0,0)--([xshift=1cm]A);", "\\draw (0,0)--(2,1);");
    same("\\draw (0,0)--(2,0) coordinate[midway] (M) -- (M);", "\\draw (0,0)--(2,0) -- (1,0);");
  });

  it("says which point is missing and where", () => {
    const error = failure(picture("\\draw (0,0)--(1,0);\n\\draw (0,0)--(Q);"));
    expect(error.message).toContain("Q");
    expect(error.line).toBe(3);
    expect(error.statement).toBe("\\draw (0,0)--(Q);");
  });
});

describe("options", () => {
  it("settles what > stands for when a line is drawn", () => {
    same("\\draw[->,>=stealth] (0,0)--(1,0);", "\\draw[>=stealth,->] (0,0)--(1,0);");
    expect(svg("\\draw[->] (0,0)--(1,0);")).not.toBe(svg("\\draw[->,>=stealth] (0,0)--(1,0);"));
  });

  it("lets a pattern take the place of a fill", () => {
    const drawn = svg("\\filldraw[pattern=north east lines] (0,0) circle (1);");
    expect(drawn).toContain('fill="url(#');
    expect(drawn).not.toContain('fill="#000000"');
  });

  it("applies styles given to a scope only inside it", () => {
    const circles = (body: string) => (svg(body).match(/C/g) ?? []).length;
    const plain = circles("\\node at (0,0) {};\\draw (0,0)--(1,0);");
    expect(circles("\\begin{scope}[every node/.style={draw,circle}]\\node at (0,0) {};\\end{scope}\\draw (0,0)--(1,0);")).toBe(plain + 4);
    expect(circles("\\begin{scope}[every node/.style={draw,circle}]\\end{scope}\\node at (0,0) {};\\draw (0,0)--(1,0);")).toBe(plain);
    same("\\tikzset{box/.style={draw,fill=#1}}\\node[box=red!20] at (0,0) {a};", "\\node[draw,fill=red!20] at (0,0) {a};");
  });

  it("ends a line at a node's border", () => {
    same("\\node[draw,minimum width=2cm,minimum height=1cm,outer sep=0pt] (a) at (0,0) {}; \\draw (a)--(3,0);", "\\node[draw,minimum width=2cm,minimum height=1cm,outer sep=0pt] at (0,0) {}; \\draw (1,0)--(3,0);");
  });
});

describe("macros, conditionals and loops", () => {
  it("expands macros defined in the document and in the picture", () => {
    const definitions = "\\definecolor{brand}{RGB}{24,64,114}\\newcommand{\\bar}[3][1]{\\draw[brand] (#2,0)--(#2,#1*#3);}";
    expect(svg("\\bar{1}{2}\\bar[2]{2}{3}", "", { definitions })).toBe(svg("\\draw[brand] (1,0)--(1,2);\\draw[brand] (2,0)--(2,6);", "", { definitions }));
    same("\\pgfmathsetmacro{\\h}{sqrt(16)/2}\\def\\w{3}\\draw (0,0) rectangle (\\w,\\h);", "\\draw (0,0) rectangle (3,2);");
    // Letters after a line break are text, not a command the next macro could run into.
    same("\\def\\x{5}\\node[align=center] at (0,0) {a\\\\A\\x};", "\\node[align=center] at (0,0) {a\\\\A5};");
    expect(renderTikz("\\box{4}", { definitions: "\\newcommand{\\box}[1]{\\begin{tikzpicture}\\draw (0,0)--(#1,0);\\end{tikzpicture}}" }).svg).toBe(svg("\\draw (0,0)--(4,0);"));
  });

  it("follows conditionals and keeps global values", () => {
    same("\\foreach \\k in {1,2} {\\ifnum\\k=1 \\draw (0,0)--(1,0);\\else \\fill (\\k,0) circle (0.1);\\fi}", "\\draw (0,0)--(1,0);\\fill (2,0) circle (0.1);");
    // One character is compared with what a macro holds, and a running position survives each round.
    same(
      "\\newcommand{\\one}{1}\\def\\at{0}\\foreach \\c in {1,x} {\\edef\\now{\\c}\\ifx\\now\\one \\draw (\\at,0)--(\\at,1);\\else \\draw (\\at,0)--(\\at,2);\\fi \\pgfmathsetmacro{\\at}{\\at+1.5}\\global\\let\\at\\at}",
      "\\draw (0,0)--(0,1);\\draw (1.5,0)--(1.5,2);"
    );
  });

  it("repeats for every item, as TeX counts them", () => {
    const dots = (list: string) => (svg(`\\foreach \\x in ${list} \\draw (\\x,0)--(\\x,1);`).match(/<path/g) ?? []).length;
    expect(dots("{1,...,5}")).toBe(5);
    expect(dots("{5,3,...,0}")).toBe(3);
    expect(dots("{-0.9,-0.75,...,0.9}")).toBe(13);
    // 0.1 is slightly more than it says in TeX, so the last item is never reached.
    expect(dots("{0,0.1,...,1}")).toBe(10);
    same("\\foreach \\x/\\y in {0/1,2/3} \\draw (\\x,0)--(\\x,\\y);", "\\draw (0,0)--(0,1);\\draw (2,0)--(2,3);");
    same("\\foreach \\x [count=\\i from 2, evaluate=\\x as \\y using \\x*\\x] in {1,3} \\draw (\\i,0)--(\\x,\\y);", "\\draw (2,0)--(1,1);\\draw (3,0)--(3,9);");
  });

  it("reads -2^2 and similar the way PGF does", () => {
    same("\\draw (0,0)--({-2^2},{2^3^2/64});", "\\draw (0,0)--(-4,1);");
    same("\\draw (0,0)--({sin(30)},{pi/2 r});", "\\draw (0,0)--(0.5,90);");
  });
});

describe("labels", () => {
  it("draws letters as outlines and leaves Chinese to the reader's fonts", () => {
    const drawn = svg("\\node at (0,0) {甲 $A_1$};");
    expect(drawn.match(/<text[^>]*>[^<]*<\/text>/g)).toHaveLength(1);
    expect(drawn).toContain(">甲</text>");
  });

  it("escapes what it writes", () => {
    expect(() => svg("\\node at (0,0) {＜a＞ < > \\&};")).not.toThrow();
    expect(svg("\\node at (0,0) {＂＆};")).not.toMatch(/<text[^>]*>[^<]*[&"](?!#\d+;)/);
  });

  it("tells where the baseline of a picture inside a line is", () => {
    const { baselinePt, heightPt } = renderTikz("\\tikz[baseline=(current bounding box.center)]{\\draw (0,0) rectangle (1,2);}");
    expect(baselinePt).toBeCloseTo(heightPt / 2, 5);
  });
});

describe("changes", () => {
  const figure = (body: string) => picture(`\\draw (0,0) rectangle (4,4);${body}`);
  const marks = (before: string, after: string) => {
    const drawn = tikzChanges(before, after);
    const count = (color: string) => (drawn?.match(new RegExp(`(?:stroke|fill)="${color}"`, "g")) ?? []).length;
    return drawn === null ? null : { added: count("#0090ff"), removed: count("#e5484d"), drawn };
  };

  it("draws only what was changed, even when the page grows", () => {
    const before = figure("\\draw (1,1)--(2,1);\\node at (3,3) {$A$};");
    expect(marks(before, before)).toBeNull();
    expect(marks(before, before.replace("\\draw (1,1)", "% the same\n\\draw (1,1)"))).toBeNull();
    expect(marks(before, figure("\\draw[dashed] (1,1)--(2,1);\\node at (3,3) {$A$};"))).toMatchObject({ added: 1, removed: 1 });
    // The new label sticks out on the left and moves the whole drawing on its page.
    const after = figure("\\draw (1,1)--(2,1);\\node at (3,3) {$A$};\\node[left] at (0,2) {$ABC$};");
    const grown = marks(before, after)!;
    expect(grown).toMatchObject({ added: 1, removed: 0 });
    // It lies on the later drawing, page for page.
    expect(/viewBox="[^"]+"/.exec(grown.drawn)![0]).toBe(/viewBox="[^"]+"/.exec(renderTikz(after).svg)![0]);
  });

  it("draws what is gone, and one of two equal lines", () => {
    const before = figure("\\draw (1,1)--(2,1);\\draw (3,3)--(3,3.5);\\draw (3,3)--(3,3.5);");
    expect(marks(before, figure("\\draw (3,3)--(3,3.5);\\draw (3,3)--(3,3.5);"))).toMatchObject({ added: 0, removed: 1 });
    expect(marks(before, figure("\\draw (1,1)--(2,1);\\draw (3,3)--(3,3.5);"))).toMatchObject({ added: 0, removed: 1 });
    expect(marks(before, figure("\\draw (1,1)--(2,1);\\draw (3,3)--(3,3.5);\\draw (3,3)--(3,3.5);\\draw (1,1)--(3,3.5);"))).toMatchObject({ added: 1, removed: 0 });
  });
});

/** Expected numbers below were measured from what xelatex draws. */
describe("what figures of other subjects need", () => {
  /** Every path drawn, as its points counted from `origin` in TeX points with y pointing up. */
  const paths = (body: string, origin: readonly [number, number] = [0, 0]) => {
    const drawn = svg(`\\path[use as bounding box] (-50pt,-50pt) rectangle (70pt,70pt);${body}`);
    return [...drawn.matchAll(/ d="([^"]+)"/g)].map(([, d]) => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => [Number(x) - 50.8 - origin[0], 70.8 - Number(y) - origin[1]]));
  };
  const near = (found: number[][], expected: number[][], off = 0.06) => {
    expect(found).toHaveLength(expected.length);
    found.forEach((spot, i) => spot.forEach((value, k) => expect(Math.abs(value - expected[i][k]), `point ${i} of ${JSON.stringify(found)}`).toBeLessThan(off)));
  };
  const deco = (name: string, rest = "") => `\\draw[decorate,decoration={${name},segment length=10pt,amplitude=4pt${rest}}]`;

  it("draws springs, waves and zigzags that end where TikZ's do", () => {
    const [zigzag] = paths(`${deco("zigzag")} (0,0)--(43pt,0);`);
    near(zigzag, [[0, 0], [2.5, 4], [7.5, -4], [12.5, 4], [17.5, -4], [22.5, 4], [27.5, -4], [32.5, 4], [37.5, -4], [40, 0], [43, 0]]);
    near(paths(`${deco("zigzag", ",pre length=6pt,post length=8pt")} (0,0)--(60pt,0);`)[0].slice(-3), [[48.5, 4], [51, 0], [60, 0]]);
    const [snake] = paths(`${deco("snake")} (0,0)--(43pt,0);`);
    near(snake.slice(0, 7), [[0, 0], [1.25, 0], [1.88, 4], [3.13, 4], [4.03, 4], [4.81, 2.05], [5.63, 0]]);
    near(snake.slice(-5), [[38.13, -4], [39.38, -4], [40, 0], [41.25, 0], [43, 0]]);
    const [coil] = paths(`${deco("coil", ",aspect=0.5")} (0,0)--(43pt,0);`);
    near(coil.slice(0, 7), [[0, 0], [0.83, 2.22], [2.56, 4], [4.5, 4], [6.44, 4], [8.17, 2.22], [9, 0]]);
    near(coil.slice(-2), [[39, 0], [43, 0]]);
    // Nothing fits here, so the line stays plain.
    near(paths(`${deco("coil")} (0,0)--(5pt,0);`)[0], [[0, 0], [5, 0]]);
  });

  it("turns them along curves, and draws the ground as separate lines", () => {
    near(paths(`${deco("zigzag")} (0,0) arc (180:0:20pt);`)[0].slice(0, 5), [[0, 0], [-4, 2.5], [5.12, 6.39], [0.14, 13.7], [10, 12.74]], 0.12);
    const ground = paths(`${deco("border", ",angle=45")} (0,0)--(33pt,0);`);
    near(ground[0], [[0, 0], [2.83, 2.83], [10, 0], [12.83, 2.83], [20, 0], [22.83, 2.83]]);
    expect(paths(`${deco("ticks")} (0,0)--(33pt,0);`)[0]).toHaveLength(8);
  });

  it("puts marks on a path, counted along all its parts and turned the way it comes", () => {
    const tick = "\\draw (0,-3pt)--(0,3pt);";
    const marked = (path: string, position: string) => paths(`\\draw[postaction={decorate},decoration={markings,mark=${position} with {${tick}}}] ${path};`).slice(1);
    near(marked("(0,0)--(20pt,0) (30pt,10pt)--(50pt,10pt)", "at position 0.5")[0], [[20, -3], [20, 3]]);
    expect(marked("(0,0)--(20pt,0) (30pt,10pt)--(50pt,10pt)", "at position 0.5")).toHaveLength(1);
    near(marked("(0,0)--(20pt,0) (30pt,10pt)--(50pt,10pt)", "at position 0.55")[0], [[32, 7], [32, 13]]);
    near(marked("(0,0)--(20pt,0)--(20pt,20pt)", "at position 0.5")[0], [[20, -3], [20, 3]]);
    near(marked("(0,0)--(20pt,0)--(20pt,20pt)", "at position 0.51")[0], [[23, 0.4], [17, 0.4]]);
    near(marked("(0,0)--(40pt,0)", "at position -5pt")[0], [[35, -3], [35, 3]]);
    expect(marked("(0,0)--(40pt,0)", "between positions 0.25 and 0.75 step 0.25").map(([[x]]) => Math.round(x))).toEqual([10, 20, 30]);
    const arrow = (code: string) => paths(`\\draw[postaction={decorate},decoration={markings,mark=at position 0.5 with {${code}}}] (0,0)--(30pt,0);`)[1].map(([x]) => x);
    expect([Math.max(...arrow("\\arrow{stealth}")), Math.min(...arrow("\\arrow{stealth}"))].map(x => Math.round(x * 10) / 10)).toEqual([15, 11.8]);
    expect(Math.round(Math.max(...arrow("\\arrowreversed{stealth}")) * 10) / 10).toBe(18.2);
    expect(Math.round(Math.min(...arrow("\\arrow[scale=2]{stealth}")) * 10) / 10).toBe(8.6);
    // Without being drawn on its own as well, only the marks of a path show.
    expect(paths(`\\draw[decorate,decoration={markings,mark=at position 0.5 with {${tick}}}] (0,0)--(30pt,0);`)).toHaveLength(1);
  });

  it("puts arrow tips behind one another, as in lines that give a length", () => {
    const [line, outer, inner] = paths("\\draw[-{>|}] (0,0)--(30pt,0);\\draw[->|] (0,20pt)--(30pt,20pt);").slice(-3);
    near(line, [[0, 20], [29.2, 20]]);
    near(outer, [[29.8, 22.3], [29.8, 17.7]]);
    expect(Math.max(...inner.map(([x]) => x))).toBeCloseTo(29.4, 1);
    near(paths("\\draw[-{Circle[open]},line width=1pt] (0,0)--(30pt,0);")[0], [[0, 0], [24.92, 0]]);
    expect(svg("\\draw[-{Circle[open]}] (0,0)--(1,0);")).toMatch(/Z" fill="none" stroke=/);
  });

  it("draws curves by their formulas, and what let works out", () => {
    near(paths("\\draw (0,0) parabola (30pt,40pt);")[0], [[0, 0], [15, 0], [26.63, 31], [30, 40]]);
    near(paths("\\draw (0,0) parabola[bend at end] (30pt,40pt);")[0], [[0, 0], [3.38, 9], [15, 40], [30, 40]]);
    near(paths("\\draw (0,0) parabola bend (10pt,-5pt) (30pt,40pt);")[0], [[0, 0], [1.13, -1.13], [5, -5], [10, -5], [20, -5], [27.75, 29.88], [30, 40]]);
    near(paths("\\draw (0,0) sin (30pt,40pt) cos (60pt,0);")[0], [[0, 0], [9.79, 20.48], [19.14, 40], [30, 40], [40.86, 40], [50.21, 20.48], [60, 0]]);
    near(paths("\\coordinate (A) at (3pt,4pt);\\draw let \\p1=(A), \\n1={veclen(\\x1,\\y1)} in (0,0)--(\\n1,\\y1);")[0], [[0, 0], [5, 4]]);
  });

  it("draws plots with bars, steps and marks", () => {
    const plot = (kind: string, spots = "(10pt,10pt)(20pt,20pt)") => paths(`\\draw plot[${kind}] coordinates {${spots}};`);
    near(plot("ycomb")[0], [[10, 0], [10, 10], [20, 0], [20, 20]]);
    near(plot("xcomb")[0], [[0, 10], [10, 10], [0, 20], [20, 20]]);
    near(plot("ybar,bar width=6pt")[0], [[7, 0], [13, 0], [13, 10], [7, 10], [17, 0], [23, 0], [23, 20], [17, 20]]);
    near(plot("const plot", "(0,0)(10pt,10pt)(20pt,5pt)")[0], [[0, 0], [10, 0], [10, 10], [20, 10], [20, 5]]);
    near(plot("const plot mark right", "(0,0)(10pt,10pt)(20pt,5pt)")[0], [[0, 0], [0, 10], [10, 10], [10, 5], [20, 5]]);
    const marks = plot("mark=triangle*,mark size=4pt", "(0,0)(30pt,0)");
    // The line, then the inside and the border of each mark.
    expect(marks).toHaveLength(5);
    near(marks[1], [[0, 4], [3.46, -2], [-3.46, -2]]);
    expect(plot("only marks,mark=x")).toHaveLength(2);
    expect(svg("\\draw[dashed,->] plot[mark=*] coordinates {(0,0)(1,0)};").match(/stroke-dasharray/g)).toHaveLength(1);
    expect(svg("\\draw plot[mark=*,mark options={fill=white}] coordinates {(0,0)};")).toContain('fill="#ffffff"');
  });

  it("marks angles without drawing their sides again", () => {
    const corner = "\\coordinate (A) at (40pt,0);\\coordinate (B) at (0,0);\\coordinate (C) at (0,40pt);";
    near(paths(`${corner}\\pic[draw] {angle=A--B--C};`)[0], [[14.23, 0], [14.23, 7.86], [7.86, 14.23], [0, 14.23]]);
    near(paths(`${corner}\\pic[draw,angle radius=20pt] {right angle=A--B--C};`)[0], [[20, 0], [20, 20], [0, 20]]);
    const [filled, line] = paths(`${corner}\\pic[draw,fill=red,angle radius=20pt] {angle=A--B--C};`);
    expect([filled.length, line.length]).toEqual([5, 4]);
    // From C to A it goes the long way around.
    expect(paths(`${corner}\\pic[draw] {angle=C--B--A};`)[0]).toHaveLength(10);
    expect(renderTikz(picture(`${corner}\\pic["$\\alpha$",draw] {angle=A--B--C};`)).labels).toEqual(["$\\alpha$"]);
  });

  it("draws diamonds and polygons, and ends lines at their borders", () => {
    near(paths("\\node[draw,diamond,minimum size=40pt] at (0,0) {};")[0], [[19.92, 0], [0, 19.92], [-19.92, 0], [0, -19.92]]);
    near(paths("\\node[draw,regular polygon,regular polygon sides=6,minimum size=40pt] at (0,0) {};")[0], [[10, 17.32], [-10, 17.32], [-20, 0], [-10, -17.32], [10, -17.32], [20, 0]]);
    near(paths("\\node[draw,regular polygon,regular polygon sides=3,minimum size=40pt] at (0,0) {};")[0], [[0, 20], [-17.32, -10], [17.32, -10]]);
    const ends = (node: string, ...anchors: string[]) => paths(`\\node[${node}] (p) at (0,0) {};${anchors.map(anchor => `\\draw (0,0)--(p.${anchor});`).join("")}`).map(([, end]) => end);
    near(ends("regular polygon,regular polygon sides=6,minimum size=40pt", "corner 1", "corner 2", "side 1", "north", "30"), [[10.12, 17.52], [-10.11, 17.52], [0, 17.52], [0, 17.52], [15.17, 8.76]]);
    near(ends("regular polygon,regular polygon sides=5,minimum size=40pt", "corner 1", "corner 2", "side 1", "south"), [[0, 20.25], [-19.25, 6.26], [-9.62, 13.25], [0, -16.38]]);
    near(ends("diamond,aspect=2,minimum width=40pt,inner sep=0,minimum height=10pt", "north east", "east", "45", "north"), [[10.1, 2.6], [20.2, 0], [4.14, 4.14], [0, 5.2]]);
  });

  it("shades shapes, draws double lines, and puts a layer behind the rest", () => {
    const shaded = svg("\\shade[left color=red,right color=blue] (0,0) rectangle (1,1);\\shade[ball color=red] (2,0) circle (1);\\shade[inner color=red,outer color=blue] (4,0) circle (1);");
    expect(shaded).toContain('x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff0000"/><stop offset="0.5" stop-color="#800080"/><stop offset="1" stop-color="#0000ff"/>');
    expect(shaded).toContain('r="1" fx="0.3" fy="0.3"><stop offset="0" stop-color="#ffd9d9"/>');
    expect(shaded.match(/fill="url\(#s\d\)"/g)).toHaveLength(3);
    expect(chalkLeeGraphicIssues({ id: "g", svg: shaded, alt: "" })).toEqual([]);
    const widths = (body: string, settings?: TikzOptions) => [...svg(body, "", settings).matchAll(/stroke="(#\w+)" stroke-width="([\d.]+)"/g)].map(match => [match[1], Number(match[2])]);
    expect(widths("\\draw[double,double distance=2pt] (0,0)--(1,0);")).toEqual([["#000000", 2.8], ["#ffffff", 2]]);
    // The gap stays open when lines get wider.
    expect(widths("\\draw[double,double distance=2pt] (0,0)--(1,0);", { lineScale: 2 })).toEqual([["#000000", 5.6], ["#ffffff", 4]]);
    expect(svg("\\draw (0,0)--(1,0);\\begin{scope}[on background layer]\\fill[red] (0,0) rectangle (1,1);\\end{scope}")).toMatch(/fill="#ff0000".*stroke="#000000"/);
    expect(svg("\\fill[fill={rgb,255:red,200;green,220;blue,240}] (0,0) rectangle (1,1);")).toContain("#c8dcf0");
  });

  it("writes chemical formulas and signs outside its own letters", () => {
    const same = (a: string, b: string) => expect(svg(`\\node at (0,0) {${a}};`)).toBe(svg(`\\node at (0,0) {${b}};`));
    same("\\ce{2H2SO4}", "$\\mathrm{2\\,H_{2}SO_{4}}$");
    same("\\ce{SO4^2-}", "$\\mathrm{SO_{4}^{2-}}$");
    same("\\ce{Na+}", "$\\mathrm{Na^{+}}$");
    same("\\ce{CuSO4.5H2O}", "$\\mathrm{CuSO_{4}{\\cdot}5\\,H_{2}O}$");
    same("$m²+x₁$", "$m^{2}+x_{1}$");
    expect(svg("\\node at (0,0) {\\ce{2H2 + O2 ->[点燃] 2H2O}};")).toContain("点");
    for (const text of ["♀", "Ⅱ", "‰", "☆", "$♀$"]) expect(svg(`\\node at (0,0) {${text}};`)).toContain("<text");
    for (const text of ["H₂O", "10³", "SO₄²⁻", "$\\ell$", "$\\sum_{i=1}^n$", "$\\int$", "≠", "$\\dot{x}$"]) expect(svg(`\\node at (0,0) {${text}};`)).not.toContain("<text");
  });

  it("sets tables and systems of equations, without the names of their environments", () => {
    const letters = (text: string) => (renderTikz(picture(`\\node at (0,0) {${text}};`)).svg.match(/<text/g) ?? []).length;
    expect(letters("\\begin{tabular}{lc}甲&乙\\\\丙&丁\\end{tabular}")).toBe(4);
    const size = (text: string) => { const { widthPt, heightPt } = renderTikz(picture(`\\node[inner sep=0] at (0,0) {${text}};`)); return [widthPt, heightPt]; };
    expect(size("$\\begin{cases}x\\\\y\\end{cases}$")[0]).toBeLessThan(size("$cases$")[0]);
    expect(size("$\\begin{cases}x\\\\y\\end{cases}$")[1]).toBeGreaterThan(size("$x$")[1] * 2);
  });

  it("sets indexes tightly, keeps spaces out of it, and puts the dots of \\ldots on the line", () => {
    const width = (text: string) => renderTikz(picture(`\\node[inner sep=0] at (0,0) {$${text}$};`)).widthPt;
    expect(width("x_{i=1}")).toBeCloseTo(width("x_{i{=}1}"), 5);
    expect(width("a\\ =\\ b") - width("a=b")).toBeCloseTo(width("a\\ \\ b") - width("ab"), 5);
    const height = (text: string) => renderTikz(picture(`\\node[inner sep=0] at (0,0) {$${text}$};`)).heightPt;
    expect(height("\\ldots")).toBeLessThan(height("\\cdots"));
    expect(svg("\\node at (0,0) {$\\ldots$};")).not.toContain("<text");
  });
});

describe("pictures shown smaller than they are drawn", () => {
  const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map(match => match[1]);
  const widths = (text: string) => all(text, /stroke-width="([^"]+)"/g).map(Number);

  it("draws lines wider and dashes and patterns larger, where they were", () => {
    const body = "\\draw (0,0)--(4,0);\\draw[thick,dashed] (0,1)--(4,1);\\draw[dotted] (0,2)--(4,2);\\draw[pattern=north east lines] (0,3) rectangle (1,4);";
    const plain = svg(body), scaled = svg(body, "", { lineScale: 2, spacingScale: 3 });
    const own = (text: string) => widths(text.replace(/<defs>.*<\/defs>/, ""));
    expect(own(scaled)).toEqual(own(plain).map(width => width * 2));
    expect(all(scaled, /stroke-dasharray="([^"]+)"/g)).toEqual(["9 9", "0.8 6"]);
    expect(scaled).toContain('patternTransform="scale(3)"');
    expect(plain).not.toContain("patternTransform");
    // Wider lines make the page a little larger; what is on it stays the same size.
    const lengths = (text: string) => all(text, /d="M([\d. L]+)"/g).map(d => d.split("L").map(spot => Number(spot.split(" ")[0]))).map(([from, to]) => Math.round(to - from));
    expect(lengths(scaled)).toEqual(lengths(plain));
    expect(svg(body, "", { lineScale: 1, spacingScale: 1 })).toBe(plain);
  });

  it("tells how wide the main lines are", () => {
    const main = (body: string) => Math.round(renderTikz(picture(body)).lineWidthPt * 72.27 / 72 * 100) / 100;
    const shape = "\\draw[thick] (0,0) rectangle (2,2);";
    expect(main(shape)).toBe(0.8);
    // Hatching is longer than the shape around it, a short mark wider, and a white line only covers something.
    expect(main(`${shape}\\foreach \\y in {0.1,0.2,...,1.9} \\draw (0,\\y)--(2,\\y);`)).toBe(0.8);
    expect(main(`${shape}\\draw[ultra thick] (1,0)--(1,0.5);`)).toBe(0.8);
    expect(main(`${shape}\\draw[white,ultra thick] (0,1)--(2,1);\\draw[ultra thick,draw opacity=0] (0,1)--(2,1);`)).toBe(0.8);
    expect(main("\\fill (0,0) circle (1);\\node at (0,0) {$A$};")).toBe(0);
  });

  describe("dots", () => {
    /** The width of every circle drawn. */
    const circles = (body: string, settings?: TikzOptions) => all(svg(body, "", settings), /d="(M[^"]+)"/g).flatMap(d => d.split(/(?=M)/)).filter(d => d.includes("C")).map(d => {
      const xs = (d.match(/-?[\d.]+/g) ?? []).map(Number).filter((_, i) => i % 2 === 0);
      return Math.round((Math.max(...xs) - Math.min(...xs)) * 10) / 10;
    });
    const line = "\\draw[thick] (-3,0)--(3,0);";

    it("get larger by as much as the lines they are on get wider, however they are written", () => {
      const ways = ["\\fill (0,0) circle (1pt);", "\\fill (0,0) circle (1pt) (1,0) circle (1pt);", "\\fill[scale=0.5] (0,0) circle (2pt);", "\\node[circle,fill,inner sep=0,minimum size=2pt] at (0,0) {};", "\\fill (1pt,0) arc (0:360:1pt) -- cycle;"];
      for (const way of ways) expect(new Set(circles(line + way, { lineScale: 2, spacingScale: 2 }))).toEqual(new Set([2.9]));
      expect(circles(line + ways[0])).toEqual([2]);
    });

    it("get no larger than stands out on the page, and not at all when they do already", () => {
      expect(circles(`${line}\\fill (0,0) circle (1.2pt) (1,0) circle (2.5pt) (2,0) circle (10pt);`, { lineScale: 4, spacingScale: 2 })).toEqual([3.8, 5.6, 20]);
      expect(circles(`${line}\\fill (0,0) circle (1pt);`, { lineScale: 0.5, spacingScale: 0.5 })).toEqual([2]);
    });

    it("stay open, and lines still end at them", () => {
      const settings = { lineScale: 2, spacingScale: 2 }, node = "\\node[circle,draw,inner sep=1pt] (A) at (0,0) {};";
      // 0.9pt lines get 0.45pt wider on each side.
      const ring = "\\draw[line width=0.9pt] (0,0) circle (1pt);", inside = (drawn: string, [size]: number[]) => size - widths(drawn)[0];
      expect(inside(svg(ring, "", settings), circles(ring, settings))).toBeCloseTo(inside(svg(ring), circles(ring)), 1);
      const drawn = svg(`${node}\\draw (A)--(2,0);`, "", settings);
      const [from] = all(drawn, /d="M([\d.]+) [\d.]+L/g).map(Number), outline = all(drawn, /d="(M[^"]+(?:C[^"]+){4}Z)"/g)[0];
      expect(from).toBeGreaterThanOrEqual(Math.max(...(outline.match(/-?[\d.]+/g) ?? []).map(Number).filter((_, i) => i % 2 === 0)));
    });

    it("leave other small shapes and what clips alone", () => {
      const settings = { lineScale: 2, spacingScale: 2 };
      const square = (text: string) => all(text, /d="(M[^"C]+Z)"/g).map(d => d.split("L").length);
      expect(square(svg("\\fill (0,0) rectangle (2pt,2pt);", "", settings))).toEqual([4]);
      const size = (text: string) => /d="M([\d.]+) [\d.]+L([\d.]+)/.exec(text)!.slice(1).map(Number);
      const [from, to] = size(svg("\\fill (0,0) rectangle (2pt,2pt);", "", settings));
      expect(Math.round((to - from) * 10) / 10).toBe(2);
      expect(circles("\\fill (0,0) ellipse (1pt and 2pt);", settings)).toEqual([2]);
      expect(circles("\\clip (0,0) circle (1pt);\\fill (-1,-1) rectangle (1,1);", settings)).toEqual([2]);
    });
  });

  describe("lines beside each other", () => {
    const fit = (body: string, wanted = 4, options = "[thick]") => fitTikzLineScale(picture(body, options), wanted);
    const side = "\\draw (0,0)--(4,0);";

    it("stay apart", () => {
      // 0.8pt lines 0.1cm (2.85pt) apart keep a gap of 0.6 of their width.
      expect(fit(`${side}\\draw (2,-0.1)--(2,0.1);\\draw (2.1,-0.1)--(2.1,0.1);`)).toBeCloseTo(2.845 / 1.28, 2);
      expect(fit(`${side}\\draw (2,-0.1)--(2,0.1) (2.1,-0.1)--(2.1,0.1);`)).toBeCloseTo(2.845 / 1.28, 2);
      expect(fit("\\draw (0.6,0) arc (0:40:0.6);\\draw (0.7,0) arc (0:40:0.7);")).toBeCloseTo(2.845 / 1.28, 1);
      // One above the other, and leaning.
      expect(fit("\\draw (0,0)--(0.2,0.02);\\draw (0,0.1)--(0.2,0.12);")).toBeLessThan(2.3);
      // Those far enough apart do not matter, nor does it matter how wide lines are that do not run beside others.
      expect(fit(`${side}\\draw (1,-0.1)--(1,0.1);\\draw (3,-0.1)--(3,0.1);`)).toBe(4);
      expect(fit("\\draw (0,0)--(4,0);\\draw (2,0.1)--(2,3);")).toBe(4);
      expect(fit("\\draw (0,0)--(4,0);\\draw (1,0.06)--(1.1,0.16);")).toBe(4);
    });

    it("may come close where they meet, look like one already, or are too short to tell", () => {
      expect(fit("\\draw (0,0) circle (1);\\draw (-2,1)--(2,1);")).toBe(4);
      expect(fit("\\draw (0,0)--(4,0);\\draw (0,0)--(4,0.3);")).toBe(4);
      expect(fit("\\draw (0,0)--(4,0);\\draw (1,0.02)--(3,0.02);")).toBe(4);
      expect(fit("\\draw (0,0)--(0.05,0);\\draw (0,0.1)--(0.05,0.1);")).toBe(4);
      expect(fit("\\draw (0,0)--(2,0);\\draw[white] (0,0.1)--(2,0.1);")).toBe(4);
    });

    it("never get narrower than in the source unless that is wanted", () => {
      const close = "\\draw (0,0)--(2,0);\\draw (0,0.04)--(2,0.04);";
      expect(fit(close)).toBe(1);
      expect(fit(close, 0.5)).toBe(0.5);
    });

    it("stay as in the source in a picture too large to compare them", () => {
      const started = performance.now();
      expect(fit("\\foreach \\i in {0,...,59} \\foreach \\j in {1,...,40} \\draw (0,8*\\i+0.2*\\j)--(60,8*\\i+0.2*\\j);")).toBe(1);
      expect(performance.now() - started).toBeLessThan(5_000);
    });
  });
});

it("tells what the labels say", () => {
  expect(renderTikz(picture("\\foreach \\p in {A,B} \\node at (0,0) {$\\p$};\\coordinate[label=above:$C_1$] (C) at (1,1);\\node at (2,0) {};")).labels).toEqual(["$A$", "$B$", "$C_1$"]);
});

describe("what it does not support", () => {
  it.each([
    ["\\shade[left color=red,shading angle=30] (0,0) rectangle (1,1);", "90"],
    ["\\matrix {1 & 2 \\\\};", "\\matrix"],
    ["\\draw[name path=a] (0,0)--(1,0);", "name path"],
    ["\\node[cylinder,draw] at (0,0) {};", "cylinder"],
    ["\\draw[decorate,decoration=random steps] (0,0)--(1,0);", "random steps"],
    ["\\draw[decorate] (0,0)--(1,0);", "decoration"],
    ["\\draw[postaction={decorate},decoration={markings,mark=at position 0.5 with {\\arrow{unknown}}}] (0,0)--(1,0);", "unknown"],
    ["\\arrow{>}", "arrow"],
    ["\\draw (0,0) pic {cube};", "cube"],
    ["\\draw plot[mark=heart] coordinates {(0,0)};", "heart"],
    ["\\draw let (0,0)--(1,0);", "in"],
    ["\\node at (0,0) {\\begin{tabular}{|c|}1\\end{tabular}};", "tabular"],
    ["\\node at (0,0) {\\begin{tabular}{c}\\hline 1\\end{tabular}};", "画线"],
    ["\\draw[>=unknown,->] (0,0)--(1,0);", "unknown"],
    ["\\draw[nosuchcolor] (0,0)--(1,0);", "nosuchcolor"],
    ["\\node at (0,0) {\\includegraphics{a.png}};", "includegraphics"],
    ["\\node at (0,0) {$\\nosuch x$};", "nosuch"],
    ["\\begin{scope}[every pin/.style={red}]\\draw (0,0)--(1,0);\\end{scope}", "every pin"],
    ["\\begin{scope}[decorate]\\draw (0,0)--(1,0);\\end{scope}", "decorate"],
    ["\\begin{axis}\\end{axis}", "axis"],
    ["\\input{secret}", "input"],
    ["\\write18{ls}", "write"],
    ["\\draw (0,0)--(1,0)", "分号"]
  ])("is an error instead of being left out: %s", (body, named) => {
    expect(failure(picture(body)).message).toContain(named);
  });

  it("needs exactly one picture with something in it", () => {
    expect(failure("hello").message).toContain("hello");
    expect(failure(picture("")).message).toContain("没有画任何内容");
    expect(failure(picture("\\draw (0,0)--(1,0);") + picture("\\draw (0,0)--(1,0);")).message).toContain("一张图");
  });
});

describe("limits", () => {
  it.each([
    ["a macro that calls itself", "\\def\\a{\\a}\\a"],
    ["macros that grow", "\\def\\a{xxxxxxxxxx}\\def\\b{\\a\\a\\a\\a\\a\\a\\a\\a\\a\\a}\\def\\c{\\b\\b\\b\\b\\b\\b\\b\\b\\b\\b}\\def\\d{\\c\\c\\c\\c\\c\\c\\c\\c\\c\\c}\\def\\e{\\d\\d\\d\\d\\d\\d\\d\\d\\d\\d}\\def\\f{\\e\\e\\e\\e\\e\\e\\e\\e\\e\\e}\\node {\\f\\f\\f};"],
    ["many macros in a long text", "\\def\\a{x}\\node {" + "\\a ".repeat(60000) + "};"],
    ["a list that is too long", "\\foreach \\x in {1,...,1000000} \\draw (0,0)--(1,0);"],
    ["loops in loops", "\\foreach \\x in {1,...,900} \\foreach \\y in {1,...,900} \\draw (0,0)--(1,0);"],
    ["a style that uses itself", "\\tikzset{a/.style={a}}\\draw[a] (0,0)--(1,0);"],
    ["a grid that is too fine", "\\draw[step=0.0001] (0,0) grid (10,10);"],
    ["too many samples", "\\draw[samples=1000000] plot (\\x,\\x);"],
    ["a picture that is too big", "\\draw (0,0)--(100000,0);"],
    ["dividing by zero", "\\draw (0,0)--({1/0},0);"],
    ["nesting that is too deep", "{".repeat(5000) + "\\draw (0,0)--(1,0);" + "}".repeat(5000)],
    ["brackets that are too deep", `\\draw (0,0)--({${"(".repeat(5000)}1${")".repeat(5000)}},0);`]
  ])("stops at %s", (_, body) => {
    const start = performance.now();
    failure(picture(body));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

it("writes graphics ChalkLee accepts", () => {
  const drawn = svg(`\\begin{scope}\\clip (0,0) circle (1);\\draw[pattern=dots] (0,0) rectangle (2,2);\\end{scope}
    \\node[draw,rotate=30,fill=blue!10] at (3,0) {面积 $\\frac{\\sqrt{3}}{2}$};
    \\draw[decorate,decoration={brace,amplitude=5pt}] (0,0)--(3,0);`, "[scale=0.8]", { idPrefix: "q1-" });
  expect(chalkLeeGraphicIssues({ id: "graphic", svg: drawn })).toEqual([]);
  expect(drawn).toContain('id="q1-');
});

describe("what is written in ways other packages also take", () => {
  const colors = (body: string) => [...new Set(renderTikz(picture(body)).svg.match(/#[0-9a-f]{6}/g))];

  it("takes colors by their values, as an option of their own as well", () => {
    expect(colors("\\draw[draw={rgb,255:red,255;green,128;blue,0}] (0,0)--(1,0);")).toEqual(["#ff8000"]);
    expect(colors("\\fill[{rgb,255:red,10;green,20;blue,30}] (0,0) circle (1);")).toEqual(["#0a141e"]);
  });

  it("draws sans serif text in the font there is", () => {
    expect(renderTikz(picture("\\node[font=\\sffamily] at (0,0) {A};")).svg).toBe(renderTikz(picture("\\node at (0,0) {A};")).svg);
  });

  it("tells what is drawn but likely not meant, with its line, and how large most labels are", () => {
    const marks = "decoration={markings,mark=at position 0.5 with {\\arrow{>}}}";
    expect(renderTikz(picture(`\\draw[decorate,${marks}] (0,0)--(2,0);`)).warnings).toEqual([expect.stringMatching(/^第 2 行：.*postaction/)]);
    expect(renderTikz(picture("\\coordinate (A) at (0,0);\n\\draw (A)--(A)+(1,0);")).warnings).toEqual([expect.stringMatching(/^第 3 行：.*另起一点/)]);
    expect(renderTikz(picture(`\\draw (0,0)--+(1,0);\\draw[postaction={decorate},${marks}] (0,0)--(2,0);`)).warnings).toEqual([]);
    expect(renderTikz(picture("\\node at (0,0) {a};\\node at (1,0) {b};\\node[font=\\tiny] at (2,0) {c};"), { fontSizePt: 12 }).textPt).toBeCloseTo(12);
    expect(renderTikz(picture("\\draw (0,0)--(1,0);")).textPt).toBe(0);
  });
});

describe("what lies in front", () => {
  const marks = (...[before, after]: [string[], string[]]) => tikzChanges(picture(before.join("\n")), picture(after.join("\n")))?.match(/#0090ff|#e5484d/g)?.length ?? 0;
  const red = "\\fill[red] (0,0) rectangle (2,2);", blue = "\\fill[blue] (1,1) rectangle (3,3);", far = "\\fill[green] (5,5) rectangle (6,6);", dot = "\\fill[black] (0.5,0.5) circle (0.1);";

  it("is a change when it covers something else, and only that is marked", () => {
    expect(marks([red, blue], [blue, red])).toBe(1);
    expect(marks([red, blue, dot, far], [blue, red, dot, far])).toBe(1);
    // All inside of a filled shape, without their outlines meeting.
    expect(marks([red, dot], [dot, red])).toBe(1);
    expect(marks([red, "\\node at (1,1) {A};"], ["\\node at (1,1) {A};", red])).toBe(1);
    expect(marks(["\\draw[blue] (0,0)--(2,2);", "\\draw[red] (0,2)--(2,0);"], ["\\draw[red] (0,2)--(2,0);", "\\draw[blue] (0,0)--(2,2);"])).toBe(1);
  });

  it("is none when it looks the same", () => {
    expect(marks([red, far, dot], [far, red, dot])).toBe(0);
    expect(marks(["\\draw (0,0)--(2,2);", "\\draw (0,2)--(2,0);"], ["\\draw (0,2)--(2,0);", "\\draw (0,0)--(2,2);"])).toBe(0);
    // Around it, not over it; and beside it, though the boxes around both overlap.
    expect(marks(["\\draw[blue] (0.5,0.5) circle (1);", dot], [dot, "\\draw[blue] (0.5,0.5) circle (1);"])).toBe(0);
    expect(marks(["\\draw[blue] (0,0)--(3,3);", "\\draw[red] (1,0)--(3,2);"], ["\\draw[red] (1,0)--(3,2);", "\\draw[blue] (0,0)--(3,3);"])).toBe(0);
    expect(marks([red, red, blue], [red, red, blue])).toBe(0);
  });

  it("is told along with what else changed, and soon enough when much is in another order", () => {
    expect(marks([red, blue], [blue, red, far])).toBe(2);
    const many = Array.from({ length: 400 }, (_, i) => `\\fill[${i % 2 ? "red" : "blue"}] (${i % 20},${Math.floor(i / 20)}) circle (0.8);`), started = performance.now();
    expect(marks(many, [...many].reverse())).toBeGreaterThan(300);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe("parts that can be changed on their own", () => {
  const drawing = picture("% \\draw (9,9)--(8,8);\n\\coordinate (A) at (0,0);\n\\draw[thick] (A)--(4,0); % a line; here\n\\draw (0,1)--(4,1);\\node at (2,2) {$P$};\n\\node[draw] at (3,3) {框};");
  const part = (source: string, text: string) => tikzParts(source).find(({ from, to }) => source.slice(from, to).includes(text))!;

  it("are the statements that draw something on their own", () => {
    const parts = tikzParts(drawing);
    expect(parts.map(({ from, to }) => drawing.slice(from, to))).toEqual(["\\draw[thick] (A)--(4,0);", "\\draw (0,1)--(4,1);", "\\node at (2,2) {$P$};", "\\node[draw] at (3,3) {框};"]);
    expect(parts.map(({ words, dashed, movable }) => [words, dashed, movable])).toEqual([[null, false, false], [null, false, false], ["P", null, true], ["框", null, false]]);
    expect(parts[0].svg.match(/#[0-9a-f]{6}/g)).toEqual(["#0090ff"]);
    expect(/viewBox="[^"]*"/.exec(parts[0].svg)![0]).toBe(/viewBox="[^"]*"/.exec(renderTikz(drawing).svg)![0]);
  });

  it("leave out what changes the rest and what loops draw, and keep what the rest needs", () => {
    const used = picture("\\draw (0,0) node (N) {N} -- (1,0);\\draw (N)--(2,2);\\clip (-1,-1) rectangle (3,3);\\foreach \\x in {1,2} {\\draw (\\x,0)--(\\x,1);}\\foreach \\y in {1,2} \\draw (0,\\y)--(1,\\y);\n\\draw (1,1)--(2,1);");
    expect(tikzParts(used).map(({ from, to, words, removable }) => [used.slice(from, to), words, removable])).toEqual([
      ["\\draw (0,0) node (N) {N} -- (1,0);", null, true], ["\\draw (0,0) node (N) {N} -- (1,0);", "N", false], ["\\draw (N)--(2,2);", null, true], ["\\draw (1,1)--(2,1);", null, true]
    ]);
    // The line goes, and the label the other line starts at stays.
    const without = removeTikzPart(used, tikzParts(used)[0])!;
    expect(without).toContain("\\path (0,0) node (N) {N} -- (1,0);\\draw (N)--(2,2);");
    expect(removeTikzPart(used, tikzParts(used)[1])).toBeNull();
    const scoped = picture("\\begin{scope}[shift={(1,1)}]\\draw (0,0)--(1,0);\\end{scope}\\fill (0,0) circle (0.1);");
    expect(tikzParts(scoped)).toHaveLength(2);
    // Without the only one there would be no drawing.
    const only = picture("\\draw (0,0)--(1,0);"), [line] = tikzParts(only);
    expect([line.removable, removeTikzPart(only, line), dashTikzPart(only, line)!.source]).toEqual([false, null, only.replace("\\draw", "\\draw[dashed]")]);
  });

  it("are taken out, and nothing else", () => {
    const removed = removeTikzPart(drawing, part(drawing, "thick"))!;
    expect(removed).toBe(drawing.replace("\\draw[thick] (A)--(4,0);", ""));
    expect(tikzChanges(drawing, removed)!.match(/#[0-9a-f]{6}/g)).toEqual(["#e5484d"]);
    // A place that is not a statement's, such as one from an older source.
    expect(removeTikzPart(drawing, { ...part(drawing, "thick"), from: 30, to: 33 })).toBeNull();
  });

  it("switch between solid and dashed, and back to what they were", () => {
    for (const text of ["thick", "(0,1)"]) {
      const { source: dashed, key } = dashTikzPart(drawing, part(drawing, text))!, again = part(dashed, text);
      expect(again.key).toBe(key);
      expect([dashed.includes("dashed]"), again.dashed, renderTikz(dashed).svg.match(/stroke-dasharray/g)?.length]).toEqual([true, true, 1]);
      expect(renderTikz(dashTikzPart(dashed, again)!.source).svg).toBe(renderTikz(drawing).svg);
    }
    const arrow = picture("\\draw[dashed,->] (0,0)--(2,0);\\draw (0,1)--(2,1);"), solid = dashTikzPart(arrow, part(arrow, "->"))!.source;
    expect([solid, dashTikzPart(solid, part(solid, "->"))!.source]).toEqual([arrow.replace("->", "->,solid"), arrow]);
    expect(dashTikzPart(drawing, part(drawing, "$P$"))).toBeNull();
  });

  it("move only a label that stands alone, as far as asked and again from there", () => {
    const moved = moveTikzPart(drawing, part(drawing, "$P$"), 5, 3)!.source;
    expect(moved).toContain("\\node[xshift=5pt,yshift=-3pt] at (2,2) {$P$};");
    expect(moveTikzPart(moved, part(moved, "$P$"), -5, 1.04)!.source).toContain("\\node[xshift=0pt,yshift=-4pt] at (2,2) {$P$};");
    expect([moveTikzPart(drawing, part(drawing, "框"), 5, 3), moveTikzPart(drawing, part(drawing, "thick"), 5, 3), moveTikzPart(drawing, part(drawing, "$P$"), 0, 0)]).toEqual([null, null, null]);
    // Sideways text moves right and down on the page as well.
    const turned = picture("\\node[rotate=90] at (0,0) {能量};\\draw (1,1)--(2,2);"), once = moveTikzPart(turned, part(turned, "能量"), 5, 3)!.source;
    expect(once).toContain("\\node[xshift=5pt,yshift=-3pt,rotate=90]");
    expect(moveTikzPart(once, part(once, "能量"), 2, 1)!.source).toContain("\\node[xshift=7pt,yshift=-4pt,rotate=90]");
    const named = picture("\\node (N) at (0,0) {$N$};\\draw (1,1)--(2,2);\\draw (N)--(3,0);");
    expect(part(named, "$N$")).toMatchObject({ words: "N", movable: false, removable: false });
  });

  it("are found where they are drawn, the smallest of filled ones first", () => {
    const source = picture("\\fill[gray!30] (0,0) rectangle (4,4);\\fill[gray] (1,1) rectangle (2,2);\\draw (3,0)--(3,4);\\draw (6,0)--(6,4)--(8,4);"), parts = tikzParts(source);
    const { widthPt, heightPt } = renderTikz(source), cm = 72.27 / 2.54, at = (x: number, y: number) => {
      const found = tikzPartAt(parts, 1 + x * cm, heightPt - 1 - y * cm, 4);
      return found && parts.indexOf(found);
    };
    expect(widthPt).toBeGreaterThan(8 * cm);
    expect([at(0.5, 0.5), at(1.5, 1.5), at(3.05, 2), at(6, 2), at(5, 2), at(7, 2)]).toEqual([0, 1, 2, 3, null, null]);
  });
});

describe("changes by hand", () => {
  const triangle = picture("\\coordinate (A) at (0,0); \\coordinate (B) at (4,0); \\coordinate (C) at (1,3);\n\\draw[thick] (A)--(B)--(C)--cycle;\n\\node[below left] at (A) {$A$};\n\\node[below right] at (B) {$B$};");
  const side = (source: string, key: string) => tikzParts(source).find(part => part.key.endsWith(key))!;
  const cm = 72.27 / 2.54;
  /** What the source draws that the other does not, and the other way round. */
  const marks = (before: string, after: string) => tikzChanges(before, after)!.match(/#[0-9a-f]{6}/g);
  const add = (source: string, addition: TikzAddition, options?: TikzOptions) => {
    const edit = addToTikz(source, addition, options)!;
    expect(edit.source.slice(Number(edit.key))).toMatch(/^\\[a-z]/);
    expect(tikzPart(edit.source, edit.key, options)).toEqual(tikzParts(edit.source, options).find(({ key }) => key === edit.key));
    expect(tikzPart(edit.source, edit.key, options)).not.toBeNull();
    return edit.source.split("\n").at(-2)!;
  };
  const spot = (source: string, name: string) => tikzGuides(source).points.find(point => point.name === name)!;

  it("take a side out of a shape and leave the others where they are", () => {
    expect(tikzParts(triangle).map(({ words }) => words)).toEqual([null, null, null, "A", "B"]);
    expect([":0", ":1", ":2"].map(key => /\\draw.*/.exec(removeTikzPart(triangle, side(triangle, key))!)![0])).toEqual([
      "\\draw[thick] (B) -- (C) -- (A);", "\\draw[thick] (C) -- (A) -- (B);", "\\draw[thick] (A) -- (B) -- (C);"
    ]);
    // The last one left is a line like any other.
    const two = removeTikzPart(triangle, side(triangle, ":0"))!, one = removeTikzPart(two, side(two, ":0"))!;
    expect(one).toContain("\\draw[thick] (C) -- (A);");
    expect(tikzParts(one)[0].key).toMatch(/^\d+$/);
  });

  it("keep names on a shape, places in the middle of a line and places written from the one before", () => {
    const marked = picture("\\draw (0,0) node[left] {A} -- ++(3,0) coordinate (M) -- ++(0,3) node[above] {C} -- cycle;\\draw (M)--(5,0);"), without = removeTikzPart(marked, side(marked, ":1"))!;
    expect([...renderTikz(without).labels].sort()).toEqual(["A", "C"]);
    expect(marks(marked, without)).toHaveLength(2);
    const open = picture("\\draw (0,0)--(2,0)--(2,2)--(4,2);\\draw (0,3)--(4,3);");
    expect(removeTikzPart(open, side(open, ":1"))).toContain("\\draw (0,0) -- (2,0) (2,2) -- (4,2);");
  });

  it("dash one side or put an arrow head on it", () => {
    const dashed = dashTikzPart(triangle, side(triangle, ":1"))!;
    expect(dashed.source).toContain("\\draw[thick] (C) -- (A) -- (B);\n\\draw[thick,dashed] (B) -- (C);");
    expect(tikzParts(dashed.source).find(({ key }) => key === dashed.key)).toMatchObject({ dashed: true });
    const arrow = arrowTikzPart(triangle, side(triangle, ":0"), { start: false, end: true })!;
    expect(arrow.source).toContain("\\draw[thick,-Stealth] (A) -- (B);");
    expect(tikzParts(arrow.source).find(({ key }) => key === arrow.key)!.arrows).toEqual({ start: false, end: true });
  });

  it("do not take small signs or curves apart", () => {
    const sign = picture("\\draw (0,0)--(4,0);\\draw (0.2,0)--(0.2,0.2)--(0,0.2);\\draw (0,1) .. controls (1,2) .. (2,1) -- (4,1);\\filldraw[fill=gray] (0,3)--(2,3)--(2,4)--cycle;");
    expect(tikzParts(sign).map(({ key }) => key.includes(":"))).toEqual([false, false, false, false]);
  });

  it("turn an arrow round, take its head off and put it back like the others", () => {
    const force = picture("\\draw[->,>=stealth,thick] (0,0)--(3,0);\\draw[thick] (0,1)--(3,1);"), [arrow, line] = tikzParts(force);
    expect([arrow.arrows, line.arrows]).toEqual([{ start: false, end: true }, { start: false, end: false }]);
    const turned = arrowTikzPart(force, arrow, { start: true, end: false })!.source;
    expect(turned).toContain("\\draw[>=stealth,thick,<-] (0,0)--(3,0);");
    const bare = arrowTikzPart(force, arrow, { start: false, end: false })!.source;
    expect(tikzParts(bare)[0].arrows).toEqual({ start: false, end: false });
    expect(renderTikz(arrowTikzPart(bare, tikzParts(bare)[0], { start: false, end: true })!.source).svg).toBe(renderTikz(force).svg);
  });

  it("say something else in a label and keep how it looks", () => {
    const words = (body: string, text: string) => {
      const source = picture(`\\draw (0,0)--(5,0);${body}`), part = tikzParts(source).find(part => part.words !== null)!;
      return rewordTikzPart(source, part, text)?.source.slice(source.indexOf(body)).replace(/\n[\s\S]*$/, "");
    };
    expect(words("\\node at (1,1) {$A$};", "B1")).toBe("\\node at (1,1) {$B_{1}$};");
    expect(words("\\node at (1,1) {\\small 甲};", "乙")).toBe("\\node at (1,1) {\\small 乙};");
    expect(words("\\node at (1,1) {\\large\\textbf{\\textit{X}}_{\\textbf{1}}};", "K")).toBe("\\node at (1,1) {\\large K};");
    expect(words("\\node[draw] at (1,1) {光源};", "电源")).toBe("\\node[draw] at (1,1) {电源};");
    expect(words("\\node at (1,1) {$30^\\circ$};", "60°")).toBe("\\node at (1,1) {$60°$};");
    expect(words("\\draw (0,2)--(3,2) node[midway,above] {$x$};", "√3")).toBe("\\draw (0,2)--(3,2) node[midway,above] {$\\sqrt{3}$};");
    expect(words("\\node at (1,1) {A};", "50%")).toBe("\\node at (1,1) {50\\%};");
    expect(() => words("\\node at (1,1) {A};", "☃")).not.toThrow();
    expect(() => words("\\node at (1,1) {A};", "א")).toThrow("标注里的“א”还画不了。");
  });

  it("add lines that end at points by name and are as wide as the rest", () => {
    expect(add(triangle, { kind: "line", from: spot(triangle, "C"), to: { x: spot(triangle, "A").x + 2 * cm, y: spot(triangle, "A").y } })).toBe("\\draw[line width=0.8pt] (C) -- (2,0);");
    const thin = triangle.replace("[thick]", "");
    expect(add(thin, { kind: "line", from: spot(thin, "A"), to: spot(thin, "C") })).toBe("\\draw (A) -- (C);");
    // Widened lines are written as wide as they were before that.
    expect(add(triangle, { kind: "line", from: spot(triangle, "A"), to: spot(triangle, "C") }, { lineScale: 1.5 })).toBe("\\draw[line width=0.8pt] (A) -- (C);");
  });

  it("add circles, curves, dots and names that look like the rest", () => {
    const a = spot(triangle, "A"), near = (x: number, y: number) => ({ x: a.x + x * cm, y: a.y - y * cm });
    expect(add(triangle, { kind: "circle", center: near(2, 1), radius: 20 })).toBe("\\draw[line width=0.8pt] (2,1) circle (20pt);");
    expect(add(triangle, { kind: "curve", through: [near(0, 1), near(1, 2), near(3, 1)] })).toBe("\\draw[line width=0.8pt] plot[smooth] coordinates {(0,1) (1,2) (3,1)};");
    expect(add(triangle, { kind: "curve", through: [near(0, 1), near(1, 2), near(3, 1)], closed: true })).toContain("plot[smooth cycle]");
    expect(add(triangle, { kind: "dot", at: a })).toBe("\\fill (A) circle (1.2pt);");
    expect(add(triangle.replace("\\node[below left]", "\\fill (B) circle (0.05);\n\\node[below left]"), { kind: "dot", at: near(1, 1) })).toBe("\\fill (1,1) circle (0.05);");
    expect(add(triangle, { kind: "label", at: near(2, 1), words: "D1" })).toBe("\\node at (2,1) {$D_{1}$};");
    const small = triangle.replaceAll("{$", "{\\small $");
    const size = (source: string) => tikzParts(source).filter(({ words }) => words !== null).map(({ shapes }) => { const ys = shapes[0].points.map(([, y]) => y); return Math.max(...ys) - Math.min(...ys); });
    const sizes = size(addToTikz(small, { kind: "label", at: near(2, 1), words: "B" })!.source);
    expect(sizes[2]).toBeCloseTo(sizes[1], 1);
  });

  it("write added places in the units of the drawing and outside of what is cut off", () => {
    const scaled = picture("\\coordinate (O) at (0,0);\\draw (O)--(10,0);\\draw (O)--(0,8);", "[scale=0.5]"), o = spot(scaled, "O");
    expect(add(scaled, { kind: "line", from: { x: o.x + cm, y: o.y - cm }, to: { x: o.x + 2 * cm, y: o.y } })).toBe("\\draw (2,2) -- (4,0);");
    const clipped = picture("\\draw (0,0)--(4,0);\n\\clip (0,0) rectangle (2,2);\n\\draw (0,0)--(4,4);"), edit = addToTikz(clipped, { kind: "line", from: { x: 100, y: 20 }, to: { x: 110, y: 30 } })!;
    expect(marks(clipped, edit.source)).toHaveLength(1);
    expect(edit.source).toMatch(/\\end\{scope\}\n\\draw .*;\n\\end\{tikzpicture\}$/);
  });

  it("line up with points, crossings, middles, feet, lines and level", () => {
    const source = picture("\\coordinate (A) at (0,0);\\draw (A)--(4,0);\\draw (1,-1)--(1,3);\\draw (3,2) circle (0.5);"), guides = tikzGuides(source), a = spot(source, "A");
    const at = (x: number, y: number, from?: [number, number]) => {
      const place = ([px, py]: [number, number]) => ({ x: a.x + px * cm, y: a.y - py * cm }), found = snapTikz(guides, place([x, y]), 5, from && place(from));
      return found && [found.kind, Number(((found.x - a.x) / cm).toFixed(2)), Number(((a.y - found.y) / cm).toFixed(2)), found.name];
    };
    expect(at(0.1, 0.05)).toEqual(["point", 0, 0, "A"]);
    expect(at(1.08, 0.1)).toEqual(["crossing", 1, 0, undefined]);
    expect(at(2.06, 0.08)).toEqual(["middle", 2, 0, undefined]);
    expect(at(3.05, 1.95)).toEqual(["center", 3, 2, undefined]);
    expect(at(2.5, 0.1)).toEqual(["line", 2.5, 0, undefined]);
    expect(at(2.55, 0.1, [2.5, 2])).toEqual(["foot", 2.5, 0, undefined]);
    expect(at(2.5, 1.04, [1.6, 1])).toEqual(["level", 2.5, 1, undefined]);
    expect(at(2, 1)).toBeNull();
  });

  it("show a curve before it is there as it will be drawn", () => {
    const through = [{ x: 10, y: 10 }, { x: 30, y: 5 }, { x: 50, y: 20 }];
    expect(tikzCurve(through)).toMatch(/^M10 10C.*30 5C.*50 20$/);
    expect(tikzCurve(through, true)).toMatch(/10 10$/);
    expect([tikzCurve(through.slice(0, 2)), tikzCurve([])]).toEqual(["M10 10L30 5", ""]);
  });
});

describe("letters on lines", () => {
  const corner = "\\coordinate (A) at (0,0); \\draw (-2,0)--(2,0); \\draw (0,0)--(2,1.5);";
  const cleared = (body: string, options?: TikzOptions) => clearTikzLabels(picture(body), options);
  /** Left as it is, though it touches a line. */
  const stays = (body: string) => expect(cleared(body)).toBe(picture(body));

  it("moves a point's name to a free spot beside it and writes that down", () => {
    const body = `${corner}\n\\node[right] at (A) {$A$};`, after = cleared(body);
    expect(coveredTikzLabels(picture(body))).toEqual(["A"]);
    expect(after).toMatch(/\\node\[right,xshift=-?[\d.]+pt,yshift=-?[\d.]+pt\] at \(A\) \{\$A\$\};/);
    expect(coveredTikzLabels(after)).toEqual([]);
    // Only the letter is somewhere else: gone from one place and new in another.
    expect(tikzChanges(picture(body), after)!.match(/fill="#(?:e5484d|0090ff)"/g)).toEqual(['fill="#e5484d"', 'fill="#0090ff"']);
    expect(clearTikzLabels(after)).toBe(after);
  });

  it("adds to earlier moves, and keeps comments and other nodes as they are", () => {
    const comment = "% \\node at (A) {$A$};";
    expect(cleared(`${corner}\n${comment}\n\\node at (A) {$A$}; % here`)).toMatch(/% \\node at \(A\) \{\$A\$\};\n\\node\[xshift=-?[\d.]+pt,yshift=-?[\d.]+pt\] at \(A\) \{\$A\$\}; % here/);
    const moved = cleared(`${corner}\\node[right,xshift=1pt,yshift=0pt] at (A) {$A$};`);
    expect(moved.match(/xshift/g)).toHaveLength(1);
    expect(coveredTikzLabels(moved)).toEqual([]);
    const two = cleared(`${corner}\\draw (5,0)--(7,0);\\node[above] at (6,0) {$A$};\\node[right] at (A) {$A$};`);
    expect(two).toMatch(/\\node\[above\] at \(6,0\) \{\$A\$\};\\node\[right,xshift/);
  });

  it("leaves labels alone that mean something where they are", () => {
    for (const text of ["1", "$a$", "$\\alpha$", "$3$", "$AB$", "图1"]) stays(`${corner}\\node[right] at (A) {${text}};`);
    // Its white background covers the line on purpose, so there is nothing to report either.
    const covering = `${corner}\\node[right,fill=white] at (A) {$A$};`;
    stays(covering);
    expect(coveredTikzLabels(picture(covering))).toEqual([]);
    // Not beside anything drawn, so it is not clear what it has to stay beside.
    stays("\\draw (0,0)--(4,0);\\node at (2,0.15) {$S$};");
    // A free letter does not move either.
    stays(`${corner}\\node[below] at (A) {$A$};`);
  });

  it("does not move what else would change, or what it cannot find in the source", () => {
    stays(`${corner}\\node[right] (N) at (A) {$A$};\\draw (N)--(3,3);`);
    stays(`${corner}\\foreach \\p in {0.5,1} \\node[right] at (\\p,0) {$P$};`);
    stays(`\\clip (-1,-1) rectangle (1,1);${corner}\\node[right] at (A) {$A$};`);
  });

  it("reports letters that have no room near their point", () => {
    const grid = "\\draw[step=0.15] (-2,-2) grid (2,2);\\node at (0,0) {$B_1$};";
    stays(grid);
    expect(coveredTikzLabels(picture(grid))).toEqual(["B1"]);
    expect(coveredTikzLabels(picture("\\draw[step=0.15] (-2,-2) grid (2,2);\\node at (0,0) {$B\'$};"))).toEqual(["B′"]);
  });

  it("does not count a line that is hidden behind what a label is on", () => {
    const wire = "\\draw (0,0)--(4,0);", letter = "\\node at (2,0) {A};", touched = (body: string) => [coveredTikzLabels(picture(body)), crowdedTikzLabels(picture(body))];
    for (const fill of ["yellow!30", "white"]) {
      const meter = `${wire}\\filldraw[fill=${fill}] (2,0) circle (0.4);${letter}`;
      expect(touched(meter)).toEqual([[], []]);
      stays(meter);
    }
    // It shows where nothing hides it, what does is drawn before it or lets it through, or the letter is not all on it.
    for (const meter of [
      `${wire}\\draw (2,0) circle (0.4);${letter}`,
      `\\filldraw[fill=white] (2,0) circle (0.4);${wire}${letter}`,
      `${wire}\\filldraw[fill=white,fill opacity=0.5] (2,0) circle (0.4);${letter}`,
      `${wire}\\filldraw[fill=white] (2,0) circle (0.1);${letter}`
    ]) expect(touched(meter)).toEqual([["A"], ["A"]]);
    // A hollow point hides the lines under it, but its name is beside it.
    expect(coveredTikzLabels(picture(`${corner}\\filldraw[fill=white] (A) circle (1.5pt);\\node[right] at (A) {$A$};`))).toEqual(["A"]);
  });

  describe("when the nearest free spot would mislead", () => {
    /** How far up the letter ends up, in pt. */
    const height = (body: string) => Number(/yshift=(-?[\d.]+)pt/.exec(cleared(body))![1]);
    const axis = "\\draw (-2,0)--(2,0);";

    it("does not put another line between a letter and its point", () => {
      expect(height(`${axis}\\draw (-2,0.15)--(2,0.15);\\node[xshift=0pt,yshift=8pt] at (0,0) {$A$};`)).toBeLessThan(0);
    });

    it("does not bring it nearer to another point than to its own", () => {
      const left = Array.from({ length: 14 }, (_, i) => `\\draw (${-0.15 * i},-1)--(${-0.15 * i},1);`).join("");
      stays(`${axis}${left}\\node at (0,0) {$P$};\\node[above right=8mm] at (0.25,0) {$Q$};`);
      expect(cleared(`${axis}${left}\\node at (0,0) {$P$};`)).toContain("xshift");
    });

    it("does not take it far from its point", () => {
      const rays = (length: number) => Array.from({ length: 36 }, (_, i) => `\\draw (0,0)--(${i * 10}:${length});`).join("");
      stays(`${rays(0.38)}\\node at (0,0) {$A$};`);
      expect(cleared(`${rays(0.2)}\\node at (0,0) {$A$};`)).toContain("xshift");
    });

    it("does not move it into shading or out of it", () => {
      expect(height(`\\fill[gray!30] (-2,-0.1) rectangle (2,2);${axis}\\node[xshift=0pt,yshift=-2pt] at (0,0) {$A$};`)).toBeGreaterThan(0);
      expect(height(`\\fill[gray!30] (-2,0.1) rectangle (2,2);${axis}\\node[xshift=0pt,yshift=2pt] at (0,0) {$A$};`)).toBeLessThan(0);
    });

    it("does not put it on another label", () => {
      expect(height(`${axis}\\node[xshift=0pt,yshift=1pt] at (0,0) {$P$};`)).toBeGreaterThan(0);
      expect(height(`${axis}\\node[xshift=0pt,yshift=1pt] at (0,0) {$P$};\\node at (0,0.25) {1};`)).toBeLessThan(0);
    });
  });

  it("stops in time on a picture made to take long", () => {
    const names = Array.from({ length: 150 }, (_, i) => `\\node at (${(i * 37) % 20},${(i * 13) % 20}) {$${String.fromCharCode(65 + i % 26)}$};`).join("");
    const lines = Array.from({ length: 700 }, (_, i) => `\\draw (${(i * 37) % 20},${(i * 13) % 20}) -- (${(i * 17) % 20},${(i * 29) % 20});`).join("");
    const started = performance.now();
    cleared(lines + names);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
