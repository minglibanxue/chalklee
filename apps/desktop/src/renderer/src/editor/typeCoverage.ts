import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { isChalkLeeCategory, type ChalkLeeQuestionCategory } from "@chalklee/format";
import { chalkLeeHeadingLevelName } from "../../../shared/document/specialParagraphs";

/**
 * What one paragraph of the paper is, written as the 段落类型 menu writes it. A paragraph's type is what the paper
 * draws it by: the template's style sheet has a look for each type, so the type is the whole of what a teacher has to
 * say about the paragraph — its words stay as they are.
 */
export type ChalkLeeBlockType =
  | "heading-1" | "heading-2" | "heading-3" | "heading-4" | "heading-5" | "heading-6"
  | "paragraph" | "ordered" | "bullet";

/** Every type the menu offers, in its order. */
export const CHALKLEE_BLOCK_TYPES: readonly ChalkLeeBlockType[] = [
  "heading-1", "heading-2", "heading-3", "heading-4", "heading-5", "heading-6", "paragraph", "ordered", "bullet"
];

/** The name the menu and the coverage list show for a type. */
export function chalkLeeBlockTypeName(type: ChalkLeeBlockType): string {
  const heading = /^heading-([1-6])$/.exec(type);
  if (heading) return chalkLeeHeadingLevelName(Number(heading[1]));
  return ({ paragraph: "正文", ordered: "有序列表", bullet: "无序列表" } as Record<string, string>)[type] ?? type;
}

/** The type of a block at the top of the paper, where the menu can set it; null for anything that is not words. */
export function chalkLeeBlockTypeOf(node: ProseMirrorNode): ChalkLeeBlockType | null {
  if (node.type.name === "heading") {
    const level = Number(node.attrs.level);
    return `heading-${Number.isInteger(level) && level >= 1 && level <= 6 ? level : 1}` as ChalkLeeBlockType;
  }
  if (node.type.name !== "paragraph") return null;
  const list = node.attrs.listType;
  return list === "ordered" || list === "bullet" ? list : "paragraph";
}

/** 一份文档里各类型的段落数，题目数与题类，以及看起来标错了的地方。 */
export type ChalkLeeTypeCounts = Record<ChalkLeeBlockType, number>;

export type ChalkLeeTypeSuggestion = {
  /** The paragraph's own id, so a row stays the same row as the document changes. */
  id: string;
  /** Where the paragraph starts, for going to it. */
  position: number;
  /** Its words, short enough for a row. */
  words: string;
  /** What it looks like it is. */
  value: ChalkLeeBlockType;
  /** Why, so a teacher can tell a heading from a sentence at a glance. */
  reason: string;
};

export type ChalkLeeTypeCoverage = {
  counts: ChalkLeeTypeCounts;
  /** 顶层不是文字、也不是题目的块：盒子、表格、图片，其余归 to other。 */
  objects: { box: number; table: number; image: number; other: number };
  questions: { total: number; byCategory: Record<ChalkLeeQuestionCategory, number>; unset: number };
  /** 像标题却还是正文的段落：这些是段落类型的缺口。 */
  suggestions: ChalkLeeTypeSuggestion[];
};

/** The ways a textbook or a handout writes its heads: 一、 （一） 1. 【】, or a line set apart by bold or centring alone. */
type HeadForm = "section" | "part" | "point" | "bracket" | "plain";

const NUMBERED_FORMS: ReadonlyArray<{ form: HeadForm; pattern: RegExp; why: string }> = [
  { form: "section", pattern: /^[一二三四五六七八九十]{1,3}[、.．]/, why: "「一、」开头的编号" },
  { form: "part", pattern: /^[（(][一二三四五六七八九十]{1,3}[）)]/, why: "「（一）」开头的编号" },
  { form: "point", pattern: /^\d{1,2}[、.．](?!\d)/, why: "「1.」开头的编号" },
  { form: "bracket", pattern: /^[【〔][^】〕]{1,16}[】〕]$/, why: "【】括起的一行" }
];
const formOf = (words: string): HeadForm => NUMBERED_FORMS.find(item => item.pattern.test(words))?.form ?? "plain";

