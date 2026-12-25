/**
 * Answers printed in the question itself on a teacher's paper: a choice or 判断 question's letters in its bracket, a
 * fill-in question's answer on its lines. Only answers that fit there are: the rest stay under the question.
 */

type Json = { type: string; attrs?: Record<string, any>; text?: string; content?: Json[] };

/** The red teacher's answers are printed in when the paper does not say. */
export const CHALKLEE_ANSWER_IN_STEM_COLOR = "#E5484D";

const TRUE = /^(?:√|✓|✔|对|正确|T|True)$/i, FALSE = /^(?:×|✗|✘|x|错|错误|F|False)$/i;

/** The letters, or the √ or ×, a question's answer puts in its bracket: one short line of them; null for any other answer. */
export function chalkLeeBracketAnswer(answer: Json | null | undefined): string | null {
  const blocks = answer?.content ?? [];
  if (blocks.length !== 1 || blocks[0].type !== "paragraph") return null;
  const inline = blocks[0].content ?? [];
  if (!inline.length || !inline.every(node => node.type === "text")) return null;
  const text = inline.map(node => node.text ?? "").join("").replace(/[\s\u3000]+/g, "").replace(/[.。．]$/, "");
  if (/^[A-H](?:[、，,]?[A-H]){0,3}$/.test(text)) return text.replace(/[、，,]/g, "");
  return TRUE.test(text) ? "√" : FALSE.test(text) ? "×" : null;
}

/** Commands that draw over, around or in another face what follows them, taking no room of their own along the line. */
const NO_ROOM = /\\(?:(?:over(?:right|left)arrow|overline|underline|widehat|widetilde|vec|hat|bar|dot|ddot|text\w*|math\w+|boldsymbol|bm|[dt]?frac|sqrt|left|right|[bB]igg?[lr]?|displaystyle|limits)(?![a-zA-Z])|[,;:! ])/g;
/** How long a formula prints: half of the characters it shows, and no more than a third of what is typed for it. */
const formulaLength = (latex: string) => Math.max(1, Math.min(Math.ceil(latex.length / 3), Math.ceil(latex.replace(NO_ROOM, "").replace(/\\[a-zA-Z]+|\\./g, "x").replace(/[{}^_\s]/g, "").length / 2)));
/** How long an answer is as it is read. */
const lengthOf = (inline: readonly Json[]) => inline.reduce((sum, node) =>
  sum + (node.type === "text" ? [...node.text ?? ""].length : node.type === "mathInline" ? formulaLength(String(node.attrs?.latex ?? "")) : 99), 0);
/** Longer than this, an answer does not stand on a line in the words: it stays under the question. */
const LONGEST = 24;

const LABEL = /^(?:[（(]\s*(\d{1,2})\s*[)）]|([①-⑳]))\s*/;

const trimmed = (inline: Json[]) => {
  const parts = inline.map(node => ({ ...node }));
  const first = parts[0], last = parts.at(-1);
  if (first?.type === "text") first.text = first.text!.replace(/^[\s\u3000]+/, "");
  if (last?.type === "text") last.text = last.text!.replace(/[\s\u3000]+$/, "").replace(/[；;。.，,]$/, "");
  return parts.filter(node => node.type !== "text" || node.text);
};

/**
 * A fill-in question's answer as the parts its `lines` take, one for each in order, each a line's worth of text and
 * formulas; null when it does not part that way, or a part is too long to stand on a line.
 */
export function chalkLeeBlankAnswers(answer: Json | null | undefined, lines: number): Json[][] | null {
  const blocks = answer?.content ?? [];
  if (!lines || !blocks.length || !blocks.every(block => block.type === "paragraph" && (block.content ?? []).every(node => node.type === "text" || node.type === "mathInline"))) return null;
  let parts: Json[][];
  let requireLabels = false;
  if (blocks.length === lines && lines > 1) parts = blocks.map(block => trimmed(block.content ?? []));
  else {
    const inline = blocks.flatMap((block, index) => index ? [{ type: "text", text: "  " }, ...block.content ?? []] : block.content ?? []);
    parts = lines === 1 ? [trimmed(inline)] : splitInline(inline, /[；;]|\s{2,}/g);
    if (parts.length !== lines) {
      // Keep the markers until all parts have been checked. A number in f(1) or 图（2） belongs to the answer.
      parts = splitInline(inline, /(?=[（(]\s*\d{1,2}\s*[)）]|[①-⑳])/g);
      requireLabels = true;
    }
  }
  if (parts.length !== lines) return null;
  if (lines > 1) {
    const unlabelled = parts.map(([first, ...rest], index) => {
      const match = first?.text?.match(LABEL);
      if (!match || (match[1] ? Number(match[1]) : match[2].charCodeAt(0) - 0x2460 + 1) !== index + 1) return [];
      return trimmed([{ ...first, text: first.text!.slice(match[0].length) }, ...rest]);
    });
    if (unlabelled.every(part => part.length)) parts = unlabelled;
    else if (requireLabels) return null;
  }
  if (parts.some(part => !part.length || lengthOf(part) > LONGEST)) return null;
  return parts;
}

