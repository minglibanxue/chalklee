import { XMLParser } from "fast-xml-parser";
import { renderToString } from "katex";
import "katex/contrib/mhchem";
import { displayEnvironmentMath, hasIncompleteFractionOrRoot } from "../latex/math";
import { editableChemistryLatex, normalizeArcCommands } from "./mathLatex";
import { sourceMath } from "../markdown/math";

export const docxXml = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

export type MathElement = { name: string; children: MathElement[]; text: string; attrs: Record<string, string> };
type Element = MathElement;
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", trimValues: false, parseTagValue: false });

const isFunctionApply = (node?: Element) => node?.name === "mo" && node.text === "\u2061";
/** Elements whose children are told apart by position: the base first, then its scripts. */
const POSITIONAL = new Set(["msub", "msup", "msubsup", "munder", "mover", "munderover", "mfrac", "mroot"]);
const TOKENS = new Set(["mi", "mn", "mo", "mtext", "ms"]);

function elements(items: Record<string, unknown>[]): Element[] {
  return items.flatMap(item => {
    const name = Object.keys(item).find(key => key !== ":@" && key !== "#text");
    if (!name) return [];
    const content = item[name] as Record<string, unknown>[];
    const attrs = (item[":@"] ?? {}) as Record<string, string>;
    const children = elements(content);
    // KaTeX wraps whole expressions in a token to give them its spacing, as in \overset{a}{b}: they are a row.
    if (children.length && TOKENS.has(name)) return [{ name: "mrow", children, text: "", attrs: {} }];
    const text = content.map(node => node["#text"] ?? "").join("");
    return [{ name, children: POSITIONAL.has(name) ? joinFunctionNames(children) : children, text, attrs }];
  });
}

/** KaTeX writes {\log}_{a} with the name and its U+2061 as two children, which would put the base's mark in the subscript's place. */
function joinFunctionNames(children: Element[]): Element[] {
  const joined: Element[] = [];
  for (const child of children) {
    if (joined.length && isFunctionApply(child)) joined.push({ name: "mrow", children: [joined.pop()!, child], text: "", attrs: {} });
    else joined.push(child);
  }
  return joined;
}

/** A formula as KaTeX's MathML, each element's children in the places MathML gives them. */
export function mathElements(latex: string, displayMode = false): MathElement[] {
  // The same steps can stand alone or have words beside them. Use the unnumbered rows
  // from LaTeX import in both cases so Word and EE get the same editable matrix.
  const rows = /^\\begin\s*\{(align\*?|gather\*?|eqnarray\*?)\}([\s\S]*)\\end\s*\{\1\}$/.exec(latex.trim());
  const source = rows ? displayEnvironmentMath(rows[1], rows[2]) : latex;
  // Chemistry written the plain way, as the formula editor shows it: Word has no \ce, and KaTeX's draws it with phantoms.
  return elements(parser.parse(renderToString(editableChemistryLatex(source), { output: "mathml", strict: "ignore", displayMode })));
}

const property = (name: string, value: string) => `<m:${name} m:val="${docxXml(value)}"/>`;
const mathElement = (name: string, content: string) => `<m:${name}>${content}</m:${name}>`;
const argument = (content: string) => mathElement("e", content);

const styles: Record<string, [string, string?]> = {
  normal: ["p"], italic: ["i"], bold: ["b"], "bold-italic": ["bi"],
  "double-struck": ["p", "double-struck"], script: ["p", "script"], "bold-script": ["b", "script"],
  fraktur: ["p", "fraktur"], "bold-fraktur": ["b", "fraktur"], monospace: ["p", "monospace"],
  "sans-serif": ["p", "sans-serif"], "bold-sans-serif": ["b", "sans-serif"],
  "sans-serif-italic": ["i", "sans-serif"], "sans-serif-bold-italic": ["bi", "sans-serif"]
};
const combiningAccents: Record<string, string> = { "^": "̂", "ˆ": "̂", "~": "̃", "˜": "̃", "˙": "̇", "¨": "̈", "˘": "̆", "ˇ": "̌", "´": "́", "`": "̀", "°": "̊" };

function run(text: string, properties = ""): string {
  return `<m:r>${properties ? mathElement("rPr", properties) : ""}<m:t xml:space="preserve">${docxXml(text)}</m:t></m:r>`;
}