/** 目录里的一行：名字后面隔开写着页码，如「第1讲 三角形的性质 1」。 */
const CONTENTS_LINE = /\S[ \t\u3000]+\d{1,3}$/;
/** 一段正文不会这么短，也不会没有句末标点；超过这个长度的一律按正文看。 */
const MAX_HEAD_WORDS = 32;
/** 有句号、分号或问号的一行是一句话，不是标题；以冒号收尾的一行是在引出下面的话。 */
const SENTENCE_MARK = /[。；;！？!?]|[:：]$/;
/** 「例1」「变式2」「练习3」开头的一行是一道题，不是标题：它该成为题目，那是下一步的事。 */
const QUESTION_LIKE = /^(?:例题|例|练习|习题|作业|变式|跟踪|拓展|探究)[ \t]*[\d一二三四五六七八九十]/;
/** 加粗的「解」「答案」是答案的开头，不是标题。 */
const ANSWER_WORD = /^[【〔]?(?:解|解答|解析|答|答案|参考答案|分析|详解|证明|点评|点睛|思路)[】〕]?$/;
/** 没有编号的小标题，段落类型表里从标题 2 起（标题 1 留给全篇的名字）。 */
const UNNUMBERED_LEVEL = 2;

type HeadLine = { node: ProseMirrorNode; position: number; index: number; words: string; form: HeadForm; bold: boolean; centered: boolean };

/**
 * Whether a body paragraph reads like a head, and how it is written: numbered, in 【】, or a short unnumbered line in
 * bold. A line with a full stop is a sentence, one that opens like a question ("例3 计算…") is a question, a line with
 * a formula in it is part of the text, and a contents line ends in its page number, so none of these is ever taken for
 * a head. （1） and ① number the points of a paragraph far more often than its heads, and are left as they are.
 */
function headLine(node: ProseMirrorNode): Omit<HeadLine, "node" | "position" | "index"> | null {
  const words = node.textContent.replace(/\s+/g, " ").trim();
  if (words.length < 2 || words.length > MAX_HEAD_WORDS) return null;
  if (!/[\u3400-\u9fffA-Za-z]/.test(words) || SENTENCE_MARK.test(words)) return null;
  if (QUESTION_LIKE.test(words) || CONTENTS_LINE.test(words) || ANSWER_WORD.test(words)) return null;
  let plain = true, bold = true;
  node.forEach(child => {
    if (!child.isText) { if (child.type.name !== "hardBreak") plain = false; return; }
    if (child.text?.trim() && !child.marks.some(mark => mark.type.name === "bold")) bold = false;
  });
  return plain ? { words, form: formOf(words), bold, centered: node.attrs.textAlign === "center" } : null;
}

/** The number a 1. line opens with. */
const pointNumber = (words: string) => Number(/^\d+/.exec(words)?.[0]);

/**
 * The level most heads written one way have: the document's own 「二、」「三、」 say what its 「一、」 is. Null where it has
 * none. The lower number wins a tie, the one the teacher set higher.
 */
function commonLevel(levels: readonly number[]): number | null {
  const counts = new Map<number, number>();
  for (const level of levels) counts.set(level, (counts.get(level) ?? 0) + 1);
  return [...counts].sort((left, right) => right[1] - left[1] || left[0] - right[0])[0]?.[0] ?? null;
}

/**
 * The paragraphs that read like heads, each with the level it would be. Heads written alike stand at one level: where
 * the document has set some already (二、 and 三、 as 标题 2), the rest take theirs; otherwise the name of the whole paper
 * is 标题 1, 一、 under it 标题 2, （一） under that 标题 3, and 1. under what the paper has of those. A line numbered 1.
 * is a head only as one of a run (1. and 2.) with its own text under each: lines that follow straight on are a list.
 */