/** The inline nodes parted where the text between them says so; formulas are never parted. */
function splitInline(inline: readonly Json[], separator: RegExp): Json[][] {
  const parts: Json[][] = [[]];
  for (const node of inline) {
    if (node.type !== "text") { parts.at(-1)!.push(node); continue; }
    const text = node.text ?? "";
    let at = 0;
    for (const match of text.matchAll(separator)) {
      if (match.index! > at) parts.at(-1)!.push({ ...node, text: text.slice(at, match.index) });
      if (parts.at(-1)!.length) parts.push([]);
      at = match.index! + match[0].length;
    }
    if (at < text.length) parts.at(-1)!.push({ ...node, text: text.slice(at) });
  }
  return parts.map(trimmed).filter(part => part.length);
}

/** The lines to fill in a question's stem asks for, in order: those outside its choices. */
export function chalkLeeStemBlanks(stem: Json | null | undefined): Json[] {
  const found: Json[] = [];
  const visit = (node: Json) => { if (node.type === "blank") found.push(node); else node.content?.forEach(visit); };
  if (stem) visit(stem);
  return found;
}

/** Only formulas introduce unescaped dollar signs. Plain lines without any
 * dollar signs keep their original spelling, including backslashes. */
export function chalkLeeWriteBlankAnswer(parts: readonly (string | { latex: string })[]): string | null {
  const escape = parts.some(part => typeof part !== "string" || part.includes("$"));
  let answer = "";
  for (const part of parts) {
    if (typeof part === "string") answer += escape ? part.replace(/[\\$]/g, "\\$&") : part;
    else if (/^(?:\\.|[^\\$])+$/.test(part.latex ?? "")) answer += "$" + part.latex + "$";
    else return null;
  }
  return answer.trim() ? answer : null;
}

/**
 * A fill-in line's own answer, the words it was made from: in the explanation of a lesson, a line a student fills in
 * and a teacher's paper prints filled. Kept as written, its formulas in $…$; null for none.
 */
export function chalkLeeBlankOwnAnswer(answer: unknown): Json[] | null {
  if (typeof answer !== "string" || !answer.trim()) return null;
  if (!answer.includes("$")) return [{ type: "text", text: answer }];
  const parts: Json[] = [];
  let end = 0, text = "";
  for (const match of answer.matchAll(/\\([\\$])|\$((?:\\.|[^\\$])+)\$/g)) {
    text += answer.slice(end, match.index);
    if (match[1]) text += match[1];
    else {
      if (text) parts.push({ type: "text", text });
      text = "";
      parts.push({ type: "mathInline", attrs: { latex: match[2] } });
    }
    end = match.index! + match[0].length;
  }
  text += answer.slice(end);
  if (text) parts.push({ type: "text", text });
  return parts;
}

/**
 * Each fill-in line outside the questions with an answer of its own, with that answer. A question's lines are filled from
 * its 答案 instead (see `chalkLeeStemBlanks`), whatever a line keeps.
 */
export function chalkLeeBlanksWithOwnAnswers(root: Json, visit: (blank: Json, answer: Json[]) => void) {
  const walk = (node: Json) => {
    if (node.type === "question" || node.type === "questionGroup") return;
    if (node.type === "blank") {
      const answer = chalkLeeBlankOwnAnswer(node.attrs?.answer);
      if (answer) visit(node, answer);
      return;
    }
    for (const child of node.content ?? []) walk(child);
  };
  walk(root);
}
