import { convertLatexToMarkup } from "mathlive";
import { describe, expect, it } from "vitest";
import { chineseAsText, editableChemistryLatex, formulaPlainText, mathFieldSource, mathLiveLatex, shownMathLatex, standingFormulaAlign } from "./mathLatex";

const shown = (latex: string) => convertLatexToMarkup(mathLiveLatex(latex)).replace(/<[^>]+>/g, "");

describe("formulas on a line of their own", () => {
  it("starts the rows MathLive spreads over the line at the left, and centers any other unless it is set otherwise", () => {
    const rows = (name: string) => `\\begin{${name}}x+1&=2\\\\x&=1\\end{${name}}`;
    for (const name of ["align", "align*", "gather", "gather*", "eqnarray", "aligned", "gathered", "cases", "split"]) {
      const spread = /ML__(?:align|gather|eqnarray)_environment/.test(convertLatexToMarkup(shownMathLatex(rows(name))));
      expect(standingFormulaAlign({ latex: rows(name), textAlign: "center" }), name).toBe(spread ? "left" : "center");
      expect(standingFormulaAlign({ latex: rows(name), textAlign: "right" }), name).toBe("right");
    }
    expect(standingFormulaAlign({ latex: "x=1", textAlign: null })).toBe("center");
    expect(standingFormulaAlign({ latex: "x=1", textAlign: "left" })).toBe("left");
  });
});

