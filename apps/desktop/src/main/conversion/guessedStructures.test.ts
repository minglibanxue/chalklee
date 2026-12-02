import { expect, it } from "vitest";
import { guessedStructures } from "./unshownFormulas";

it("finds structures written as a line of letters by their carbonyls, which are drawn and never printed so", () => {
  const polymer = "\\ce{H-[O-CH2-CH(O-)-CH2-O-C(=O)-CH2-C(=O)-]_n-OH}", plain = "\\mathrm{CH_3C(=O)CH_3}", braced = "\\mathrm{CH_3-C{(=O)}-H}";
  expect(guessedStructures(`写出以 $\\ce{COOCH3}$ 为原料制备 $${polymer}$ 的路线；$$${plain}$$ 和 $${braced}$`)).toEqual([polymer, plain, braced]);
});

it("leaves formulas as they are printed, and words outside a formula", () => {
  for (const text of ["$\\mathrm{nCH_2=CH-CH_3 \\xrightarrow{催化剂} [CH_2-CH(CH_3)]_n}$", "$\\mathrm{CH_3COOH}$、$\\mathrm{C=O}$ 双键", "$f(x)=0$，$P(X=0)=\\frac{1}{2}$", "文字里写的 C(=O) 不是公式"])
    expect(guessedStructures(text)).toEqual([]);
});