const OPEN_TO_CLOSE: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** Detect a KaTeX MathML operator followed by U+2061 FUNCTION APPLICATION, either bare or under scripts/limits. */
function functionHeadAt(children: Element[], index: number): { head: Element; argStart: number } | null {
  const node = children[index];
  if (!node) return null;
  if (node.name === "mi" && isFunctionApply(children[index + 1])) return { head: node, argStart: index + 2 };
  if (["msup", "msub", "msubsup", "munder", "mover", "munderover"].includes(node.name)) {
    const base = node.children[0];
    if (base?.name === "mrow" && isFunctionApply(base.children.at(-1))) return { head: node, argStart: index + 1 };
  }
  return null;
}

/** Find the end index (exclusive) of a math function's argument in a MathML row, for Word's native `<m:func>`. */
function functionArgEnd(children: Element[], start: number): number {
  const first = children[start];
  if (!first) return start;
  const nested = functionHeadAt(children, start);
  if (nested) return functionArgEnd(children, nested.argStart);
  if (first.name === "mo" && OPEN_TO_CLOSE[first.text]) {
    const open = first.text, close = OPEN_TO_CLOSE[open];
    let depth = 0;
    for (let i = start; i < children.length; i++) {
      const item = children[i];
      if (item.name === "mo" && item.text === open) depth++;
      else if ((item.name === "mo" && item.text === close)
        || (item.name === "msup" && item.children[0]?.name === "mo" && item.children[0].text === close)) {
        if (--depth === 0) return i + 1;
      }
    }
    return start;
  }
  let end = start;
  while (end < children.length) {
    if (end > start && functionHeadAt(children, end)) break;
    const item = children[end];
    if (item.name === "mspace") break;
    if (item.name === "mo") {
      if (end === start && /^[+\u2212-]$/.test(item.text) && end + 1 < children.length) { end++; continue; }
      break;
    }
    end++;
  }
  return end;
}

type Render = (node: Element) => string;

function renderRowItems(children: Element[], render: Render): string {
  let out = "";
  for (let i = 0; i < children.length;) {
    const fn = functionHeadAt(children, i);
    if (fn) {
      const argEnd = functionArgEnd(children, fn.argStart);
      if (argEnd > fn.argStart) {
        out += mathElement("func", mathElement("fName", render(fn.head)) + argument(renderRowItems(children.slice(fn.argStart, argEnd), render)));
        i = argEnd;
        continue;
      }
      out += render(fn.head);
      i = fn.argStart;
      continue;
    }
    out += render(children[i++]);
  }
  return out;
}

function renderRow(children: Element[], render: Render): string {
  const fence = (node?: Element) => node?.name === "mo" && node.attrs.fence === "true" && node.attrs.stretchy !== "false";
  const start = children[0], end = children.at(-1);
  const left = fence(start), right = end !== start && fence(end);
  if (children.length < 2 || !left && !right) return renderRowItems(children, render);
  const delimiter = (name: string, char = "") => property(name, char === "∣" ? "|" : char);
  const properties = delimiter("begChr", left ? start.text : "") + delimiter("endChr", right ? end!.text : "");
  return mathElement("d", mathElement("dPr", properties) + argument(renderRow(children.slice(left ? 1 : 0, right ? -1 : undefined), render)));
}

function renderMatrix(node: Element, render: Render): string {
  const rows = node.children.map(row => {
    if (row.name !== "mtr") throw new Error("Unsupported MathML table row");
    return row.children.map(render);
  });
  const count = Math.max(0, ...rows.map(row => row.length));
  if (!count) return "";
  const alignment = node.attrs.columnalign?.trim().split(/\s+/);
  const columns = Array.from({ length: count }, (_, index) => {
    const align = alignment?.[index];
    return mathElement("mc", mathElement("mcPr", property("mcJc", align === "left" || align === "right" ? align : "center")));
  }).join("");
  const body = rows.map(row => mathElement("mr", Array.from({ length: count }, (_, index) => argument(row[index] ?? "")).join("")));
  return mathElement("m", mathElement("mPr", mathElement("mcs", columns)) + body.join(""));
}

/** Raise the curve by sizing only the grouping sign. Word uses half-points. */
function arcControl(fontPt: number): string {
  const size = Math.round(fontPt * 1.2 * 2);
  return mathElement("ctrlPr", `<w:rPr><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`);
}

