import type { WordInline } from "../model";
import { readXml, type XmlNode } from "../xml";
import { mathCharacter } from "../latex";
import { type Binary, escapeXml, readLine } from "./binary";

export interface Expression { latex: string; ml: string }
export interface Equation extends Expression { end: number; script?: "sup" | "sub"; lower?: Expression; blank?: { font: number }; plain?: string; review?: string; choice?: string; elements?: string[] }
export function literal(text: string): Expression {
  if (text === "\t") return { latex: "\\quad ", ml: '<mspace width="1em"/>' };
  const latex = Array.from(text, c => mathCharacter(c)).join("").trimEnd();
  const ml = Array.from(text, c => {
    const tag = /[a-zα-ω]/i.test(c) ? "mi" : /\d/.test(c) ? "mn" : "mo";
    return `<${tag}>${escapeXml(c)}</${tag}>`;
  }).join("");
  return { latex, ml };
}

/** Emit both preview MathML and editable LaTeX from the same expression tree.
 * A script is attached to the preceding token in the parent, including inside a fraction. */
export function attach(base: Expression, value: Equation): Expression {
  if (value.lower) return { latex: base.latex + "_{" + value.lower.latex + "}^{" + value.latex + "}",
    ml: `<msubsup><mrow>${base.ml}</mrow>${value.lower.ml}${value.ml}</msubsup>` };
  const tag = value.script === "sub" ? "msub" : "msup";
  return { latex: base.latex + (tag === "msub" ? "_" : "^") + "{" + value.latex + "}",
    ml: `<${tag}><mrow>${base.ml}</mrow><mrow>${value.ml}</mrow></${tag}>` };
}

const mathStart = '<math xmlns="http://www.w3.org/1998/Math/MathML">';
export function appendEquation(inlines: WordInline[], equation: Equation) {
  let expr: Expression = equation;
  if (equation.plain !== undefined) {
    inlines.push({ kind: "text", text: equation.plain, style: {} });
    return;
  }
  if (equation.blank) {
    inlines.push({ kind: "text", text: "________", style: {} });
    return;
  }
  if (equation.script) {
    const last = inlines.at(-1);
    if (last?.kind === "text" && last.text) {
      const base = last.text.slice(-1);
      last.text = last.text.slice(0, -1);
      if (!last.text) inlines.pop();
      expr = attach(literal(base), equation);
    } else if (last?.kind === "math" && last.latex && last.mathml?.startsWith(mathStart)) {
      expr = attach({ latex: "{" + last.latex + "}", ml: last.mathml.slice(mathStart.length, -7) }, equation);
      inlines.pop();
    } else throw new RangeError();
  }
  inlines.push({ kind: "math", latex: expr.latex, mathml: mathStart + expr.ml + "</math>" });
}

/** A site record names a grid position. Its two marks sit to the left and
 * above that position, including in the empty last column and last row. */
const sideMarks = ["", ".", "x", "..", "x.", ".x", "xx", "...", "..x", "x..", ".xx", "xx.", "xxx"];
const topMarks = sideMarks.map(pattern => Array.from(pattern).reverse().join(""));

function electrons(pattern: string, vertical = false): Expression {
  if (!pattern) return { latex: "", ml: "" };
  if (vertical && pattern === "..") return { latex: "{:}", ml: "<mo>:</mo>" };
  if (vertical && pattern === "...") return { latex: "{\\vdots}", ml: '<mo lspace="0.04em" rspace="0.04em">⋮</mo>' };
  const marks = Array.from(pattern, c => c === "." ? { latex: "{\\cdot}", ml: "⋅" } : { latex: "{\\times}", ml: "×" });
  if (vertical && marks.length > 1) return {
    latex: "\\begin{smallmatrix}" + marks.map(m => m.latex).join("\\\\") + "\\end{smallmatrix}",
    ml: '<mtable rowspacing="0" style="font-size:65%">' + marks.map(m => "<mtr><mtd><mo>" + m.ml + "</mo></mtd></mtr>").join("") + "</mtable>"
  };
  return { latex: marks.map(m => m.latex).join(""), ml: "<mo>" + marks.map(m => m.ml).join("") + "</mo>" };
}

