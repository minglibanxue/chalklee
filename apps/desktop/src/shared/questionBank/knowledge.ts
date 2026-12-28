import type { ChalkLeeDocument } from "@chalklee/format";
import { chalkLeeBoxGroup, chalkLeeBoxTitleWord } from "../document/blockKinds";
import { CHALKLEE_COLUMNS_KIND } from "../document/columnRuns";
import { documentNote } from "../document/note";
import { estimateBlocksPaperSize } from "./paperSize";
import { questionTypeFromHeading } from "./questionTypes";
import {
  compareFolderPaths, createTagTreeCounter, cyrb53, isQuestionContextTag, nodeText, normalizeQuestionPaths, normalizeQuestionQuery, normalizeQuestionText,
  QUESTION_BANK_SORTS, questionFolderPaths, questionLocationMatcher, type QuestionBankLocations, questionPaperContext, questionPaperTypeCourse, questionTagContext, type QuestionBankCount, type QuestionBankIndexStatus, type QuestionBankSort, type QuestionBankTagTreeCounts, type QuestionSnapshotAsset
} from "./search";
import type { QuestionTagTree } from "./tagTree";

/**
 * Knowledge in the library: an explanation a teacher wrote once and teaches again. A framed block of a kind of
 * knowledge (知识要点, 方法, 注意) is one wherever it is, whatever its length. Older documents hold it in other ways too,
 * such as a 考点's definitions and method under its heading, or a 方法总结 box of no kind. A document ChalkLee AI or the teacher
 * has gone through marks it on its blocks (`metadata.knowledgeMarked`); in any other it is found the
 * way its questions are, so nothing has to be marked: a heading and what follows it up to the next
 * heading or the first question, or a box holding no question. The questions after it stay questions
 * in the library; what it is about is marked with it, or comes from their knowledge-point tags.
 */
export interface KnowledgeEntry {
  path: string;
  relativePath: string;
  documentTitle: string;
  /** The teacher's note on the document, searched like its name. */
  documentNote?: string;
  /** Its first block: the heading, or the box. */
  knowledgeId: string;
  /** The heading's words, or the box's title; for a box without one, its first line. */
  title: string;
  /** The kind of block it is (方法, 注意); absent for knowledge an older document holds under a heading. */
  kind?: string;
  /** The headings it sits under, outermost first, without its own. */
  trail: string[];
  /** What it says below its title, formulas as `$latex$`, one line per paragraph. */
  text: string;
  /** The knowledge points it teaches, set on it or else those of the questions taught after it in its section, most used first. */
  tags: string[];
  /** The grades set on it, as a 八年级 among its mark's tags; empty when it takes its document's. */
  ownGrades: number[];
  /** Its document's grades, set in its properties or read from its name and folders. */
  autoGrades: number[];
  /** Top-level blocks it takes, title included. */
  blockCount: number;
  imageCount: number;
  /** Changes with anything saved in its blocks. */
  contentHash: string;
  /** Its words, whatever it is named: the same in each copy of it. */
  wordsHash: string;
  /** Position of its first block in the document. */
  order: number;
  /** Marked by ChalkLee AI or the teacher, not found by the headings. */
  marked?: true;
  /** Its document's column width and about how tall it is there, so its card sits as a question's does. */
  paper: { widthPx: number; heightPx: number };
}

export interface IndexedKnowledge extends KnowledgeEntry {
  key: string;
  /** Tags other than year and grade tags. */
  topics: string[];
  /** Shared by copies of the same explanation in different documents. */
  core: string;
  search: { title: string; text: string; meta: string };
}

export type KnowledgeSort = Extract<QuestionBankSort, "default" | "recent" | "document">;

export const isKnowledgeSort = (value: unknown): value is KnowledgeSort => value === "default" || value === "recent" || value === "document";

export const KNOWLEDGE_SORTS: ReadonlyArray<{ value: KnowledgeSort; label: string; buttonLabel: string }> = QUESTION_BANK_SORTS
  .filter((option): option is { value: KnowledgeSort; label: string; buttonLabel: string } => isKnowledgeSort(option.value));

export interface KnowledgeSearchRequest extends QuestionBankLocations {
  query: string;
  /** As for questions: an entry meets a unit when it carries any of its tags. */
  tagUnits?: string[][] | null;
  tagMatch?: "any" | "all";
  untagged?: boolean;
  /** Only knowledge in this ChalkLee, by its workspace-relative path. */
  document?: string | null;
  /** Only knowledge for this grade, 1–12. */
  grade?: number | null;
  /** Only knowledge of this kind, as 方法. */
  kind?: string | null;
  sort?: KnowledgeSort;
  limit?: number;
}

export interface KnowledgeResult extends KnowledgeEntry {
  /** How many other documents hold the same explanation. */
  copies: number;
}

export interface KnowledgeSearchResponse {
  revision: number;
  tokens: string[];
  total: number;
  items: KnowledgeResult[];
  facets: { tagTree?: QuestionBankTagTreeCounts; folders: QuestionBankCount[]; documents?: QuestionBankCount[]; grades: QuestionBankCount<number>[]; kinds: QuestionBankCount[] };
  status: QuestionBankIndexStatus;
  /** Every piece of knowledge in the workspace, one per explanation. */
  knowledgeCount: number;
  /** Documents in the search's folders or document that ChalkLee AI has not gone through for their knowledge. */
  pending?: number;
}

