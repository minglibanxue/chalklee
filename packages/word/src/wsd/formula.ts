import type { TextStyle, WordInline, WordPageReference, WordParagraph, WordPrintBlank, WordPrintMathRun, WordTextFrame } from "../model";
import { blankSettings, choiceAnswer, embeddedAnswersHidden } from "./choices";
import { decodeSymbolRun, mathFace, printColor } from "./styles";
import type { DrawingStyles } from "./drawing";
import { circled } from "./circled";
import { pinyin } from "./pinyin";
import { equationBlank } from "./equationBlank";
import { equationFrame, framed } from "./equationBox";
import { readXml, type XmlNode } from "../xml";
import { mathCharacter, STANDARD_FUNCTIONS } from "../latex";
import { arithmetic, digitSpace } from "./arithmetic";
import { chemistry } from "./chemistry";
import { treeExpression } from "./tree";
import { accent, arrow, characterAccent, fenced, fraction, grid, matrix, operator, standaloneSymbol } from "./mathTemplates";
import { type Binary, bookmarkEnd, equationFlags, escapeXml, readBoxHeader, readLine } from "./binary";

export interface Expression { latex: string; ml: string }
export interface Equation extends Expression {
  end: number;
  script?: "sup" | "sub";
  lower?: Expression;
  blank?: WordPrintBlank;
  hideChoice?: boolean;
  choiceField?: string;
  plain?: string;
  plainStyle?: TextStyle;
  printSize?: number;
  printFrame?: WordTextFrame;
  color?: string;
  pageNumber?: WordPageReference;
  review?: string;
  choice?: string;
  elements?: string[];
}
export function literal(text: string, face?: WordPrintMathRun["face"]): Expression {
  // A zero-width base keeps a following script separate from the
  // previous index. An invisible mo would still add operator spacing.
  if (text === "\u200b") return { latex: "{}", ml: '<mspace width="0em"/>' };
  if (text === "\t" || text === "\uef02") return { latex: "\\quad ", ml: '<mspace width="1em"/>' };
  if (text === "⎳") text = "∥";
  if (text === "⏊") text = "⊥";
  const latex = Array.from(text, c => mathCharacter(c)).join("").trimEnd();
  const ml = Array.from(text, c => {
    if (/\p{Script=Han}/u.test(c)) return `<mtext>${c}</mtext>`;
    const tag = /[a-zα-ω]/i.test(c) ? "mi" : /\d/.test(c) ? "mn" : "mo";
    const font = tag !== "mo" && face && face !== "PM Extra" ? ` data-ee-face="${escapeXml(face)}"` : "";
    return `<${tag}${font}>${escapeXml(c)}</${tag}>`;
  }).join("");
  return { latex, ml };
}

/** Emit both preview MathML and editable LaTeX from the same expression tree.
 * A script is attached to the preceding token in the parent, including inside a fraction. */
export function attach(base: Expression, value: Equation): Expression {
  if (value.lower?.latex && !value.latex) return attach(base, { ...value.lower, script: "sub", end: value.end });
  if (value.lower?.latex) return { latex: base.latex + "_{" + value.lower.latex + "}^{" + value.latex + "}",
    ml: `<msubsup><mrow>${base.ml}</mrow>${value.lower.ml}${value.ml}</msubsup>` };
  const tag = value.script === "sub" ? "msub" : "msup";
  return { latex: base.latex + (tag === "msub" ? "_" : "^") + "{" + value.latex + "}",
    ml: `<${tag}><mrow>${base.ml}</mrow><mrow>${value.ml}</mrow></${tag}>` };
}

/** A whole function name in one character run acts as the base of a
 * following script. A change of face can separate it from the variable
 * on either side even when there is no space. */
