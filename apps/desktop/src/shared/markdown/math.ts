import type MarkdownIt from "markdown-it";

/** Inline formulas in one line, including `$…$`, `$$…$$`, `\(…\)` and `\[…\]`. */
export function inlineMath(text: string) {
  return scanInlineMath(text).found;
}

const priceWithSeparator = /^\d+(?:[,.]\d+)*[\s\p{Script=Han}、，,~～–—+/-]+$/u;
const invalidInlineEdge = /^\s|[\s，、。！？：；]$/;

/** Only replace literal source when the whole delimiter pair is present. Adjacent
 * formulas may share a run of dollars, but a stray dollar must stay visible. */
export function sourceMath(text: string) {
  return scanInlineMath(text, true).found.filter(({ from, to, latex }, index, spans) => {
    if (text[from] !== "$" || text[from + 1] === "$") return true;
    if (text[from - 1] === "$" && text[from - 2] !== "\\" && spans[index - 1]?.to !== from) return false;
    if (text[to] === "$" && spans[index + 1]?.from !== to) return false;
    // In "$5和$10" and "$2.50–$4" the second dollar introduces another price.
    return !(/\d/.test(text[to]) && priceWithSeparator.test(latex));
  });
}

function nextDollar(text: string, start: number) {
  let end = text.indexOf("$", start);
  while (end !== -1 && text[end - 1] === "\\") end = text.indexOf("$", end + 1);
  return end;
}

/** In "用$5买$x$" and "$x^2$$，再算$y^2$", the words between dollars belong
 * to the sentence. Leave the next dollar available to open the actual formula. */
function opensNextFormula(text: string, from: number, end: number, value: string) {
  const wordsAfterDollar = text[from - 1] === "$" && /^[\s\p{Script=Han}、，,。！？：；]+$/u.test(value);
  if (!wordsAfterDollar && !priceWithSeparator.test(value)) return false;
  const double = text[end + 1] === "$";
  const start = end + (double ? 2 : 1);
  const close = nextDollar(text, start);
  if (close <= start || (double && text[close + 1] !== "$")) return false;
  const next = text.slice(start, close);
  // A second price or the words between two complete formulas are not a new equation.
  if (/^(?:\d+(?:[,.]\d+)*)?[\p{Script=Han}、，。！？：；]/u.test(next.trimStart())) return false;
  return double ? Boolean(next.trim()) : !invalidInlineEdge.test(next);
}

/** A tag input needs to know whether a comma at the caret belongs to a formula still being typed. */
export function scanInlineMath(text: string, strictDollars = false) {
  let openAtEnd = false;
  const found: Array<{ from: number; to: number; latex: string }> = [];
  for (let at = 0; at < text.length; at++) {
    let open = "", close = "";
    if (text.startsWith("$$", at)) open = close = "$$";
    else if (text[at] === "$") open = close = "$";
    else if (text.startsWith("\\(", at)) { open = "\\("; close = "\\)"; }
    else if (text.startsWith("\\[", at)) { open = "\\["; close = "\\]"; }
    else { if (text[at] === "\\") at++; continue; }
    const start = at + open.length;
    const delimiter = strictDollars && close === "$$" ? "$" : close;
    const end = delimiter === "$" ? nextDollar(text, start) : text.indexOf(delimiter, start);
    // A mismatched close must not borrow the opening pair of the next formula.
    if (strictDollars && open === "$$" && end !== -1 && text[end + 1] !== "$") {
      at = end;
      continue;
    }
    if (end === -1) {
      if (open !== "$" || !/^\s/.test(text.slice(at + 1))) openAtEnd = true;
      continue;
    }
    const latex = text.slice(start, end);
    // "$5 和 $10" is money, not a formula: an inline $ needs non-space edges.
    if (!latex.trim() || open === "$" && invalidInlineEdge.test(latex)) continue;
    if (strictDollars && open === "$" && opensNextFormula(text, at, end, latex)) continue;
    found.push({ from: at, to: end + close.length, latex: latex.trim() });
    at = end + close.length - 1;
  }
  return { found, openAtEnd };
}

/** Model replies use `$...$` / `$$...$$` (and `\(...\)` / `\[...\]`), as on the paper. */
export function markdownMath(md: MarkdownIt) {
  md.inline.ruler.before("escape", "math_inline", (state, silent) => {
    const start = state.pos, source = state.src;
    let open = "", close = "";
    if (source.startsWith("$$", start)) { open = "$$"; close = "$$"; }
    else if (source[start] === "$") { open = "$"; close = "$"; }
    else if (source.startsWith("\\(", start)) { open = "\\("; close = "\\)"; }
    else if (source.startsWith("\\[", start)) { open = "\\["; close = "\\]"; }
    else return false;
    let end = start + open.length;
    while ((end = source.indexOf(close, end)) !== -1 && source[end - 1] === "\\" && close === "$") end++;
    if (end === -1) return false;
    const latex = source.slice(start + open.length, end);
    // "$5 和 $10" is money, not math: inline $ needs non-space edges.
    if (!latex.trim() || open === "$" && (/^\s|[\s，、。！？：；]$/.test(latex) || /\n/.test(latex))) return false;
    if (!silent) {
      const token = state.push("math_inline", "math", 0);
      token.content = latex.trim();
      token.markup = open;
    }
    state.pos = end + close.length;
    return true;
  });
  md.block.ruler.after("blockquote", "math_block", (state, startLine, endLine, silent) => {
    const first = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]).trim();
    const fence = first.startsWith("$$") ? "$$" : first.startsWith("\\[") ? "\\]" : null;
    if (!fence) return false;
    let content = first.slice(2);
    let line = startLine;
    let closed = content.trimEnd().endsWith(fence) && content.trim().length >= fence.length;
    if (closed) content = content.trimEnd().slice(0, -fence.length);
    // With words or another formula after it on its line, as "$$a$$，所以", the formula is part of that line. Taken for
    // one not closed yet, it would take in every paragraph up to the next line that ends with "$$".
    if (content.includes(fence)) return false;
    while (!closed && ++line < endLine) {
      const text = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
      closed = text.trimEnd().endsWith(fence);
      const part: string = closed ? text.trimEnd().slice(0, -fence.length) : text;
      if (part.includes(fence)) return false;
      content += `\n${part}`;
    }
    if (!closed) return false;
    if (silent) return true;
    const token = state.push("math_block", "math", 0);
    token.block = true;
    token.content = content.trim();
    token.map = [startLine, line + 1];
    state.line = line + 1;
    return true;
  }, { alt: ["paragraph", "reference", "blockquote", "list"] });
}