/** One saved piece of knowledge with the pictures it shows, read fresh for a card or for putting it in a document. */
export interface KnowledgeSnapshot {
  location: { path: string; relativePath: string; documentTitle: string; knowledgeId: string };
  title: string;
  contentHash: string;
  /** Its blocks as saved, heading or box first. */
  nodes: Array<{ type: string; attrs?: Record<string, unknown>; content?: unknown[] }>;
  assets: QuestionSnapshotAsset[];
  /** Its document's look holding only these blocks, for drawing them as on the page. */
  document: ChalkLeeDocument;
  paper: { hasMath: boolean };
  /** The knowledge points it is about, for listing questions to go with it. */
  tags: string[];
}

type JsonNode = { type?: string; text?: string; attrs?: Record<string, any>; content?: JsonNode[] };

export const knowledgeColumnContent = (node: JsonNode) =>
  node.type === "box" && node.attrs?.kind === CHALKLEE_COLUMNS_KIND && !node.attrs.knowledge && node.content?.length ? node.content : null;

/** A column run changes the page, not the reading order. Read its paragraphs up to the
 * first example or marked end, keeping the original ids for the library and basket.
 * A mark placed on the box itself still describes that whole box. */
export function knowledgeReadingOrder<T extends Pick<ChalkLeeDocument, "content">>(document: T): T {
  const blocks = document.content.content as unknown as JsonNode[];
  if (!blocks.some(knowledgeColumnContent)) return document;
  const ends = new Map<string, string>();
  const order = blocks.flatMap(node => {
    const children = knowledgeColumnContent(node);
    if (!children) return [node];
    const last = children.at(-1)?.attrs?.id;
    if (last && node.attrs?.id) ends.set(node.attrs.id, last);
    return children;
  });
  const content = order.map(node => {
    const mark = node.attrs?.knowledge;
    const lastBlockId = mark?.lastBlockId && ends.get(mark.lastBlockId);
    return lastBlockId ? { ...node, attrs: { ...node.attrs, knowledge: { ...mark, lastBlockId } } } : node;
  });
  return { ...document, content: { ...document.content, content } } as T;
}

const isQuestion = (node: JsonNode) => node.type === "question" || node.type === "questionGroup";
const holdsQuestion = (node: JsonNode): boolean => isQuestion(node) || (node.content ?? []).some(holdsQuestion);
const countNodes = (node: JsonNode, types: readonly string[]): number =>
  (types.includes(node.type ?? "") ? 1 : 0) + (node.content ?? []).reduce((total, child) => total + countNodes(child, types), 0);
const tidyLine = (text: string) => text.replace(/[ \t　]+/g, " ").trim();
const linesOf = (node: JsonNode) => nodeText(node).split("\n").map(tidyLine).filter(Boolean);

/**
 * A heading that leads into exercises, answers or a paper's parts teaches nothing itself: "课后作业", "二、填空题",
 * "例题精讲", "参考答案". A 题型 heading may well hold the way to solve that kind of question, so it is not one.
 */
