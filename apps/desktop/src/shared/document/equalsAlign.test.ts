import { describe, expect, it } from "vitest";
import { chalkLeeEqualsAligned, chalkLeeEqualsGroups, chalkLeeEqualsPlace, chalkLeeEqualsSplit, chalkLeeOpensWithEquals, chalkLeeUnalignedEquals, type EqualsNode } from "./equalsAlign";

/** A line as typed, its formulas between dollars; `▣` makes it a formula on a line of its own. */
const line = (words: string, alignEquals?: "start" | "with", attrs: Record<string, unknown> = {}): EqualsNode => words.startsWith("▣")
  ? { type: "blockMath", attrs: { latex: words.slice(1), textAlign: "center", ...alignEquals ? { alignEquals } : {} } }
  : { type: "paragraph", attrs: { ...attrs, ...alignEquals ? { alignEquals } : {} }, content: words.split(/(\$[^$]*\$)/).filter(Boolean).map(part => part.startsWith("$") ? { type: "mathInline", attrs: { latex: part.slice(1, -1) } } : { type: "text", text: part }) };
/** What stands before the sign a line is lined up by. */
const before = (words: string) => {
  const node = line(words), place = chalkLeeEqualsPlace(node);
  if (!place) return null;
  const parts = node.type === "blockMath" ? [node] : node.content!;
  return chalkLeeEqualsSplit(parts, place)[0].map(part => part.text ?? `$${part.attrs!.latex}$`).join("");
};
const lined = (...lines: EqualsNode[]) => chalkLeeEqualsGroups(lines).map(group => group.map(({ index, role }) => `${index} ${role}`));

describe("the sign a line is lined up by", () => {
  it("is the first after 原式", () => {
    expect(before("解：（1）原式 = 321 + 4 = 325")).toBe("解：（1）原式 ");
    expect(before("当$x=2$时，原式$=\\frac{a=1}{2}+1=3$")).toBe("当$x=2$时，原式");
    expect(before("▣\\text{(1)}原式=2^{3}=8")).toBe("$\\text{(1)}原式$");
  });

  it("is that of the last part between commas, not one in a bracket, a script or a sum", () => {
    expect(before("当$x=2$时，$y=x+1=3$")).toBe("当$x=2$时，$y$");
    expect(before("去分母，得 3x=2")).toBe("去分母，得 3x");
    expect(before("所以$\\sum_{k=1}^{n}{S}_{k}=\\frac{1}{2}$")).toBe("所以$\\sum_{k=1}^{n}{S}_{k}$");
    expect(before("$f(x,y=1)=2$")).toBe("$f(x,y=1)$");
    expect(before("$x\\in[0,1)$，$y=2$")).toBe("$x\\in[0,1)$，$y$");
    expect(before("共 1,000 元 = 10 张")).toBe("共 1,000 元 ");
    expect(before("因为$x>0$，所以 x=2")).toBe("因为$x>0$，所以 x");
    expect(before("移项，得$2x\\leqslant 4$")).toBe("移项，得$2x$");
    expect(before("没有等号的一行")).toBeNull();
  });

  it("opens a step", () => {
    for (const words of ["= 2", "　　＝2", "$=\\sqrt{2}$", "$\\,\\approx 3.14$", "▣\\begin{array}{l} = 1 \\\\ =2 \\end{array}", "$\\displaystyle =1$", "≤3"]) expect(chalkLeeOpensWithEquals(line(words)), words).toBe(true);
    for (const words of ["x=2", "$x=2$", "所以=2", "", "$\\left(x=1\\right)$"]) expect(chalkLeeOpensWithEquals(line(words)), words).toBe(false);
  });
});

