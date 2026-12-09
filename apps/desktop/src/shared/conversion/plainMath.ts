import type { ChalkLeeDocument } from "@chalklee/format";
import { requirementContent } from "./requirements";

/**
 * A mathematics paper often writes part of its mathematics as formulas and part as plain typed text: “在矩形ABCD中，
 * AE=AD=2” beside “在菱形 $ABCD$ 中，$AC=24$”. Letters then stand upright in one place and slanted in the next, point
 * names in the text differ from those in the formulas and the figures. Converting such a paper, the program writes
 * the plain typed mathematics as formulas too, as a teacher's 转换要求 “数学式写成行内公式” asks, without a model.
 *
 * Only what is clearly mathematics changes: point names and single letters, letters with operators, and the
 * geometry signs (∠ △ ⊥ ∥ ≌). Units stay upright text (“2cm/s”), as do counted numbers (题号、年份、分值), the
 * letters that name a choice (“故选A”, “A、正确”), English words and abbreviations (“GDP”, “PM2.5”) and roman
 * section numbers (“第II卷”). Every change keeps the characters as they were, checked the same way as the edits
 * made by the 转换要求; one that would not is left as text.
 */

type Mark = { type: string; attrs?: unknown };
type Inline = { type: string; text?: string; marks?: Mark[]; attrs?: Record<string, any> };
type Script = "" | "sup" | "sub";
type Char = { char: string; raw: string; script: Script; marks?: Mark[] };
type Item = { kind: "char"; value: Char } | { kind: "node"; node: Inline };
type Region = "body" | "stem" | "answer" | "analysis";
interface Place { region: Region; choiceLabels: ReadonlySet<string> | null }

/** Text with these marks only may become a formula: letters slanted by hand and their exponents and indices. */
const LOOSE_MARKS = new Set(["italic", "superscript", "subscript"]);

const OPERATORS: Record<string, string> = {
  "=": "=", "+": "+", "-": "-", "<": "<", ">": ">", "/": "/", "×": "\\times ", "÷": "\\div ", "·": "\\cdot ", "±": "\\pm ",
  "≤": "\\le ", "≥": "\\ge ", "≠": "\\ne ", "≈": "\\approx ", "'": "'", "′": "'", "″": "''"
};
const RELATIONS = new Set(["=", "<", ">", "≤", "≥", "≠", "≈"]);
const SIGNS: Record<string, string> = {
  "∠": "\\angle ", "△": "\\triangle ", "⊙": "\\odot ", "⊥": "\\perp ", "∥": "\\parallel ", "≌": "\\cong ", "∽": "\\backsim ",
  "°": "^{\\circ}", "π": "\\pi "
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
/** Abbreviations a word problem may use, which are not point names unless an operator makes them so. */
const ABBREVIATIONS = new Set(["AI", "APP", "ATM", "BMI", "CCTV", "CEO", "CPI", "CPU", "DIY", "DNA", "GDP", "GPS", "HIV", "ID", "IQ", "KTV", "LED", "MBA", "NBA", "OK", "PK", "PM", "PPT", "QQ", "RNA", "SUV", "TV", "UFO", "USB", "VIP", "VR", "WIFI", "WHO"]);
/** Short English words, which a paper writes as words rather than as a product of letters. */
const ENGLISH = new Set(["am", "an", "as", "at", "be", "by", "do", "go", "he", "if", "in", "is", "it", "me", "my", "no", "of", "ok", "on", "or", "so", "to", "up", "us", "we",
  "the", "and", "for", "not", "are", "was", "you", "can", "but", "has", "had", "all", "any", "one", "two", "six", "ten", "yes", "how", "why", "who", "its", "our", "out", "see", "say", "get", "got", "let", "may", "new", "now", "old", "put", "run", "set", "use", "way", "big", "top", "day", "boy", "cat", "dog", "pen", "box", "bag", "bus", "car", "cup", "his", "her", "she", "him"]);
const WIDE_ASCII = /[０-９Ａ-Ｚａ-ｚ＋－＝＜＞／]/;
/** Exponents and indices typed as characters of their own: x², a₁. */
const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹", SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉";

/** The character a paper means: full-width letters and digits as ASCII, the minus and ring above as − and °. */
const narrow = (char: string) => WIDE_ASCII.test(char) ? String.fromCharCode(char.charCodeAt(0) - 0xfee0) : char === "−" ? "-" : char === "˚" ? "°" : char;
const isLetter = (char: string) => /[A-Za-z]/.test(char) || char in GREEK;
const isDigit = (char: string) => /[0-9]/.test(char);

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
      : char === "√" ? "sqrt" : char === "|" ? "bar" : char === "(" || char === "[" || char === "（" ? "open" : char === ")" || char === "]" || char === "）" ? "close" : char === "," ? "comma" : "space";
    // Greek letters and signs stand alone; Latin letters and digits run on.
    if (last && last.type === type && last.script === script && (type === "number" || type === "space" || type === "letters" && !(char in GREEK) && !(last.text.at(-1)! in GREEK))) last.text += char;
    else tokens.push({ type, text: char, script } as Token);
  }
  return tokens;
}