function electronGrid(mode: number, records: number[], labels: Expression[]): Expression | undefined {
  const height = mode >> 4, width = mode & 15;
  if (!width || width > 8 || !height || height > 8) return;
  type Site = { label?: Expression; left: string; top: string };
  const cells = new Map<number, Site>();
  let used = 0;
  for (const record of records) {
    const y = record >> 12 & 7, x = record >> 8 & 15, index = y * width + x;
    const left = sideMarks[record >> 4 & 15], top = topMarks[record & 15];
    if (x >= width || y >= height || cells.has(index) || left === undefined || top === undefined) return;
    cells.set(index, { label: record & 0x8000 ? labels[used++] : undefined, left, top });
  }
  if (!labels.length || used !== labels.length) return;

  // Fold a trailing row of lower marks into the preceding atoms.
  const bottom = height > 1 && !Array.from(cells).some(([i, site]) => i >= (height - 1) * width && (site.left || site.label));
  const rows = Array.from({ length: height - Number(bottom) }, (_, y) => Array.from({ length: width }, (_, x) => {
    const i = y * width + x, cell = cells.get(i);
    const side = electrons(cell?.left ?? "", true);
    let { latex, ml } = cell?.label ?? { latex: "", ml: "<mrow/>" };
    if (cell?.top) {
      const mark = electrons(cell.top);
      latex = "\\overset{" + mark.latex + "}{" + latex + "}";
      ml = "<mover>" + ml + mark.ml + "</mover>";
    }
    const lower = bottom && y === height - 2 && cells.get(i + width)?.top;
    if (lower) {
      const mark = electrons(lower);
      latex = "\\underset{" + mark.latex + "}{" + latex + "}";
      ml = "<munder>" + ml + mark.ml + "</munder>";
    }
    return { latex: side.latex + latex, ml: side.ml + ml };
  }));
  if (rows.length === 1) return { latex: rows[0].map(c => c.latex).join(""), ml: "<mrow>" + rows[0].map(c => c.ml).join("") + "</mrow>" };
  return {
    latex: "\\begin{matrix}" + rows.map(row => row.map(c => c.latex).join("&")).join("\\\\") + "\\end{matrix}",
    ml: '<mtable columnspacing="0.15em">' + rows.map(row => "<mtr>" + row.map(c => "<mtd>" + c.ml + "</mtd>").join("") + "</mtr>").join("") + "</mtable>"
  };
}

