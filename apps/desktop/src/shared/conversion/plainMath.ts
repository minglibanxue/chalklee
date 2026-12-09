import type { ChalkLeeDocument } from "@chalklee/format";
import { requirementContent } from "./requirements";

/**
 * A mathematics paper often writes part of its mathematics as formulas and part as plain typed text: “在矩形ABCD中，
 * AE=AD=2” beside “在菱形 $ABCD$ 中，$AC=24$”. Letters then stand upright in one place and slanted in the next, point
 * names in the text differ from those in the formulas and the figures. Converting such a paper, the program writes
 * the plain typed mathematics as formulas too, as a teacher's 转换要求 “数学式写成行内公式” asks, without a model.
 *
 * Only what is clearly mathematics changes: point names and single letters, letters with operators, and the
 * geometry and set signs (∠ △ ⊥ ∥ ≌ ∈ ∩). Units stay upright (“2cm/s”), in the formulas already there as well, as
 * do counted numbers (题号、年份、分值), the letters that name a choice (“故选A”, “A、正确”), English words and
 * abbreviations (“GDP”, “PM2.5”) and roman section numbers (“第II卷”). Every change keeps the characters as they
 * were, checked the same way as the edits made by the 转换要求; one that would not is left as text.
 */

type Mark = { type: string; attrs?: unknown };
type Inline = { type: string; text?: string; marks?: Mark[]; attrs?: Record<string, any> };
type Script = "" | "sup" | "sub";
type Char = { char: string; raw: string; script: Script; marks?: Mark[] };
type Item = { kind: "char"; value: Char } | { kind: "node"; node: Inline };
type Region = "body" | "stem" | "answer" | "analysis";
interface Place { region: Region; choiceLabels: ReadonlySet<string> | null }
/** What holds for the whole paper: letter groups its formulas use as names, such as PM in “PM⊥AB”. */
interface Paper { names: ReadonlySet<string> }

/** Text with these marks only may become a formula: letters slanted by hand and their exponents and indices. */
const LOOSE_MARKS = new Set(["italic", "superscript", "subscript"]);

const OPERATORS: Record<string, string> = {
  "=": "=", "+": "+", "-": "-", "<": "<", ">": ">", "/": "/", ":": ":", "×": "\\times ", "÷": "\\div ", "·": "\\cdot ", "±": "\\pm ",
  "≤": "\\le ", "≥": "\\ge ", "≠": "\\ne ", "≈": "\\approx ", "'": "'", "′": "'", "″": "''",
  "∈": "\\in ", "∉": "\\notin ", "⊆": "\\subseteq ", "⊂": "\\subset ", "⊇": "\\supseteq ", "⊃": "\\supset ", "∩": "\\cap ", "∪": "\\cup ", "→": "\\to "
};
const RELATIONS = new Set(["=", "<", ">", ":", "≤", "≥", "≠", "≈", "∈", "∉", "⊆", "⊂", "⊇", "⊃", "∩", "∪", "→"]);
const PRIMES = new Set(["'", "′", "″"]);
const SIGNS: Record<string, string> = {
  "∠": "\\angle ", "△": "\\triangle ", "⊙": "\\odot ", "⊥": "\\perp ", "∥": "\\parallel ", "≌": "\\cong ", "∽": "\\backsim ",
  "°": "^{\\circ}", "π": "\\pi ", "∞": "\\infty ", "∅": "\\varnothing "
};
const GREEK: Record<string, string> = {
  "α": "\\alpha ", "β": "\\beta ", "γ": "\\gamma ", "δ": "\\delta ", "θ": "\\theta ", "λ": "\\lambda ", "μ": "\\mu ",
  "ρ": "\\rho ", "σ": "\\sigma ", "φ": "\\varphi ", "ω": "\\omega ", "Δ": "\\Delta "
};
const FUNCTIONS = ["arcsin", "arccos", "arctan", "sin", "cos", "tan", "cot", "sec", "csc", "log", "lg", "ln", "lim", "max", "min", "exp"];
const FUNCTION_COMMAND = new RegExp(String.raw`\\(${FUNCTIONS.join("|")})(?![A-Za-z])`, "g");
/** Units are upright, in a formula as in text. */
const UNITS = new Set(["cm", "mm", "km", "dm", "nm", "kg", "mg", "ml", "mL", "min", "ms"]);
/** Units that follow “/” after another unit: “cm/s”, “km/h”. */
const PER_UNITS = new Set(["s", "h", "m", "g", "t", "L", "min", "ms", "cm", "km", "kg"]);
/** Abbreviations a word problem may use, which are not point names unless an operator or the paper's formulas make them so. */
const ABBREVIATIONS = new Set(["AI", "APP", "ATM", "BMI", "CCTV", "CEO", "CPI", "CPU", "DIY", "DNA", "GDP", "GPS", "HIV", "ID", "IQ", "KTV", "LED", "MBA", "NBA", "OK", "PK", "PM", "PPT", "QQ", "RNA", "SUV", "TV", "UFO", "USB", "VIP", "VR", "WIFI", "WHO"]);
/** Short English words, which a paper writes as words rather than as a product of letters. */
const ENGLISH = new Set(["am", "an", "as", "at", "be", "by", "do", "go", "he", "if", "in", "is", "it", "me", "my", "no", "of", "ok", "on", "or", "so", "to", "up", "us", "we",
  "the", "and", "for", "not", "are", "was", "you", "can", "but", "has", "had", "all", "any", "one", "two", "six", "ten", "yes", "how", "why", "who", "its", "our", "out", "see", "say", "get", "got", "let", "may", "new", "now", "old", "put", "run", "set", "use", "way", "big", "top", "day", "boy", "cat", "dog", "pen", "box", "bag", "bus", "car", "cup", "his", "her", "she", "him"]);
