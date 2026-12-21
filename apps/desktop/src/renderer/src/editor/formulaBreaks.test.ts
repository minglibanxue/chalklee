import { describe, expect, it } from "vitest";
import { chalkLeeFormulaBreaks } from "./formulaBreaks";

describe("where a formula in a line may break", () => {
  it("breaks after each equals, approximately-equals and inequality sign at its outer level", () => {
    expect(chalkLeeFormulaBreaks("t=\\frac{T\\cdot\\ln\\frac{N_0}{N}}{\\ln 2}=5730\\log_2 3\\approx 9082.05\\approx 9082"))
      .toEqual(["t=", "\\frac{T\\cdot\\ln\\frac{N_0}{N}}{\\ln 2}=", "5730\\log_2 3\\approx", "9082.05\\approx", "9082"]);
    expect(chalkLeeFormulaBreaks("a\\le b<c\\Rightarrow a<c")).toEqual(["a\\le", "b<", "c\\Rightarrow", "a<", "c"]);
  });

  it("keeps signs inside braces, delimiters and environments", () => {
    expect(chalkLeeFormulaBreaks("f\\left(x=1\\right)+\\frac{a=b}{2}")).toEqual(["f\\left(x=1\\right)+\\frac{a=b}{2}"]);
    expect(chalkLeeFormulaBreaks("\\begin{cases}x=1\\\\y=2\\end{cases}")).toEqual(["\\begin{cases}x=1\\\\y=2\\end{cases}"]);
    expect(chalkLeeFormulaBreaks("\\sum_{i=1}^{n} i=\\frac{n(n+1)}{2}")).toEqual(["\\sum_{i=1}^{n} i=", "\\frac{n(n+1)}{2}"]);
  });

  it("leaves whole a formula with nothing to break at, a sign at its end and one a switch or fraction spans", () => {
    expect(chalkLeeFormulaBreaks("x^2+2x+1")).toEqual(["x^2+2x+1"]);
    expect(chalkLeeFormulaBreaks("x=")).toEqual(["x="]);
    expect(chalkLeeFormulaBreaks("a=b\\over 2")).toEqual(["a=b\\over 2"]);
    expect(chalkLeeFormulaBreaks("\\color{red}a=b")).toEqual(["\\color{red}a=b"]);
    // A sign with a limit or note set over it stays with it.
    expect(chalkLeeFormulaBreaks("a=^{\\text{def}}b")).toEqual(["a=^{\\text{def}}b"]);
  });
});