const EXERCISE_HEADING = /练习|作业|习题|测试|检测|试题|试卷|真题|精练|演练|答案|解析|详解|解答|参考|目录|例题|典例|变式|自测|闯关|过关|通关|小测|周测|月考|期中|期末|模拟|训练|默写|听写|原稿|待核对|按要求|看图|([做填算连选画圈写读比找])一\1|第\s*[一二三四五六七八九十\d]+\s*关/;
/** A heading inside knowledge that leads into examples or exercises, as “二、例题精讲”; one such as “考点解析” teaches. */
const LEAD_IN_HEADING = /例题|典例|例析|练习|习题|作业|训练|精练|演练|变式|自测|检测|巩固|闯关/;
/** What a part says about answering its questions: "本大题共 5 小题，每小题 3 分。" */
const INSTRUCTIONS = /本大题|本题共|本部分|本卷|本试卷|注意事项|满分|共\s*\d+\s*小?题|每小?题\s*\d|每空\s*\d|答题[纸卡]|写在|作答|涂黑|符合题目要求|选出最佳|听(?:下面|第)|directions?\s*[:：]/i;
/** Answers set out as paragraphs, as a converted answer section left unlinked: "答案", "【解析】……". */
const ANSWER_LINE = /^(?:【\s*)?(?:参考)?(?:答案|解析|详解|点评)(?:与解析)?(?:\s*】)?\s*[:：]?$|^【(?:答案|解析|详解)】/;
/** A paper's head, where students write their names. */
const PAPER_HEAD = /(?:班级|姓名|学号|考号)\s*[:：]?\s*[_＿]{2,}/;
/** A line of a table of contents: a title and its page. */
const CONTENTS_LINE = /\S(?:\s*(?:\.{3,}|…+|·{3,})\s*|\s+)\d{1,3}$/;
/** A heading that is a question's part, "(1) 求离心率。", or a scored part of a paper, "三、实践小工坊（共14☆）". */
const PAPER_PART_HEADING = /^[（(]\s*\d{1,2}\s*[）)]|^[①-⑳]|[（(]\s*共\s*\d+\s*(?:分|☆|★|颗星)/;
/** A title that says it teaches something, as 知识点1 or 方法总结, keeps even one short line before its questions. */
const TEACHING_TITLE = /考点|知识|要点|方法|技巧|总结|归纳|梳理|概念|定义|定理|定律|公式|性质|规律|易错|注意|大招|模型|结论/;
/** A passage to read, as a paper's reading material outside its questions: a long line mostly in letters. */
const isPassage = (line: string) => line.length >= 150 && (line.match(/[A-Za-z]/g)?.length ?? 0) * 2 > line.length;
/** A line of a paper's own rather than of teaching: its head, what a part says about answering, contents, answers. */
const paperLine = (line: string) => INSTRUCTIONS.test(line) || PAPER_HEAD.test(line) || ANSWER_LINE.test(line) || CONTENTS_LINE.test(line);

/**
 * Whether a document is a paper to answer: in two places or more it asks for names or says how to answer its parts
 * (本大题共…，每小题 3 分；注意事项). There only what says it teaches, as 考点梳理, is found as knowledge by its headings.
 */
function isAnswerPaper(blocks: readonly JsonNode[]): boolean {
  let found = 0;
  for (const block of blocks) {
    if (!holdsQuestion(block) && linesOf(block).some(line => INSTRUCTIONS.test(line) || PAPER_HEAD.test(line)) && ++found >= 2) return true;
  }
  return false;
}

/**
 * How many words a document says outside its questions that may teach: not its title or headings, a paper's head,
 * instructions and contents, answers set out as paragraphs, or a passage to read.
 */
export function knowledgeExplanationWords(document: Pick<ChalkLeeDocument, "content">): number {
  let words = 0;
  for (const block of (knowledgeReadingOrder(document).content.content as unknown as JsonNode[]).slice(1)) {
    if (holdsQuestion(block) || block.type === "heading") continue;
    for (const line of linesOf(block)) if (!paperLine(line) && !isPassage(line)) words += line.replace(/\s+/g, "").length;
  }
  return words;
}

/** Longer than this it is a part of a book, not one point taught. */
const MAX_TEXT = 6000;
const MAX_TAGS = 6;

interface KnowledgeRun {
  start: JsonNode;
  blocks: JsonNode[];
  title: string;
  /** Lines below the title. */
  lines: string[];
  trail: string[];
  /** Heading level it is under, for how far its section goes; a box ends at the next heading. */
  level: number;
  order: number;
  /** Index after its last block. */
  end: number;
  /** The knowledge points marked with it, if any. */
  tags?: string[];
  /** What kind of block it is, for one that is knowledge by its kind. */
  kind?: string;
}

/**
 * The kind of knowledge a framed block says it is, 方法 or 记忆口诀; null for any other block, as 学习目标, which is
 * 正文 in a frame, or a frame round questions. Such a block is a piece of knowledge by itself.
 */
export function knowledgeKindOf(block: JsonNode): string | null {
  const kind = block.type === "box" && typeof block.attrs?.kind === "string" ? block.attrs.kind.trim() : "";
  return kind && chalkLeeBoxGroup(kind) === "knowledge" && !holdsQuestion(block) ? kind : null;
}

/** Whether a block of knowledge was taken out of the question bank, its words staying in the document. */
export const knowledgeRemoved = (block: JsonNode): boolean => knowledgeKindOf(block) !== null && block.attrs?.knowledge?.removed === true;

const SHOWN_WITHOUT_WORDS = ["image", "imageInline", "graphic", "table", "blockMath", "inlineMath"];

/** The framed blocks that are knowledge by their kind, each by itself: one empty yet, or taken out of the bank, is not listed. */
function kindRuns(document: Pick<ChalkLeeDocument, "content">): KnowledgeRun[] {
  const blocks = document.content.content as unknown as JsonNode[];
  const runs: KnowledgeRun[] = [];
  const headings: string[] = [];
  let level = 0;
  blocks.forEach((block, index) => {
    if (block.type === "heading") {
      const own = levelOf(block);
      headings.length = own;
      headings[own - 1] = tidyLine(nodeText(block));
      level = own;
      return;
    }
    const kind = knowledgeKindOf(block);
    if (!kind || knowledgeRemoved(block)) return;
    const lines = linesOf(block);
    if (!lines.length && !countNodes(block, SHOWN_WITHOUT_WORDS)) return;
    const mark = knowledgeMarkOf(block);
    const trail = headings.slice(0, level).filter(Boolean);
    const printed = typeof block.attrs?.label === "string" ? tidyLine(block.attrs.label) : "";
    // Named by itself, or by what is printed on it when that says more than its kind; else by the heading it is under,
    // unless that only leads into examples.
    const above = trail[trail.length - 1];
    const named = mark?.title ?? (printed && chalkLeeBoxTitleWord(printed) !== kind ? printed : null);
    const under = !named && above && above.length <= 40 && !EXERCISE_HEADING.test(above) ? above : null;
    const first = lines[0] ?? "";
    runs.push({ start: block, blocks: [block], title: named ?? under ?? (first.length > 24 ? `${first.slice(0, 24)}…` : first || kind), lines,
      trail: under ? trail.slice(0, -1) : trail, level: 7, order: index, end: index + 1, kind, ...(mark?.tags ? { tags: mark.tags } : {}) });
  });
  return runs;
}

/**
 * A run without the framed blocks that are knowledge by themselves: what is left of it, or null where that is only
 * headings, or nothing. A run none of whose blocks is one stays as it was.
 */
function withoutKinds(run: KnowledgeRun): KnowledgeRun | null {
  const blocks = run.blocks.filter(block => knowledgeKindOf(block) === null);
  if (blocks.length === run.blocks.length) return run;
  while (blocks.length && blocks[blocks.length - 1].type === "heading") blocks.pop();
  if (!blocks.length || blocks[0] !== run.start) return null;
  const last = run.blocks.lastIndexOf(blocks[blocks.length - 1]);
  const taken = new Set(run.blocks.filter(block => knowledgeKindOf(block) !== null).flatMap(linesOf));
  return { ...run, blocks, lines: run.lines.filter(line => !taken.has(line)), end: run.order + last + 1 };
}

function boxTitle(box: JsonNode): { title: string; titleLine: boolean } {
  const label = typeof box.attrs?.label === "string" ? tidyLine(box.attrs.label) : "";
  // A block titled 知识 only says what kind it is: its words name it, as they do words set as knowledge.
  if (label && label !== "知识") return { title: label, titleLine: false };
  const first = (box.content ?? []).map(child => tidyLine(nodeText(child))).find(Boolean) ?? "";
  return first.length <= 40 ? { title: first, titleLine: true } : { title: `${first.slice(0, 24)}…`, titleLine: false };
}

/** Whether a run says something worth keeping rather than how to answer the questions after it. */
function teaches(run: KnowledgeRun, next: JsonNode | undefined): boolean {
  const { lines, blocks } = run;
  if (!run.title) return false;
  const words = lines.join("").length;
  const pictured = blocks.slice(1).some(block => countNodes(block, ["image", "imageInline", "graphic", "table"]) > 0)
    || (run.start.type === "box" && countNodes(run.start, ["image", "imageInline", "graphic", "table"]) > 0);
  if (words < 20 && !pictured) return false;
  if (words > MAX_TEXT) return false;
  if (lines.some(line => INSTRUCTIONS.test(line) || ANSWER_LINE.test(line) || PAPER_HEAD.test(line))) return false;
  if (lines.length >= 3 && lines.filter(line => CONTENTS_LINE.test(line)).length * 2 >= lines.length) return false;
  // One short line leading straight into questions tells how to do them: "I．完形填空，根据短文内容，选择……".
  if (lines.length === 1 && words < 60 && !pictured && next && isQuestion(next) && !TEACHING_TITLE.test(run.title)) return false;
  return true;
}

/** The explanations in a document, in order, as runs of its top-level blocks. */
function knowledgeRuns(document: Pick<ChalkLeeDocument, "content">, course: string | null): KnowledgeRun[] {
  const blocks = document.content.content as unknown as JsonNode[];
  const runs: KnowledgeRun[] = [];
  const headings: string[] = [];
  let level = 0;
  // A paper's headings before materials, as 一、光 over a passage and its questions, teach nothing.
  const paper = isAnswerPaper(blocks);
  const kept = (run: KnowledgeRun) => !paper || TEACHING_TITLE.test(run.title);
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (block.type === "heading") {
      const title = tidyLine(nodeText(block));
      const own = Math.max(1, Math.min(6, Number(block.attrs?.level) || 1));
      const trail = headings.slice(0, own - 1).filter(Boolean);
      headings.length = own;
      headings[own - 1] = title;
      level = own;
      let end = index + 1;
      while (end < blocks.length && blocks[end].type !== "heading" && !holdsQuestion(blocks[end])) end++;
      const body = blocks.slice(index + 1, end);
      const run = withoutKinds({ start: block, blocks: [block, ...body], title, lines: body.flatMap(linesOf), trail, level: own, order: index, end });
      // The document's own title heads all of it; words too long for a title are a question or a passage turned heading.
      const notOne = (index === 0 && own === 1) || title.length < 2 || title.length > 40 || EXERCISE_HEADING.test(title) || INSTRUCTIONS.test(title) || PAPER_PART_HEADING.test(title)
        || questionTypeFromHeading(title, course) !== null;
      if (run && !notOne && teaches(run, blocks[end]) && kept(run)) {
        runs.push(run);
        // Its boxes go with it.
        index = end - 1;
      }
      continue;
    }
    // Layout alone never gives a passage a title of its own. A section above it can still teach it.
    if (block.type !== "box" || block.attrs?.kind === CHALKLEE_COLUMNS_KIND || holdsQuestion(block) || knowledgeKindOf(block) !== null) continue;
    const { title, titleLine } = boxTitle(block);
    const lines = linesOf(block);
    const run: KnowledgeRun = {
      start: block, blocks: [block], title, lines: titleLine ? lines.slice(1) : lines,
      trail: headings.slice(0, level).filter(Boolean), level: 7, order: index, end: index + 1
    };
    if (teaches(run, blocks[index + 1]) && kept(run)) runs.push(run);
  }
  return runs;
}

