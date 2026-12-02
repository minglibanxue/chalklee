import { expect, it } from "vitest";
import { holdsWords } from "./unshownFormulas";

it("finds formulas that have taken in words: a gap between paragraphs, a printed blank or the end of a sentence", () => {
  for (const latex of ["a < 0\n\n后文", "a = ______", "\\Delta H < 0。催化作用受温度影响", "x > 1；当 x = 2 时"]) expect(holdsWords(latex)).toBe(true);
});

it("leaves the words and breaks that formulas are printed with", () => {
  for (const latex of ["\\text{约}230^\\circ\\text{C}", "面积 A \\times 面积 C = 面积 B \\times 面积 D.", "当且仅当 r^2 = 2h^2 即 h = \\frac{\\sqrt{3}}{3} 时等号成立,",
    "\\text{解得 x=1。所以 y=2}", "\\xrightarrow[\\text{加热}]{催化剂；加压}", "\\begin{cases}a\\\\\nb\\end{cases}", "a_{1}, \\_\\_"]) expect(holdsWords(latex)).toBe(false);
});
