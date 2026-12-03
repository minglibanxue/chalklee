import type { ChalkLeeDocument } from "@chalklee/format";
import type { ImportUnit } from "../../shared/conversion/types";
import { importText } from "../../shared/conversion/importDocument";
import { stripDistributorPromo } from "../../shared/conversion/promo";
import { questionsOutOfOrder } from "./questionOrder";

/** What a document made outside ChalkLee lacks against its original: lines of a page or most of it, or questions out of order. */
export interface OwnDocumentGap {
  /** For the agent, with the lines named; its id is how a reason to keep it is given. */
  issue: string;
  /** For the teacher, where the document is checked against the original. */
  place: string;
  page?: number;
  lines: string[];
}

const LINES_NAMED = 6;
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
export function ownDocumentGaps(units: readonly ImportUnit[], document: ChalkLeeDocument): OwnDocumentGap[] {
  const texts = paragraphs(document).map(text => new Set(tokens(text)));
  const index = new Map<string, number[]>();
  texts.forEach((set, at) => { for (const token of set) { let list = index.get(token); if (!list) index.set(token, list = []); list.push(at); } });
  const found = (line: string) => {
    const wanted = [...new Set(tokens(line))];
    if (wanted.length < 3) return true;
    const counts = new Map<number, number>();
    for (const token of wanted) for (const at of index.get(token) ?? []) counts.set(at, (counts.get(at) ?? 0) + 1);
    const best = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 6);
    if (best.some(([, count]) => count >= wanted.length / 2)) return true;
    return best.some(([at]) => [at - 1, at + 1].some(other => other >= 0 && other < texts.length
      && wanted.filter(token => texts[at].has(token) || texts[other].has(token)).length >= wanted.length / 2));
  };
  const misordered = questionsOutOfOrder(document.content.content as any[]).map(({ first, second }) => ({
    issue: `第${first}题排在了第${second}题前面：按原稿顺序调整；原稿确实这样印的，在 keep 中说明。`,
    place: `第${first}题排在了第${second}题前面`, lines: [] as string[]
  }));
  return [...misordered, ...sourceLines(units).flatMap(({ unit, lines }) => {
    const missing = lines.filter(line => !found(line));
    if (!missing.length) return [];
    const where = unit.page ? `原稿第 ${unit.page} 页` : `原稿${unit.label}`;
    const quoted = missing.slice(0, LINES_NAMED).map(line => `“${line.slice(0, 80)}”`).join("；");
    const most = lines.length >= 4 && missing.length * 2 > lines.length;
    return [{
      issue: most ? `${where}的文字大多在文档中找不到（${lines.length} 行中有 ${missing.length} 行），像是这一部分没有转换，例如：${quoted}`
        : `${where}有 ${missing.length} 行文字在文档中找不到：${quoted}`,
      place: most ? `${where}的文字大多没有收进文档` : `${where}有 ${missing.length} 行文字没有收进文档：${quoted}`,
      ...(unit.page ? { page: unit.page } : {}), lines: missing
    }];
  })];
}
