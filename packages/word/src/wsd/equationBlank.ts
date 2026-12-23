import type { WordPrintBlank } from "../model";
import { escapeXml } from "./binary";

function ink(value?: string) {
  return value && /^#[\da-f]{6}$/i.test(value) ? value : "currentColor";
}

/** A nested blank has no paragraph run of its own. Keep the field
 * in the equation, without putting hidden answers in its print markup. */
export function equationBlank(blank: WordPrintBlank, content: string) {
  const { width = 3, padding = .5, step = 0, marks } = blank;
  const rule = !marks || marks.rule ? (marks?.thick ? 12 : 6) / 127 : 0;
  const line = rule ? ` style="border-bottom:${rule}em solid ${ink(blank.color)}"` : "";
  const affix = (s?: string) => s ? `<mtext>${escapeXml(s)}</mtext>` : "";
  const answer = blank.hidden ? "" : content;
  const triangle = marks?.triangle && !answer;
  const body = answer || (triangle
    ? `<mspace width=".855em" height=".75em" style="background-color:${ink(blank.markerColor)};clip-path:polygon(50% 0,100% 100%,0 100%)"/>`
    : '<mspace width="0em" depth=".2em"/>');
  const size = width + .1;
  const attrs = `data-ee-field="${width} ${answer ? padding : 0} ${step}" width="${size}em"`;
  return `<mrow>${affix(blank.prefix)}<mspace width=".1em"/><mpadded ${attrs}${line}>${body}</mpadded>${affix(blank.suffix)}</mrow>`;
}

/** The minimum and the answer with padding are rounded together.
 * The extra tenth of an em belongs to the rule, outside the steps. */
export function equationBlankWidth(field: string, content: number) {
  const [width, padding, step] = field.split(" ").map(Number);
  const minimum = Math.max(width, content + 2 * padding);
  return (step ? Math.ceil(minimum / step - 1e-8) * step : minimum) + .1;
}

export function sizeEquationBlanks(flow: HTMLElement) {
  // Measure from the innermost field. A wider child can change the
  // advance of a containing answer, including a fraction or matrix.
  const fields = flow.querySelectorAll<MathMLElement>("mpadded[data-ee-field]");
  for (let i = fields.length - 1; i >= 0; i--) {
    const node = fields[i], answer = node.firstElementChild;
    if (!answer) continue;
    const size = parseFloat(getComputedStyle(node).fontSize);
    if (!(size > 0)) continue;
    const advance = answer.getBoundingClientRect().width / size;
    const width = equationBlankWidth(node.getAttribute("data-ee-field")!, advance);
    node.setAttribute("width", width + "em");
    node.setAttribute("lspace", (width - advance) / 2 + "em");
  }
}