const levelOf = (heading: JsonNode) => Math.max(1, Math.min(6, Number(heading.attrs?.level) || 1));
const MARKED_TYPES = new Set(["heading", "paragraph", "box"]);

/** The knowledge mark a top-level block carries, if it can start a piece of knowledge. */
export function knowledgeMarkOf(block: JsonNode): { title?: string; tags?: string[]; lastBlockId?: string } | null {
  const mark = block.attrs?.knowledge;
  if (!mark || typeof mark !== "object" || Array.isArray(mark) || !MARKED_TYPES.has(block.type ?? "") || holdsQuestion(block)) return null;
  const title = typeof mark.title === "string" ? tidyLine(mark.title) : "";
  const given: string[] = Array.isArray(mark.tags) ? [...new Set<string>((mark.tags as unknown[]).filter((tag): tag is string => typeof tag === "string" && Boolean(tag.trim())).map(tag => tag.trim()))] : [];
  // Up to six knowledge points; a grade tag beside them is not one of them.
  const tags = [...given.filter(tag => !isQuestionContextTag(tag)).slice(0, MAX_TAGS), ...given.filter(isQuestionContextTag)];
  return { ...(title ? { title } : {}), ...(tags.length ? { tags } : {}), ...(typeof mark.lastBlockId === "string" && mark.lastBlockId ? { lastBlockId: mark.lastBlockId } : {}) };
}

