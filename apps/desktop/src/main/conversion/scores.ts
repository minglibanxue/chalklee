import { importText } from "../../shared/conversion/importDocument";
import type { ChalkLeeBlockNode, ChalkLeeDocument } from "@chalklee/format";
import { importSectionLabel, normalizeImportNumber } from "../../shared/conversion/answerSource";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };

const POINTS = String.raw`(\d+(?:\.\d+)?)\s*分`;
/** "（7分）计算" */
const LEADING = new RegExp(String.raw`^[（(]\s*${POINTS}\s*[）)]`);
/** "直接写出得数。(8分)", "骑行了多少千米? (3 分)" */
const ENDING = new RegExp(String.raw`[（(]\s*${POINTS}\s*[）)]$`);

/**
 * Blanks printed for an answer: "（ ）" and "____" in words, an empty bracket, an underline, a circle or a square in a
 * formula. A "○" or "□" in words says where to write ("在○里填上"), not that it is a place to write.
 */
const TEXT_BLANK = /[（(][\s\u3000\u00a0]*[）)]|_{3,}|＿{2,}/g;
const SPACE = String.raw`(?:\s|\\q?quad|\\[ ,;:!]|~|\\enspace|\\hspace\s*\{[^{}]*\})`;
const FORMULA_BLANK = new RegExp(String.raw`(?:\\left)?\(${SPACE}*(?:\\right)?\)|\\underline\s*\{${SPACE}*\}|\\bigcirc|\\square|\\Box|[○□]|(?:\\_){3,}|_{3,}`, "g");
function blanks(node: Node): number {
  if (["questionAnswer", "questionAnalysis", "optionGroup"].includes(node.type)) return 0;
  if (node.type === "blank") return 1;
  if (node.type === "text") return node.text?.match(TEXT_BLANK)?.length ?? 0;
  if (node.type === "mathInline" || node.type === "blockMath") return node.attrs?.latex?.match(FORMULA_BLANK)?.length ?? 0;
  return (node.content ?? []).reduce((sum, child) => sum + blanks(child), 0);
}

/** What a section's title says of its points: "每题2分", "第8题8分", "其余每空1分", "共42分". */
function sectionPoints(text: string) {
  const each = text.match(new RegExp(String.raw`每(?:小)?题\s*${POINTS}`))?.[1];
  const perBlank = [...new Set([...text.matchAll(new RegExp(String.raw`每空\s*${POINTS}`, "g"))].map(match => match[1]))];
  const total = text.match(new RegExp(String.raw`共\s*${POINTS}`))?.[1];
  const numbered = new Map([...text.matchAll(new RegExp(String.raw`第\s*(\d{1,3})\s*题\s*${POINTS}`, "g"))].map(match => [match[1], Number(match[2])]));
  return { each: each ? Number(each) : undefined, perBlank: perBlank.length === 1 ? Number(perBlank[0]) : undefined, total: total ? Number(total) : undefined, numbered };
}

/**
 * Scores come only from what is printed: a question's own "（8分）" at the start of it or at the end of one of its
 * paragraphs, or its section's "每题2分" and "第8题8分". "每空1分" gives each question its blanks' worth only where
 * all of them together come to the section's printed total. Never divide a section total or use cumulative marking
 * points from answer regions.
 */
export function applyImportScores(document: ChalkLeeDocument): void {
  let section = sectionPoints(""), questions: Extract<ChalkLeeBlockNode, { type: "question" | "questionGroup" }>[] = [];
  const printed = (body: Node | undefined) => {
    const leading = importText(body).trimStart().match(LEADING);
    if (leading) return Number(leading[1]);
    // One score, however often it is printed; two different ones are a question's parts, not the question.
    const ending = new Set((body?.content ?? []).filter(block => block.type === "paragraph").map(block => importText(block).trimEnd().match(ENDING)?.[1]).filter(Boolean));
    return ending.size === 1 ? Number([...ending][0]) : undefined;
  };
  const set = (node: ChalkLeeBlockNode, fallback?: number) => {
    if (node.type !== "question" && node.type !== "questionGroup") return;
    const body = node.content.find(region => region.type === "questionStem" || region.type === "questionMaterial");
    // A reading passage without a number is no question: "每题2分" is for each of its questions.
    const passage = node.type === "questionGroup" && node.attrs.number.mode !== "fixed";
    const named = node.attrs.number?.mode === "fixed" ? section.numbered.get(normalizeImportNumber(node.attrs.number.label)) : undefined;
    const score = printed(body as Node) ?? named ?? (passage ? undefined : fallback);
    if (score !== undefined && node.attrs.score == null) node.attrs.score = score;
    if (node.type === "questionGroup") for (const region of node.content) if (region.type === "subQuestionList") region.content.filter(item => item.type === "question").forEach(child => set(child, passage ? fallback : undefined));
  };
  const close = () => {
    const { perBlank, total } = section;
    if (perBlank === undefined || total === undefined || !questions.length) return;
    const worth = questions.map(node => node.attrs.score ?? blanks(node as Node) * perBlank);
    if (worth.some(points => !points) || Math.abs(worth.reduce((sum, points) => sum + points, 0) - total) > 1e-6) return;
    questions.forEach((node, index) => { node.attrs.score ??= worth[index]; });
  };
  for (const block of document.content.content) {
    if (block.type === "heading" || block.type === "paragraph") {
      const text = importText(block);
      if (importSectionLabel(text)) { close(); section = sectionPoints(""); questions = []; }
      const points = sectionPoints(text);
      if (points.each !== undefined) section.each = points.each;
      if (points.numbered.size) section.numbered = points.numbered;
      if (points.perBlank !== undefined) Object.assign(section, { perBlank: points.perBlank, total: points.total });
    } else if (block.type === "question" || block.type === "questionGroup") {
      set(block, section.each);
      questions.push(block);
    }
  }
  close();
}