/** Solids and polygons, after which six or more capitals name their vertices: 六边形ABCDEF. */
const VERTICES_BEFORE = /(?:边形|棱柱|棱锥|棱台|多面体|正方体|长方体|立方体)\s*$/;
const WIDE_ASCII = /[０-９Ａ-Ｚａ-ｚ＋－＝＜＞／]/;
/** Characters typed for the ones a paper means: the minus, degree, right triangle and congruence as Word and OCR give them. */
const VARIANTS: Record<string, string> = { "−": "-", "˚": "°", "º": "°", "⊿": "△", "≅": "≌", "∶": ":" };
/** What a coordinate or an interval holds between its commas: “A（1，2）”, “P（1/2，3）”, “(−∞，2]”. */
const SIMPLE_TERM = /^[A-Za-z0-9.\s+\-/√'′∞π]$/;
/** Units a single letter may be before “/” after a number: 2m/s, 5g/L. */
const UNITS_BEFORE_PER = new Set(["m", "g", "t", "L"]);
/** Exponents and indices typed as characters of their own: x², a₁. */
const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹", SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉";
/** Marks round a radicand written in brackets, which the root's bar takes the place of; the check reads them as brackets. */
const ROOT_OPEN = "\u0001", ROOT_CLOSE = "\u0002";

/** The character a paper means: full-width letters and digits as ASCII, and the variants above. */
const narrow = (char: string) => WIDE_ASCII.test(char) ? String.fromCharCode(char.charCodeAt(0) - 0xfee0) : VARIANTS[char] ?? char;
const isLetter = (char: string) => /[A-Za-z]/.test(char) || char in GREEK;
const isDigit = (char: string) => /[0-9]/.test(char);
const OPENS = new Set(["(", "[", "（", "{"]), CLOSES = new Set([")", "]", "）", "}"]);

type Token =
  | { type: "letters"; text: string; script: Script }
  | { type: "number"; text: string; script: Script }
  | { type: "operator" | "sign"; text: string; script: Script }
  | { type: "open" | "close" | "bar" | "comma" | "space" | "sqrt"; text: string; script: Script };

function tokenize(chars: readonly Char[]): Token[] {
  const tokens: Token[] = [];
  for (let index = 0; index < chars.length; index++) {
    const { char, script } = chars[index];
    const last = tokens[tokens.length - 1];
    const type: Token["type"] = isLetter(char) ? "letters" : isDigit(char) || char === "." ? "number" : char in OPERATORS ? "operator" : char in SIGNS ? "sign"
      : char === "√" ? "sqrt" : char === "|" ? "bar" : OPENS.has(char) ? "open" : CLOSES.has(char) ? "close" : char === "," ? "comma" : "space";
    // Greek letters and signs stand alone; Latin letters and digits run on.
    if (last && last.type === type && last.script === script && (type === "number" || type === "space" || type === "letters" && !(char in GREEK) && !(last.text.at(-1)! in GREEK))) last.text += char;
    else tokens.push({ type, text: char, script } as Token);
  }
  return tokens;
}

/** The index of the bracket closing the one at `open`, or -1. */
function closing(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let index = open; index < tokens.length; index++) {
    depth += tokens[index].type === "open" ? 1 : tokens[index].type === "close" ? -1 : 0;
    if (!depth) return index;
  }
  return -1;
}

interface LettersContext { hasOperator: boolean; vertices: boolean; paper: Paper }

/** What a run of letters is: a function, a unit, point names or a product of letters; null when it is a word. */
function readLetters(text: string, before: Token | undefined, beforeUnit: boolean, context: LettersContext): { latex: string; variable: boolean }[] | null {
  if (text in GREEK) return [{ latex: GREEK[text], variable: true }];
  if (UNITS.has(text) || before?.type === "operator" && before.text === "/" && beforeUnit && PER_UNITS.has(text)) return [{ latex: `\\mathrm{${text}}`, variable: false }];
  if (text === "Rt") return [{ latex: "\\mathrm{Rt}", variable: false }];
  const fn = FUNCTIONS.find(name => text.startsWith(name) && (text.length === name.length || /^[A-Z]+$|^[a-z]$/.test(text.slice(name.length))));
  if (fn) {
    const rest = text.slice(fn.length);
    return [{ latex: `\\${fn} `, variable: true }, ...(rest ? [{ latex: rest, variable: true }] : [])];
  }
  if (/^[A-Z]{1,5}$/.test(text)) return ABBREVIATIONS.has(text) && !context.hasOperator && !context.paper.names.has(text) ? null : [{ latex: text, variable: true }];
  // 六边形ABCDEF: each vertex once.
  if (/^[A-Z]{6,10}$/.test(text) && new Set(text).size === text.length && (context.hasOperator || context.vertices)) return [{ latex: text, variable: true }];
  if (/^[a-z]$/.test(text)) return [{ latex: text, variable: true }];
  // “an=2n+1” is a formula, “an apple” words.
  if (/^[a-z]{2,3}$/.test(text)) return ENGLISH.has(text) && !context.hasOperator ? null : [{ latex: text, variable: true }];
  return null;
}

