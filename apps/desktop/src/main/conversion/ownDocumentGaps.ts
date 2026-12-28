import { setImmediate as yieldToEvents } from "node:timers/promises";
import { chalkLeeQuestionLabelValue, type ChalkLeeDocument } from "@chalklee/format";
import type { ImportUnit } from "../../shared/conversion/types";
import { importText, questionsWithoutFigures } from "../../shared/conversion/importDocument";
import { stripDistributorPromo } from "../../shared/conversion/promo";
import { questionsOutOfOrder } from "./questionOrder";
import { paperFaults, sharedMaterialRuns, splitStatements } from "./autonomous/state";

/**
 * What stands in the way of a document made outside ChalkLee, as the checks of ChalkLee's own conversion find it: lines
 * of a page or most of it missing, questions out of order, or a structure that reads wrong.
 */
export interface OwnDocumentGap {
  /** For the agent, with the lines named; its id is how a reason to keep it is given. */
  issue: string;
  /** For the teacher, where the document is checked against the original. */
  place: string;
  page?: number;
  /** The block the teacher is taken to. */
  nodeId?: string;
  lines: string[];
}

const LINES_NAMED = 6;
/** A question by its number: "第3题", or the label printed for it, as "【典例2】". */
const questionName = (label: string) => chalkLeeQuestionLabelValue(label) === null ? label : `第${label}题`;
const questionsNamed = (labels: string[]) => labels.every(label => chalkLeeQuestionLabelValue(label) !== null) ? `第${labels.join("、")}题` : labels.join("、");
const FIGURE_NAME = /^[（(]?\s*第\s*\d{1,3}\s*题\s*图?\s*\d{0,2}\s*[）)]?$/;
const INLINE = new Set(["text", "mathInline", "blank", "imageInline", "hardBreak"]);

/**
 * What a line is compared by: pairs of neighboring Chinese characters, words of two or more letters, and numbers. Formula
 * markup, punctuation, single letters and spacing differ between a text layer and LaTeX and say nothing of the line.
 */
function tokens(text: string): string[] {
  const plain = text.normalize("NFKC").toLowerCase().replace(/\\[a-z]+/g, " ");
  const result: string[] = [];
  for (const run of plain.match(/\p{Script=Han}+|[a-z]{2,}|\d+/gu) ?? []) {
    if (!/\p{Script=Han}/u.test(run)) result.push(run);
    else if (run.length === 1) result.push(run);
    else for (let index = 0; index + 1 < run.length; index++) result.push(run.slice(index, index + 2));
  }
  return result;
}
/** A line worth looking for: a sentence, not a formula, a label or a list of options. */
const sentence = (text: string) => (text.match(/\p{Script=Han}/gu)?.length ?? 0) >= 4 || (text.normalize("NFKC").match(/[A-Za-z]{2,}/g)?.length ?? 0) >= 4;

/** The document's text by paragraph, with the words of its drawings: a redrawn figure keeps its labels. */
function paragraphs(document: ChalkLeeDocument): string[] {
  const result: string[] = [];
  const visit = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node.content) && node.content.length && node.content.every((child: any) => INLINE.has(child?.type))) { result.push(importText(node)); return; }
    for (const key of ["caption", "alt"]) if (typeof node.attrs?.[key] === "string" && node.attrs[key].trim()) result.push(node.attrs[key]);
    if (typeof node.attrs?.svg === "string") for (const match of node.attrs.svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) result.push(match[1].replace(/<[^>]+>/g, " "));
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(document.content);
  return result.filter(text => text.trim());
}

