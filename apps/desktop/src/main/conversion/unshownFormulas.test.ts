import { describe, expect, it } from "vitest";
import { unshownCommands, unshownFormulas } from "./unshownFormulas";

describe("formulas the editor cannot show", () => {
  it("are those with commands it does not know, once written as it can show them", () => {
    expect(unshownCommands("\\chemfig{*6(---(-Cl)-)} \\quad (5)")).toEqual(["\\chemfig"]);
    for (const latex of ["1 + \\dots + 9", "\\textcircled{1}", "x = 1 \\\\ y = 2", "x \\tag{6分}", "\\ce{NH3\\cdot H2O}", "\\xlongequal[催化剂]{通电}", "\\parallelogram ABCD", "\\frac{1}{2}"]) expect(unshownCommands(latex)).toEqual([]);
  });

  it("are found in a page's text, and prices are none", () => {
    expect(unshownFormulas("或 $\\chemfig{*6(---)}$，$x^2$\n\n$$\\foo{1}$$\n\n$\\chemfig{*6(---)}$ costs \\$5")).toEqual(["\\chemfig{*6(---)}", "\\foo{1}"]);
  });
});