interface Parts { latex: string; variable: boolean; number: boolean; sign: boolean }

/** The formula for tokens that are all mathematics, or null when some are not. */
function readTokens(tokens: readonly Token[], context: LettersContext): Parts | null {
  let latex = "", variable = false, number = false, sign = false, previous: Token | undefined, previousUnit = false, braces = 0;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    let piece = "";
    const next = tokens[index + 1], after = tokens[index + 2];
    if (token.type === "letters" && UNITS_BEFORE_PER.has(token.text) && previous?.type === "number" && next?.type === "operator" && next.text === "/" && after?.type === "letters" && PER_UNITS.has(after.text)) {
      // 2m/s, 5g/L: a unit, upright as cm/s is.
      piece = `\\mathrm{${token.text}}`;
      previousUnit = true;
    } else if (token.type === "letters") {
      const read = readLetters(token.text, previous, previousUnit, context);
      if (!read) return null;
      piece = read.map(part => part.latex).join("");
      variable ||= read.some(part => part.variable);
      previousUnit = read.every(part => !part.variable && part.latex.startsWith("\\mathrm"));
    } else {
      if (token.type === "number") {
        if (!/^\d+(?:\.\d+)?$/.test(token.text)) return null;
        number = true; piece = token.text;
      } else if (token.type === "operator") piece = OPERATORS[token.text];
      else if (token.type === "sign") { sign ||= token.text !== "°" && token.text !== "π"; piece = SIGNS[token.text]; }
      else if (token.type === "open") { piece = token.text === "（" ? "(" : token.text === "{" ? "\\{" : token.text; if (token.text === "{") braces++; }
      else if (token.type === "close") { piece = token.text === "）" ? ")" : token.text === "}" ? "\\}" : token.text; if (token.text === "}") braces--; }
      else if (token.type === "comma") piece = ",";
      // In a set, {x|x>0}, the bar divides.
      else if (token.type === "bar") piece = braces > 0 ? "\\mid " : "|";
      else if (token.type === "sqrt") {
        const next = tokens[index + 1];
        if (!next || next.script !== token.script) return null;
        if (next.type === "open" && next.text !== "{") {
          // √(x+1): the bar covers what the brackets held.
          const close = closing(tokens, index + 1);
          const inner = close > index + 2 ? readTokens(tokens.slice(index + 2, close), context) : null;
          if (!inner) return null;
          piece = `\\sqrt{${ROOT_OPEN}${inner.latex}${ROOT_CLOSE}}`;
          variable ||= inner.variable; number ||= inner.number;
          index = close;
        } else if (next.type === "number" || next.type === "letters") {
          // √3x is √3 times x; √ab takes both letters, as 基本不等式 writes it.
          const read = next.type === "letters" ? readLetters(next.text, token, false, { ...context, hasOperator: true }) : null;
          if (next.type === "letters" && (!read || read.some(part => !part.variable || part.latex.startsWith("\\")))) return null;
          piece = `\\sqrt{${read ? read.map(part => part.latex).join("").trim() : next.text}}`;
          variable ||= next.type === "letters"; number ||= next.type === "number";
          index++;
        } else return null;
        sign = true;
      }
      if (token.type !== "space" && !(token.type === "operator" && token.text === "/")) previousUnit = false;
    }
    if (token.script) {
      // An exponent or index goes with what comes before it, as one group; spaces typed in it, “n - 1”, are only spacing.
      if (token.type === "space" && latex) continue;
      const group = token.script === "sup" ? "^" : "_";
      if (!latex || token.type === "space") return null;
      latex = previous?.script === token.script && new RegExp(`\\${group}\\{[^{}]*\\}$`).test(latex) ? `${latex.slice(0, -1)}${piece.trim()}}` : `${latex}${group}{${piece.trim()}}`;
    } else latex += piece;
    if (token.type !== "space") previous = token;
  }
  return { latex, variable, number, sign };
}

/** A formula, and the same with a root's brackets kept, to check it against the characters it replaces. */
type Reading = { latex: string; check: string } | null;