/**
 * Where a piece of knowledge starting at `index` ends (the index after its last block): at its `lastBlockId`, else at
 * the next question, mark or heading at its level or above. Never past a question or another mark.
 */
export function knowledgeRangeEnd(blocks: readonly JsonNode[], index: number, lastBlockId?: string): number {
  const start = blocks[index];
  const level = start.type === "heading" ? levelOf(start) : 7;
  const last = lastBlockId ? blocks.findIndex((block, at) => at >= index && block.attrs?.id === lastBlockId) : -1;
  const stops = (block: JsonNode) => holdsQuestion(block) || knowledgeKindOf(block) === null && knowledgeMarkOf(block) !== null;
  let end = index + 1;
  if (last >= index) {
    while (end <= last && !stops(blocks[end])) end++;
  } else {
    while (end < blocks.length && !stops(blocks[end]) && !(blocks[end].type === "heading" && levelOf(blocks[end]) <= level)) end++;
  }
  // A heading leads into what follows it, so it never ends a piece: “二、例题精讲” before the examples is left out.
  while (end - 1 > index && blocks[end - 1].type === "heading") end--;
  return end;
}

/** The marked knowledge of a document whose knowledge ChalkLee AI or the teacher has gone through. */
function markedRuns(document: Pick<ChalkLeeDocument, "content">): KnowledgeRun[] {
  const blocks = document.content.content as unknown as JsonNode[];
  const runs: KnowledgeRun[] = [];
  const headings: string[] = [];
  let level = 0;
  blocks.forEach((block, index) => {
    const own = block.type === "heading" ? levelOf(block) : 0;
    if (own) { headings.length = own; headings[own - 1] = tidyLine(nodeText(block)); level = own; }
    const mark = knowledgeKindOf(block) === null ? knowledgeMarkOf(block) : null;
    if (!mark) return;
    const end = knowledgeRangeEnd(blocks, index, mark.lastBlockId);
    const range = blocks.slice(index, end);
    let title: string, lines: string[];
    if (block.type === "heading") {
      // Renamed by ChalkLee AI, its heading's own words stay to be searched.
      title = mark.title ?? tidyLine(nodeText(block));
      lines = (mark.title ? range : range.slice(1)).flatMap(linesOf);
    } else if (block.type === "box") {
      const named = boxTitle(block);
      const boxLines = linesOf(block);
      title = mark.title ?? named.title;
      lines = [...(named.titleLine && !mark.title ? boxLines.slice(1) : boxLines), ...range.slice(1).flatMap(linesOf)];
    } else {
      // A short line leading what follows names it, as 【方法提炼】; otherwise its opening words do and it stays in the text.
      const first = linesOf(block);
      const short = first.length === 1 && first[0].length <= 24 && range.length > 1;
      title = mark.title ?? (short ? first[0] : `${(first[0] ?? "").slice(0, 24)}…`);
      lines = [...(short && !mark.title ? [] : first), ...range.slice(1).flatMap(linesOf)];
    }
    if (!title) return;
    const run = withoutKinds({ start: block, blocks: range, title, lines, trail: headings.slice(0, own ? own - 1 : level).filter(Boolean), level: own || 7, order: index, end, ...(mark.tags ? { tags: mark.tags } : {}) });
    if (run) runs.push(run);
  });
  return runs;
}

const runsOf = (document: ChalkLeeDocument, course: string | null) =>
  [...document.metadata?.knowledgeMarked === true ? markedRuns(document) : knowledgeRuns(document, course), ...kindRuns(document)].sort((left, right) => left.order - right.order);

/**
 * Knowledge points of the questions after a run, up to the end of its section, most used first. A section with no
 * questions of its own, as 一、知识要点 before 二、例题精讲, takes those of the section it is part of.
 */
function runTags(blocks: readonly JsonNode[], run: KnowledgeRun): string[] {
  // A grade set on it is not a knowledge point: with only that, its knowledge points still come from its questions.
  const own = (run.tags ?? []).filter(tag => !isQuestionContextTag(tag));
  if (own.length) return own.slice(0, MAX_TAGS);
  const section = sectionTags(blocks, run.end, run.level);
  return section.length || run.level > 6 || run.level < 2 ? section : sectionTags(blocks, run.end, run.level - 1);
}

/** The grades a mark's tags set, as a question's grade tags do: 八年级, 初二. */
export function knowledgeOwnGrades(tags: readonly string[] | undefined): number[] {
  return [...new Set((tags ?? []).flatMap(tag => questionTagContext(tag).grade ?? []))].sort((left, right) => left - right);
}