export function readEquation(data: Binary, at: number, depth = 0): Equation {
  if (depth > 16) throw new RangeError();
  const type = data.word(at), mode = data.byte(at + 4);
  const variant = data.byte(at + 5);
  if (type === 0x26 && !data.word(at + 4) && data.byte(at + 6) === 3) {
    const n = data.byte(at + 8), m = data.byte(at + 9);
    const options = data.text(at + 10, n), choice = data.text(at + 10 + n*2, m);
    if (!n || n > 26 || m > n || !/^[A-Z]+$/.test(options) || Array.from(choice).some(c => !options.includes(c))) throw new RangeError();
    const plain = "（" + (choice || "　　") + "）";
    return { ...literal(plain), plain, choice, end: at + 10 + (m+n)*2 };
  }
  if (type === 0x26 && !data.word(at + 4) && data.byte(at + 6) === 30) {
    const length = data.byte(at + 9);
    const plain = length ? "（" + data.text(at + 10, length) + "）" : "（　　）";
    return { ...literal(plain), plain, end: at + 10 + length*2 };
  }
  if (type === 0x21 && variant >= 1 && variant <= 3 && mode <= 9) {
    const value = variant === 3 ? "′".repeat(mode) : String(mode);
    return { ...literal(value), end: at + 6, script: variant === 2 ? "sub" : "sup" };
  }
  if (type === 0x22 && data.word(at + 4) === 1) {
    const letter = literal(data.text(at + 6, 1));
    const mark = data.word(at + 8);
    const accent = mark === 0xf029 ? ["vec", "→"] : mark === 0xf026 ? ["bar", "¯"] : mark === 0xf027 ? ["hat", "^"] : null;
    if (accent) return { end: at + 10, latex: `\\${accent[0]}{${letter.latex}}`, ml: `<mover>${letter.ml}<mo>${accent[1]}</mo></mover>` };
  }
  if (type === 0x25 && !mode && data.word(at + 6) === 0xf072)
    return { ...literal("⌬"), plain: "⌬", end: at + 8 };
  if (type === 0x25 && mode === 0xf0) {
    const symbol = data.word(at + 6);
    if (symbol === 0xf0a0 || symbol === 0xf09e || symbol === 0xf09f)
      return { ...literal(symbol === 0xf0a0 ? "→" : symbol === 0xf09e ? "—" : "＝"), end: at + 8 };
  }
  const count = data.byte(at + 6);
  if (![0x10, 0x11, 0x12, 0x13, 0x14, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f, 0x30].includes(type) || !count || count > 32) throw new RangeError();
  const slots: Expression[] = [], offsets: number[] = [];
  const chemical = type === 0x1d && variant === 0x50;
  const elements: string[] = [], labels: Expression[] = [];
  let end = at + 7;
  for (let slot = 0; slot < count; slot++) {
    offsets.push(slots.length);
    const rows = data.int(end + 2);
    if (rows < 1 || rows > 100) throw new RangeError();
    end += 6;
    for (let row = 0; row < rows; row++) {
      const line = readLine(data, end);
      end = line.end;
      const parts: Expression[] = [];
      let nested: Equation | undefined;
      for (const c of line.text) {
        if (c === "\t" && data.tabReferences) end += 2;
        if (c !== "\x08") { parts.push(literal(c)); continue; }
        const child = readEquation(data, end, depth + 1);
        end = child.end;
        if (chemical && line.text === "\x08") nested = child;
        parts.push(child.script ? attach(parts.pop() ?? literal(""), child) : child);
      }
      if (data.firstSlides && type === 0x13 && mode === 0 && variant === 0 && count === 1 && [0x30, 0x32].includes(data.word(end))) {
        const plain = parts.map(part => equationText({ ...part, end })).join("");
        return { ...literal(plain), plain, end: end + 4 };
      }
      if (data.word(end) !== 0) throw new RangeError();
      end += 2;
      if (chemical) {
        if (nested?.elements) {
          elements.push(...nested.elements);
          if (!nested.review) labels.push(nested);
        } else if (/^[A-Z][a-z]?$/.test(line.text)) {
          elements.push(line.text);
          labels.push({ latex: "\\mathrm{" + line.text + "}", ml: '<mi mathvariant="normal">' + line.text + "</mi>" });
        }
      }
      slots.push({ latex: parts.map(p => p.latex + (/\\[a-z]+$/i.test(p.latex) ? " " : "")).join("").trim(),
        ml: "<mrow>" + parts.map(p => p.ml).join("") + "</mrow>" });
    }
    // Text boxes can reference a local frame style in place of the default sentinel.
    if (data.word(end) !== 0xffff && type !== 0x30) throw new RangeError();
    end += 4;
  }
  const [a, b] = slots;
  if (chemical) {
    const size = data.word(end);
    if (size > 256 || !elements.length) throw new RangeError();
    const records = Array.from({ length: size }, (_, i) => data.word(end + 2 + i * 2));
    end += 2 + size * 2;
    const grid = labels.length === count && slots.length === count && electronGrid(mode, records, labels);
    if (grid) return { ...grid, elements, end };
    const plain = "[待核对]（电子式中的元素：" + elements.join("、") + "）";
    return { ...literal(plain), plain, elements, end, review: "电子式保留了元素符号，请核对电子和化学键的位置。" };
  }
  if (type === 0x1f && slots.length === 1) {
    return { end, latex: `\\enclose{circle}{${a.latex}}`, ml: `<menclose notation="circle">${a.ml}</menclose>` };
  }
  if (type === 0x1b && (mode === 0x43 && count === 3 || mode === 0x62 && count === 2)) {
    const rows = mode === 0x43 ? [a, { latex: b.latex + "\\,)" + slots[2].latex,
      ml: `<mrow>${b.ml}<mo>)</mo>${slots[2].ml}</mrow>` }, ...slots.slice(3)] :
      slots.slice(0, offsets[1]).map((value, i) => {
        const part = slots[offsets[1] + i];
        return { latex: value.latex + (part ? "&" + part.latex : ""), ml: value.ml + (part ? "</mtd><mtd>" + part.ml : "") };
      });
    return { end, latex: "\\begin{matrix}" + rows.map(row => row.latex).join("\\\\") + "\\end{matrix}",
      ml: "<mtable>" + rows.map(row => `<mtr><mtd>${row.ml}</mtd></mtr>`).join("") + "</mtable>" };
  }
  if (type === 0x30) {
    if (slots.length === 1 && !a.latex) return { ...literal("□"), end: end + 2 };
    if (slots.length === 1 && !/[\u4e00-\u9fff]/.test(a.latex)) return { ...a, end: end + 2 };
    const plain = slots.map(s => equationText({ ...s, end })).join("\n");
    return { ...a, plain, end: end + 2 };
  }
  if (type === 0x1e && slots.length === 1) {
    const base = data.text(end, 1), ruby = equationText({ ...a, end });
    return { end: end + 2, latex: `\\overset{\\text{${Array.from(ruby, c => mathCharacter(c)).join("")}}}{\\text{${mathCharacter(base)}}}`,
      ml: `<mover><mtext>${escapeXml(base)}</mtext><mtext>${escapeXml(ruby)}</mtext></mover>` };
  }
  if (type === 0x1a && slots.length === 2 && (mode === 1 || mode === 2)) {
    const over = mode === 1, tag = over ? "mover" : "munder";
    return { end, latex: (over ? "\\overbrace{" : "\\underbrace{") + a.latex + (over ? "}^{" : "}_{") + b.latex + "}",
      ml: `<${tag}><${tag}>${a.ml}<mo>${over ? "⏞" : "⏟"}</mo></${tag}>${b.ml}</${tag}>` };
  }
  if (type === 0x10 && slots.length === 1) return a.latex
    ? { end: end + 2, latex: `\\underline{${a.latex}}`, ml: `<munder>${a.ml}<mo>_</mo></munder>` }
    : { ...literal(""), blank: { font: data.word(at + 13) }, end: end + 2 };
  if (type === 0x14 && mode === 1 && slots.length === 1)
    return { end, latex: `\\overline{${a.latex}}`, ml: `<mover>${a.ml}<mo>¯</mo></mover>` };
  if (type === 0x14 && mode === 2 && slots.length === 1)
    return { end, latex: `\\overset{\\frown}{${a.latex}}`, ml: `<mover>${a.ml}<mo>⌢</mo></mover>` };
  if (type === 0x14 && mode === 0x11 && slots.length === 1)
    return { end, latex: `\\vec{${a.latex}}`, ml: `<mover>${a.ml}<mo>→</mo></mover>` };
  if (type === 0x18 && ((mode === 0x81 && slots.length === 1) || (mode === 0x82 && slots.length === 2))) {
    const n = data.byte(end + 4), name = data.text(end + 5, n);
    if (!/^(sin|cos|tan|cot|log|ln|exp|arcsin|arccos|arctan|lim)$/.test(name)) throw new RangeError();
    if (b && name === "lim") return { end: end + 5 + 2*n, latex: "\\lim_{" + a.latex + "} " + b.latex, ml: `<mrow><munder><mi>lim</mi>${a.ml}</munder>${b.ml}</mrow>` };
    if (b && name === "log") return { end: end + 5 + 2*n, latex: `\\log_{${a.latex}} ${b.latex}`, ml: `<mrow><msub><mi>log</mi>${a.ml}</msub>${b.ml}</mrow>` };
    return { end: end + 5 + 2*n, latex: "\\" + name + " " + a.latex, ml: `<mrow><mi>${name}</mi>${a.ml}</mrow>` };
  }
  if (type === 0x16 && slots.length === 2 && variant === 0x20 && (mode === 0x92 || mode === 0x52))
    return { ...attach(a, { ...b, end, script: mode === 0x92 ? "sub" : "sup" }), end };
  if (type === 0x16 && slots.length === 2 && (mode === 0x92 || mode === 0x52)) {
    const tag = mode === 0x92 ? "munder" : "mover";
    const command = mode === 0x92 ? "underset" : "overset";
    return { end, latex: `\\${command}{${b.latex}}{${a.latex}}`, ml: `<${tag}>${a.ml}${b.ml}</${tag}>` };
  }
  if (type === 0x16 && slots.length === 3 && mode === 0xd3) {
    const c = slots[2];
    return { end, latex: a.latex + "_{" + c.latex + "}^{" + b.latex + "}",
      ml: `<msubsup>${a.ml}${c.ml}${b.ml}</msubsup>` };
  }
  if (type === 0x16 && slots.length === 2 && (mode === 0xc2 || mode === 0xe2))
    return { ...a, end, script: "sup", lower: b };
  if (type === 0x16 && slots.length === 1 && (mode === 0x41 || mode === 0x81))
    return { ...a, end, script: mode === 0x41 ? "sup" : "sub" };
  if (type === 0x11 && slots.length === 2)
    return { end, latex: `\\frac{${a.latex}}{${b.latex}}`, ml: `<mfrac>${a.ml}${b.ml}</mfrac>` };
  if (type === 0x12 && slots.length === 1)
    return { end, latex: `\\sqrt{${a.latex}}`, ml: `<msqrt>${a.ml}</msqrt>` };
  if (type === 0x12 && slots.length === 2 && mode === 2)
    return { end, latex: `\\sqrt[${a.latex}]{${b.latex}}`, ml: `<mroot>${b.ml}${a.ml}</mroot>` };
  if (type === 0x19 && mode === 0x82 && slots.length === 2)
    return { end, latex: `\\sum_{${a.latex}} ${b.latex}`, ml: `<mrow><munder><mo>∑</mo>${a.ml}</munder>${b.ml}</mrow>` };
  if (type === 0x19 && ((mode === 0x83 && slots.length === 3) || (mode === 2 && slots.length === 2))) {
    const body = slots[2] ?? literal("");
    return { end, latex: `\\sum_{${b.latex}}^{${a.latex}} ${body.latex}`,
      ml: `<mrow><munderover><mo>∑</mo>${b.ml}${a.ml}</munderover>${body.ml}</mrow>` };
  }
  if (type === 0x19 && mode === 0xc3 && slots.length === 3) {
    const body = slots[2];
    return { end, latex: `\\int_{${b.latex}}^{${a.latex}} ${body.latex}`,
      ml: `<mrow><msubsup><mo>∫</mo>${b.ml}${a.ml}</msubsup>${body.ml}</mrow>` };
  }
  if (type === 0x17 || type === 0x13 || type === 0x1c) {
    const body = slots.length === 1 ? a : {
      latex: "\\begin{matrix}" + slots.map(v => v.latex).join("\\\\") + "\\end{matrix}",
      ml: "<mtable>" + slots.map(v => `<mtr><mtd>${v.ml}</mtd></mtr>`).join("") + "</mtable>"
    };
    if (type === 0x17) return { ...body, end };
    if (type === 0x1c && mode === 0x12 && count === 2 && slots.length === 2)
      return { end: end + 4, latex: a.latex + "\\left\\{" + b.latex + "\\right.", ml: `<mrow>${a.ml}<mo>{</mo>${b.ml}</mrow>` };
    if (type === 0x1c && (mode === 1 || mode === 0x11)) return { end: end + 4, latex: "\\left\\{" + body.latex + "\\right.", ml: `<mrow><mo>{</mo>${body.ml}</mrow>` };
    const pair = mode === 0xb8 && variant === 0x38 ? ["⟨", "⟩"] : mode === 0xb8 && variant === 0x35 ? ["|", "|"]
      : mode === 0 && data.byte(at + 5) === 0x35 ? ["|", ""] : mode === 0 ? ["{", ""]
      : mode === 0x91 ? ["{", "}"] : mode === 0xa2 ? ["[", "]"] : mode === 0x35 || mode === 0xb5 ? ["|", "|"] : mode === 0xc4 ? ["(", ")"] : undefined;
    const delimiter = (c: string) => c === "⟨" ? "\\langle " : c === "⟩" ? "\\rangle " : c === "{" || c === "}" ? "\\" + c : c || ".";
    if (pair) return { end, latex: "\\left" + delimiter(pair[0]) + body.latex + "\\right" + delimiter(pair[1]),
      ml: `<mrow><mo>${pair[0]}</mo>${body.ml}<mo>${pair[1]}</mo></mrow>` };
  }
  throw new RangeError();
}

