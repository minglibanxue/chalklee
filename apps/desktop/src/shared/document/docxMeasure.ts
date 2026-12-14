import { XMLParser } from "fast-xml-parser";
import { renderToString } from "katex";
import "katex/contrib/mhchem";
import { editableChemistryLatex } from "./mathLatex";

/**
 * How wide words and formulas come out in Word, in ems of the body size: Word, not the paper, decides whether a row
 * of choices fits, so they are measured with the faces Word sets them in (Times New Roman, 宋体, Cambria Math).
 * Estimates lean wide, so a row that is only nearly full is given fewer choices rather than spilling past a tab.
 */

// Times New Roman advance widths of printable ASCII, in thousandths of an em (Adobe's Times-Roman metrics).
const TIMES = [
  250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278,
  500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
  921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722,
  556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
  333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
  500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541
];

const wide = (code: number) => (code >= 0x2e80 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xff00 && code <= 0xff60)
  || (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x3000 && code <= 0x303f) || (code >= 0x20000 && code <= 0x2fa1f)
  || code === 0x2014 || code === 0x2026 || code === 0x201c || code === 0x201d || code === 0x2018 || code === 0x2019
  || (code >= 0x2460 && code <= 0x24ff) || (code >= 0x25a0 && code <= 0x25ff) || (code >= 0x2605 && code <= 0x2606);

/** The width of plain text in ems. */
export function docxTextWidthEm(text: string, bold = false): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code >= 32 && code <= 126) width += TIMES[code - 32] / 1000;
    else if (code === 0xa0) width += .25;
    else if (wide(code)) width += 1;
    else width += .6;
  }
  return bold ? width * 1.05 : width;
}

type Element = { name: string; children: Element[]; text: string; attrs: Record<string, string> };
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", trimValues: false, parseTagValue: false });

function elements(items: Record<string, unknown>[]): Element[] {
  return items.flatMap(item => {
    const name = Object.keys(item).find(key => key !== ":@" && key !== "#text");
    if (!name) return [];
    const content = item[name] as Record<string, unknown>[];
    return [{ name, children: elements(content), text: content.map(node => node["#text"] ?? "").join(""), attrs: (item[":@"] ?? {}) as Record<string, string> }];
  });
}

const RELATIONS = new Set([..."=<>≤≥≠≈≡≅∼∽∈∉⊂⊃⊆⊇→←↔⇒⇐⇔∥⊥∝≌∣"]);
const BINARIES = new Set([..."+−-×÷±∓·⋅∘∪∩∧∨⊕"]);
const scripted = .7;

function measure(node: Element): number {
  const all = () => node.children.reduce((sum, child) => sum + measure(child), 0);
  const child = (index: number) => node.children[index] ? measure(node.children[index]) : 0;
  switch (node.name) {
    case "annotation": return 0;
    case "mi": {
      const text = node.text.replace(/[⁡-⁤]/g, "");
      return Array.from(text).length > 1 ? docxTextWidthEm(text) + .1 : Array.from(text).reduce((sum, char) => sum + (wide(char.codePointAt(0)!) ? 1 : .58), 0);
    }
    case "mn": return Array.from(node.text).length * .5;
    case "mo": {
      const text = node.text.replace(/[⁡-⁤]/g, "");
      if (!text) return 0;
      if (RELATIONS.has(text)) return .65 + .56;
      if (BINARIES.has(text)) return .6 + .44;
      if (text === "," || text === ";") return .3 + .17;
      if (/^[()[\]{}|]$/.test(text)) return .36;
      return Array.from(text).reduce((sum, char) => sum + (wide(char.codePointAt(0)!) ? 1 : .65), 0);
    }
    case "mtext": case "ms": return docxTextWidthEm(node.text);
    case "mspace": return Math.max(0, Number.parseFloat(node.attrs.width ?? "") || .28);
    case "mfrac": return Math.max(child(0), child(1)) * .78 + .2;
    case "msup": case "msub": return child(0) + child(1) * scripted + .05;
    case "msubsup": return child(0) + Math.max(child(1), child(2)) * scripted + .05;
    case "msqrt": return all() + .9;
    case "mroot": return child(0) + .9 + child(1) * .5;
    case "mover": case "munder": return Math.max(child(0), child(1) * scripted);
    case "munderover": return Math.max(child(0), child(1) * scripted, child(2) * scripted);
    case "menclose": return all() + .4;
    case "mtable": {
      const rows = node.children.map(row => row.children.map(measure));
      const columns = Math.max(0, ...rows.map(row => row.length));
      let width = 0;
      for (let column = 0; column < columns; column++) width += Math.max(0, ...rows.map(row => row[column] ?? 0));
      return width + Math.max(0, columns - 1) * .8 + .6;
    }
    default: return all();
  }
}

const formulaWidths = new Map<string, number>();

/** The width of an inline formula in ems, as Word sets it. */
export function docxMathWidthEm(latex: string): number {
  const cached = formulaWidths.get(latex);
  if (cached !== undefined) return cached;
  let width: number;
  try {
    const mathml = renderToString(editableChemistryLatex(latex), { output: "mathml", strict: "ignore" });
    width = elements(parser.parse(mathml)).reduce((sum, node) => sum + measure(node), 0) * 1.05;
  } catch {
    width = docxTextWidthEm(latex);
  }
  if (formulaWidths.size > 2000) formulaWidths.clear();
  formulaWidths.set(latex, width);
  return width;
}
