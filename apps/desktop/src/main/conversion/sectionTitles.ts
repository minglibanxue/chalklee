import type { ChalkLeeBlockNode, ChalkLeeDocument } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";
import type { ImportUnit } from "../../shared/conversion/types";
import { chineseNumber, importSectionLabel } from "../../shared/conversion/answerSource";
import { importPrintedExampleLabel, importQuestionLabel } from "../../shared/conversion/questionAnchors";
import { questionTypeFromHeading } from "../../shared/questionBank/questionTypes";

/** Its letters and digits, as a line is compared with the same line printed again. */
const wordsOf = (text: string) => text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");

/** A page's number printed on a line of its own: "第 5 页", "第2页 共8页", "- 3 -", "3/8". */
const PAGE_NUMBER = /^(?:第\s*\d{1,3}\s*页(?:\s*[,，、/／]?\s*共\s*\d{1,3}\s*页)?|[-—–]\s*\d{1,3}\s*[-—–]|\d{1,3}\s*[/／]\s*\d{1,3})$/;
export const isPageNumberLine = (text: string) => PAGE_NUMBER.test(text.normalize("NFKC").trim());

/**
 * "第 23 天打卡练习" is "第#天打卡练习" numbered 23: what a line is with its number taken out, where the number comes near its
 * beginning, as in "Day 3", "Unit 2 …", "第三课时". Figures, tables, pages and what is numbered as questions are no series of titles.
 */
