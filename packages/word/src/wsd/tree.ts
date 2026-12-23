import type { Expression } from "./formula";
import { fenced, grid } from "./mathTemplates";

/** Horizontal trees branch from the preceding text. Vertical trees have
 * an explicit parent above a row of children. Each child is an entire
 * equation line and may itself contain a tree. */
export function treeExpression(mode: number, variant: number, root: Expression | undefined, children: Expression[], spacing: number): Expression {
  const vertical = (variant >> 4) === 2, kind = variant & 3;
  if (!children.length || vertical !== !!root || ![1, 2].includes(variant >> 4) || kind > 2) throw new RangeError();
  if (kind === 2) {
    if (!root) return fenced(0x11, 0, grid(children.map(child => [child]), spacing / 2, 0));
    const row = grid(children.map(child => [child]), spacing * 2, 7);
    return { latex: `\\overbrace{${row.latex}}^{${root.latex}}`, ml: `<mover><mover>${row.ml}<mo>⏞</mo></mover>${root.ml}</mover>` };
  }

  // Keep a portable editable representation even when the destination
  // only supports LaTeX. The preview draws the lines after font layout.
  const arrow = (i: number) => {
    const sign = 2 * i - children.length + 1;
    if (vertical) return sign < 0 ? "\\swarrow" : sign > 0 ? "\\searrow" : "\\downarrow";
    return sign < 0 ? "\\nearrow" : sign > 0 ? "\\searrow" : "\\to";
  };
  const attr = `data-ee-tree="${variant * 256 + mode}" data-ee-sibling-gap="${spacing * (vertical ? 2 : 1)}"`;
  const child = (c: Expression) => `<mrow data-ee-child="">${c.ml}</mrow>`;
  if (root) {
    const arrows = children.map((_, i) => arrow(i)).join("&");
    const row = children.map(v => v.latex).join("&");
    const contents = children.map(c => `<mtd style="vertical-align:top;padding:0 .5em">${child(c)}</mtd>`).join("");
    const line = (value: string) => `<mtr><mtd style="padding:0">${value}</mtd></mtr>`;
    return {
      latex: `\\begin{matrix}${root.latex}\\\\\\begin{matrix}${arrows}\\\\${row}\\end{matrix}\\end{matrix}`,
      ml: `<mtable ${attr}>` + line(`<mrow data-ee-parent="">${root.ml}</mrow>`) +
        line('<mspace data-ee-gap="" height="1em"/>') + line(`<mtable><mtr>${contents}</mtr></mtable>`) + "</mtable>"
    };
  }
  const rows = children.map(c => `<mtr><mtd style="padding:.25em 0;text-align:left">${child(c)}</mtd></mtr>`).join("");
  return {
    latex: "\\begin{array}{cl}" + children.map((v, i) => arrow(i) + "&" + v.latex).join("\\\\") + "\\end{array}",
    ml: `<mrow ${attr}><mspace data-ee-gap="" width="1em"/><mtable>${rows}</mtable></mrow>`
  };
}