describe("formulas handed to MathLive", () => {
  it("centers multi-row systems on the bracket and restores their columns after a visual edit", () => {
    for (const open of ["\\left\\{", "\\left[", "\\left\\lbrace "]) {
      const rows = "x&=1\\\\ 3y&=2";
      const system = open + "\\begin{array}{rl}" + rows + "\\end{array}\\right.";
      const visual = mathLiveLatex(system);
      const centered = convertLatexToMarkup(open + "\\begin{matrix*}[rl]" + rows + "\\end{matrix*}\\right.");
      const metrics = (markup: string) => markup.match(/height:[\d.]+em/g)?.slice(0, 2);
      expect(metrics(convertLatexToMarkup(visual))).toEqual(metrics(centered));
      expect(convertLatexToMarkup(visual)).not.toContain("ML__error");
      expect(mathFieldSource(visual)).toBe(system);
      // MathLive omits the optional matrix column specification when serializing changes.
      expect(mathFieldSource(visual.replace("[rl]", "").replace("3y", "4y"))).toBe(system.replace("3y", "4y"));
    }
    const plain = "\\begin{array}{l}x\\\\y\\end{array}";
    const single = "\\left\\{\\begin{array}{l}x\\end{array}\\right.";
    const cases = "\\begin{cases}x\\\\y\\end{cases}";
    for (const latex of [plain, single, cases]) expect(mathLiveLatex(latex)).toBe(latex);
  });

  it("keeps paired reaction directions distinct through visual edits and restores standard notation", () => {
    const pairs = ["rightleftarrows", "rightequilibrium", "leftequilibrium"];
    for (const name of pairs) {
      for (const args of ["{}", "[{冷}]{}", "{光}", "[{a[b]}]{\\frac{1}{2}}"]) {
        const formula = "\\x" + name + args;
        const shown = mathLiveLatex(formula);
        expect(convertLatexToMarkup(shownMathLatex(formula))).not.toContain("ML__error");
        expect(mathFieldSource(shown.replace("光", "热"))).toBe(formula.replace("光", "热"));
      }
    }
    const unequal = ["\\longrightarrow\\\\\\leftarrow", "\\rightarrow\\\\\\longleftarrow"].map(sign =>
      "\\underset{冷}{\\overset{热}{\\mathrel{\\substack{" + sign + "}}}}");
    expect(new Set([...pairs.map(name => "\\x" + name + "{}"), ...unequal].map(shownMathLatex)).size).toBe(5);
    for (const value of [...unequal, "\\sout{xy}", "\\begin{array}{l|r}a&b\\\\\\hdashline c&d\\end{array}"]) {
      expect(convertLatexToMarkup(shownMathLatex(value))).not.toContain("ML__error");
      expect(mathFieldSource(mathLiveLatex(value))).toBe(value);
    }
  });

  it("displays and reads back circled expressions and ruled calculations, including nested cells", () => {
    const circled = "\\textcircled{\\frac{1}{2}}";
    const array = "\\begin{array}{rcc}&1&2\\\\-&&3\\\\\\hline &\\boxed{4}&\\begin{matrix}5&6\\end{matrix}\\\\&7&8\\end{array}";
    for (const latex of [circled, "\\textcircled{文字}", array, "f^{\\dprime}"]) {
      expect(convertLatexToMarkup(shownMathLatex(latex))).not.toContain("ML__error");
    }
    expect(mathFieldSource(mathLiveLatex(circled))).toBe(circled);
    expect(mathFieldSource('\\enclose{circle}[shadow="none", solid currentColor]{100}')).toBe("\\textcircled{100}");
    expect(mathFieldSource('\\enclose{circle}[mathcolor="red"]{2}')).toBe('\\enclose{circle}[mathcolor="red"]{2}');
    expect(mathLiveLatex(array).match(/chalklee-array-rule/g)).toHaveLength(3);
    expect(mathFieldSource(mathLiveLatex(array).replace("boxed{4}", "boxed{9}"))).toBe(array.replace("boxed{4}", "boxed{9}"));
  });

  it("shows Chinese written in a formula as text, in the face of the words around it", () => {
    expect(chineseAsText("S_{阴影}")).toBe("S_{\\text{阴影}}");
    expect(chineseAsText("P(甲)+\\mathrm{乙}")).toBe("P(\\text{甲})+\\mathrm{\\text{乙}}");
    // One character after _ or ^ stays the only one raised; text and chemistry stay as written; bold stays bold.
    expect(chineseAsText("S_阴影")).toBe("S_\\text{阴}\\text{影}");
    expect(chineseAsText("\\text{当}x>0")).toBe("\\text{当}x>0");
    expect(chineseAsText("\\ce{CO2+石灰水}")).toBe("\\ce{CO2+石灰水}");
    expect(chineseAsText("\\mathbf{面积}")).toBe("\\mathbf{\\textbf{面积}}");
    // An argument without braces is the next character alone.
    expect(chineseAsText("\\text 甲+\\mathbf 乙")).toBe("\\text 甲+\\mathbf {\\textbf{乙}}");
    expect(convertLatexToMarkup(shownMathLatex("S_{阴影}"))).toContain("ML__text");
  });

  it("draws △ABC with the triangle right up to the letters, keeping the written formula for editing", () => {
    const markup = convertLatexToMarkup(shownMathLatex(String.raw`\triangle ABC\cong\triangle DEF`));
    expect(markup).not.toMatch(/△<\/span><span style="display:inline-block;width:0\.\d+em"><\/span><span class="ML__mathit">[AD]/);
    expect(markup.match(/△/g)).toHaveLength(2);
    expect(shownMathLatex(String.raw`\triangleq x`)).toBe(String.raw`\triangleq x`);
    expect(mathLiveLatex(String.raw`\triangle ABC`)).toBe(String.raw`\triangle ABC`);
  });

  it("draws an arc over letters however it is written as one arc over all of them, keeping the written formula", () => {
    for (const latex of [String.raw`\overset{\frown}{AB}`, String.raw`\overarc{AB}`, String.raw`\wideparen{AB}`, String.raw`\overparen{AB}`]) {
      const markup = convertLatexToMarkup(shownMathLatex(latex), { defaultMode: "inline-math" });
      expect(markup).toContain('class="chalklee-arc"');
      expect(markup).not.toContain("ML__stretchy");
    }
    // The editor reads the other ways of writing it as the one it draws; a ⌢ between two letters is left alone.
    expect(mathLiveLatex(String.raw`\wideparen{AB}=\overarc{CD}`)).toBe(String.raw`\overset{\frown}{AB}=\overset{\frown}{CD}`);
    expect(mathLiveLatex(String.raw`a\frown b`)).toBe(String.raw`a\frown b`);
  });

  it("keeps a thin space between upright math functions and braced arguments, while keeping parenthesised ones tight", () => {
    for (const latex of [String.raw`\sin{x}`, String.raw`\operatorname{sin}{x}`, String.raw`\sin^2{x}`, String.raw`\log_2{x}`, String.raw`\sin{\frac{x}{2}}`]) {
      const markup = convertLatexToMarkup(shownMathLatex(latex), { defaultMode: "inline-math" });
      expect(markup).toMatch(/width:0\.17em|ML__thinspace/);
    }
    const power = convertLatexToMarkup(shownMathLatex(String.raw`\sin{x}^2`), { defaultMode: "inline-math" });
    expect(power).toContain("ML__thinspace");
    // Unwrapping braced sums must not double-space.
    const sum = convertLatexToMarkup(shownMathLatex(String.raw`\sin{x+1}`), { defaultMode: "inline-math" });
    expect(sum).not.toContain("ML__thinspace");
    expect(sum).toContain("width:0.17em");
    // Parenthesised arguments stay flush against the function name.
    for (const latex of [String.raw`\sin{(x)}`, String.raw`\operatorname{sin}{(x)}`, String.raw`\sin{\left(x\right)}`]) {
      const markup = convertLatexToMarkup(shownMathLatex(latex), { defaultMode: "inline-math" });
      expect(markup).not.toMatch(/width:0\.17em|ML__thinspace/);
    }
  });

  it("draws a command followed by a space inside chemistry, such as NH3·H2O", () => {
    for (const latex of [
      String.raw`\ce{CuSO_{4} + 4NH_{3}\cdot H_{2}O = [Cu(NH_{3})_{4}]SO_{4} + 4H_{2}O}`,
      String.raw`\pu{1 mol \cdot L-1}`,
      String.raw`\ce{\Delta H}`
    ]) expect(shown(latex)).not.toMatch(/\\[A-Za-z]/);
    expect(shown(String.raw`\ce{NH3\cdot H2O}`)).toBe(shown(String.raw`\ce{NH3.H2O}`));
  });

  it("opens a chemistry formula for editing in the plain form whose symbols the caret can reach", () => {
    const equation = String.raw`\ce{CuSO_{4} + 4NH_{3}\cdot H_{2}O = [Cu(NH_{3})_{4}]SO_{4} + 4H_{2}O}`;
    expect(editableChemistryLatex(equation)).toBe(String.raw`\mathrm{CuSO_{4}} + 4\mathrm{NH_{3}\cdot H_{2}O} = \mathrm{[Cu(NH_{3})_{4}]SO_{4}} + 4\mathrm{H_{2}O}`);
    expect(editableChemistryLatex(String.raw`\ce{CH3COOH + C2H5OH <=>[浓硫酸][\Delta] CH3COOC2H5 + H2O}`))
      .toBe(String.raw`\mathrm{CH_{3}COOH} + \mathrm{C_{2}H_{5}OH} \xrightleftharpoons[\Delta]{\text{浓硫酸}} \mathrm{CH_{3}COOC_{2}H_{5}} + \mathrm{H_{2}O}`);
    expect(editableChemistryLatex(String.raw`\ce{NH4+} + \ce{SO4^2-}`)).toBe(String.raw`\mathrm{NH_{4}^{+}} + \mathrm{SO_{4}^{2-}}`);
    for (const latex of [equation, String.raw`\ce{X(g) <=> Y(g)}(\Delta H_{1}<0)`, String.raw`\xrightarrow[\ce{170℃}]{\text{浓硫酸}}`, String.raw`\ce{H3C-C(=O)-CH3}`]) {
      expect(editableChemistryLatex(latex)).not.toContain("\\ce");
      expect(shown(editableChemistryLatex(latex))).not.toMatch(/\\[A-Za-z]/);
    }
    // Syntax it does not know stays as written, still editable as LaTeX source.
    expect(editableChemistryLatex(String.raw`\ce{A $x$ B}`)).toBe(String.raw`\ce{A $x$ B}`);
  });

  it("changes nothing outside chemistry", () => {
    expect(editableChemistryLatex(String.raw`\frac{a}{b}`)).toBe(String.raw`\frac{a}{b}`);
    expect(mathLiveLatex(String.raw`a \cdot b`)).toBe(String.raw`a \cdot b`);
    expect(mathLiveLatex(String.raw`\ce{A \cdot B} \cdot c + \ce{\{x\} \cdot y}`)).toBe(String.raw`\ce{A \cdot{}B} \cdot c + \ce{\{x\} \cdot{}y}`);
  });
});