/** The grades a piece of knowledge is for: those set on it, else its document's. */
export const knowledgeGrades = (entry: Pick<KnowledgeEntry, "ownGrades" | "autoGrades">) => entry.ownGrades?.length ? entry.ownGrades : entry.autoGrades ?? [];

function sectionTags(blocks: readonly JsonNode[], from: number, level: number): string[] {
  const counts = new Map<string, number>();
  const visit = (node: JsonNode) => {
    if (isQuestion(node)) {
      const tags = Array.isArray(node.attrs?.tags) ? node.attrs!.tags : [];
      for (const tag of new Set<unknown>(tags)) {
        if (typeof tag === "string" && tag && !isQuestionContextTag(tag)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
      return;
    }
    node.content?.forEach(visit);
  };
  for (let index = from; index < blocks.length; index++) {
    const block = blocks[index];
    if (block.type === "heading" && Math.max(1, Number(block.attrs?.level) || 1) <= level) break;
    visit(block);
  }
  return [...counts].sort((left, right) => right[1] - left[1]).slice(0, MAX_TAGS).map(([tag]) => tag);
}

/**
 * What a piece of knowledge says below its title, the same in each copy of it: a copy put into another handout may be
 * titled by its name, at another heading level, without the “例题精讲” it ran over.
 */
function knowledgeWordsHash(blocks: readonly JsonNode[]): string {
  const shown = knowledgeShownBlocks(blocks);
  const body = shown.length > 1 && shown[0].type === "heading" ? shown.slice(1) : shown;
  const words = normalizeQuestionText(body.flatMap(linesOf).join("\n"));
  // A picture alone has no words to be the same by: it is the same picture.
  return cyrb53(words || JSON.stringify(body, (key, value) => key === "id" || key === "knowledge" ? undefined : value));
}

export function extractKnowledgeEntries(document: ChalkLeeDocument, file: { path: string; relativePath: string; documentTitle: string }): KnowledgeEntry[] {
  document = knowledgeReadingOrder(document);
  const blocks = document.content.content as unknown as JsonNode[];
  const note = documentNote(document.metadata?.note);
  const course = questionPaperTypeCourse(document, file.relativePath);
  const marked = document.metadata?.knowledgeMarked === true;
  const autoGrades = questionPaperContext(document, file.relativePath).grades;
  return runsOf(document, course).map(run => ({
    path: file.path,
    relativePath: file.relativePath,
    documentTitle: file.documentTitle,
    ...(note ? { documentNote: note } : {}),
    knowledgeId: String(run.start.attrs?.id ?? ""),
    title: run.title,
    ...(run.kind ? { kind: run.kind } : {}),
    trail: run.trail,
    text: run.lines.join("\n"),
    tags: runTags(blocks, run),
    ownGrades: knowledgeOwnGrades(run.tags),
    autoGrades,
    blockCount: run.blocks.length,
    imageCount: run.blocks.reduce((total, block) => total + countNodes(block, ["image", "imageInline", "graphic"]), 0),
    contentHash: cyrb53(JSON.stringify(run.blocks)),
    wordsHash: knowledgeWordsHash(run.blocks),
    order: run.order,
    ...(marked || run.kind ? { marked: true as const } : {}),
    paper: estimateBlocksPaperSize(run.blocks, document.appearance)
  })).filter(entry => entry.knowledgeId);
}

/**
 * One piece of knowledge as it is shown on its card and put into another document: a heading ChalkLee AI or the teacher
 * named, because its words do not say what it teaches (“一、知识要点和基本方法”), reads as its name; a heading inside it
 * that leads into examples or exercises (“二、例题精讲”), which means nothing apart from its handout, is left out.
 */
export function knowledgeShownBlocks(blocks: readonly JsonNode[], name?: string): JsonNode[] {
  return blocks.flatMap((block, index) => {
    if (block.type !== "heading") return [block];
    if (index > 0) return LEAD_IN_HEADING.test(tidyLine(nodeText(block))) ? [] : [block];
    if (!name || tidyLine(nodeText(block)) === name) return [block];
    return [{ ...block, content: [{ type: "text", text: name }] }];
  });
}

/** The blocks of one piece of knowledge as the document holds them now, as {@link knowledgeShownBlocks} shows them; null once it is gone. */
export function knowledgeBlocks(document: ChalkLeeDocument, relativePath: string, knowledgeId: string): { title: string; blocks: JsonNode[]; tags: string[] } | null {
  document = knowledgeReadingOrder(document);
  const course = questionPaperTypeCourse(document, relativePath);
  const run = runsOf(document, course).find(candidate => String(candidate.start.attrs?.id ?? "") === knowledgeId);
  if (!run) return null;
  const named = document.metadata?.knowledgeMarked === true || run.kind ? knowledgeMarkOf(run.start)?.title : undefined;
  return { title: run.title, blocks: knowledgeShownBlocks(run.blocks, named), tags: runTags(document.content.content as unknown as JsonNode[], run) };
}

export const knowledgeKey = (entry: { path: string; knowledgeId: string }) => `${entry.path}\u0000${entry.knowledgeId}`;

export function indexKnowledgeEntry(entry: KnowledgeEntry): IndexedKnowledge {
  return {
    ...entry,
    key: knowledgeKey(entry),
    topics: [...new Set(entry.tags)].filter(tag => !isQuestionContextTag(tag)),
    core: entry.wordsHash,
    search: {
      title: normalizeQuestionText(entry.title),
      text: normalizeQuestionText(entry.text),
      meta: normalizeQuestionText([entry.kind ?? "", ...entry.trail, entry.documentTitle, entry.relativePath, entry.documentNote ?? "", entry.tags.join(" ")].join(" "))
    }
  };
}

export function publicKnowledgeEntry(entry: IndexedKnowledge): KnowledgeEntry {
  const { key: _key, topics: _topics, core: _core, search: _search, ...rest } = entry;
  return rest;
}

/** IPC input is untrusted: keep only known conditions with sane sizes. */
export function normalizeKnowledgeRequest(input: unknown): KnowledgeSearchRequest {
  const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = (candidate: unknown, length: number) => typeof candidate === "string" && candidate.length <= length ? candidate : null;
  const tagUnits = Array.isArray(value.tagUnits) ? value.tagUnits.slice(0, 200).map(unit => Array.isArray(unit)
    ? [...new Set(unit.map(tag => text(tag, 200)).filter((tag): tag is string => Boolean(tag)))].slice(0, 5000) : []) : [];
  const folders = normalizeQuestionPaths(value.folders), documents = normalizeQuestionPaths(value.documents);
  return {
    query: (text(value.query, 2000) ?? "").slice(0, 300),
    tagUnits: tagUnits.length ? tagUnits : null,
    tagMatch: value.tagMatch === "all" ? "all" : "any",
    untagged: value.untagged === true,
    ...(typeof value.document === "string" && value.document && value.document.length <= 1000 ? { document: value.document } : {}),
    ...(folders.length ? { folders } : {}),
    ...(documents.length ? { documents } : {}),
    ...(Number.isInteger(value.grade) && (value.grade as number) >= 1 && (value.grade as number) <= 12 ? { grade: value.grade as number } : {}),
    ...(text(value.kind, 40)?.trim() ? { kind: (value.kind as string).trim() } : {}),
    sort: isKnowledgeSort(value.sort) ? value.sort : "default",
    limit: typeof value.limit === "number" && Number.isFinite(value.limit) ? value.limit : undefined
  };
}

function score(entry: IndexedKnowledge, tokens: readonly string[]) {
  let total = 0;
  for (const token of tokens) {
    const value = (entry.search.title.includes(token) ? 5 : 0) + (entry.search.text.includes(token) ? 2 : 0) + (entry.search.meta.includes(token) ? 1 : 0);
    if (!value) return 0;
    total += value;
  }
  return total;
}

const collator = new Intl.Collator("zh-CN", { numeric: true });

/**
 * The knowledge a search lists, one card per explanation however many documents repeat it. Tag-tree counts are over
 * the words and the other conditions, before any tag; without words the list reads in document order.
 */
export function searchKnowledge(
  entries: readonly IndexedKnowledge[],
  request: KnowledgeSearchRequest,
  context: { tagTree?: QuestionTagTree; documentModifiedAt?: (path: string) => number }
): Pick<KnowledgeSearchResponse, "tokens" | "total" | "items" | "facets" | "knowledgeCount"> {
  const tokens = normalizeQuestionQuery(request.query);
  const sort = request.sort ?? "default";
  const documentModifiedAt = context.documentModifiedAt ?? (() => 0);
  const groups = new Map<string, IndexedKnowledge[]>();
  for (const entry of entries) {
    const group = groups.get(entry.core);
    if (group) group.push(entry); else groups.set(entry.core, [entry]);
  }
  const counter = context.tagTree ? createTagTreeCounter(context.tagTree) : null;
  const locationCounts = new Map<string, number>(), usedTags = new Set<string>();
  const allFolders = new Set(request.folders), allDocuments = new Set(request.documents);
  const gradeCounts = new Map<number, number>(), kindCounts = new Map<string, number>();
  const kind = request.kind ?? null;
  const inScope = questionLocationMatcher(request);
  const grade = request.grade ?? null;
  const units = request.tagUnits?.length ? request.tagUnits.map(unit => new Set(unit)) : null;
  const shown: Array<{ entry: IndexedKnowledge; score: number; copies: number; latestModifiedAt: number }> = [];
  for (const copies of groups.values()) {
    for (const copy of copies) {
      allDocuments.add(copy.relativePath);
      for (const folder of questionFolderPaths(copy.relativePath)) allFolders.add(folder);
      copy.topics.forEach(tag => usedTags.add(tag));
    }
    const matched = copies.map(copy => ({ copy, score: tokens.length ? score(copy, tokens) : 1 })).filter(match => match.score > 0);
    const inDocument = request.document ? matched.filter(match => match.copy.relativePath === request.document) : matched;
    if (!inDocument.length) continue;
    // Each copy is for its own document's grade unless one is set on it.
    const ofGrade = grade == null ? inDocument : inDocument.filter(match => knowledgeGrades(match.copy).includes(grade));
    const ofKind = (list: typeof inDocument) => kind === null ? list : list.filter(match => match.copy.kind === kind);
    const inGrade = ofKind(ofGrade);
    const byLocation = (list: typeof inDocument) => inScope ? list.filter(match => inScope(match.copy.relativePath)) : list;
    const inLocations = byLocation(inGrade);
    // Location counts ignore the folders and documents chosen, and grade counts the grade, as each list shows what choosing another would list.
    const topics = [...new Set(copies.flatMap(copy => copy.topics))];
    const tagsMet = (!request.untagged || !topics.length) && (!units || (request.tagMatch === "all"
      ? units.every(unit => topics.some(tag => unit.has(tag))) : units.some(unit => topics.some(tag => unit.has(tag)))));
    if (tagsMet) {
      const seen = new Set<string>();
      for (const { copy } of inGrade) {
        seen.add(copy.relativePath);
        for (const folder of questionFolderPaths(copy.relativePath)) seen.add(folder);
      }
      for (const path of seen) locationCounts.set(path, (locationCounts.get(path) ?? 0) + 1);
      for (const value of new Set(byLocation(ofGrade).flatMap(match => match.copy.kind ?? []))) kindCounts.set(value, (kindCounts.get(value) ?? 0) + 1);
      for (const value of new Set(byLocation(ofKind(inDocument)).flatMap(match => knowledgeGrades(match.copy)))) gradeCounts.set(value, (gradeCounts.get(value) ?? 0) + 1);
    }
    if (!inLocations.length) continue;
    counter?.add(topics);
    if (!tagsMet) continue;
    const best = inLocations.reduce((left, right) => right.score > left.score ? right : left);
    let latestModifiedAt = 0;
    if (sort === "recent") {
      latestModifiedAt = documentModifiedAt(copies[0].path);
      for (let index = 1; index < copies.length; index++) latestModifiedAt = Math.max(latestModifiedAt, documentModifiedAt(copies[index].path));
    }
    shown.push({ entry: best.copy, score: best.score, copies: copies.length - 1, latestModifiedAt });
  }
  const compareDocument = (left: typeof shown[number], right: typeof shown[number]) =>
    collator.compare(left.entry.relativePath, right.entry.relativePath) || left.entry.order - right.entry.order;
  const compare = sort === "recent"
    ? (left: typeof shown[number], right: typeof shown[number]) =>
      right.latestModifiedAt - left.latestModifiedAt || compareDocument(left, right) || right.score - left.score
    : sort === "document"
      ? compareDocument
      : (left: typeof shown[number], right: typeof shown[number]) => right.score - left.score || compareDocument(left, right);
  shown.sort(compare);
  const limit = Math.trunc(Math.max(1, Math.min(500, request.limit ?? 200)));
  return {
    tokens,
    total: shown.length,
    items: shown.slice(0, limit).map(({ entry, copies }) => ({ ...publicKnowledgeEntry(entry), copies })),
    facets: {
      ...(counter ? { tagTree: counter.counts([...usedTags]) } : {}),
      folders: [...allFolders].sort(compareFolderPaths).map(value => ({ value, count: locationCounts.get(value) ?? 0 })),
      documents: [...allDocuments].map(value => ({ value, count: locationCounts.get(value) ?? 0 })),
      grades: [...new Set([...gradeCounts.keys(), ...(grade == null ? [] : [grade])])].sort((left, right) => left - right).map(value => ({ value, count: gradeCounts.get(value) ?? 0 })),
      kinds: [...new Set([...kindCounts.keys(), ...(kind === null ? [] : [kind])])].map(value => ({ value, count: kindCounts.get(value) ?? 0 }))
        .sort((left, right) => right.count - left.count || collator.compare(left.value, right.value))
    },
    knowledgeCount: groups.size
  };
}

/** “考点1｜用不等号表示数量关系” → “用不等号表示数量关系”: what a title is about, without its numbering. */
/** A document started from a piece of knowledge is named for its topic: its first knowledge point, else the words of its name. */
export function knowledgeTopicName(piece: { tags: readonly string[]; title: string }): string {
  return (piece.tags[0] ?? knowledgeTitleWords(piece.title)).replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

export function knowledgeTitleWords(title: string): string {
  const words = title.normalize("NFKC")
    .replace(/^(?:[【[（(]?\s*(?:考点|知识点|知识|要点|模块|专题|题型|方法|技巧|专项)\s*(?:[一二三四五六七八九十\d]+\s*[】\]）)]?|[】\]）)])|第[一二三四五六七八九十百\d]+[讲章节课])\s*[：:｜|.、．\-—]*\s*/, "")
    .replace(/^[一二三四五六七八九十\d]+\s*[、.．]\s*/, "")
    .replace(/[（(][^（）()]*[）)]\s*$/, "")
    .trim();
  return words || title;
}

/** Each piece of knowledge a document holds now, marked or found, by its first and last block. */
export function knowledgeRanges(document: ChalkLeeDocument, relativePath: string): Array<{ id: string; lastId: string; title: string; tags: string[]; kind?: string }> {
  document = knowledgeReadingOrder(document);
  const blocks = document.content.content as unknown as JsonNode[];
  return runsOf(document, questionPaperTypeCourse(document, relativePath)).map(run => ({
    id: String(run.start.attrs?.id ?? ""), lastId: String(blocks[run.end - 1]?.attrs?.id ?? ""), title: run.title, tags: runTags(blocks, run), ...(run.kind ? { kind: run.kind } : {})
  })).filter(range => range.id && range.lastId);
}
