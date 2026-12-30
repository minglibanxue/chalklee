import type { ChalkLeeHeadingNode } from "@chalklee/format";

/** Keep the formula source when a heading also serves as an editable, single-line title. */
export function headingTitleSource(heading: Pick<ChalkLeeHeadingNode, "content">): string {
  return (heading.content ?? []).map(part => {
    if (part.type === "mathInline") return titleFormula(part.attrs.latex);
    if (part.type === "hardBreak") return " ";
    return part.type === "text" ? part.text : "";
  }).join("").replace(/\s+/g, " ").trim();
}

export function titleFormula(latex: string): string {
  return latex.trim() ? "$" + latex.trim() + "$" : "";
}