type Reading = { latex: string; variable: boolean } | null;

/** What a run of letters is: a function, a unit, point names or a product of letters; null when it is a word. */
function readLetters(text: string, before: Token | undefined, beforeUnit: boolean, hasOperator: boolean): { latex: string; variable: boolean }[] | null {
  if (text in GREEK) return [{ latex: GREEK[text], variable: true }];
  if (UNITS.has(text) || before?.type === "operator" && before.text === "/" && beforeUnit && PER_UNITS.has(text)) return [{ latex: `\\mathrm{${text}}`, variable: false }];
  if (text === "Rt") return [{ latex: "\\mathrm{Rt}", variable: false }];
  const fn = FUNCTIONS.find(name => text.startsWith(name) && (text.length === name.length || /^[A-Z]+$|^[a-z]$/.test(text.slice(name.length))));
  if (fn) {
    const rest = text.slice(fn.length);
    return [{ latex: `\\${fn} `, variable: true }, ...(rest ? [{ latex: rest, variable: true }] : [])];
  }
  if (/^[A-Z]{1,5}$/.test(text)) return ABBREVIATIONS.has(text) && !hasOperator ? null : [{ latex: text, variable: true }];
  if (/^[a-z]$/.test(text)) return [{ latex: text, variable: true }];
  if (/^[a-z]{2,3}$/.test(text)) return ENGLISH.has(text) ? null : [{ latex: text, variable: true }];
  return null;
}

/** The formula for a run of tokens, or null when it is not clearly mathematics. */
function readRun(tokens: readonly Token[], context: { before: string; after: string; nextToMath: boolean; continues: boolean; place: Place; atStart: boolean }): Reading {
  const hasOperator = tokens.some(token => token.type === "operator" && RELATIONS.has(token.text) || token.type === "sign" && token.text !== "π" || token.type === "sqrt");
  const words = tokens.filter(token => token.type === "letters");
  const onlyLetters = tokens.every(token => token.type === "letters" || token.type === "space");
  // Letters that name choices: “故选A”, “A、正确”, and an answer of letters.
  if (onlyLetters && words.length === 1 && /^[A-H]{1,4}$/.test(words[0].text)) {
    const labels = context.place.choiceLabels;
    if (labels && context.place.region === "answer" && [...words[0].text].every(letter => labels.has(letter))) return null;
    if (words[0].text.length === 1 && (/(?:选|选项|答案|答|排除|故选|应选)\s*[:：]?\s*$/.test(context.before) || /^\s*(?:选项|项|正确|错误|不正确|符合|不符合)/.test(context.after))) return null;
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
  // Absolute value bars come in pairs.
  if (tokens.filter(token => token.type === "bar").length % 2) return null;
  let latex = "", variable = false, number = false, sign = false, previous: Token | undefined, previousUnit = false;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    let piece = "";
    if (token.type === "letters") {
      const read = readLetters(token.text, previous, previousUnit, hasOperator);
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
      else if (token.type === "open") piece = token.text === "（" ? "(" : token.text;
      else if (token.type === "close") piece = token.text === "）" ? ")" : token.text;
      else if (token.type === "comma") piece = ",";
      else if (token.type === "bar") piece = "|";
      else if (token.type === "sqrt") {
        const next = tokens[index + 1];
        if (!next || next.script !== token.script || next.type !== "number" && !(next.type === "letters" && next.text.length === 1)) return null;
        const read = next.type === "letters" ? readLetters(next.text, token, false, true) : null;
        piece = `\\sqrt{${read ? read[0].latex.trim() : next.text}}`;
        variable ||= next.type === "letters"; number ||= next.type === "number"; sign = true;
        index++;
      }
      if (token.type !== "space" && !(token.type === "operator" && token.text === "/")) previousUnit = false;
    }
    if (token.script) {
      // An exponent or index goes with what comes before it, as one group.
      const group = token.script === "sup" ? "^" : "_";
      if (!latex || token.type === "space") return null;
      latex = previous?.script === token.script && new RegExp(`\\${group}\\{[^{}]*\\}$`).test(latex) ? `${latex.slice(0, -1)}${piece.trim()}}` : `${latex}${group}{${piece.trim()}}`;
    } else latex += piece;
    if (token.type !== "space") previous = token;
  }
  // Numbers alone stay text, unless they carry on a formula beside them (“$AB$=3”) or go with a geometry sign.
  if (!variable && !(sign && (number || context.nextToMath)) && !(context.continues && number)) return null;
  return { latex: latex.replace(/\s+/g, " ").trim(), variable };
}

