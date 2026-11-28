import katex from "katex";

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Quick check for whether a whiteboard text annotation contains `$...$` or `$$...$$` math. */
export function hasWhiteboardMath(text: string): boolean {
  return /\$[^$\n]+\$|\$\$[\s\S]+?\$\$/.test(text);
}

/**
 * Renders plain whiteboard annotation text with inline (`$...$`) and display (`$$...$$`) LaTeX formulas via KaTeX.
 * Non-math segments are strictly HTML-escaped and KaTeX runs with `trust: false`.
 */
export function renderWhiteboardRichTextHtml(text: string): string {
  if (!text) return "";
  let out = "";
  let i = 0;
  const len = text.length;

  while (i < len) {
    // Escaped dollar sign `\$` renders as literal `$`.
    if (text[i] === "\\" && text[i + 1] === "$") {
      out += "$";
      i += 2;
      continue;
    }

    // Display math `$$ ... $$`
    if (text[i] === "$" && text[i + 1] === "$") {
      const close = text.indexOf("$$", i + 2);
      if (close > i + 2) {
        const expr = text.slice(i + 2, close).trim();
        if (expr) {
          out += `<span class="wb-math-display">${katex.renderToString(expr, { displayMode: true, throwOnError: false, strict: false, trust: false })}</span>`;
          i = close + 2;
          continue;
        }
      }
    }

    // Inline math `$ ... $` (single line, non-empty, does not start/end with unescaped whitespace alone)
    if (text[i] === "$") {
      let close = -1;
      for (let j = i + 1; j < len; j++) {
        if (text[j] === "\n") break;
        if (text[j] === "\\" && j + 1 < len) { j += 1; continue; }
        if (text[j] === "$") { close = j; break; }
      }
      if (close > i + 1) {
        const expr = text.slice(i + 1, close).trim();
        if (expr) {
          out += `<span class="wb-math-inline">${katex.renderToString(expr, { displayMode: false, throwOnError: false, strict: false, trust: false })}</span>`;
          i = close + 1;
          continue;
        }
      }
    }

    out += escapeHtml(text[i]);
    i += 1;
  }

  return out;
}
