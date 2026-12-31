import { markdownMath } from "../../../shared/markdown/math";
import MarkdownIt from "markdown-it";
import { renderChalkLeeMathMarkup } from "../editor/mathMarkup";

const escapeHtml = (value: string) => value.replace(/[&<>"]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!);
function formula(latex: string, block: boolean) {
  let markup: string;
  try { markup = renderChalkLeeMathMarkup(latex, block ? "math" : "inline-math"); }
  catch { markup = ""; }
  const escaped = escapeHtml(latex);
  return markup
    ? `<span class="assistant-math${block ? " block" : ""}" role="math" aria-label="${escaped}">${markup}</span>`
    : `<code>${escaped}</code>`;
}


const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false }).use(markdownMath);
markdown.renderer.rules.math_inline = (tokens, index) => formula(tokens[index].content, false);
markdown.renderer.rules.math_block = (tokens, index) => `<div class="assistant-math-block">${formula(tokens[index].content, true)}</div>`;
// Only web links and in-app document links are clickable; everything else stays text.
markdown.validateLink = url => /^(https?:|chalklee:|mailto:)/i.test(url.trim());
const defaultLinkOpen = markdown.renderer.rules.link_open ?? ((tokens, index, options, _env, self) => self.renderToken(tokens, index, options));
markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  tokens[index].attrSet("rel", "noreferrer");
  return defaultLinkOpen(tokens, index, options, env, self);
};
const defaultTableOpen = markdown.renderer.rules.table_open ?? ((tokens, index, options, _env, self) => self.renderToken(tokens, index, options));
markdown.renderer.rules.table_open = (tokens, index, options, env, self) => `<div class="assistant-table-scroll">${defaultTableOpen(tokens, index, options, env, self)}`;
markdown.renderer.rules.table_close = () => "</table></div>";

/** Older replies wrote literal paths. Only spaces inside the balanced destination need escaping. */
function escapeDocumentSpaces(text: string): string {
  const start = /\]\(chalklee:/gi;
  let result = "", last = 0;
  while (start.exec(text)) {
    const from = start.lastIndex;
    let end = from, depth = 0;
    for (; end < text.length && text[end] !== "\n"; end++) {
      if (text[end] === "(") depth++;
      if (text[end] === ")" && depth-- === 0) break;
    }
    start.lastIndex = end;
    if (text[end] !== ")") continue;
    result += text.slice(last, from) + text.slice(from, end).trimEnd().replace(/ /g, "%20");
    last = end;
  }
  return result + text.slice(last);
}

/** Streaming text may end mid-construct; close an open code fence so the rest does not turn into code. */
export function renderAssistantMarkdown(text: string, streaming = false): string {
  // Wait for the rest of a file reference before showing its title.
  let source = escapeDocumentSpaces(streaming ? text.replace(/\[\[F\d*(?:#[^\s[\]#]*)?\]?$/, "") : text);
  if (streaming && (source.match(/^```/gm)?.length ?? 0) % 2 === 1) source += "\n```";
  return markdown.render(source);
}

/** `chalklee:相对路径#题目id` links, including those in earlier conversations. */
export function parseAssistantDocumentLink(href: string): { path: string; questionId?: string } | null {
  if (!/^chalklee:/i.test(href)) return null;
  const raw = href.replace(/^chalklee:(\/\/)?/i, "");
  const [file, question] = raw.split("#");
  const decode = (part: string) => {
    try { return decodeURIComponent(part); } catch { return part; }
  };
  return file ? { path: decode(file), ...(question ? { questionId: decode(question) } : {}) } : null;
}