/** Whether a character may be part of typed mathematics, given the parentheses open so far. */
function mathCharacter(char: Char, depth: number, wideParen: boolean): boolean {
  const c = char.char;
  if (char.script) return isLetter(c) || isDigit(c) || c in OPERATORS || c === "(" || c === ")";
  return isLetter(c) || isDigit(c) || c in OPERATORS || c in SIGNS || c === "√" || c === "(" || c === ")" || c === "[" || c === "]" || c === "." || c === " "
    || c === "|" || c === "," && depth > 0 || wideParen;
}

/** Full-width brackets that are a function's or a point's own: “f（x）”, right after a letter and holding only mathematics. */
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
    if (end > start && tokens[end - 1].type === "operator" && !context.mathAfter && tokens[end - 1].text !== "'" && tokens[end - 1].text !== "′") { end--; changed = true; skip(); }
    let depth = 0, lowest = 0;
    for (const token of tokens.slice(start, end)) { depth += token.type === "open" ? 1 : token.type === "close" ? -1 : 0; lowest = Math.min(lowest, depth); }
    if (lowest < 0 && end > start && tokens[end - 1].type === "close") { end--; changed = true; skip(); }
    else if (depth > 0 && tokens[start]?.type === "open") { start++; changed = true; skip(); }
  }
  return tokens.slice(start, end);
}

/** Splits a run where a space stands between two things to be multiplied: “AB CD” is two runs, not ABCD. */
function splitAtWordSpaces(tokens: Token[]): Token[][] {
  const runs: Token[][] = [[]];
  const operand = (token: Token | undefined, side: "left" | "right") => !!token && (token.type === "letters" || token.type === "number" || token.type === (side === "left" ? "close" : "open"));
  tokens.forEach((token, index) => {
    if (token.type === "space" && operand(tokens[index - 1], "left") && operand(tokens[index + 1], "right")) runs.push([]);
    else runs[runs.length - 1].push(token);
  });
  return runs;
}

/** The characters as typed, read for the check: the minus, ring and primes as a formula writes them. */
const typed = (chars: readonly Char[]) => chars.map(char => char.char === "′" ? "'" : char.char === "″" ? "''" : char.char).join("");

/** Writes a paragraph's plain typed mathematics as formulas; how many places changed. */
function writeParagraph(content: Inline[], place: Place, validLatex: (latex: string) => boolean): { content: Inline[]; written: number } {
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
        depth += c === "(" || c === "[" || c === "（" ? 1 : c === ")" || c === "]" || c === "）" ? -1 : 0;
        to++;
      }
      if (to === from) { from++; continue; }
      const runChars = chars.slice(from, to);
      const tokens = tokenize(runChars);
      // Offsets of each token in the run, to map the kept tokens back to characters.
      const offsets: number[] = [];
      tokens.reduce((offset, token) => { offsets.push(offset); return offset + token.text.length; }, 0);
      for (const part of splitAtWordSpaces(tokens)) {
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
          place, atStart: !text.slice(0, keptStart).trim()
        });
        if (!reading || !validLatex(reading.latex)) continue;
        const original = typed(items.slice(keptStart, keptEnd).map(item => (item as { value: Char }).value));
        if (requirementContent(original) !== requirementContent(`$${reading.latex.replace(FUNCTION_COMMAND, "$1")}$`)) continue;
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
  // A formula written next to one already there joins it: “△” and $ABC$ read as one.
  for (let index = next.length - 1; index > 0; index--) {
    const left = next[index - 1], right = next[index];
    if (left.type !== "mathInline" || right.type !== "mathInline" || !created.has(left) && !created.has(right)) continue;
    const latex = `${left.attrs!.latex}${/\\[A-Za-z]+$/.test(left.attrs!.latex) ? " " : ""}${right.attrs!.latex}`;
    if (!validLatex(latex)) continue;
    const joined = { type: "mathInline", attrs: { latex } };
    created.add(joined);
    next.splice(index - 1, 2, joined);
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
 * Writes the plain typed mathematics of a mathematics paper as formulas, in place; how many places changed. Headings
 * keep their text. `validLatex` says whether a formula can be shown.
 */
export function writePlainMathAsFormulas(document: ChalkLeeDocument, validLatex: (latex: string) => boolean): number {
  let written = 0;
  const visit = (node: any, place: Place) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "heading") return;
    if (node.type === "paragraph") {
      if (!Array.isArray(node.content) || !node.content.length) return;
      const result = writeParagraph(node.content, place, validLatex);
      if (result.written) { node.content = result.content; written += result.written; }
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
  return written;
}