function headingsIn(doc: ProseMirrorNode): Array<HeadLine & { level: number; reason: string }> {
  const set: Record<HeadForm, number[]> = { section: [], part: [], point: [], bracket: [], plain: [] };
  const lines: HeadLine[] = [];
  let title: HeadLine | null = null, words = false, named = false;
  doc.forEach((node, position, index) => {
    const type = chalkLeeBlockTypeOf(node);
    const heading = /^heading-([1-6])$/.exec(type ?? "");
    if (heading) {
      const level = Number(heading[1]);
      if (level === 1) named = true;
      words = true;
      set[formOf(node.textContent.replace(/\s+/g, " ").trim())].push(level);
      return;
    }
    if (type !== "paragraph") { if (type || node.type.name !== "image") words = true; return; }
    const read = headLine(node);
    const opening = !words;
    if (node.textContent.trim()) words = true;
    if (!read) return;
    const line = { node, position, index, ...read };
    // The first words of the paper, in bold or centred, are its name.
    if (opening && read.form === "plain" && (read.bold || read.centered) && !/[:：_]/.test(read.words)) title = line;
    else if (read.form !== "plain" || read.bold) lines.push(line);
  });
  const points = lines.filter(line => line.form === "point");
  const pointAt = new Set(points.map(line => line.index));
  // Straight after one another they are a list: only a line with something under it opens a part of the paper.
  const opens = points.filter(line => line.index + 1 < doc.childCount && !pointAt.has(line.index + 1) && !pointAt.has(line.index - 1));
  const run = new Set(opens.map(line => pointNumber(line.words)));
  const pointsAreHeads = set.point.length > 0 || run.has(1) && run.has(2);
  const heads = lines.filter(line => line.form !== "point" || pointsAreHeads && opens.includes(line));
  const has = (form: HeadForm) => set[form].length > 0 || heads.some(line => line.form === form);
  const below = (level: number) => Math.min(level + 1, 6);
  const section = commonLevel(set.section) ?? UNNUMBERED_LEVEL;
  const part = commonLevel(set.part) ?? (has("section") ? below(section) : UNNUMBERED_LEVEL);
  const point = commonLevel(set.point) ?? (has("part") ? below(part) : has("section") ? below(section) : UNNUMBERED_LEVEL);
  const bracket = commonLevel(set.bracket) ?? UNNUMBERED_LEVEL, plain = commonLevel(set.plain.filter(level => level > 1));
  const levels: Record<HeadForm, number | null> = { section, part, point, bracket, plain };
  const found: Array<HeadLine & { level: number; reason: string }> = [];
  if (title && !named) found.push({ ...(title as HeadLine), level: 1, reason: "开头单独的一行，是全篇的名字" });
  // An unnumbered line in bold sits under the numbered head before it, and beside another unnumbered one.
  let under = UNNUMBERED_LEVEL - 1;
  let at = 0;
  doc.forEach((node, _offset, index) => {
    const heading = /^heading-([1-6])$/.exec(chalkLeeBlockTypeOf(node) ?? "");
    if (heading) { under = formOf(node.textContent.trim()) === "plain" && Number(heading[1]) > 1 ? Number(heading[1]) - 1 : Number(heading[1]); return; }
    const line = heads[at];
    if (line?.index !== index) return;
    at += 1;
    const level = levels[line.form] ?? below(under);
    if (line.form !== "plain") under = level;
    found.push({ ...line, level, reason: NUMBERED_FORMS.find(item => item.form === line.form)?.why ?? "加粗的短行，没有句末标点" });
  });
  return found;
}

/**
 * What the paper is made of, read in one pass: every top-level paragraph's type, the questions and whether they say
 * which kind they are, and the paragraphs that look like headings but are still body text. Nothing is changed here.
 */
export function chalkLeeTypeCoverage(doc: ProseMirrorNode): ChalkLeeTypeCoverage {
  const counts = Object.fromEntries(CHALKLEE_BLOCK_TYPES.map(type => [type, 0])) as ChalkLeeTypeCounts;
  const objects = { box: 0, table: 0, image: 0, other: 0 };
  const byCategory: Record<ChalkLeeQuestionCategory, number> = {};
  let total = 0, unset = 0;

  const take = (question: ProseMirrorNode) => {
    total += 1;
    const name = question.attrs.category;
    if (isChalkLeeCategory(name)) byCategory[name] = (byCategory[name] ?? 0) + 1;
    else unset += 1;
  };
  // 盒子里的例题也是这一份的题；题组算一道，小题由题组自己编号。
  const visit = (parent: ProseMirrorNode) => parent.forEach(child => {
    if (child.type.name === "question" || child.type.name === "questionGroup") take(child);
    else if (child.type.name === "box") visit(child);
  });

  doc.forEach(node => {
    const type = chalkLeeBlockTypeOf(node);
    if (type) { counts[type] += 1; return; }
    if (node.type.name === "box") { objects.box += 1; visit(node); }
    else if (node.type.name === "question" || node.type.name === "questionGroup") take(node);
    else if (node.type.name === "table") objects.table += 1;
    else if (node.type.name === "image") objects.image += 1;
    else objects.other += 1;
  });
  const suggestions = headingsIn(doc).map(({ node, position, words, level, reason }): ChalkLeeTypeSuggestion => ({
    id: String(node.attrs.id ?? `at-${position}`),
    position,
    words: words.slice(0, 30),
    value: `heading-${level}` as ChalkLeeBlockType,
    reason
  }));
  return { counts, objects, questions: { total, byCategory, unset }, suggestions };
}
