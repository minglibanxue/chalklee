import type { ReactNode } from "react";
import { sourceMath } from "../../../shared/markdown/math";
import { readableFormula } from "../editor/formulaSource";
import { renderChalkLeeMathMarkup } from "../editor/mathMarkup";

/** The editable value stays plain text, including the delimiters of unfinished formulas. */
export function titleWithMath(text: string): ReactNode[] | string {
  if (!/[$\\]/.test(text)) return text;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const { from, to, latex } of sourceMath(text)) {
    if (!readableFormula(latex)) continue;
    let markup: string;
    try { markup = renderChalkLeeMathMarkup(latex, "inline-math"); }
    catch { continue; }
    if (!markup || markup.includes("ML__error")) continue;
    if (at < from) parts.push(text.slice(at, from));
    parts.push(<span key={from} className="chalklee-title-math" role="math" aria-label={latex}
      dangerouslySetInnerHTML={{ __html: markup }} />);
    at = to;
  }
  if (!at) return text;
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}