function* tokens(data: Binary, text: string, run: number, styles?: DrawingStyles, structure = false) {
  const unstyled = data.tabReferences ? /[\x04-\x08\t\n]/ : /[\x04-\x08]/;
  let remaining = 0, name = "", face: WordPrintMathRun["face"], inherit = false;
  let symbolFace: string | undefined;
  const token = (value: string) => ({ value, face: inherit ? mathFace(value, styles?.typography) : face });
  function* flush() {
    if (STANDARD_FUNCTIONS.has(name)) yield token(name);
    else for (const value of name) yield token(value);
    name = "";
  }
  for (const c of text) {
    const letter = !structure && /[a-zA-Z]/.test(c);
    if (name && (!remaining || !letter)) yield* flush();
    if (!unstyled.test(c)) {
      if (!remaining) {
        remaining = data.word(run);
        const key = data.word(run + 2);
        face = styles?.math?.get(key);
        symbolFace = styles?.symbolFaces?.get(key);
        inherit = !face && !!styles?.math?.has(key) && !styles.fonts.get(key)?.font;
        run += 4;
      }
      remaining -= c.length;
    }
    if (letter) name += c;
    else yield token(decodeSymbolRun(c, symbolFace));
  }
  if (name) yield* flush();
}

/** Old templates stored a common default in each child. The parent
 * supplies the actual alignment and size before the rows are composed. */
function equationSlotStyle(version: number, type: number, options: number, slot: number, count: number, flags: number) {
  if (type === 0x14 && version <= 0x0109082b) return 0x8008;
  if (type === 0x19 && version <= 0x0109072a) {
    if (options & 0x80 && slot === count - 1) return 0;
    return options & 0x300 ? 0x8093 : 0x8094;
  }
  return equationFlags(version, flags);
}

function sequence(parts: Expression[]): Expression {
  return {
    latex: parts.map(p => p.latex + (/\\[a-z]+$/i.test(p.latex) ? " " : "")).join("").trim(),
    ml: "<mrow>" + parts.map(p => p.ml).join("") + "</mrow>"
  };
}

// A run of base-less indices may be split at a font change or between
// compact and full templates. Only adjacent siblings share their base.
// An explicit base inside an index starts a separate expression instead.
type ScriptRow = (WordInline | Expression)[];
type ScriptRun = { last: WordInline | Expression; base: Expression; upper?: Expression; lower?: Expression };
const scriptRuns = new WeakMap<ScriptRow, ScriptRun>();

function extendIndex(before: Expression | undefined, next: Expression): Expression {
  if (!before) return next;
  const space = /\\[a-z]+$/i.test(before.latex) && /^[a-z]/i.test(next.latex) ? " " : "";
  return { latex: before.latex + space + next.latex, ml: before.ml + next.ml };
}

function appendScript<T extends WordInline | Expression>(row: T[], previous: T | undefined, base: Expression,
  script: Equation, output: (value: Expression) => T) {
  const pending = scriptRuns.get(row);
  const run = pending && pending.last === previous ? pending : undefined;
  const root = run?.base ?? base;
  const upper = script.script === "sup" ? extendIndex(run?.upper, script) : run?.upper;
  const bottom = script.script === "sub" ? script : script.lower;
  const lower = bottom ? extendIndex(run?.lower, bottom) : run?.lower;
  const expr = upper && lower
    ? attach(root, { ...sequence([upper]), lower: sequence([lower]), script: "sup", end: script.end })
    : attach(root, { ...(upper ?? lower!), script: upper ? "sup" : "sub", end: script.end });
  const last = output(expr);
  row.push(last);
  scriptRuns.set(row, { last, base: root, upper, lower });
}