describe("vectors", () => {
  const words = (markup: string) => markup.replace(/<[^>]+>|\u200b/g, "");
  const height = (latex: string) => Number(/height:([\d.]+)em/.exec(convertLatexToMarkup(latex))?.[1]);
  it("have their arrow close over the letters, which stay as written", () => {
    for (const latex of [String.raw`\overrightarrow{AB}`, String.raw`\overrightarrow{a}`, String.raw`\overrightarrow{e_1}`]) {
      const markup = convertLatexToMarkup(shownMathLatex(latex));
      expect(markup).not.toContain("ML__error");
      expect(words(markup)).toBe(words(convertLatexToMarkup(latex)));
      expect(height(shownMathLatex(latex))).toBeLessThan(height(latex));
    }
    // Anything but letters under the arrow is drawn as it was.
    expect(shownMathLatex(String.raw`\overrightarrow{\frac{a}{b}}`)).toBe(String.raw`\overrightarrow{\frac{a}{b}}`);
  });
});

describe("formulas in plain text", () => {
  it("writes a plain one as it reads and any other between dollar signs", () => {
    expect(["AB", "x+1=2", "90"].map(formulaPlainText)).toEqual(["AB", "x+1=2", "90"]);
    expect(formulaPlainText(String.raw`\frac{1}{2}`)).toBe(String.raw`$\frac{1}{2}$`);
    expect(formulaPlainText("x^2")).toBe("$x^2$");
  });
});
