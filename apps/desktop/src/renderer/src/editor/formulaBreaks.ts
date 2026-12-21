/**
 * Where a formula in a line of text may go on to the next line: after an equals, approximately-equals, inequality or
 * implication sign standing at its outermost level, as printed mathematics breaks. Each part keeps the sign it ends with.
 * A formula with nothing to break at, or one whose parts would not stand alone, comes back whole.
 */
export function chalkLeeFormulaBreaks(latex: string): string[] {
  // Switches change everything after them in their group, and `\over` makes the whole group one fraction.
  if (/\\(?:over|atop|above|choose|brace|brack|color|displaystyle|textstyle|scriptstyle|scriptscriptstyle|rm|bf|it|sf|tt|cal|mit|tiny|small|large|Large|LARGE|huge|Huge|normalsize|footnotesize|scriptsize)(?![a-zA-Z])/.test(latex)) return [latex];
  const parts: string[] = [];
  let depth = 0, start = 0, i = 0;
  const cut = (end: number) => {
    // Not before another sign, nor at the very end: a part is never empty and never only a sign.
    const rest = latex.slice(end).trimStart();
    if (!rest || /^(?:[=<>]|\\(?:le|leq|ge|geq|leqslant|geqslant|lt|gt|ne|neq|approx|equiv)(?![a-zA-Z]))/.test(rest)) return;
    parts.push(latex.slice(start, end).trim());
    start = end;
  };
  while (i < latex.length) {
    const char = latex[i];
    if (char === "\\") {
      const name = /^\\([a-zA-Z]+|.)/.exec(latex.slice(i))?.[1] ?? "";
      i += 1 + name.length;
      if (name === "left" || name === "begin") depth++;
      else if (name === "right" || name === "end") depth--;
      else if (depth === 0 && RELATIONS.has(name)) cut(i);
      continue;
    }
    if (char === "{") depth++;
    else if (char === "}") depth--;
    i++;
    // A sign takes a following ^ or _ with it, as \stackrel-like notation does: leave such a sign whole.
    if (depth === 0 && (char === "=" || char === "<" || char === ">") && !/^\s*[_^]/.test(latex.slice(i))) cut(i);
  }
  if (depth !== 0 || !parts.length) return [latex];
  parts.push(latex.slice(start).trim());
  return parts;
}

const RELATIONS = new Set([
  "approx", "le", "leq", "ge", "geq", "leqslant", "geqslant", "lt", "gt", "ne", "neq", "equiv",
  "Rightarrow", "Leftrightarrow", "Longrightarrow", "Longleftrightarrow", "iff", "implies"
]);
