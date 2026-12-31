const chemistry = /\\(?:ce|pu)\s*\{/g;

/** The index of the brace closing a group whose content starts at `start`, or the end of an unclosed group. */
function groupEnd(latex: string, start: number): number {
  let end = start;
  for (let depth = 1; end < latex.length; end++) {
    if (latex[end] === "\\") { end++; continue; }
    if (latex[end] === "{") depth++;
    else if (latex[end] === "}" && --depth === 0) break;
  }
  return end;
}

/** Read the same arc in the editor and Word export without rewriting the document. */
export function normalizeArcCommands(latex: string): string {
  return latex.replace(/\\(?:overarc|overparen|wideparen)(?![A-Za-z])/g, "\\overset{\\frown}");
}

// Use the editable two-label arrow for the common baseline and label slots. Its class
// distinguishes full heads from harpoons and determines which shaft is shorter.
const longTop = "\\mathrel{\\substack{\\longrightarrow\\\\\\leftarrow}}";
const longBottom = "\\mathrel{\\substack{\\rightarrow\\\\\\longleftarrow}}";
function pairedArrows(latex: string) {
  if (!/\\(?:substack|xrightleftarrows|x(?:right|left)equilibrium)/.test(latex)) return latex;
  const pair = (kind: string, labels: string) => "\\class{chalklee-pair-" + kind + "}{\\xrightleftharpoons" + labels + "}";
  const names = /\\x(rightleftarrows|rightequilibrium|leftequilibrium)(?![A-Za-z])\s*/g;
  let result = "", copied = 0;
  for (let match = names.exec(latex); match; match = names.exec(latex)) {
    const start = names.lastIndex;
    let at = start;
    if (latex[at] === "[") {
      while (++at < latex.length && latex[at] !== "]") {
        if (latex[at] === "{") at = groupEnd(latex, at + 1);
        else if (latex[at] === "\\") at++;
      }
      at++;
    }
    while (at < latex.length && /\s/.test(latex[at])) at++;
    if (latex[at] !== "{") continue;
    const end = groupEnd(latex, at + 1);
    if (end === latex.length) continue;
    result += latex.slice(copied, match.index) + pair(match[1], latex.slice(start, end + 1));
    copied = names.lastIndex = end + 1;
  }
  return (result + latex.slice(copied)).replaceAll(longTop, pair("longtop", "{}")).replaceAll(longBottom, pair("longbottom", "{}"));
}

function pairedArrowSource(latex: string) {
  if (!latex.includes("chalklee-pair-")) return latex;
  const pairs = /\\class\{chalklee-pair-(rightleftarrows|rightequilibrium|leftequilibrium|longtop|longbottom)\}\{\\xrightleftharpoons/g;
  let result = "", copied = 0;
  for (let match = pairs.exec(latex); match; match = pairs.exec(latex)) {
    const end = groupEnd(latex, pairs.lastIndex);
    if (end === latex.length) break;
    const kind = match[1], labels = latex.slice(pairs.lastIndex, end);
    const short = kind === "longtop" || kind === "longbottom";
    if (short && labels !== "{}") continue;
    result += latex.slice(copied, match.index) + (short ? kind === "longtop" ? longTop : longBottom : "\\x" + kind + labels);
    copied = pairs.lastIndex = end + 1;
  }
  return result + latex.slice(copied);
}

// MathLive lays arrays out by column. Mark each cell of the ruled row with a zero-width
// space so the same line can be drawn above empty cells, boxes and multi-digit entries.
function ruledRows(latex: string): string {
  if (!/\\h(?:dash)?line/.test(latex)) return latex;
  let depth = 0;
  const ruled = new Map<number, string>();
  return latex.replace(/\\(?:begin|end)\{[a-zA-Z*]+\}|\\(?:[a-zA-Z]+|.)|[{}&]/g, token => {
    if (token === "{" || token.startsWith("\\begin{")) depth++;
    else if (token === "}" || token.startsWith("\\end{")) ruled.delete(depth--);
    else if (token === "\\\\") ruled.delete(depth);
    else if (token === "\\hline" || token === "\\hdashline") {
      const kind = token === "\\hline" ? "rule" : "dash";
      ruled.set(depth, kind);
      return "\\class{chalklee-array-" + kind + "}{\\kern0pt}";
    } else if (token === "&" && ruled.has(depth)) return "&\\class{chalklee-array-" + ruled.get(depth) + "-part}{\\kern0pt}";
    return token;
  });
}

/**
 * MathLive anchors an array to its first row. A tall left brace or bracket then stretches above that row
 * and the other rows hang below it. A matrix with the same columns is centered on the formula axis.
 * Keep the column spec with it, since the visual field drops the optional argument when serializing a matrix.
 */
function centerBracketedArrays(latex: string): string {
  if (!latex.includes("array") || !latex.includes("\\left")) return latex;
  const bracketed = /(\\left\s*(?:\\\{|\\lbrace|\\lbrack|\[)\s*\{?\s*)\\begin\s*\{array\}\s*\{([lcr]+)\}([\s\S]*?)\\end\s*\{array\}/g;
  return latex.replace(bracketed, (whole, opening, columns, rows: string) => {
    if (!rows.includes("\\\\") || /\\begin\s*\{array\}/.test(rows)) return whole;
    return opening + "\\class{chalklee-array-cols-" + columns + "}{\\begin{matrix*}[" + columns + "]" + rows + "\\end{matrix*}}";
  });
}

function bracketedArraySource(latex: string): string {
  if (!latex.includes("chalklee-array-cols-")) return latex;
  const centered = /\\class\{chalklee-array-cols-([lcr]+)\}\{\\begin\{matrix\*\}(?:\[\1\])?([\s\S]*?)\\end\{matrix\*\}\}/g;
  return latex.replace(centered, "\\begin{array}{$1}$2\\end{array}");
}

/** Restore ordinary LaTeX after a change in the visual math field. Leave custom enclosures alone. */
export function mathFieldSource(latex: string): string {
  return pairedArrowSource(bracketedArraySource(latex))
    .replace(/\\class\{chalklee-array-(rule|dash)(-part)?\}\{\\kern\s*0pt\}\s*/g, (_, kind, part) => part ? "" : kind === "rule" ? "\\hline " : "\\hdashline ")
    .replace(/\\enclose\{(circle|horizontalstrike)\}(?:\[shadow="none", solid currentColor\])?(?=\s*\{)/g,
      (_, kind) => kind === "circle" ? "\\textcircled" : "\\sout");
}

/**
 * MathLive's chemistry (\ce, \pu) drops the space that ends a command, so \ce{NH3\cdot H2O}
 * shows the unknown command \cdotH in red. An empty group ends the command instead. An arc is read as
 * \overset{\frown}{…} however it is written, the one way of writing it drawn as an arc spanning the letters.
 * The document keeps the formula as written; only what MathLive reads changes.
 */
export function mathLiveLatex(latex: string): string {
  latex = normalizeArcCommands(centerBracketedArrays(latex));
  latex = ruledRows(pairedArrows(latex)).replace(/\\textcircled(?=\s*\{)/g, "\\enclose{circle}")
    .replace(/\\sout(?=\s*\{)/g, "\\enclose{horizontalstrike}").replace(/\\dprime(?![a-zA-Z])/g, "\\prime\\prime");
  if (!/\\(?:ce|pu)\s*\{/.test(latex)) return latex;
  let result = "", copied = 0;
  chemistry.lastIndex = 0;
  for (let match = chemistry.exec(latex); match; match = chemistry.exec(latex)) {
    const start = match.index + match[0].length, end = groupEnd(latex, start);
    result += latex.slice(copied, start) + latex.slice(start, end).replace(/(\\[A-Za-z]+)\s+(?=[A-Za-z])/g, "$1{}");
    copied = end;
    chemistry.lastIndex = end;
  }
  return result + latex.slice(copied);
}

const MATH_OPERATOR = /\\(?:arc(?:sin|cos|tan)|(?:sin|cos|tan|cot)h?|sec|csc|log|ln|lg|exp|lim|max|min|sup|inf|det|gcd|arg|deg|dim|hom|ker|Pr|operatorname\*?)(?![A-Za-z])/g;
const OPENING_DELIMITER = /^(?:[([\uFF08|]|\\(?:left|big|Big|bigg|Bigg|langle|lfloor|lceil|\{|\|)(?![A-Za-z]))/;
const SCOPED_DECLARATION = /\\(?:rm|bf|it|sf|tt|cal|color|displaystyle|textstyle|scriptstyle|scriptscriptstyle|tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)(?![A-Za-z])/;

/** Skip whitespace and an optional braced group or single token as a script target. */
function skipScript(latex: string, from: number): number {
  let at = from;
  while (at < latex.length) {
    let probe = at;
    while (/\s/.test(latex[probe] ?? "")) probe++;
    if (latex[probe] !== "^" && latex[probe] !== "_") break;
    probe++;
    while (/\s/.test(latex[probe] ?? "")) probe++;
    if (latex[probe] === "{") at = Math.min(latex.length, groupEnd(latex, probe + 1) + 1);
    else if (latex[probe] === "\\") {
      const cmd = /^\\(?:[A-Za-z]+|.)/.exec(latex.slice(probe))![0];
      at = probe + cmd.length;
    } else if (probe < latex.length) at = probe + 1;
    else break;
  }
  return at;
}

/**
 * MathLive omits the thin space between an upright math operator and an argument wrapped in braces, so
 * `\sin{x}` and `\operatorname{sin}{x}` render tightly as "sinx". Unwrap plain braced arguments for drawing
 * (or add `\,` when a script attaches to the group), leaving parenthesised arguments tight as GB/T 3102.11 specifies.
 * `written`: for a formula being written, which keeps what it is given: nothing is added to it.
 */
export function spaceOperatorArguments(latex: string, written = false): string {
  if (!latex.includes("{") || !MATH_OPERATOR.test(latex)) return latex;
  let result = "", copied = 0;
  MATH_OPERATOR.lastIndex = 0;
  for (let match = MATH_OPERATOR.exec(latex); match; match = MATH_OPERATOR.exec(latex)) {
    let at = match.index + match[0].length;
    if (match[0].startsWith("\\operatorname")) {
      while (/\s/.test(latex[at] ?? "")) at++;
      if (latex[at] !== "{") continue;
      at = groupEnd(latex, at + 1) + 1;
      if (at > latex.length) break;
    }
    at = skipScript(latex, at);
    const spaceStart = at;
    while (/\s/.test(latex[at] ?? "")) at++;
    if (latex[at] !== "{") continue;
    const end = groupEnd(latex, at + 1);
    if (end >= latex.length) break;
    const body = latex.slice(at + 1, end).trim();
    if (!body) continue;
    const after = latex[end + 1];
    if (after !== "^" && after !== "_" && !SCOPED_DECLARATION.test(body)) {
      result += latex.slice(copied, spaceStart) + " " + body;
      copied = end + 1;
      MATH_OPERATOR.lastIndex = copied;
    } else if (!written && (after === "^" || after === "_") && !OPENING_DELIMITER.test(body)) {
      result += latex.slice(copied, spaceStart) + "\\," + latex.slice(at, end + 1);
      copied = end + 1;
      MATH_OPERATOR.lastIndex = copied;
    }
  }
  return result + latex.slice(copied);
}

/**
 * The formula as drawn on the paper. MathLive classes \triangle as a relation and puts a thick space after
 * it, so \triangle ABC reads “△ ABC”; in TeX it is an ordinary symbol, written right up to the letters.
 * Only the drawing changes: the formula editor and the document keep the formula as written.
 */
export function shownMathLatex(latex: string): string {
  return closeVectors(markedArcs(chineseAsText(spaceOperatorArguments(mathLiveLatex(latex))).replace(/\\triangle(?![A-Za-z])/g, "\\mathord{\\triangle}")));
}

/** The rows MathLive spreads over the whole line. */
const LINE_WIDE_ROWS = /\\begin\s*\{(?:align\*?|gather\*?|eqnarray)\}/;

/**
 * How a formula on a line of its own is set across it. The rows of `align`, `gather` and `eqnarray`, as the steps of a
 * solution are written, start at the left with the text; any other formula is centered unless set otherwise.
 */
export function standingFormulaAlign({ latex, textAlign }: { latex?: unknown; textAlign?: unknown }) {
  const align = textAlign === "left" || textAlign === "right" || textAlign === "justify" ? textAlign : "center";
  return align === "center" && LINE_WIDE_ROWS.test(String(latex ?? "")) ? "left" : align;
}

/** The class of letters under an arrow, whose sides (math-arc.css) take none of the room MathLive leaves there. */
export const CHALKLEE_VECTOR_CLASS = "chalklee-vector";

/**
 * Each arrow over plain letters drawn close over them, as a vector is printed: MathLive leaves a gap that makes every
 * line with one taller. The letters say they are lower than they are, so the arrow over them comes down; for drawing only.
 */
export function closeVectors(latex: string): string {
  return latex.replace(/\\over(rightarrow|leftarrow|leftrightarrow)\s*\{((?:[A-Za-z0-9\s'_]|\{[A-Za-z0-9\s']*\}|\\(?:mathrm|mathbf|boldsymbol|bm|mathit)(?=[\s{]))+)\}/g, (_, arrow: string, letters: string) =>
    `\\class{${CHALKLEE_VECTOR_CLASS}}{\\over${arrow}{\\smash[t]{${letters}}\\rule{0pt}{${/[A-Z0-9bdfhklt]/.test(letters.replace(/\\[a-z]+/g, "").replace(/_(?:\{[^}]*\}|\s*\S)/g, "")) ? ".53" : ".27"}em}}}`);
}

/** The class of an arc over letters, drawn (math-arc.css) as a thin curve spanning them in place of a small ⌢ over their middle. */
export const CHALKLEE_ARC_CLASS = "chalklee-arc";

/** The formula with each ⌢ marked as an arc, for drawing only. */
export function markedArcs(latex: string): string {
  return latex.replace(/\\frown(?![A-Za-z])/g, `\\class{${CHALKLEE_ARC_CLASS}}{\\frown}`);
}

/**
 * A formula in copied plain text, for a chat or another app that takes only words. One with nothing of LaTeX in it,
 * such as AB or x+1=2, reads right as written; any other keeps its LaTeX between dollar signs, as in exported Markdown.
 */
export function formulaPlainText(latex: string): string {
  const text = latex.trim();
  return /[\\{}^_$&#~%]/.test(text) ? `$${text}$` : text;
}

/** Commands whose argument is text already, or is read by its own rules (chemistry), where Chinese stays as written. */
const TEXT_ARGUMENT = /^(?:text(?:rm|normal|up|md|bf|it|sl|sf|tt)?|mbox|hbox|emph|tag\*?|operatorname\*?|ce|pu)$/;
const BOLD_ARGUMENT = /^(?:mathbf|boldsymbol|bm)$/;
const CHINESE_RUN = /[\p{Script=Han}\u3000-\u303F\uFF00-\uFFEF\u2018-\u201D\u2026]+/uy;

/**
 * Chinese written in a formula outside \text, as in S_{阴影}, P(甲) or \mathrm{甲}, is shown as \text: MathLive
 * would set it in its math face, which has no Chinese, so it fell to the system's sans-serif. As text it takes the
 * face of the words around the formula, as \text does. A single character right after _ or ^ stays the only one
 * raised. Only what MathLive shows changes; the document keeps the formula as written.
 */
export function chineseAsText(latex: string): string {
  if (!/[\p{Script=Han}\u3000-\u303F\uFF00-\uFFEF]/u.test(latex)) return latex;
  const groups: ("text" | "bold" | "math")[] = [];
  const kind = () => groups[groups.length - 1] ?? "math";
  let result = "", opens: "text" | "bold" | null = null;
  for (let at = 0; at < latex.length;) {
    const char = latex[at];
    if (char === "\\") {
      const command = /\\(?:[A-Za-z]+\*?|[\s\S]?)/y;
      command.lastIndex = at;
      const name = command.exec(latex)![0];
      const word = name.slice(1);
      opens = TEXT_ARGUMENT.test(word) ? "text" : BOLD_ARGUMENT.test(word) ? "bold" : null;
      result += name;
      at += name.length;
      continue;
    }
    if (char === "{") { groups.push(opens ?? kind()); opens = null; result += char; at++; continue; }
    if (char === "}") { groups.pop(); result += char; at++; continue; }
    if (/\s/.test(char)) { result += char; at++; continue; }
    // A command's argument written without braces, as in \text 甲 or \mathbf 甲, is its next character alone.
    const argument = opens;
    opens = null;
    if (argument) {
      const single = String.fromCodePoint(latex.codePointAt(at)!);
      result += argument === "bold" && /[\p{Script=Han}\u3000-\u303F\uFF00-\uFFEF]/u.test(single) ? `{\\textbf{${single}}}` : single;
      at += single.length;
      continue;
    }
    CHINESE_RUN.lastIndex = at;
    const run = kind() === "text" ? null : CHINESE_RUN.exec(latex)?.[0];
    if (!run) { result += char; at++; continue; }
    const taken = /[_^]\s*$/.test(result) ? Array.from(run)[0] : run;
    result += `${kind() === "bold" ? "\\textbf" : "\\text"}{${taken}}`;
    at += taken.length;
  }
  return result;
}

/**
 * MathLive edits \ce{…} only as a whole: the caret cannot reach inside it. In the formula editor a
 * chemistry formula is therefore written the plain way conversion also uses, such as
 * \mathrm{H_{2}SO_{4}} + 2\mathrm{NaOH}. Anything it does not recognise stays as written.
 */
export function editableChemistryLatex(latex: string): string {
  if (!/\\ce\s*\{/.test(latex)) return latex;
  const opening = /\\ce\s*\{/g;
  let result = "", copied = 0;
  for (let match = opening.exec(latex); match; match = opening.exec(latex)) {
    const start = match.index + match[0].length, end = groupEnd(latex, start);
    opening.lastIndex = end;
    const plain = end < latex.length ? plainChemistry(latex.slice(start, end)) : undefined;
    if (plain === undefined) continue;
    // A formula used as a superscript or subscript must stay one group.
    const grouped = /[_^]\s*$/.test(latex.slice(0, match.index)) ? `{${plain}}` : plain;
    result += latex.slice(copied, match.index) + grouped;
    copied = end + 1;
  }
  return result + latex.slice(copied);
}

const arrows: Record<string, [plain: string, labelled: string]> = {
  "->": ["\\rightarrow", "\\xrightarrow"], "<-": ["\\leftarrow", "\\xleftarrow"], "<->": ["\\leftrightarrow", "\\xleftrightarrow"],
  "<=>": ["\\rightleftharpoons", "\\xrightleftharpoons"], "<=>>": ["\\rightleftharpoons", "\\xrightleftharpoons"], "<<=>": ["\\rightleftharpoons", "\\xrightleftharpoons"]
};
const wordCommands = new Set(["cdot", "Delta", "alpha", "beta", "gamma", "delta", "pi", "sigma", "mu", "theta"]);
const chinese = /^[℃　-〿㐀-鿿＀-￯]+/;

function plainChemistry(body: string): string | undefined {
  const terms: string[] = [];
  let term = "", depth = 0;
  for (let i = 0; i < body.length; i++) {
    const command = body[i] === "\\" ? /^\\(?:[A-Za-z]+|.)/.exec(body.slice(i))![0] : "";
    if (command) {
      term += command;
      i += command.length - 1;
      // A space only ends the command name: \cdot H2O is one term.
      if (/^\\[A-Za-z]+$/.test(command) && /\s/.test(body[i + 1] ?? "") && depth === 0 && !command.startsWith("\\x")) {
        while (/\s/.test(body[i + 1] ?? "")) i++;
        term += " ";
      }
      continue;
    }
    if ("{[".includes(body[i])) depth++;
    else if ("}]".includes(body[i])) depth--;
    if (/\s/.test(body[i]) && depth === 0) { if (term) terms.push(term); term = ""; }
    else term += body[i];
  }
  if (term) terms.push(term);
  if (depth !== 0 || !terms.length) return undefined;
  const parts = terms.map(plainChemistryTerm);
  return parts.every(part => part !== undefined) ? parts.join(" ") : undefined;
}

function plainChemistryTerm(term: string): string | undefined {
  if (term === "+" || term === "-" || term === "=") return term;
  if (term === "^") return "\\uparrow";
  if (term === "v") return "\\downarrow";
  if (/^\d+(?:\/\d+)?$/.test(term)) return term;
  if (/^\\xlongequal\{[^{}]*\}$/.test(term)) return term;
  const arrow = /^(<=>>|<<=>|<=>|<->|->|<-)(?:\[([^[\]]*)\])?(?:\[([^[\]]*)\])?$/.exec(term);
  if (arrow) {
    const [plain, labelled] = arrows[arrow[1]];
    if (arrow[2] === undefined) return plain;
    const above = arrowLabel(arrow[2]), below = arrow[3] === undefined ? "" : arrowLabel(arrow[3]);
    if (above === undefined || below === undefined) return undefined;
    return below ? `${labelled}[${below}]{${above}}` : `${labelled}{${above}}`;
  }
  return plainFormula(term);
}

function arrowLabel(label: string): string | undefined {
  if (!label) return "";
  if (chinese.exec(label)?.[0] === label) return `\\text{${label}}`;
  if (/^\\[A-Za-z]+$/.test(label) && wordCommands.has(label.slice(1))) return label;
  return plainFormula(label);
}

/** One formula such as 2H2O, [Cu(NH_{3})_{4}]^{2+}, Cl- or Fe(OH)_{3}(胶体). */
function plainFormula(term: string): string | undefined {
  const coefficient = /^\d+(?:\/\d+)?(?=[A-Za-z([])/.exec(term)?.[0] ?? "";
  let inner = "";
  for (let i = coefficient.length; i < term.length;) {
    const piece = formulaPiece(term.slice(i), term[i - 1] ?? "");
    if (!piece) return undefined;
    inner += piece[0];
    i += piece[1];
  }
  return `${coefficient}${inner ? `\\mathrm{${inner.trimEnd()}}` : ""}`;
}

/** The next piece of a formula written plainly, and how many characters of the original it covers. */
function formulaPiece(rest: string, previous: string): [string, number] | undefined {
  let match: RegExpExecArray | null;
  if (/^[A-Za-z()[\]]/.test(rest)) return [rest[0], 1];
  // As in \ce, digits after an element or bracket are a subscript and a final + or - is the charge: NH4+.
  if ((match = /^\d+/.exec(rest))) return [/[A-Za-z)\]]/.test(previous) ? `_{${match[0]}}` : match[0], match[0].length];
  if (/^[+-]$/.test(rest) && /[A-Za-z0-9)\]}]/.test(previous)) return [`^{${rest}}`, 1];
  if (/^[_^]\{/.test(rest)) {
    const end = groupEnd(rest, 2);
    return end < rest.length ? [rest.slice(0, end + 1), end + 1] : undefined;
  }
  if ((match = /^\^(\d*[+-])/.exec(rest))) return [`^{${match[1]}}`, match[0].length];
  if (/^[_^][A-Za-z0-9]/.test(rest)) return [`${rest[0]}{${rest[1]}}`, 2];
  // Bonds inside a formula, drawn as \ce draws them: H3C-CH3, CH2=CH2.
  if ((match = /^[-=#]/.exec(rest))) return [match[0] === "#" ? "{\\equiv}" : `{${match[0]}}`, 1];
  if (rest[0] === "↓" || rest[0] === "↑") return [rest[0] === "↓" ? "\\downarrow " : "\\uparrow ", 1];
  if (rest[0] === "*") return ["\\cdot ", 1];
  if ((match = chinese.exec(rest))) return [`\\text{${match[0]}}`, match[0].length];
  if ((match = /^\\([A-Za-z]+) ?/.exec(rest)) && wordCommands.has(match[1])) return [`\\${match[1]} `, match[0].length];
  return undefined;
}