function renderElement(node: Element, fontPt: number): string {
  const render = (child: Element) => renderElement(child, fontPt);
  const arg = (name: string, index: number) => mathElement(name, node.children[index] ? render(node.children[index]) : "");
  const all = () => node.children.map(render).join("");
  switch (node.name) {
    case "span": case "math": case "semantics": case "mstyle": case "mpadded": case "mtd": return all();
    case "mrow": return renderRow(node.children, render);
    case "annotation": return "";
    case "mi": case "mn": case "mo": case "mtext": case "ms": {
      const text = node.text.replace(/[\u2061-\u2064]/g, "").normalize("NFC");
      if (!text) return "";
      if (node.name === "mtext" || node.name === "ms") return run(text, "<m:nor/>");
      const variant = node.attrs.mathvariant ?? (node.name === "mi" && Array.from(text).length > 1 ? "normal" : "");
      const [style, script] = styles[variant] ?? [];
      return run(text, (script ? property("scr", script) : "") + (style ? property("sty", style) : ""));
    }
    case "mspace": return run(" ");
    case "mfrac": {
      const fraction = /^0(?:[a-z]+)?$/.test(node.attrs.linethickness ?? "") ? mathElement("fPr", property("type", "noBar")) : "";
      return mathElement("f", fraction + arg("num", 0) + arg("den", 1));
    }
    case "msup": return mathElement("sSup", arg("e", 0) + arg("sup", 1));
    case "msub": return mathElement("sSub", arg("e", 0) + arg("sub", 1));
    case "msubsup": return mathElement("sSubSup", arg("e", 0) + arg("sub", 1) + arg("sup", 2));
    case "msqrt": return mathElement("rad", mathElement("radPr", property("degHide", "1")) + "<m:deg/>" + argument(all()));
    case "mroot": return mathElement("rad", arg("deg", 1) + arg("e", 0));
    case "mover": case "munder": {
      const position = node.name === "mover" ? "top" : "bot";
      const mark = node.children[1];
      const symbol = mark?.text ?? "";
      if (symbol === "‾" || symbol === "¯") {
        return mathElement("bar", mathElement("barPr", property("pos", position)) + arg("e", 0));
      }
      // Only a frown above a base denotes an arc. A standalone ⌢ stays a relation.
      const arc = position === "top" && (symbol === "⌢" || symbol === "⏜");
      if (arc || mark?.attrs.stretchy === "true" && /^[←→↔⏞⏟]$/u.test(symbol)) {
        const properties = property("chr", arc ? "⌢" : symbol) + property("pos", position) + property("vertJc", position === "top" ? "bot" : "top")
          + (arc ? arcControl(fontPt) : "");
        return mathElement("groupChr", mathElement("groupChrPr", properties) + arg("e", 0));
      }
      // A combining mark set over letters, as in \overset{⃗}{AB}, cannot stand alone above them.
      if (node.attrs.accent === "true" || position === "top" && /^\p{M}$/u.test(symbol)) {
        return mathElement("acc", mathElement("accPr", property("chr", combiningAccents[symbol] ?? symbol)) + arg("e", 0));
      }
      return mathElement(position === "top" ? "limUpp" : "limLow", arg("e", 0) + arg("lim", 1));
    }
    case "munderover": return mathElement("limUpp", argument(mathElement("limLow", arg("e", 0) + arg("lim", 1))) + arg("lim", 2));
    case "mtable": return renderMatrix(node, render);
    case "menclose": if (node.attrs.notation === "box") return mathElement("borderBox", argument(all())); break;
  }
  throw new Error("Unsupported MathML");
}

function equationXml(latex: string, displayMode: boolean, fontPt: number): string | undefined {
  try {
    const equation = mathElements(normalizeArcCommands(latex), displayMode).map(node => renderElement(node, fontPt)).join("");
    if (equation) return mathElement("oMath", equation);
  } catch { /* Let the caller retain the complete source. */ }
}

/** Write a native Word equation, with the full source intact if a construct cannot be converted. */
export function docxMath(latex: string, fontPt: number, displayMode = false): string {
  return equationXml(latex, displayMode, fontPt) ?? mathElement("oMath", run(latex, "<m:nor/>"));
}

/** Title fields keep their own text style around each editable equation. */
export function docxTitle(text: string, fontPt: number, words: (value: string) => string): string {
  let at = 0, result = "";
  for (const { from, to, latex } of sourceMath(text)) {
    if (hasIncompleteFractionOrRoot(latex)) continue;
    const equation = equationXml(latex, false, fontPt);
    if (!equation) continue;
    if (from > at) result += words(text.slice(at, from));
    result += equation;
    at = to;
  }
  return result + (at < text.length ? words(text.slice(at)) : "");
}
