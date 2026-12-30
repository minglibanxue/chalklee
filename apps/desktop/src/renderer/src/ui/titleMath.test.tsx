import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { titleWithMath } from "./titleMath";

it.each<[string, string, string[]]>([
  ["成本 $5 和 $10，<b>比较</b> $x^2$ 与 \\(\\frac{1}{2}\\)，$x^$，未完 $y",
    "成本 $5 和 $10，<b>比较</b> □ 与 □，$x^$，未完 $y", ["x^2", "\\frac{1}{2}"]],
  ["用$5买$x$支笔", "用$5买□支笔", ["x"]],
  ["$2.50和$4，求$2x$的值", "$2.50和$4，求□的值", ["2x"]],
  ["用$5买$$x+1$$支笔", "用$5买□支笔", ["x+1"]],
  ["未完 $x^2$$，再算$y^2$", "未完 $x^2$$，再算□", ["y^2"]],
  ["$x^2$$与$\\frac{1}{2}$", "$x^2$$与□", ["\\frac{1}{2}"]],
  ["分式 $\\frac{1}$ 与 $\\frac{1}{2}$", "分式 $\\frac{1}$ 与 □", ["\\frac{1}{2}"]],
  ["根式 $\\sqrt$ 与 $\\sqrt{2}$", "根式 $\\sqrt$ 与 □", ["\\sqrt{2}"]],
  ["\\(\\sqrt[3]\\) 与 \\[\\sqrt[3]{\\frac12}\\]", "\\(\\sqrt[3]\\) 与 □", ["\\sqrt[3]{\\frac12}"]],
  ["$$\\dfrac{}{2}$$、$\\frac{1}{\\sqrt{ }}$ 和 $\\frac\\pi2+\\sqrt2$", "$$\\dfrac{}{2}$$、$\\frac{1}{\\sqrt{ }}$ 和 □", ["\\frac\\pi2+\\sqrt2"]],
  ["$5$与$a$$b$，再算$y^2$", "□与□□，再算□", ["5", "a", "b", "y^2"]]
])("preserves the words and formula boundaries in %s", (text, expected, latex) => {
  const { document } = parseHTML(renderToStaticMarkup(<p>{titleWithMath(text)}</p>));
  const words = document.querySelector("p")!;
  const formulas = [...words.querySelectorAll('[role="math"]')];
  expect(formulas.map(node => node.getAttribute("aria-label"))).toEqual(latex);
  for (const formula of formulas) formula.replaceWith("□");
  expect(words.textContent).toBe(expected);
});

it("keeps prices and unmatched dollar signs literal alongside complete equations", () => {
  for (const text of ["金额 $5和$10，未写完 $$x^2$", "$5和$10，未写完$$x^2$", "$2.50–$4", "$x^2$$", "$$x^2$"]) {
    expect(titleWithMath(text)).toBe(text);
  }
  const text = "金额 $5和$10，比较 $5$，未完 $$n$，再算 $$x^2$$，$a$$b$";
  const { document } = parseHTML(renderToStaticMarkup(<p>{titleWithMath(text)}</p>));
  expect([...document.querySelectorAll('[role="math"]')].map(el => el.getAttribute("aria-label"))).toEqual(["5", "x^2", "a", "b"]);
});
