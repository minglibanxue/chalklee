import type { WsdInline } from "@chalklee/word";
import { mathElements, type MathElement } from "./docxMath";

const operators = ["∑", "∫", "∬", "∭", "∮", "∯", "∰", "∳", "∲", "∏", "∐", "⋂", "⋃"];
const accents: Record<string, number> = { "⃗": 0x4001, "→": 0x4001, "¯": 0x3001, "‾": 0x3001, "^": 0x1002, "~": 0x1001, "⏜": 0x1003 };
const left: Record<string, number> = { "{": 0x11, "[": 0x22, "(": 0x44, "|": 0x35, "‖": 0x36, "⟨": 0x38 };
const right: Record<string, number> = { "}": 0x91, "]": 0xa2, ")": 0xc4, "|": 0xb5, "‖": 0xb6, "⟩": 0xb8 };

/** MathML orders scripts lower first. EE stores the upper slot first, then the lower. */
function expression(node: MathElement, depth = 0): WsdInline[] {
  const { name, children, text, attrs } = node;
  const convert = (child: MathElement) => expression(child, depth + 1);
  const template = (type: number, mode: number, slots: MathElement[]) => {
    if (depth >= 16) throw new RangeError();
    return [{ template: type, mode, slots: slots.map(convert) }];
  };
  switch (name) {
    case "annotation": return [];
    case "span": case "math": case "semantics": case "mstyle": case "mpadded": case "mtd": case "mrow": {
      const first = children[0], last = children.at(-1);
      if (name === "mrow" && first?.name === "mo" && left[first.text] && children.length >= 2) {
        const end = last?.name === "mo" && right[last.text];
        if (children[1].name === "mtable" && children.length === (end ? 3 : 2))
          return template(0x13, left[first.text] << 8 | (end || 0), [children[1]]);
        if (end && first.attrs.fence === "true" && last.attrs.fence === "true" && first.attrs.stretchy === "true")
          return template(0x13, left[first.text] << 8 | end, [{ ...node, children: children.slice(1, -1) }]);
      }
      return children.flatMap(child => expression(child, depth));
    }
    case "mtext": case "mi": case "mn": case "mo": {
      if (text === "\u2061") return [];
      const op = operators.indexOf(text);
      if (op >= 0) return template(0x19, op << 12, []);
      return [{ text, math: name !== "mtext", bold: attrs.mathvariant === "bold" }];
    }
    case "mspace": return [{ text: " " }];
    case "mfrac": return template(0x11, attrs.linethickness === "0px" || attrs.linethickness === "0" ? 4 : 0, children);
    case "msqrt": return template(0x12, 1, [{ ...node, name: "mrow" }]);
    case "mroot": return template(0x12, 2, [children[1], children[0]]);
    case "msub": case "msup": case "msubsup": case "munder": case "mover": case "munderover": {
      const [base, first, second] = children;
      const top = name !== "msub" && name !== "munder", bottom = name !== "msup" && name !== "mover";
      const limits = second ? [second, first] : [first];
      const op = operators.indexOf(base.text);
      const stacked = name === "munder" || name === "mover" || name === "munderover";
      const flags = (top ? 1 : 0) | (bottom ? 2 : 0);
      const arrow: Record<string, number> = { "→": 1, "←": 0x1000, "↔": 0x1001, "⇒": 10, "⇐": 0xa000, "⇔": 0xa00a };
      if (stacked && arrow[base.text]) return template(0x15, arrow[base.text] | flags << 8, limits);
      if (op >= 0) return template(0x19, op << 12 | flags << (stacked ? 8 : 10), limits);
      if (name === "mover" && accents[first.text]) return template(0x14, accents[first.text], [base]);
      if (name === "munder" && first.text === "_") return template(0x14, 0xb001, [base]);
      return template(0x16, 0x10 | flags << 6 | (stacked ? 0x200 : 0), [base, ...limits]);
    }
    case "mtable": {
      const cols = children[0].children.length;
      if (!cols || cols > 15 || children.length > 15 || children.some(r => r.name !== "mtr" || r.children.length !== cols)) throw new RangeError();
      return template(0x17, 0x100 | children.length << 4 | cols, children.flatMap(r => r.children));
    }
    default: throw new Error("不支持的公式结构");
  }
}

// Preserve an unsupported expression in full, including all of its arguments.
export function wsdMath(latex: string, display = false): WsdInline[] {
  if (!latex.trim()) return [];
  try {
    const parts = mathElements(latex, display).flatMap(element => expression(element));
    if (parts.length) return parts;
  } catch { /* Retain the editable source below. */ }
  return [{ text: latex }];
}
