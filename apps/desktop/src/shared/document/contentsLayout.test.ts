import { chalkLeeDocumentHeadings, chalkLeeTocEntries, type ChalkLeeInlineNode, type ChalkLeeTocPart } from "@chalklee/format";
import { describe, expect, it } from "vitest";
import { chalkLeeContentsPages } from "./contentsLayout";
import { createEmptyChalkLeeDocument } from "./newDocument";

const text = (words: string, mark?: "superscript" | "subscript"): ChalkLeeInlineNode => ({ type: "text", text: words, ...(mark ? { marks: [{ type: mark }] } : {}) });
const math = (latex: string): ChalkLeeInlineNode => ({ type: "mathInline", attrs: { latex } });
type Level = 1 | 2 | 3;
function contents(headings: Array<{ level: Level; content: ChalkLeeInlineNode[]; omit?: true }>, ending?: { id: string; title: string }, style?: object) {
  const document = createEmptyChalkLeeDocument("讲义");
  document.content.content = headings.map(({ level, content, omit }, index) => ({ type: "heading", attrs: { id: `h${index}`, level, ...(omit ? { omitFromContents: omit } : {}) }, content }));
  document.appearance.tableOfContents = { levels: 3, ...(style ? { style } : {}) };
  const entries = chalkLeeTocEntries(chalkLeeDocumentHeadings(document), document.appearance.tableOfContents, undefined, ending);
  return chalkLeeContentsPages(entries, document.appearance);
}
const words = (parts: ChalkLeeTocPart[]) => parts.map(part => "latex" in part ? `$${part.latex}$` : part.text).join("");

describe("the contents' entries", () => {
  it("keep the formulas, raised and lowered words of their headings on one line", () => {
    const [rows] = contents([
      { level: 2, content: [text("一、函数 "), math("y=ax^2+bx+c"), text(" 的图象")] },
      { level: 2, content: [math("\\frac{b}{2a}")] },
      { level: 2, content: [text("CO"), text("2", "subscript"), { type: "hardBreak" }, text(" 的制取 ")] }
    ]);
    expect(rows.map(row => words(row.lines[0].parts))).toEqual(["一、函数 $y=ax^2+bx+c$ 的图象", "$\\frac{b}{2a}$", "CO2 的制取"]);
    expect(rows[2].parts[1]).toEqual({ text: "2", script: "sub" });
    // A fraction needs a taller line than words do.
    expect(rows[0].heightPt).toBe(24);
    expect(rows[1].heightPt).toBeGreaterThan(24);
  });

  it("run on to further lines whole, breaking neither a formula nor a word, nor before a closing mark", () => {
    const title = "二、利用根与系数的关系结合完全平方公式求含参数一元二次方程中代数式的值与参数取值范围的综合问题，";
    const [rows] = contents([{ level: 2, content: [text(title.repeat(3)), math("x_1^2+x_2^2"), text(" discriminant")] }, { level: 2, content: [text("三、小结")] }]);
    const { lines } = rows[0];
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.map(line => words(line.parts)).join("").replaceAll(" ", "")).toBe(`${title.repeat(3)}$x_1^2+x_2^2$discriminant`);
    for (const line of lines) expect(words(line.parts)).not.toMatch(/^[，。、]/);
    expect(rows[0].heightPt).toBe(24 + 18 * (lines.length - 1));
    expect(rows[1].lines).toHaveLength(1);
  });

  it("take as many pages as their heights need", () => {
    const long = Array.from({ length: 20 }, () => ({ level: 2 as Level, content: [text("一元二次方程根的判别式与根与系数的关系的综合应用".repeat(4))] }));
    const short = long.map(() => ({ level: 2 as Level, content: [text("小结")] }));
    expect(contents(short)).toHaveLength(1);
    const pages = contents(long);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flat()).toHaveLength(20);
  });

  it("stand in groups on low rows, each page under the title where the look says so", () => {
    const headings = Array.from({ length: 24 }, (_, index) => [{ level: 1 as Level, content: [text(`专题${index + 1}`)] }, { level: 2 as Level, content: [text("根的判别式")] }, { level: 2 as Level, content: [text("韦达定理")] }]).flat();
    const style = { rowHeightPt: 16, groupSpacePt: 16, titleLook: "stack" };
    const pages = contents(headings, undefined, style), titled = contents(headings, undefined, { ...style, titleOnEveryPage: true });
    // The space is between groups: none under the title, nor at the top of a page.
    expect(pages[0].slice(0, 4).map(row => [row.heightPt, row.spaceBeforePt])).toEqual([[16, 0], [16, 0], [16, 0], [16, 16]]);
    for (const page of [...pages, ...titled]) expect(page[0].spaceBeforePt).toBe(0);
    const used = (page: typeof pages[number]) => page.reduce((sum, row) => sum + row.heightPt + row.spaceBeforePt, 0);
    expect(used(titled[1])).toBeLessThan(used(pages[1]));
    expect(pages.flat()).toHaveLength(72);
    expect(titled.flat()).toHaveLength(72);
  });

  it("leave out a heading taken off them with those under it, and end with the solutions collected after the body", () => {
    const heading = (level: Level, title: string, omit?: true) => ({ level, content: [text(title)], omit });
    const listed = [heading(2, "知识讲解"), heading(3, "定义域"), heading(2, "课后作业", true), heading(3, "基础巩固"), heading(2, "小结")];
    const pages = contents(listed, { id: "answers", title: "参考答案与解析" });
    expect(pages.flat().map(row => [row.text, row.depth])).toEqual([["知识讲解", 0], ["定义域", 1], ["小结", 0], ["参考答案与解析", 0]]);
  });
});