/** The formula for a run of tokens, or null when it is not clearly mathematics. */
function readRun(tokens: readonly Token[], context: { before: string; after: string; nextToMath: boolean; continues: boolean; place: Place; atStart: boolean; paper: Paper }): Reading {
  const hasOperator = tokens.some(token => token.type === "operator" && RELATIONS.has(token.text) || token.type === "sign" && token.text !== "π" || token.type === "sqrt");
  const words = tokens.filter(token => token.type === "letters");
  const onlyLetters = tokens.every(token => token.type === "letters" || token.type === "space");
  // Letters that name choices: “故选A”, “A、正确”, and an answer of letters.
  if (onlyLetters && words.length === 1 && /^[A-H]{1,4}$/.test(words[0].text)) {
    const labels = context.place.choiceLabels;
    if (labels && context.place.region === "answer" && [...words[0].text].every(letter => labels.has(letter))) return null;
    if (words[0].text.length === 1 && (/(?:选|选项|答案|答|排除|故选|应选)\s*[:：]?\s*$/.test(context.before) || /^\s*[:：、.．]?\s*(?:选项|项|正确|错误|不正确|符合|不符合|说法)/.test(context.after))) return null;
    if (labels && context.place.region !== "stem" && context.atStart && /^\s*[、:：]/.test(context.after)) return null;
    // “A．2  B．3”: choices not yet set as options.
    if (words[0].text.length === 1 && /(?:^|\s)$/.test(context.before) && /^[.．]/.test(context.after)) return null;
  }
  // “长为5m”: a number and a unit letter alone are a measure, as likely as a coefficient and a letter.
  if (tokens.length === 2 && tokens[0].type === "number" && tokens[1].type === "letters" && /^[mgtshL]$/.test(tokens[1].text) && !tokens[1].script) return null;
  // 第II卷, A卷: section names.
  if (onlyLetters && words.length === 1 && (/^[IVX]+$/.test(words[0].text) && /第\s*$/.test(context.before) || /^\s*[卷版型]/.test(context.after))) return null;
  // A letter among English words is a word too.
  if (onlyLetters && words.length === 1 && (/[A-Za-z]\s+$/.test(context.before) || /^\s+[A-Za-z]/.test(context.after))) return null;
  // Absolute value bars come in pairs; a bar inside a set's braces divides it.
  let braces = 0, bars = 0;
  for (const token of tokens) { braces += token.text === "{" ? 1 : token.text === "}" ? -1 : 0; if (token.type === "bar" && !braces) bars++; }
  if (bars % 2) return null;
  const parts = readTokens(tokens, { hasOperator, vertices: VERTICES_BEFORE.test(context.before), paper: context.paper });
  if (!parts) return null;
  // Numbers alone stay text, unless they carry on a formula beside them (“$AB$=3”) or go with a geometry sign.
  if (!parts.variable && !(parts.sign && (parts.number || context.nextToMath)) && !(context.continues && parts.number)) return null;
  const latex = parts.latex.replace(/\s+/g, " ").trim();
  return { latex: latex.replace(/[\u0001\u0002]/g, ""), check: latex.replace(/\u0001/g, "(").replace(/\u0002/g, ")") };
}

/** Whether a character may be part of typed mathematics, given the brackets open so far. */
function mathCharacter(char: Char, depth: number, wideParen: boolean): boolean {
  const c = char.char;
  if (char.script) return isLetter(c) || isDigit(c) || c in OPERATORS || c === "(" || c === ")" || c === " ";
  return isLetter(c) || isDigit(c) || c in OPERATORS || c in SIGNS || c === "√" || c === "(" || c === ")" || c === "[" || c === "]" || c === "{" || c === "}"
    || c === "." || c === " " || c === "|" || c === "," && depth > 0 || wideParen;
}

/** Full-width brackets that are a function's or a point's own: “f（x）”, “A（1，2）”, right after a letter and holding only mathematics. */
function wideParens(chars: readonly Char[]): Set<number> {
  const kept = new Set<number>();
  for (let open = 1; open < chars.length; open++) {
    if (chars[open].char !== "（" || !isLetter(chars[open - 1].char)) continue;
    const close = chars.findIndex((char, index) => index > open && char.char === "）");
    const inside = chars.slice(open + 1, close);
    if (close > open + 1 && inside.some(char => char.char.trim()) && inside.every(char => mathCharacter(char, 1, false))) { kept.add(open); kept.add(close); }
  }
  return kept;
}

function trimRun(tokens: Token[], context: { mathBefore: boolean; mathAfter: boolean }): Token[] {
  let start = 0, end = tokens.length;
  const skip = () => {
    while (start < end && tokens[start].type === "space") start++;
    while (end > start && tokens[end - 1].type === "space") end--;
  };
  skip();
  // A subquestion's number at the start, “(1)”, stays as it is.
  if (tokens[start]?.type === "open" && tokens[start + 1]?.type === "number" && tokens[start + 2]?.type === "close") { start += 3; skip(); }
  for (let changed = true; changed && start < end;) {
    changed = false;
    // An operator at either end belongs to a formula beside it, or to nothing.
    const unary = (tokens[start].text === "-" || tokens[start].text === "+") && ["letters", "number", "open", "sqrt", "sign"].includes(tokens[start + 1]?.type ?? "");
    if (tokens[start].type === "operator" && !context.mathBefore && !unary) { start++; changed = true; skip(); }
    if (end > start && tokens[end - 1].type === "operator" && !context.mathAfter && !PRIMES.has(tokens[end - 1].text)) { end--; changed = true; skip(); }
  }
  return tokens.slice(start, end);
}