/** SVG labels use plain text. Preserve common scripts and fractions without
 * embedding HTML or requiring a font extension in the image. */
export function equationText(eq: Equation) {
  if (eq.plain !== undefined) return eq.plain;
  const script = (value: string, sup: boolean) => /^\d+$/.test(value)
    ? value.replace(/\d/g, n => (sup ? "⁰¹²³⁴⁵⁶⁷⁸⁹" : "₀₁₂₃₄₅₆₇₈₉")[Number(n)])
    : (sup ? "^" : "_") + group(value);
  function group(value: string) {
    return /^[\p{L}\d]+$/u.test(value) ? value : "(" + value + ")";
  }
  function plain(node: XmlNode): string {
    const parts = node.children.map(plain);
    const [a,b,c] = parts;
    switch (node.name) {
      case "mspace": return " ";
      case "mfrac": return group(a) + "/" + group(b);
      case "msqrt": return "√" + group(a);
      case "mroot": return script(b, true) + "√" + group(a);
      case "msup": return a + script(b, true);
      case "msub": return a + script(b, false);
      case "msubsup": case "munderover": return a + script(b, false) + script(c, true);
      case "mover": return a + (b === "→" ? "⃗" : b === "¯" ? "̅" : script(b, true));
      case "munder": return a + script(b, false);
      case "mtable": return parts.join("；");
      default: return node.text + parts.join("");
    }
  }
  const text = plain(readXml(mathStart + eq.ml + "</math>"));
  if (eq.lower) return script(plain(readXml(eq.lower.ml)), false) + script(text, true);
  return eq.script ? script(text, eq.script === "sup") : text;
}
