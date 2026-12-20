import { validateLatex } from "mathlive/ssr";
import { isPlausibleImportFormula } from "../../shared/conversion/importDocument";

/** Whether a formula can be written into a paper: whole, shown by the editor, and nothing in it that reaches outside. */
export function usableFormulaLatex(latex: unknown): latex is string {
  return typeof latex === "string" && latex.length <= 12000 && isPlausibleImportFormula(latex)
    && !/\$|\uFFFD|待核对|\\(?:placeholder|error|html|href|url|includegraphics)\b/i.test(latex)
    && validateLatex(latex).length === 0;
}