/**
 * Splits a run at the brackets that open or close outside it, which stay text: “AB(2分)” keeps “(2” as text, and
 * “AB(2x+1=3，见图)” is AB and 2x+1=3.
 */
function splitAtLooseBrackets(tokens: Token[]): Token[][] {
  const loose = new Set<number>(), opened: number[] = [];
  tokens.forEach((token, index) => {
    if (token.type === "open") opened.push(index);
    else if (token.type === "close") { if (opened.length) opened.pop(); else loose.add(index); }
  });
  for (const index of opened) loose.add(index);
  if (!loose.size) return [tokens];
  const runs: Token[][] = [[]];
  tokens.forEach((token, index) => { if (loose.has(index)) runs.push([]); else runs[runs.length - 1].push(token); });
  return runs.filter(run => run.length);
}

/**
 * Splits a run where a space stands between two things to be multiplied: “AB CD” is two runs, not ABCD. A function
 * and what it is of stay together: “sin 30°”, “f (x)”.
 */
function splitAtWordSpaces(tokens: Token[]): Token[][] {
  const runs: Token[][] = [[]];
  const operand = (token: Token | undefined, side: "left" | "right") => !!token && (token.type === "letters" || token.type === "number" || token.type === (side === "left" ? "close" : "open"));
  const applied = (index: number) => {
    const left = tokens[index - 1], right = tokens[index + 1];
    return left?.type === "letters" && (FUNCTIONS.includes(left.text) || /^[A-Za-z]$/.test(left.text) && right?.type === "open" && closing(tokens, index + 1) >= 0);
  };
  tokens.forEach((token, index) => {
    if (token.type === "space" && operand(tokens[index - 1], "left") && operand(tokens[index + 1], "right") && !applied(index)) runs.push([]);
    else runs[runs.length - 1].push(token);
  });
  return runs;
}

/** The characters as typed, read for the check: the minus, ring and primes as a formula writes them. */
const typed = (chars: readonly Char[]) => chars.map(char => char.char === "′" ? "'" : char.char === "″" ? "''" : char.char).join("");