describe("lines lined up", () => {
  it("go along with the first by opening with a sign, however they are written", () => {
    expect(lined(line("原式 = 1+2+3", "start"), line("= 3+3"), line("▣= 6"), line("$=6$，"), line("故选 B"), line("= 7"))).toEqual([["0 head", "1 step", "2 step", "3 step"]]);
    // Nothing is lined up until a line says so.
    expect(lined(line("原式 = 1+2"), line("= 3"))).toEqual([]);
  });

  it("are led by the next line once 解： is put on a line of its own", () => {
    expect(lined(line("解：", "start"), line("原式 = 1+2"), line("= 3"))).toEqual([["1 head", "2 step"]]);
  });

  it("with a left side of their own each say so, past a line in words", () => {
    expect(lined(line("2x+3=7", "start"), line("移项，"), line("2x=4", "with"), line("x=2", "with"), line("所以 x=2"))).toEqual([["0 head", "2 with", "3 with"]]);
    // The first taken away, the next leads.
    expect(lined(line("2x=4", "with"), line("x=2", "with"))).toEqual([["0 head", "1 with"]]);
  });

  it("end at a picture or a line set to the middle", () => {
    expect(lined(line("原式 = 1+2", "start"), { type: "image" }, line("= 3"))).toEqual([]);
    expect(lined(line("原式 = 1+2", "start"), line("= 3", undefined, { textAlign: "center" }))).toEqual([]);
  });

  it("separates numbered parts even when saved as one group", () => {
    expect(lined(line("（1）2x+3=7", "start"), line("x=2", "with"), line("（2）3y=9", "with"), line("y=3", "with")))
      .toEqual([["0 head", "1 with"], ["2 head", "3 with"]]);
  });
});

describe("what 整理 offers", () => {
  it("is 原式＝… with steps under it that are not lined up yet", () => {
    const lines = [line("(1) 原式 = 1+2"), line("= 3"), line("(2) 原式$=4+5$"), line(""), line("$=9$"), line("S=ab"), line("=6"), line("原式=2")];
    expect(chalkLeeUnalignedEquals([line("$\\text{原式}=1+2$"), line("=3")])).toEqual([{ head: 0, last: 1 }]);
    expect(chalkLeeUnalignedEquals([line("原式>2"), line("=3")])).toEqual([]);
    expect(chalkLeeUnalignedEquals(lines)).toEqual([{ head: 0, last: 1 }, { head: 2, last: 4 }]);
    expect(chalkLeeUnalignedEquals([line("(1) 原式 = 1+2", "start"), ...lines.slice(1)])).toEqual([{ head: 2, last: 4 }]);
  });
});

describe("lining up the lines picked", () => {
  const says = (lines: EqualsNode[], from = 0, to = lines.length - 1) => { const said = chalkLeeEqualsAligned(lines, from, to); return said && [...said].map(([index, value]) => `${index} ${value}`); };
  it("starts anew after the steps of one calculation", () => {
    expect(says([line("(1) 原式=1+2"), line("=3"), line("(2) 原式=4+5"), line("=9")])).toEqual(["0 start", "1 null", "2 start", "3 null"]);
  });
  it("takes an equation's lines together", () => {
    expect(says([line("2x+3=7"), line("移项"), line("2x=4"), line("x=2")])).toEqual(["0 start", "1 null", "2 with", "3 with"]);
  });
  it("starts a separate group at each numbered equation, even with the label on its own line", () => {
    for (const next of ["（2）3y=9", "解：(2) $3y=9$", "②3y=9", "2. 3y=9", "▣\\text{(2)}3y=9"]) {
      expect(says([line("(1) 2x=4"), line("x=2"), line(next), line("y=3")]), next)
        .toEqual(["0 start", "1 with", "2 start", "3 with"]);
    }
    expect(says([line("(1) 2x=4"), line("x=2"), line("(2)"), line("3y=9"), line("y=3")]))
      .toEqual(["0 start", "1 with", "2 null", "3 start", "4 with"]);
    expect(says([line("(1) x=2"), line("(2) y=3")])).toBeNull();
  });
  it("keeps decimals, powers and references in the same calculation", () => {
    expect(says([line("（1）5x=10"), line(""), line("2.5x=5"), line("由（1）得"), line("x=2")]))
      .toEqual(["0 start", "2 with", "3 null", "4 with"]);
    expect(says([line("x²=4"), line("$(2)^2=4$")])).toEqual(["0 start", "1 with"]);
  });
  it("takes in the line above when only steps are picked", () => {
    expect(says([line("S=ab"), line("=2×3"), line("=6")], 2)).toEqual(["0 start", "1 null", "2 null"]);
  });
  it("is nothing for one line or none with a sign", () => {
    expect(says([line("x=2")])).toBeNull();
    expect(says([line("第一行"), line("第二行")])).toBeNull();
  });
});
