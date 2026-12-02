import { renderToString } from "katex";
import { convertLatexToMarkup } from "mathlive/ssr";
import { describe, expect, it } from "vitest";
import { editorLatex } from "./editorLatex";

const shown = (latex: string) => {
  expect(convertLatexToMarkup(latex)).not.toContain("ML__error");
  expect(() => renderToString(latex, { throwOnError: true, strict: "ignore", displayMode: true })).not.toThrow();
  return latex;
};

describe("a formula as the editor can show it", () => {
  it("has its ellipsis at the height of the signs around it, or on the line", () => {
    expect(shown(editorLatex("1+2+\\dots+99"))).toBe("1+2+\\cdots+99");
    expect(shown(editorLatex("2 \\times 3 \\times \\dots"))).toBe("2 \\times 3 \\times \\cdots");
    expect(shown(editorLatex("1, 2, 3, \\dots, 9"))).toBe("1, 2, 3, \\ldots, 9");
    expect(shown(editorLatex("a_1 \\dotsb a_n, \\dotsc, \\dots"))).toBe("a_1 \\cdots a_n, \\ldots, \\ldots");
    expect(editorLatex("\\ldots \\cdots \\vdots \\ddots")).toBe("\\ldots \\cdots \\vdots \\ddots");
  });

  it("has circled numbers as they are printed, and the marks beside an equation after it", () => {
    expect(shown(editorLatex("a \\xrightarrow{+3} \\textcircled{1} \\to \\textcircled{\\small 20}"))).toBe("a \\xrightarrow{+3} ① \\to ⑳");
    expect(editorLatex("\\textcircled{21}\\textcircled{a}")).toBe("\\textcircled{21}\\textcircled{a}");
    expect(shown(editorLatex("x = 2 \\tag{6分}"))).toBe("x = 2\\quad\\text{(6分)}");
    expect(shown(editorLatex("x = 2 \\tag*{得证}"))).toBe("x = 2\\quad\\text{得证}");
  });

  it("has its lines in an environment, where they are in none", () => {
    expect(shown(editorLatex("= 126 \\times 72 \\\\ = 9072"))).toBe("\\begin{array}{l}= 126 \\times 72 \\\\ = 9072\\end{array}");
    expect(shown(editorLatex("x &= 1 \\\\ y &= 2"))).toBe("\\begin{aligned}x &= 1 \\\\ y &= 2\\end{aligned}");
    for (const latex of ["\\begin{cases}x = 1 \\\\ y = 2\\end{cases}", "f = \\left\\{\\begin{array}{l}x \\\\ y\\end{array}\\right.", "\\frac{1}{2}", "\\{1, 2\\}", "\\substack{a \\\\ b}"])
      expect(editorLatex(latex)).toBe(latex);
    expect(shown(editorLatex("\\begin{cases}x \\\\ y\\end{cases} \\\\ z"))).toBe("\\begin{array}{l}\\begin{cases}x \\\\ y\\end{cases} \\\\ z\\end{array}");
  });

  it("has no dollar signs around its lines, but for those of formulas in its words", () => {
    expect(shown(editorLatex("$\\begin{cases}$\n$a = 96$ \\\\\n$q = \\frac{1}{2}$\n$\\end{cases}$"))).toBe("\\begin{cases}\na = 96 \\\\\nq = \\frac{1}{2}\n\\end{cases}");
    expect(editorLatex("\\text{当 $x=1$ 时}")).toBe("\\text{当 $x=1$ 时}");
    expect(editorLatex("$\\text{当 $x_{1}$ 时}$ + \\$5")).toBe("\\text{当 $x_{1}$ 时} + \\$5");
  });

  it("has the content of a cell over several columns", () => {
    expect(shown(editorLatex("\\begin{align*} 1 &= 1, \\\\ \\multicolumn{}{\\text{……}} \\end{align*}"))).toBe("\\begin{align*} 1 &= 1, \\\\ {\\text{……}} \\end{align*}");
    expect(shown(editorLatex("\\begin{array}{cc} a & b \\\\ \\multicolumn{2}{c}{x} \\end{array}"))).toBe("\\begin{array}{cc} a & b \\\\ {x} \\end{array}");
  });

  it("is not in brackets of its own, and is otherwise as it was", () => {
    expect(shown(editorLatex("\\(186\\text{m}^2\\)"))).toBe("186\\text{m}^2");
    expect(editorLatex("\\(a\\) + \\(b\\)")).toBe("\\(a\\) + \\(b\\)");
    for (const latex of ["\\ce{2H2 + O2 ->[点燃] 2H2O}", "\\chemfig{*6(---)}", "\\parallelogram ABCD", "x^{2}", ""]) expect(editorLatex(latex)).toBe(latex);
  });
});