/** A formula ending in something that takes a right-hand side, and one starting with something that takes a left. */
const TAKES_RIGHT = /(?:[=+\-<>:/,]|\\(?:angle|triangle|odot|perp|parallel|cong|backsim|times|div|cdot|pm|le|ge|ne|approx|in|notin|subseteq|subset|supseteq|supset|cap|cup|to|mid))$/;
const TAKES_LEFT = /^(?:[=+\-<>:/^_']|\\(?:perp|parallel|cong|backsim|times|div|cdot|pm|le|ge|ne|approx|in|notin|subseteq|subset|supseteq|supset|cap|cup|to|mid)(?![A-Za-z]))/;

/** Writes a paragraph's plain typed mathematics as formulas; how many places changed. */
function writeParagraph(content: Inline[], place: Place, paper: Paper, validLatex: (latex: string) => boolean): { content: Inline[]; written: number } {
  const items: Item[] = [];
  for (const node of content) {
    if (node.type === "text" && (node.marks ?? []).every(mark => LOOSE_MARKS.has(mark.type))) {
      const script: Script = node.marks?.some(mark => mark.type === "superscript") ? "sup" : node.marks?.some(mark => mark.type === "subscript") ? "sub" : "";
      for (const raw of node.text ?? "") {
        const up = SUPERSCRIPTS.indexOf(raw), down = SUBSCRIPTS.indexOf(raw);
        const char = up >= 0 ? String(up) : down >= 0 ? String(down) : narrow(raw);
        items.push({ kind: "char", value: { char, raw, script: up >= 0 ? "sup" : down >= 0 ? "sub" : script, ...(node.marks?.length ? { marks: node.marks } : {}) } });
      }
    } else items.push({ kind: "node", node });
  }
  // “A（1，2）”, “(x，y)”, “{1，2，3}”: a full-width comma between simple terms in brackets is a coordinate's or a set's;
  // between equations, “(AB=2，CD=3)”, it stays the paper's comma.
  items.forEach((item, open) => {
    if (item.kind !== "char" || !["(", "（", "[", "{"].includes(item.value.char)) return;
    const commas: Char[] = [];
    let close = open + 1;
    for (; close < items.length; close++) {
      const inner = items[close];
      if (inner.kind !== "char" || [")", "）", "]", "}"].includes(inner.value.char)) break;
      if (inner.value.raw === "，") commas.push(inner.value);
      else if (!SIMPLE_TERM.test(inner.value.char) && inner.value.char !== ",") return;
    }
    const closing = items[close];
    if (closing?.kind === "char" && [")", "）", "]", "}"].includes(closing.value.char)) for (const comma of commas) comma.char = ",";
  });
  // “AB：CD=2：3”: a full-width colon between letters or digits is a ratio, not the colon after “解”.
  items.forEach((item, index) => {
    if (item.kind !== "char" || item.value.raw !== "：") return;
    const near = (other: Item | undefined) => other?.kind === "char" && /^[A-Za-z0-9]$/.test(other.value.char);
    if (near(items[index - 1]) && near(items[index + 1])) item.value.char = ":";
  });
  const text = items.map(item => item.kind === "char" ? item.value.char : "￼").join("");
  const formulas = new Map<number, { end: number; latex: string }>();
  let written = 0;
  for (let start = 0; start < items.length;) {
    if (items[start].kind !== "char") { start++; continue; }
    let end = start;
    while (end < items.length && items[end].kind === "char") end++;
    const chars = items.slice(start, end).map(item => (item as { value: Char }).value);
    const wide = wideParens(chars);
    for (let from = 0; from < chars.length;) {
      let depth = 0, to = from;
      while (to < chars.length && mathCharacter(chars[to], depth, wide.has(to)) && (chars[to].char !== "." || isDigit(chars[to - 1]?.char ?? "") && isDigit(chars[to + 1]?.char ?? ""))) {
        const c = chars[to].char;
        depth += OPENS.has(c) ? 1 : CLOSES.has(c) ? -1 : 0;
        to++;
      }
      if (to === from) { from++; continue; }
      const runChars = chars.slice(from, to);
      const tokens = tokenize(runChars);
      // Offsets of each token in the run, to map the kept tokens back to characters.
      const offsets: number[] = [];
      tokens.reduce((offset, token) => { offsets.push(offset); return offset + token.text.length; }, 0);
      for (const part of splitAtWordSpaces(tokens).flatMap(splitAtLooseBrackets)) {
        if (!part.length) continue;
        const partStart = offsets[tokens.indexOf(part[0])];
        const partEnd = offsets[tokens.indexOf(part[part.length - 1])] + part[part.length - 1].text.length;
        const absolute = (offset: number) => start + from + offset;
        const objectAt = (index: number) => items[index]?.kind === "node" ? (items[index] as { node: Inline }).node : undefined;
        const neighbour = (index: number, step: number) => {
          while (items[index]?.kind === "char" && (items[index] as { value: Char }).value.char === " ") index += step;
          return objectAt(index);
        };
        const mathBefore = neighbour(absolute(partStart) - 1, -1)?.type === "mathInline";
        const after = neighbour(absolute(partEnd), 1);
        const kept = trimRun(part, { mathBefore, mathAfter: after?.type === "mathInline" || after?.type === "blank" });
        if (!kept.length) continue;
        const keptStart = absolute(offsets[tokens.indexOf(kept[0])]);
        const keptEnd = absolute(offsets[tokens.indexOf(kept[kept.length - 1])] + kept[kept.length - 1].text.length);
        const reading = readRun(kept, {
          before: text.slice(0, keptStart), after: text.slice(keptEnd),
          nextToMath: neighbour(keptStart - 1, -1)?.type === "mathInline" || neighbour(keptEnd, 1)?.type === "mathInline",
          continues: kept[0].type === "operator" && neighbour(keptStart - 1, -1)?.type === "mathInline" || kept[kept.length - 1].type === "operator" && neighbour(keptEnd, 1)?.type === "mathInline",
          place, atStart: !text.slice(0, keptStart).trim(), paper
        });
        if (!reading || !validLatex(reading.latex)) continue;
        const original = typed(items.slice(keptStart, keptEnd).map(item => (item as { value: Char }).value));
        if (requirementContent(original) !== requirementContent(`$${reading.check.replace(FUNCTION_COMMAND, "$1")}$`)) continue;
        formulas.set(keptStart, { end: keptEnd, latex: reading.latex });
        written++;
      }
      from = to;
    }
    start = end;
  }
  if (!written) return { content, written };
  // Rebuilt: characters left as text keep their marks; each new formula takes the place of its characters.
  const next: Inline[] = [];
  const created = new Set<Inline>(), madeText = new Set<Inline>();
  for (let index = 0; index < items.length;) {
    const formula = formulas.get(index);
    if (formula) {
      const node = { type: "mathInline", attrs: { latex: formula.latex } };
      created.add(node); next.push(node); index = formula.end; continue;
    }
    const item = items[index++];
    if (item.kind === "node") { next.push(item.node); continue; }
    const previous = next[next.length - 1];
    const marks = item.value.marks;
    if (previous && madeText.has(previous) && JSON.stringify(previous.marks ?? []) === JSON.stringify(marks ?? [])) previous.text += item.value.raw;
    else {
      const node = { type: "text", text: item.value.raw, ...(marks?.length ? { marks: structuredClone(marks) } : {}) };
      madeText.add(node); next.push(node);
    }
  }
  // A formula written next to one already there joins it: “△” and $ABC$ read as one, also with a space between
  // where one side takes the other (“$AB$ =3”), but not two names a space keeps apart.
  for (let index = next.length - 1; index > 0; index--) {
    const right = next[index];
    const spaced = next[index - 1]?.type === "text" && madeText.has(next[index - 1]) && !next[index - 1].text!.trim() && index > 1;
    const left = spaced ? next[index - 2] : next[index - 1];
    if (left.type !== "mathInline" || right.type !== "mathInline" || !created.has(left) && !created.has(right)) continue;
    const leftLatex = String(left.attrs!.latex).trim(), rightLatex = String(right.attrs!.latex).trim();
    if (spaced && !TAKES_RIGHT.test(leftLatex) && !TAKES_LEFT.test(rightLatex)) continue;
    const latex = `${leftLatex}${/\\[A-Za-z]+$/.test(leftLatex) ? " " : ""}${rightLatex}`;
    if (!validLatex(latex)) continue;
    const joined = { type: "mathInline", attrs: { latex } };
    created.add(joined);
    next.splice(spaced ? index - 2 : index - 1, spaced ? 3 : 2, joined);
    if (spaced) index--;
  }
  // Spaces between a new formula and Chinese go: the paper leaves room around every formula by itself.
  const chinese = (char: string | undefined) => !!char && /[\p{Script=Han}，。、；：？！“”‘’（）《》【】]/u.test(char);
  next.forEach((node, index) => {
    if (node.type !== "text" || !node.text) return;
    if (created.has(next[index - 1]) && chinese(node.text.trimStart()[0])) node.text = node.text.trimStart();
    if (created.has(next[index + 1]) && chinese(node.text.trimEnd().at(-1))) node.text = node.text.trimEnd();
  });
  return { content: next.filter(node => node.type !== "text" || node.text), written };
}

/**
 * Units after a number in a formula, italic as a formula sets letters: $AB=12cm$, $v=2cm/s$, $v=12m/s$, $x(cm/s)$. A
 * single m or g is a unit only before “/”: $2m+1$ and $8m^3$ are letters.
 */
const FORMULA_UNIT = /(\d)(\s*(?:\\[,;: ]|~)?\s*)((?:cm|mm|km|dm|kg|mg|mL|ml)(?:\s*\/\s*(?:s|h|min|L))?|(?:m|g)\s*\/\s*(?:s|h|min|L))(?![A-Za-z])/g;
/** Groups whose letters are upright text already, which units inside are left in. */
const TEXT_GROUP = /\\(?:text|textrm|textit|textbf|mathrm|mathit|mathbf|mathsf|operatorname|mbox)\s*\{/g;

/** Applies `change` to the parts of a formula outside text groups, and `group` to the groups. */
function outsideTextGroups(latex: string, change: (part: string) => string, group = (text: string) => text): string {
  let result = "", from = 0;
  for (const match of latex.matchAll(TEXT_GROUP)) {
    if (match.index! < from) continue;
    let depth = 0, end = match.index! + match[0].length - 1;
    for (; end < latex.length; end++) {
      // \{ and \} are braces printed, not a group's.
      if (latex[end] === "\\") { end++; continue; }
      depth += latex[end] === "{" ? 1 : latex[end] === "}" ? -1 : 0;
      if (!depth) break;
    }
    result += change(latex.slice(from, match.index)) + group(latex.slice(match.index, end + 1));
    from = end + 1;
  }
  return result + change(latex.slice(from));
}
/** A unit alone in brackets, as a quantity names its unit: $S(cm^{2})$, $v(m/s)$; a single letter, $t(s)$, may be a name. */
const FORMULA_UNIT_IN_BRACKETS = /\((\s*)((?:cm|mm|km|dm|kg|mg|mL|ml)|(?:cm|mm|km|dm|m)\s*\/\s*(?:s|h|min)|(?:g|kg|mg)\s*\/\s*(?:L|mL)|(?:cm|mm|km|dm|m)\^(?:[23]|\{\s*[23]\s*\}))(\s*)\)/g;

/** A formula with its units upright, as the units written as text are; null when nothing changes. */
function uprightUnits(latex: string): string | null {
  const unit = (text: string) => `\\mathrm{${text.replace(/\s+/g, "")}}`;
  const next = outsideTextGroups(latex, part => part
    .replace(FORMULA_UNIT, (_, digit: string, gap: string, name: string) => `${digit}${gap}${unit(name)}`)
    .replace(FORMULA_UNIT_IN_BRACKETS, (_, before: string, name: string, after: string) => {
      const power = /\^(?:\d|\{\s*\d\s*\})$/.exec(name);
      return `(${before}${power ? `${unit(name.slice(0, power.index))}${power[0]}` : unit(name)}${after})`;
    }));
  return next === latex ? null : next;
}

/** The letter groups a formula uses as names: PM and AB in “PM\perp AB”. */
function formulaNames(latex: string, names: Set<string>) {
  // \text{PM2.5} and \mathrm{GDP} are words, not names.
  const letters = outsideTextGroups(latex, part => part, () => " ");
  for (const name of letters.replace(/\\[A-Za-z]+/g, " ").match(/[A-Z]{2,5}/g) ?? []) names.add(name);
}

function walkPaper(document: ChalkLeeDocument, paragraph: (node: { content: Inline[] }, place: Place) => void, formula: (node: Inline) => void) {
  const visit = (node: any, place: Place) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "heading") return;
    if (node.type === "blockMath") { formula(node); return; }
    if (node.type === "paragraph") {
      if (!Array.isArray(node.content) || !node.content.length) return;
      for (const child of node.content) if (child.type === "mathInline") formula(child);
      paragraph(node, place);
      return;
    }
    let next = place;
    if (node.type === "question" || node.type === "questionGroup") {
      const options = (node.content ?? []).find((child: any) => child.type === "optionGroup")?.content ?? [];
      next = { region: "stem", choiceLabels: options.length >= 2 ? new Set(options.map((option: any) => String(option.attrs?.label ?? "").trim()).filter(Boolean)) : null };
    } else if (node.type === "questionAnswer") next = { ...place, region: "answer" };
    else if (node.type === "questionAnalysis") next = { ...place, region: "analysis" };
    else if (["questionStem", "questionMaterial", "option"].includes(node.type)) next = { ...place, region: "stem" };
    for (const child of node.content ?? []) visit(child, next);
  };
  for (const node of document.content.content) visit(node, { region: "body", choiceLabels: null });
}

/**
 * Writes the plain typed mathematics of a mathematics paper as formulas, and the units in its formulas upright, in
 * place; how many places changed. Headings keep their text. `validLatex` says whether a formula can be shown.
 */
export function writePlainMathAsFormulas(document: ChalkLeeDocument, validLatex: (latex: string) => boolean): number {
  let written = 0;
  walkPaper(document, () => {}, node => {
    const latex = typeof node.attrs?.latex === "string" ? uprightUnits(node.attrs.latex) : null;
    if (latex && validLatex(latex) && requirementContent(`$${latex}$`) === requirementContent(`$${node.attrs!.latex}$`)) { node.attrs!.latex = latex; written++; }
  });
  // Names come from the formulas already there and from those the paper's own operators make (PM in “PM⊥AB”), so the
  // same letters elsewhere (“连接PM”) are names too, not the abbreviation.
  const names = new Set<string>();
  walkPaper(document, (node, place) => {
    for (const child of writeParagraph(node.content, place, { names }, validLatex).content) if (child.type === "mathInline") formulaNames(String(child.attrs?.latex ?? ""), names);
  }, node => formulaNames(String(node.attrs?.latex ?? ""), names));
  walkPaper(document, (node, place) => {
    const result = writeParagraph(node.content, place, { names }, validLatex);
    if (result.written) { node.content = result.content; written += result.written; }
  }, () => {});
  return written;
}

/** Words of mathematics, and of the sciences whose letters are often units (m, s, g), to tell a paper's subject by. */
const MATHEMATICS_WORDS = /三角形|四边形|平行四边形|矩形|菱形|正方形|梯形|多边形|全等|相似三角形|勾股|角平分线|垂直平分线|中位线|圆心|半径|直径|切线|扇形|弧长|一次函数|二次函数|反比例函数|函数|抛物线|对称轴|坐标系|象限|数轴|方程组|方程|不等式|解集|因式分解|多项式|单项式|整式|分式|根式|二次根式|实数|有理数|无理数|绝对值|相反数|互为倒数|平方根|立方根|概率|平均数|中位数|众数|方差|子集|交集|并集|补集|空集|数列|等差数列|等比数列|向量|导数|对数|指数函数|正弦|余弦|正切|定义域|值域|单调递增|单调递减|单调性|奇函数|偶函数|椭圆|双曲线|射线|线段|对顶角|同位角|内错角|同旁内角|圆柱|圆锥|棱柱|棱锥|求证|化简求值|合并同类项|通分|约分/g;
const SCIENCE_WORDS = /电流|电压|电阻|电路|电功|功率|焦耳|欧姆|牛顿|压强|浮力|密度|重力|摩擦力|加速度|动能|势能|机械能|磁场|电磁|透镜|折射|比热容|内能|热量|化学|元素|分子|原子|离子|化合物|溶液|溶质|氧化|还原|催化剂|摩尔|试管|烧杯|实验装置|细胞|基因|蛋白质|光合作用|生态/g;

/**
 * Whether a paper is a mathematics paper: by the subject it names (`named`), or, naming none (八下期中复习.docx), by its
 * words: many of mathematics and few of the sciences.
 */
export function isMathematicsPaper(document: ChalkLeeDocument, named: string | null): boolean {
  if (named) return named === "数学";
  const textOf = (node: any): string => node.text ?? (node.content ?? []).map(textOf).join("\n");
  const text = textOf(document.content);
  const distinct = (pattern: RegExp) => new Set(text.match(pattern) ?? []).size;
  const mathematics = distinct(MATHEMATICS_WORDS), science = distinct(SCIENCE_WORDS);
  return mathematics >= 3 && 2 * mathematics >= 3 * science;
}