/** The original's lines a check can trust, page by page: a text layer's lines or the native paragraphs of a file. */
function sourceLines(units: readonly ImportUnit[]): { unit: ImportUnit; lines: string[] }[] {
  const pdf = units.filter(unit => unit.pdfText?.lines.length);
  // A header, footer or watermark prints on many pages; with its page number written out it is the same line.
  const key = (text: string) => text.replace(/\s+/g, "").replace(/\d+/g, "#");
  const pages = new Map<string, number>();
  for (const unit of pdf) for (const line of new Set(unit.pdfText!.lines.map(line => key(line.text)))) pages.set(line, (pages.get(line) ?? 0) + 1);
  return units.flatMap(unit => {
    if (unit.pdfText?.lines.length) {
      const figures = unit.images.flatMap(image => image.pageBounds ? [image.pageBounds] : []);
      const omitted = new Set(unit.pdfText.omittedMargins.map(text => text.replace(/\s+/g, "")));
      const strips = new Set((unit.pdfText.regions ?? []).map(region => region.ref));
      const lines = unit.pdfText.lines.flatMap(line => {
        const text = stripDistributorPromo(line.text).trim(), [x, y, w, h] = line.box, cx = x + w / 2, cy = y + h / 2;
        if (!sentence(text) || strips.has(line.ref) || /\[图片/.test(text) || y < 40 || y + h > 960 || omitted.has(line.text.replace(/\s+/g, ""))
          || FIGURE_NAME.test(text.replace(/\s/g, "")) || (pages.get(key(line.text)) ?? 0) > 1
          || figures.some(([fx, fy, fw, fh]) => cx >= fx && cx <= fx + fw && cy >= fy && cy <= fy + fh)) return [];
        return [text];
      });
      return lines.length ? [{ unit, lines }] : [];
    }
    // A scan has no text to compare with; a DOC, DOCX, LaTeX or Markdown original has its own paragraphs.
    if (unit.page !== undefined || !unit.nativeReferences) return [];
    const lines = unit.blocks.flatMap(block => paragraphs({ content: { type: "doc", content: [block] } } as unknown as ChalkLeeDocument)).filter(sentence);
    return lines.length ? [{ unit, lines }] : [];
  });
}

/**
 * The original's sentences missing from a document an agent made in its own way. Each line is looked for in the document's
 * paragraphs, two neighbors together when a line runs on over a paragraph's end: half of what it says has to be there. A
 * page with most of its lines missing is reported as a page, since that is either a page left out or a text layer that
 * is not what the page shows; whichever it is, the agent says.
 */
export async function ownDocumentGaps(units: readonly ImportUnit[], document: ChalkLeeDocument, copies: readonly { id: string; number: string }[] = []): Promise<OwnDocumentGap[]> {
  let nextYield = performance.now() + 12;
  const texts = paragraphs(document).map(text => new Set(tokens(text)));
  const index = new Map<string, number[]>();
  texts.forEach((set, at) => { for (const token of set) { let list = index.get(token); if (!list) index.set(token, list = []); list.push(at); } });
  // A common word or number can occur in thousands of paragraphs. Reuse the
  // counts and rank candidates only when no single paragraph covers the line.
  const counts = new Uint32Array(texts.length), candidates: number[] = [];
  const found = (line: string) => {
    const wanted = [...new Set(tokens(line))];
    if (wanted.length < 3) return true;
    for (const at of candidates) counts[at] = 0;
    candidates.length = 0;
    for (const token of wanted) for (const at of index.get(token) ?? []) {
      if (!counts[at]) candidates.push(at);
      if (++counts[at] >= wanted.length / 2) return true;
    }
    const best = candidates.sort((a, b) => counts[b] - counts[a]).slice(0, 6);
    return best.some(at => [at - 1, at + 1].some(other => other >= 0 && other < texts.length
      && wanted.filter(token => texts[at].has(token) || texts[other].has(token)).length >= wanted.length / 2));
  };
  // A solved copy the program could not join to the paper is asked about on its own: the order checked is the paper's, before it.
  const blocks = document.content.content as any[], copied = new Set(copies.map(copy => copy.id)), copy = blocks.findIndex(block => copied.has(block.attrs?.id));
  const misordered = questionsOutOfOrder(copy >= 0 ? blocks.slice(0, copy) : blocks).map(({ first, second }) => ({
    issue: `第${first}题排在了第${second}题前面：按原稿顺序调整；原稿确实这样印的，在 keep 中说明。`,
    place: `第${first}题排在了第${second}题前面`, lines: [] as string[]
  }));
  const repeated: OwnDocumentGap[] = copies.length ? [{
    issue: `${questionsNamed(copies.map(copy => copy.number))}和前面的同号题目像是同一道题，是解析版又印了一遍：ChalkLee 只合并文字和题图都相同的，这${copies.length > 1 ? "几" : ""}道没能合并。把${copies.length > 1 ? "它们" : "它"}的答案和解析放进前面对应的原题（原题文字不变），删去重复的题；确实是不同的题，在 keep 中说明。`,
    place: `${questionsNamed(copies.map(copy => copy.number))}和前面的同号题目像是同一道题（解析版又印了一遍），两处都保留了`, nodeId: copies[0].id, lines: [] }] : [];
  const gaps: OwnDocumentGap[] = [...misordered, ...repeated, ...structureGaps(units, document)];
  if (performance.now() >= nextYield) {
    await yieldToEvents();
    nextYield = performance.now() + 12;
  }
  for (const { unit, lines } of sourceLines(units)) {
    const missing: string[] = [];
    for (const line of lines) {
      if (performance.now() >= nextYield) {
        await yieldToEvents();
        nextYield = performance.now() + 12;
      }
      if (!found(line)) missing.push(line);
    }
    if (!missing.length) continue;
    const where = unit.page ? `原稿第 ${unit.page} 页` : `原稿${unit.label}`;
    const quoted = missing.slice(0, LINES_NAMED).map(line => `“${line.slice(0, 80)}”`).join("；");
    const most = lines.length >= 4 && missing.length * 2 > lines.length;
    gaps.push({
      issue: most ? `${where}的文字大多在文档中找不到（${lines.length} 行中有 ${missing.length} 行），像是这一部分没有转换，例如：${quoted}`
        : `${where}有 ${missing.length} 行文字在文档中找不到：${quoted}`,
      place: most ? `${where}的文字大多没有收进文档` : `${where}有 ${missing.length} 行文字没有收进文档：${quoted}`,
      ...(unit.page ? { page: unit.page } : {}), lines: missing
    });
  }
  return gaps;
}

/**
 * What the structure of the paper shows wrong, found as in ChalkLee's own conversion and said in the document's terms:
 * paragraphs that read as the shared material of the questions after them, a combination choice's statements set out as a
 * second question of its number, a question that speaks of its figure without one, a blank with no question for it, and a
 * formula that cannot be shown.
 */
function structureGaps(units: readonly ImportUnit[], document: ChalkLeeDocument): OwnDocumentGap[] {
  const blocks = document.content.content as any[];
  // Figures whose captions name their questions are no shared material.
  const captioned = new Set(units.flatMap(unit => unit.images.flatMap(image => image.questionNumber ? [image.id] : [])));
  const faults = paperFaults(document.content);
  return [
    ...sharedMaterialRuns(blocks, captioned).map(run => ({
      issue: `${questionsNamed([run.first, run.last]).replace("、", "–")}前有 ${run.paragraphs} 段正文不在任何题目中，像是这几题共用的${run.named ? "材料" : "阅读材料"}：整理成一个 questionGroup，材料${run.named ? "和配图" : ""}放进 questionMaterial，这几题放进它的 subQuestionList；原稿中确实是独立说明的，在 keep 中说明。`,
      place: `${questionsNamed([run.first, run.last]).replace("、", "–")}前的 ${run.paragraphs} 段正文像是这几题共用的材料，没有和题目放在一起`, nodeId: run.id, lines: [] })),
    ...splitStatements(blocks).map(({ number, marks, id }) => ({
      issue: `${questionName(number)}的${marks}说法被单独放成了一道同号题：它们属于前一道${questionName(number)}，按原稿顺序放进它的题干（题干文字之后、选项之前），删去多出的这道题。`,
      place: `${questionName(number)}的${marks}说法单独成了一道题`, nodeId: id, lines: [] })),
    ...questionsWithoutFigures(blocks).map(({ label, words, id }) => ({
      issue: `${label ? questionName(label) : `无题号的题目（${words}…）`}说到图，题干和共用材料中却没有图：把原稿的题图放进这道题，几题共用的放进题组材料；原稿确实没有图的，在 keep 中说明。`,
      place: `${label ? questionName(label) : `“${words}…”这道题`}说到图，题目里没有图`, nodeId: id, lines: [] })),
    ...faults.blanks.map(({ number, id }) => ({
      issue: `题组材料中有第${number}空，subQuestionList 中却没有第${number}小题：按原稿编号补上这道小题，不要删去材料中的空。`,
      place: `材料中第${number}空没有对应的小题`, nodeId: id, lines: [] })),
    ...faults.formulas.map(({ latex, id }) => ({
      issue: `公式写法无效，显示不出来：${latex.slice(0, 100)}。按 LaTeX 改正。`,
      place: `一处公式显示不出来：${latex.slice(0, 40)}`, nodeId: id, lines: [] }))
  ];
}