function seriesOf(text: string): { key: string; number: number } | undefined {
  const line = text.normalize("NFKC").replace(/\s+/g, "");
  if (!line || line.length > 30 || isPageNumberLine(text) || importPrintedExampleLabel(line) || importQuestionLabel(line)) return undefined;
  const match = line.match(/^(\D{0,6}?)(\d{1,3}|[一二三四五六七八九十百〇零]{1,4})(?!\d)(.*)$/);
  const number = match ? chineseNumber(match[2]) : undefined;
  if (!match || number === undefined) return undefined;
  const key = `${match[1]}#${match[3]}`;
  if (wordsOf(key).length < 2 || /^(?:图|表|fig|figure|table)#/i.test(key)) return undefined;
  return { key, number };
}

/**
 * The lines among `lines` that are titles of one series, three or more printed with numbers going up and something
 * between each and the next: "第 1 天打卡练习" to "第 50 天打卡练习", "Passage 1" to "Passage 4". `lines` is what may be such
 * a title, short lines on their own, each with where it is in the paper.
 */
export function sectionSeries(lines: { at: number; text: string }[]): Set<number> {
  const series = new Map<string, { index: number; at: number; number: number }[]>();
  lines.forEach((line, index) => {
    const found = seriesOf(line.text);
    if (found) series.set(found.key, [...series.get(found.key) ?? [], { index, at: line.at, number: found.number }]);
  });
  const titles = new Set<number>();
  for (const members of series.values())
    if (members.length >= 3 && members.every((member, index) => !index || member.number > members[index - 1].number && member.at - members[index - 1].at > 1))
      members.forEach(member => titles.add(member.index));
  return titles;
}

/** The paper's title as its first line before any question, which a book or paper may print again at the top of each page. */
export function openingTitle(lines: { text: string; question?: boolean }[]): string | undefined {
  const first = lines.find(line => line.question || wordsOf(line.text));
  const words = first && !first.question ? wordsOf(first.text) : "";
  return words.length >= 4 ? words : undefined;
}
export const isOpeningTitle = (title: string | undefined, text: string) => !!title && wordsOf(text) === title;

/** A book's running title may be different from the cover. Confirm the same short line in the top margin
 * on at least three pages. A reading with no coordinates can then match it, but only as its first line. */
export function runningPdfTitles(units: readonly ImportUnit[]): Map<string, string> {
  const pages = new Map<string, Set<number>>(), lines = new Map<string, string>();
  if (units.length < 3) return lines;
  const key = (text: string) => text.normalize("NFKC").replace(/\s/g, "").replace(/[∙⋅]/g, "·");
  for (const unit of units) {
    if (!unit.page || unit.page === 1 || unit.sourceRegion) continue;
    const first = unit.blocks[0];
    if (!first || (first.type !== "heading" && first.type !== "paragraph") || !first.content?.every(part => part.type === "text")) continue;
    const ref = first.attrs.id, text = importText(first), title = key(text), box = unit.sourceBoxes?.[ref];
    if (title.length > 48 || wordsOf(title).length < 6 || !/\p{L}/u.test(title)) continue;
    if (box) {
      if (box[1] < 0 || box[3] <= 0 || box[1] + box[3] > 60) continue;
      const seen = pages.get(title) ?? new Set<number>();
      seen.add(unit.page);
      pages.set(title, seen);
    }
    lines.set(ref, text);
  }
  for (const [ref, text] of lines) if ((pages.get(key(text))?.size ?? 0) < 3) lines.delete(ref);
  return lines;
}

/** Nothing but words. */
const onlyWords = (block: ChalkLeeBlockNode) => ["heading", "paragraph"].includes(block.type)
  && ((block as { content?: { type: string }[] }).content ?? []).every(node => node.type === "text" || node.type === "mathInline" || node.type === "hardBreak");

/** A line of student details followed by a section title belongs above the first question. Move both
 * paragraphs intact so the original still locates them and the name blanks don't count towards the score. */
function separatePaperHeading(blocks: ChalkLeeBlockNode[]) {
  const at = blocks.findIndex(block => block.type === "question" || block.type === "questionGroup");
  const first = blocks[at];
  if (first?.type !== "question" || first.content[0]?.type !== "questionStem") return;
  const stem = first.content[0].content;
  if (stem.length < 3) return;
  const [fields, section] = stem;
  if (fields.type !== "paragraph" || fields.content?.some(part => part.type === "imageInline")
    || section.type !== "paragraph" || !onlyWords(section)) return;
  const labels = importText(fields).normalize("NFKC").replace(/[\s:_—…-]/g, "");
  if (!/^(?:学校|年级|班级|姓名|学号|考号|座位号|得分){2,}$/.test(labels)) return;
  const title = importText(section).normalize("NFKC").replace(/\s/g, "");
  if (title.length > 30 || !importSectionLabel(title) || !questionTypeFromHeading(title, null)
    || !/^[\p{L}\d、.]+[。:]?(?:\([^()]+分\))?[。:]?$/u.test(title)) return;
  if (!stem.slice(2).some(block => importText(block).trim())) return;
  const { listType: _list, listStart: _start, ...attrs } = section.attrs;
  stem.splice(0, 2);
  blocks.splice(at, 0, fields, { ...section, type: "heading", attrs: { ...attrs, level: 2 } });
}

/**
 * The paper's titles once it is organized: its title printed again at the top of a page of the original, and a page's
 * number, go; the titles of one series ("第 1 天打卡练习", "第 2 天打卡练习", …) are titles all, at the level of those that
 * are, where parts of a long paper organized apart made some of them titles and others not. A title printed again in a
 * document of no pages, as a Word document's sections of the same name, stays.
 */
export function settleSectionTitles(document: ChalkLeeDocument, running?: ReadonlyMap<string, string>): void {
  let blocks = document.content.content as ChalkLeeBlockNode[];
  // Where each block was printed: its page and, where known, how far down it. The top line of a page is the highest
  // there and its foot the lowest; without that, a block on a page the blocks before it were not on, as an answer key
  // out of the printed order may not be.
  const pageOf = new Map<string, { page: number; top?: number }>(), highest = new Map<number, number>(), lowest = new Map<number, number>();
  for (const anchor of document.provenance?.anchors ?? []) {
    const { page, box } = anchor.locator as { page?: unknown; box?: unknown };
    if (typeof page !== "number") continue;
    const top = Array.isArray(box) && typeof box[1] === "number" ? box[1] : undefined;
    if (!pageOf.has(anchor.nodeId)) pageOf.set(anchor.nodeId, { page, top });
    if (top !== undefined) {
      highest.set(page, Math.min(highest.get(page) ?? Infinity, top));
      lowest.set(page, Math.max(lowest.get(page) ?? -Infinity, top));
    }
  }
  const atTop = (id: string, before?: number) => {
    const at = pageOf.get(id);
    // The highest *located* line may still be well inside the body if the other lines have no coordinates.
    return !!at && (at.top !== undefined ? at.top <= 100 && at.top <= highest.get(at.page)! + 1 : before !== undefined && at.page !== before);
  };
  // A page's number is a line at the top or foot of its page; one elsewhere, as an answer of "1/3", stays.
  const atEdge = (id: string, text: string) => {
    const at = pageOf.get(id);
    return at?.top !== undefined ? at.top <= highest.get(at.page)! + 1 || at.top >= lowest.get(at.page)! - 1 : /^第/.test(text.trim());
  };
  let last: number | undefined;
  const pageTop = blocks.map(block => {
    const top = atTop(block.attrs.id, last), at = pageOf.get(block.attrs.id);
    if (at) last = at.page;
    return top;
  });
  const title = openingTitle(blocks.map(block => ({ text: onlyWords(block) ? importText(block) : "", question: block.type === "question" || block.type === "questionGroup" })));
  const opening = blocks.findIndex(block => onlyWords(block) && isOpeningTitle(title, importText(block)));
  const isRunning = (block: ChalkLeeBlockNode) => running?.has(block.attrs.id) && running.get(block.attrs.id) === importText(block);
  const gone = new Set(blocks.filter((block, at) => onlyWords(block)
    && (isRunning(block) || at > opening && pageTop[at] && isOpeningTitle(title, importText(block)) || isPageNumberLine(importText(block)) && atEdge(block.attrs.id, importText(block)))).map(block => block.attrs.id));
  // The title printed again where a passage or a question runs onto the next page is in the question; an answer or an
  // analysis of nothing but it, from the top of a page of the answers, goes with it.
  if (title || running?.size) {
    const within = (node: { type?: string; content?: unknown[] }): boolean => {
      const content = node.content as ChalkLeeBlockNode[] | undefined;
      if (!Array.isArray(content)) return false;
      let before: number | undefined;
      const titles = new Set(content.filter(child => {
        const printed = child?.attrs?.id ? pageOf.get(child.attrs.id) : undefined;
        const drop = onlyWords(child) && (isRunning(child) || isOpeningTitle(title, importText(child)) && atTop(child.attrs.id, before));
        if (printed) before = printed.page;
        return drop;
      }));
      const region = node.type === "questionAnswer" || node.type === "questionAnalysis";
      if (titles.size === content.length && !region) titles.clear();
      const kept = content.filter(child => !titles.has(child) && !within(child as { content?: unknown[] }));
      for (const child of content) if (!kept.includes(child)) gone.add(child.attrs.id);
      node.content = kept;
      return region && !!titles.size && !kept.length;
    };
    for (const block of blocks) if (block.type !== "heading" && block.type !== "paragraph") within(block as { content?: unknown[] });
  }
  if (gone.size) {
    blocks = blocks.filter(block => !gone.has(block.attrs.id));
    document.content.content = blocks as typeof document.content.content;
    if (document.provenance?.anchors) document.provenance.anchors = document.provenance.anchors.filter(anchor => !gone.has(anchor.nodeId));
  }
  const lines = blocks.flatMap((block, at) => onlyWords(block) ? [{ at, text: importText(block) }] : []);
  const series = new Map<string, number[]>();
  for (const index of sectionSeries(lines)) {
    const key = seriesOf(lines[index].text)!.key;
    series.set(key, [...series.get(key) ?? [], lines[index].at]);
  }
  for (const members of series.values()) {
    const headings = members.map(at => blocks[at]).filter(block => block.type === "heading") as Extract<ChalkLeeBlockNode, { type: "heading" }>[];
    if (!headings.length) continue;
    const count = new Map<number, number>();
    for (const heading of headings) count.set(heading.attrs.level, (count.get(heading.attrs.level) ?? 0) + 1);
    // As most of them are; as evenly, the lower, the paper's own title being above them.
    const level = [...count].sort((one, other) => other[1] - one[1] || other[0] - one[0])[0][0] as 1 | 2 | 3 | 4 | 5 | 6;
    const textAlign = headings.find(heading => heading.attrs.level === level)?.attrs.textAlign;
    for (const at of members) {
      const block = blocks[at] as any;
      if (block.type === "heading") { block.attrs.level = level; continue; }
      const { listType: _list, listStart: _start, ...attrs } = block.attrs;
      blocks[at] = { type: "heading", attrs: { ...attrs, level, ...textAlign ? { textAlign } : {} }, ...block.content ? { content: block.content } : {} } as ChalkLeeBlockNode;
    }
  }
  separatePaperHeading(blocks);
}
