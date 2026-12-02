const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";
/** What an ellipsis stands between when it is printed at the height of a sign: "1 + 2 + … + 9", and not "1, 2, …, 9". */
const SIGN = /[+\-−=×÷·<>]|\\(?:times|div|cdot|pm|mp|leq?|geq?|neq?|equiv|approx|rightarrow|to)(?![a-zA-Z])/;
const SIGN_AFTER = new RegExp(`^[\\s{}]*(?:${SIGN.source})`), SIGN_BEFORE = new RegExp(`(?:${SIGN.source})[\\s{}]*$`);

/** Whether a line break stands in no environment or group: there the editor has no lines to break. */
function breaksOutside(latex: string): boolean {
  let depth = 0;
  for (const [token] of latex.matchAll(/\\begin\s*\{|\\end\s*\{|\\[\s\S]|[{}]/g)) {
    // The brace of "\begin{" is closed by the one after the name.
    if (/^\\begin/.test(token)) depth += 2;
    else if (/^\\end/.test(token)) continue;
    else if (token === "{") depth++;
    else if (token === "}") depth--;
    else if (token === "\\\\" && depth === 0) return true;
  }
  return false;
}

/** Where the group opened just before `start` ends. */
function groupEnd(latex: string, start: number): number {
  let end = start;
  for (let depth = 1; end < latex.length; end++) {
    if (latex[end] === "\\") { end++; continue; }
    if (latex[end] === "{") depth++;
    else if (latex[end] === "}" && --depth === 0) break;
  }
  return end;
}

/** Without the dollar signs a reading puts around each line of one formula; those in words open a formula of their own. */
function withoutDollars(latex: string): string {
  if (!/(?<!\\)\$/.test(latex)) return latex;
  let result = "";
  for (let at = 0; at < latex.length; at++) {
    const words = /^\\(?:text|textbf|textit|textrm|textsf|mbox)\s*\{/.exec(latex.slice(at, at + 24));
    if (words) {
      const end = groupEnd(latex, at + words[0].length);
      result += latex.slice(at, end + 1);
      at = end;
    } else if (latex[at] === "\\") result += latex.slice(at, ++at + 1);
    else if (latex[at] !== "$") result += latex[at];
  }
  return result.trim();
}

/**
 * A formula as the editor can show it. Some commands that readings use are set by KaTeX, and so in a Word file, but the
 * editor shows them as an error in the middle of the formula. They mean the same as others that both can set.
 */
export function editorLatex(latex: string): string {
  let result = latex.replace(/^\s*\\\(([\s\S]*)\\\)\s*$/, (whole, inner: string) => /\\[()]/.test(inner) ? whole : inner.trim());
  // A cell over several columns is only its content in a formula.
  result = withoutDollars(result).replace(/\\multicolumn\s*\{\s*\d*\s*\}\s*(?:\{\s*[lcr|]+\s*\}\s*)?(?=\{)/g, "");
  result = result.replace(/\\dots([bcmio]?)(?![a-zA-Z])/g, (_, kind: string, at: number) => kind ? /[bmi]/.test(kind) ? "\\cdots" : "\\ldots"
    : SIGN_AFTER.test(result.slice(at + 5)) || SIGN_BEFORE.test(result.slice(0, at)) ? "\\cdots" : "\\ldots");
  result = result.replace(/\\textcircled\s*\{\s*(?:\\(?:small|footnotesize|scriptsize|tiny|text|mathrm)\s*)?\{?\s*(\d{1,2})\s*\}?\s*\}/g, (whole, number: string) => CIRCLED[Number(number) - 1] ?? whole);
  result = result.replace(/\s*\\tag(\*?)\s*\{([^{}]*)\}/g, (_, plain: string, name: string) => `\\quad\\text{${plain ? name : `(${name})`}}`);
  if (breaksOutside(result)) result = /(?<!\\)&/.test(result) ? `\\begin{aligned}${result}\\end{aligned}` : `\\begin{array}{l}${result}\\end{array}`;
  return result;
}