const mathStart = '<math xmlns="http://www.w3.org/1998/Math/MathML">';
export function appendEquation(inlines: WordInline[], equation: Equation, runs?: WordPrintMathRun[]) {
  let expr: Expression = equation;
  let printSize = equation.printSize;
  let printFace: WordPrintMathRun["face"];
  if (equation.pageNumber) {
    inlines.push({ kind: "page-number", reference: equation.pageNumber, style: equation.plainStyle });
    return;
  }
  if (equation.plain !== undefined) {
    inlines.push({ kind: "text", text: equation.plain, style: equation.plainStyle ?? (equation.color ? { color: equation.color } : {}),
      ...(equation.printFrame ? { printFrame: equation.printFrame } : {}), ...(equation.choiceField && {
        printChoice: { length: equation.plain.length, text: equation.hideChoice ? "（　　）" : equation.choiceField }
      }) });
    return;
  }
  if (equation.blank && (!equation.latex || equation.blank.hidden)) {
    runs?.push({ inline: inlines.length, start: 0, end: 8, blank: equation.blank });
  }
  if (equation.blank && !equation.latex) {
    inlines.push({ kind: "text", text: "________", style: {} });
    return;
  }
  const inline = (value: Expression): WordInline => ({
    kind: "math", latex: value.latex, mathml: mathStart + value.ml + "</math>", ...(printFace && { printFace }),
    ...(printSize && { printSize }), ...(equation.blank && { printBlank: equation.blank })
  });
  if (equation.script) {
    const last = inlines.at(-1);
    const run = runs?.at(-1);
    // Fields are indivisible. A following index must not absorb their
    // contents into a new, unmasked math inline or shorten the rule.
    const field = last?.kind === "math" ? last.printBlank : last?.kind === "text" &&
      (last.printChoice?.length === last.text.length ||
       (run?.blank && run.inline === inlines.length - 1 && run.end === last.text.length));
    if (field) {
      expr = literal("\u200b");
    } else if (last?.kind === "text" && last.text) {
      const base = last.text.slice(-1);
      // A script takes its base out of the preceding run. Transfer its
      // typeface and keep the remaining run inside the edited text.
      if (run && run.inline === inlines.length - 1 && run.end === last.text.length) {
        printFace = run.face;
        if (--run.end <= run.start) runs?.pop();
      }
      last.text = last.text.slice(0, -1);
      if (!last.text) inlines.pop();
      expr = literal(base, printFace);
    } else if (last?.kind === "math" && last.latex && last.mathml?.startsWith(mathStart)) {
      printFace = last.printFace;
      printSize = last.printSize ?? printSize;
      expr = { latex: "{" + last.latex + "}", ml: last.mathml.slice(mathStart.length, -7) };
      inlines.pop();
    } else throw new RangeError();
    appendScript(inlines, last, expr, equation, inline);
  } else inlines.push(inline(expr));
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

// A function name follows the argument slots and their scale. A bare
// function or a power of a function may have its argument in the next run.
function namedFunction(data: Binary, end: number, mode: number, variant: number, cells: Expression[]): Equation {
  const n = data.byte(end + 4), name = data.text(end + 5, n);
  return { ...operator(mode, variant, cells, name, data.float(end)), end: end + 5 + n * 2 };
}

export function readEquation(data: Binary, at: number, depth = 0, styles?: DrawingStyles, paragraph?: WordParagraph): Equation {
  const eq = readExpression(data, at, depth, styles, paragraph);
  // The template has a character style of its own. Nested templates
  // are sized by their enclosing slot's script and fraction metrics.
  if (!depth && styles && eq.plain === undefined && !eq.pageNumber) {
    const size = styles.fonts.get(data.word(at + 2))?.size;
    if (size) eq.printSize = size;
  }
  if (eq.review) styles?.warnings?.add(eq.review);
  return eq;
}

function unknownSign(code: number): Expression {
  const label = "[待核对 U+" + code.toString(16).toUpperCase().padStart(4, "0") + "]";
  return { latex: "\\text{" + label + "}", ml: "<mtext>" + label + "</mtext>" };
}

function readExpression(data: Binary, at: number, depth: number, styles?: DrawingStyles, paragraph?: WordParagraph): Equation {
  if (depth > 16) throw new RangeError();
  const type = data.word(at), mode = data.byte(at + 4);
  const variant = data.byte(at + 5);
  if (type === 0x26) {
    // The settings word precedes two independent UTF-16 lengths.
    // Choices can be numeric, reordered, separated by spaces, or
    // generated from the paragraph with no stored list at all.
    const n = data.byte(at + 8), m = data.byte(at + 9);
    const choice = data.text(at + 10 + n * 2, m);
    const plain = "（" + (choice || "　　") + "）";
    const hideChoice = !!choice && embeddedAnswersHidden(styles?.exam);
    const kind = data.word(at + 6) >> 12;
    const visible = choiceAnswer(choice, kind, !!n, styles?.exam);
    const choiceField = "（" + (visible || "　　") + "）";
    return { ...literal(plain), plain, choice: n || kind === 3 ? choice : undefined, choiceField, hideChoice, end: at + 10 + (m + n) * 2 };
  }
  if (type === 0x21 && variant >= 1 && variant <= 3 && mode <= 9) {
    const value = variant === 3 ? "′".repeat(mode) : String(mode);
    return { ...literal(value), end: at + 6, script: variant === 2 ? "sub" : "sup" };
  }
  if (type === 0x22) {
    const marks = data.word(at + 4);
    if (marks > 16) throw new RangeError();
    let value = literal(decodeSymbolRun(data.text(at + 6, 1), styles?.symbolFaces?.get(data.word(at + 2))));
    let review: string | undefined;
    for (let i = 0; i < marks; i++) {
      const code = data.word(at + 8 + 2 * i);
      const accent = characterAccent(value, code);
      if (accent) value = accent;
      else {
        review = "部分 EE 字符上方的符号无法显示，请对照原稿核对。";
        const mark = unknownSign(code);
        value = { latex: "\\overset{" + mark.latex + "}{" + value.latex + "}", ml: "<mover>" + value.ml + mark.ml + "</mover>" };
      }
    }
    return { ...value, end: at + 8 + 2 * marks, review };
  }
  if (type === 0x23) {
    // A scaled word has its own face. Its one-byte length counts UTF-16 units.
    const scale = data.float(at + 6), length = data.byte(at + 10);
    const key = data.word(at + 2), font = styles?.fonts.get(key);
    const plain = decodeSymbolRun(data.text(at + 11, length), styles?.symbolFaces?.get(key));
    if (!Number.isFinite(scale) || /[\x00-\x08\x0b-\x1f]/.test(plain)) throw new RangeError();
    const plainStyle = font?.size && scale > 0 && scale <= 100 ? { ...font, size: font.size * scale } : font;
    return { ...literal(plain), plain, plainStyle, end: at + 11 + 2 * length };
  }
  if (type === 0x24) {
    // The stored word is a cache. Page fields are evaluated after
    // pagination, other known fields come from the document properties.
    const key = data.word(at + 4), length = data.byte(at + 10);
    const end = at + 11 + 2 * length;
    if (end > data.byteLength) throw new RangeError();
    const plainStyle = styles?.fonts.get(data.word(at + 2));
    const pageNumber = key === 1 ? "current" : key === 2 ? "next" : key === 4 ? "last" : undefined;
    if (pageNumber) return { ...literal("#"), end, pageNumber, plainStyle };
    const value = styles?.getAutoText?.(key);
    const plain = value ?? (length ? data.text(at + 11, length) : "□");
    if (/[\x00-\x08\x0b-\x1f]/.test(plain)) throw new RangeError();
    return { ...literal(plain), plain, plainStyle, end,
      review: value === undefined ? "部分 EE 自动文字缺少对应信息，请核对显示内容。" : undefined };
  }
  if (type === 0x25) {
    const code = data.word(at + 6), end = at + 8;
    if (code >= 0xf00a && code <= 0xf00d) return { ...literal("′".repeat(code - 0xf009)), end };
    if (code >= 0xf071 && code <= 0xf079) {
      const symbol = code & 255;
      const baseline = symbol >= 0x75 ? 0 : mode & 64 ? 0x1000 : mode & 128 ? 0x2000 : 0;
      return { ...chemistry(0x2000 | (mode & 63), [symbol | baseline], [], data.int(8)), end };
    }
    const side = code >= 0xf051 && code <= 0xf05c;
    if (side || code >= 0xf061 && code <= 0xf06c) {
      return { ...electrons((side ? sideMarks : topMarks)[code & 15], side), end };
    }
    const symbol = standaloneSymbol(code);
    if (symbol) return { ...symbol, end };
    if (code >= 0x20 && code < 0xd800 || code > 0xf8ff && code < 0xfffe) {
      return { ...literal(String.fromCharCode(code)), end };
    }
    if (code < 0xe000 || code > 0xf8ff) throw new RangeError();
    // Even an unfamiliar private character has a fixed eight-byte record.
    return { ...unknownSign(code), end, review: "部分 EE 专用符号无法显示，请对照原稿核对。" };
  }
  const count = data.byte(at + 6);
  if (type === 0x15 && !count) return { ...arrow(mode, variant, []), end: at + 7 };
  if (type === 0x18 && !count) return namedFunction(data, at + 7, mode, variant, []);
  if (type === 0x19 && !count) return { ...operator(mode, variant, []), end: at + 7 };
  if (![0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f, 0x30].includes(type) || !count || count > (type === 0x17 ? 225 : type === 0x1d ? 64 : 32)) throw new RangeError();
  const slots: Expression[] = [], offsets: number[] = [], alignment: number[] = [], gaps: number[] = [];
  const boxStyles: number[] = [];
  let readingSize: number | undefined;
  const work: Expression[][][] = [];
  const electron = type === 0x1d && (variant >> 4) === 5;
  const structure = type === 0x1d && !electron;
  const elements: string[] = [], labels: Expression[] = [];
  let end = at + 7, pageField: Equation | undefined;
  let framedMath = false;
  for (let slot = 0; slot < count; slot++) {
    offsets.push(slots.length);
    if (type === 0x1b) work.push([]);
    const { flags, count: rows, start } = readBoxHeader(data, end);
    const style = equationSlotStyle(data.int(8), type, mode | (variant << 8), slot, count, flags);
    boxStyles.push(style);
    alignment.push(style >> 4 & 7);
    if (rows < 1 || rows > 100) throw new RangeError();
    end = start;
    for (let row = 0; row < rows; row++) {
      const run = end + 6, line = readLine(data, end);
      if (type === 0x1e) readingSize = styles?.fonts.get(data.word(end))?.size;
      end = line.end;
      const parts: Expression[] = [];
      let nested: Equation | undefined;
      let bars = -1;
      const breaks: Expression[][] = [];
      for (const { value: c, face } of tokens(data, line.text, run + line.text.length * 2, styles, structure)) {
        if (type === 0x1b && c === " ") { parts.push(digitSpace); continue; }
        if (structure && /^[a-z]$/i.test(c)) {
          parts.push({ latex: `\\mathrm{${c}}`, ml: `<mi mathvariant="normal">${c}</mi>` });
          continue;
        }
        if ((c === "\t" || c === "\n") && data.tabReferences) end += 2;
        // A final soft return terminates this row. Keep internal ones
        // inside the current slot, without shifting sibling formulas.
        if (c === "\n" || c === "\r") {
          if (breaks.length >= 100) throw new RangeError();
          breaks.push(parts.splice(0));
          bars = -1;
          continue;
        }
        // In a set builder an empty pair of bars can supply the
        // separator and first bar of an absolute value. Only regroup
        // when a closing bar actually follows in the same row.
        if (bars > 0 && (c === "∣" || c === "|") && parts.length > bars + 1) {
          const value = sequence(parts.splice(bars + 1));
          parts[bars] = literal("∣");
          parts.push(fenced(0x35, 0xb5, value));
          bars = -1;
          continue;
        }
        if (STANDARD_FUNCTIONS.has(c)) { parts.push(operator(0, 0, [], c, 1, face)); continue; }
        if (c === "\x04") { end = bookmarkEnd(data, end, paragraph, styles?.getString); continue; }
        if (/^[\x05-\x07]$/.test(c)) throw new RangeError();
        if (c !== "\x08") { parts.push(literal(c, face)); continue; }
        const child = readEquation(data, end, depth + 1, styles, paragraph);
        end = child.end;
        if (type === 0x30 && child.plain === undefined && !child.pageNumber) framedMath = true;
        if (type === 0x30 && count === 1 && rows === 1 && line.text === "\x08" && child.pageNumber) pageField = child;
        if (type === 0x13 && variant === 0x11 && mode === 0x91 && child.latex === "\\left|\\right|") bars = parts.length;
        if (electron && line.text === "\x08") nested = child;
        if (child.choiceField) {
          // Inside a formula there is no paragraph field renderer.
          // Apply the printed label here and keep the editable answer.
          const value = child.hideChoice ? "（　　）" : child.choiceField;
          parts.push({ latex: child.latex, ml: `<mtext>${escapeXml(value)}</mtext>` });
        } else if (child.script) {
          const base = parts.pop();
          appendScript(parts, base, base ?? literal(""), child, value => value);
        } else parts.push(child);
      }
      if (data.firstSlides && type === 0x13 && mode === 0 && variant === 0 && count === 1 && [0x30, 0x32].includes(data.word(end))) {
        const plain = parts.map(part => equationText({ ...part, end })).join("");
        return { ...literal(plain), plain, end: end + 4 };
      }
      end += data.equationLineTail;
      if (electron) {
        if (nested?.elements) {
          elements.push(...nested.elements);
          if (!nested.review) labels.push(nested);
        } else if (/^[A-Z][a-z]?$/.test(line.text)) {
          elements.push(line.text);
          labels.push({ latex: "\\mathrm{" + line.text + "}", ml: '<mi mathvariant="normal">' + line.text + "</mi>" });
        }
      }
      if (breaks.length && parts.length) breaks.push(parts);
      if (type === 0x1b) {
        // Arithmetic aligns individual digits, including trailing spaces.
        // A soft return adds a row to this operand only.
        work[slot].push(...(breaks.length ? breaks : [parts]));
        if (work[slot].length > 100) throw new RangeError();
        continue;
      }
      const value = breaks.length ? grid(breaks.map(row => [sequence(row)]), undefined, alignment[slot]) : sequence(parts);
      if (structure && /^[A-Za-z]+$/.test(line.text)) value.latex = `\\mathrm{${line.text}}`;
      slots.push(value);
    }
    end = data.lineBoxEnd(end);
    gaps.push(data.signedWord(end));
    end += 2;
  }
  if (type === 0x1b) return { ...arithmetic(mode, work), end };
  if (structure) {
    const rows = offsets.map((start, i) => slots.slice(start, offsets[i + 1]));
    const size = data.word(end);
    if (size > 256) throw new RangeError();
    const records = Array.from({ length: size }, (_, i) => data.word(end + 2 + i * 2));
    return { ...chemistry(variant << 8 | mode, records, rows, data.int(8)), end: end + 2 + size*2 };
  }
  // Each slot can have multiple lines. Preserve the cell boundaries
  // before interpreting the rows and columns of the parent template.
  const cells = offsets.map((start, i) => grid(slots.slice(start, offsets[i + 1]).map(line => [line]),
    gaps[i], alignment[i], !!(boxStyles[i] & 0x100),
    !!(boxStyles[i] & 0x8000 || depth && boxStyles[i] & 8)));
  const [a, b] = cells;
  if (electron) {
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
    return { end, latex: `\\textcircled{${a.latex}}`, ml: circled(a.ml) };
  }
  const delimiterBox = type === 0x13 && data.int(8) < 0x0109082c && (variant & 0x70) === 0x70;
  if (type === 0x30 || delimiterBox) {
    const frame = equationFrame(data, at, end, delimiterBox, styles);
    end = frame.end;
    if (pageField) return { ...pageField, end };
    // The legacy delimiter retains only the first slot. All slots have
    // already been consumed, so the next object stays aligned.
    const content = delimiterBox ? slots.slice(0, offsets[1]) : slots;
    const body = delimiterBox || cells.length === 1 ? a : grid(cells.map(cell => [cell]));
    const value: Equation = { ...(content.length === 1 && !body.latex ? literal("□") : body), end };
    // A caption can include real mathematical objects. Keep those objects
    // editable, even when the caption contains prose or spans several rows.
    if (!framedMath && (content.length > 1 || /[\u4e00-\u9fff]/.test(body.latex))) {
      value.plain = content.map(s => equationText({ ...s, end })).join("\n");
    }
    const box = framed(value, frame.key, data.word(at + 13), styles);
    if (!box.plain && /<m(?:sup|sub|frac)|data-ee-limit=/.test(box.ml)) box.ml = `<mrow data-ee-box="">${box.ml}</mrow>`;
    return box;
  }
  if (type === 0x1e && slots.length === 1) {
    const base = data.text(end, 1), ruby = equationText({ ...a, end });
    const size = styles?.fonts.get(data.word(at + 2))?.size;
    const ratio = size && readingSize ? readingSize / size : 1;
    return { end: end + 2, ...pinyin(mode, base, ruby, ratio, embeddedAnswersHidden(styles?.exam)) };
  }
  if (type === 0x1a && slots.length === 2 && (mode === 1 || mode === 2)) {
    const over = mode === 1, tag = over ? "mover" : "munder";
    return { end, latex: (over ? "\\overbrace{" : "\\underbrace{") + a.latex + (over ? "}^{" : "}_{") + b.latex + "}",
      ml: `<${tag}><${tag}>${a.ml}<mo>${over ? "⏞" : "⏟"}</mo></${tag}>${b.ml}</${tag}>` };
  }
  if (type === 0x10 && count === 1) {
    const blank = blankSettings((data.word(at + 4) & 0x3ff) / 10, styles?.exam);
    const font = data.word(at + 13), ink = styles?.exam?.lineInk || styles?.inks?.get(font);
    if (blank.marks?.triangle && styles) {
      const color = styles.inks?.get(font);
      blank.markerColor = color !== undefined ? printColor(color, styles) : styles.fonts.get(font)?.color;
    }
    blank.color = ink !== undefined && styles ? printColor(ink, styles) : styles?.fonts.get(font)?.color;
    if (depth) {
      return { end: end + 2, blank, latex: a.latex ? `\\underline{${a.latex}}` : "",
        ml: equationBlank(blank, a.latex ? a.ml : "") };
    }
    return a.latex
      ? { end: end + 2, blank, latex: `\\underline{${a.latex}}`, ml: `<munder>${a.ml}<mo>_</mo></munder>` }
      : { ...literal(""), blank, end: end + 2 };
  }
  if (type === 0x13) {
    const face = styles?.math?.get(data.word(at + 2));
    return { ...fenced(variant, mode, count === 1 ? a : grid(slots.map(s => [s])), face), end };
  }
  if (type === 0x14 && count === 1) return { ...accent(mode, variant, a), end };
  if (type === 0x15) return { ...arrow(mode, variant, cells), end };
  if (type === 0x17) {
    // Sparse matrices can have a length-prefixed set of rule positions.
    const rules = variant & 0x80 ? data.bytes(end + 1, data.byte(end)) : new Uint8Array();
    if (variant & 0x80) end += 1 + rules.length;
    return { ...matrix(mode, variant, cells, alignment, rules), end };
  }
  if (type === 0x18) return namedFunction(data, end, mode, variant, cells);
  if (type === 0x19) {
    const limits = cells.map((cell, i) => {
      const size = boxStyles[i] & 7;
      if (mode & 128 && i === count - 1 || size !== 3 && size !== 4) return cell;
      return { ...cell, ml: `<mrow data-ee-limit="${size}">${cell.ml}</mrow>` };
    });
    return { ...operator(mode, variant, limits), end };
  }
  if (type === 0x16) {
    const hasBase = !!(mode & 16), top = !!(mode & 64), bottom = !!(mode & 128);
    if ((!top && !bottom) || count !== Number(hasBase) + Number(top) + Number(bottom)) throw new RangeError();
    const value = hasBase ? b : a, lower = top && bottom ? cells[count - 1] : undefined;
    const script = top ? "sup" : "sub";
    if (!hasBase) return { ...value, end, script, lower };
    if (top && !bottom && b.latex === "\u20d7") return { ...accent(1, 0x40, a), end };
    if (!top && bottom && a.latex === "\\lim") return { ...operator(0, 2, [b], "lim"), end };
    if ((variant & 0x32) !== 2) return { ...attach(a, { ...value, end, script, lower }), end };
    if (/^-{2,}\\to$/.test(a.latex)) return { ...arrow(1, Number(top) + 2 * Number(bottom), cells.slice(1), a), end };
    const stack = boxStyles.every(style => !(style & 7)) ? ' data-ee-stack="full"' : "";
    if (lower) return { end, latex: `\\underset{${lower.latex}}{\\overset{${value.latex}}{${a.latex}}}`,
      ml: `<munderover${stack}>${a.ml}${lower.ml}${value.ml}</munderover>` };
    const tag = top ? "mover" : "munder", command = top ? "overset" : "underset";
    return { end, latex: `\\${command}{${b.latex}}{${a.latex}}`, ml: `<${tag}${stack}>${a.ml}${b.ml}</${tag}>` };
  }
  if (type === 0x11 && count === 2) return { ...fraction(data.word(at + 4), a, b, styles?.math?.get(data.word(at + 2))), end };
  if (type === 0x12 && count === 1)
    return { end, latex: `\\sqrt{${a.latex}}`, ml: `<msqrt>${a.ml}</msqrt>` };
  if (type === 0x12 && count === 2 && mode === 2 && !a.latex.trim())
    return { end, latex: `\\sqrt{${b.latex}}`, ml: `<msqrt>${b.ml}</msqrt>` };
  if (type === 0x12 && count === 2 && mode === 2)
    return { end, latex: `\\sqrt[${a.latex}]{${b.latex}}`, ml: `<mroot>${b.ml}${a.ml}</mroot>` };
  if (type === 0x1c && (count === 1 || count === 2)) {
    if (data.int(8) >= 0x0109092d) end += 4;
    if (end > data.byteLength) throw new RangeError();
    const root = count === 2 ? a : undefined;
    return { ...treeExpression(mode, variant, root, slots.slice(offsets[count - 1]), gaps[count - 1]), end };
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
