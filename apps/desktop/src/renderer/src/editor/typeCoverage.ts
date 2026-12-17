import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { isChalkLeeCategory, type ChalkLeeQuestionCategory } from "@chalklee/format";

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
  if (heading) return `标题 ${heading[1]}`;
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

/** The forms a textbook or a handout numbers its heads with, by the level they stand for. */
const HEAD_FORMS: ReadonlyArray<{ pattern: RegExp; level: number; why: string }> = [
  { pattern: /^[一二三四五六七八九十]{1,3}[、.．]/, level: 1, why: "「一、」开头的编号" },
  { pattern: /^[（(][一二三四五六七八九十]{1,3}[）)]/, level: 2, why: "「（一）」开头的编号" },
  { pattern: /^\d{1,2}[、.．](?!\d)/, level: 3, why: "「1.」开头的编号" }
];
/** 目录里的一行：名字后面隔开写着页码，如「第1讲 三角形的性质 1」。 */
const CONTENTS_LINE = /\S[ \t\u3000]+\d{1,3}$/;
/** 一段正文不会这么短，也不会没有句末标点；超过这个长度的一律按正文看。 */
const MAX_HEAD_WORDS = 32;
/** 有句号、分号或问号的一行是一句话，不是标题。 */
const SENTENCE_MARK = /[。；;！？!?]/;
/** 「例1」「变式2」「练习3」开头的一行是一道题，不是标题：它该成为题目，那是下一步的事。 */
const QUESTION_LIKE = /^(?:例题|例|练习|习题|作业|变式|跟踪|拓展|探究)[ \t]*[\d一二三四五六七八九十]/;
/** 没有编号的小标题，段落类型表里从标题 2 起（标题 1 留给全篇的节）。 */
const UNNUMBERED_LEVEL = 2;

/**
 * Whether a body paragraph reads like a head, and which level it would be: the numbering it carries says the level,
 * and a short unnumbered line in bold takes the level of the section it is in. A line with a full stop is a sentence,
 * one that opens like a question ("例3 计算…") is a question, a line with a formula in it is part of the text, and a
 * contents line ends in its page number, so none of these is ever taken for a head. （1） and ① number the points of a
 * paragraph far more often than its heads, and are left as they are.
 */
function headingIn(node: ProseMirrorNode, level: number): { level: number; reason: string } | null {
  const words = node.textContent.replace(/\s+/g, " ").trim();
  if (words.length < 2 || words.length > MAX_HEAD_WORDS) return null;
  if (!/[\u3400-\u9fffA-Za-z]/.test(words) || SENTENCE_MARK.test(words)) return null;
  if (QUESTION_LIKE.test(words) || CONTENTS_LINE.test(words)) return null;
  let plain = true, bold = true;
  node.forEach(child => {
    if (!child.isText) { if (child.type.name !== "hardBreak") plain = false; return; }
    if (!child.marks.some(mark => mark.type.name === "bold")) bold = false;
  });
  if (!plain) return null;
  const form = HEAD_FORMS.find(item => item.pattern.test(words));
  if (form) return { level: form.level, reason: form.why };
  if (/^[【〔][^】〕]{1,16}[】〕]$/.test(words)) return { level: UNNUMBERED_LEVEL, reason: "【】括起的一行" };
  return bold ? { level, reason: "加粗的短行，没有句末标点" } : null;
}

/**
 * What the paper is made of, read in one pass: every top-level paragraph's type, the questions and whether they say
 * which kind they are, and the paragraphs that look like headings but are still body text. Nothing is changed here.
 */
export function chalkLeeTypeCoverage(doc: ProseMirrorNode): ChalkLeeTypeCoverage {
  const counts = Object.fromEntries(CHALKLEE_BLOCK_TYPES.map(type => [type, 0])) as ChalkLeeTypeCounts;
  const objects = { box: 0, table: 0, image: 0, other: 0 };
  const byCategory: Record<ChalkLeeQuestionCategory, number> = {};
  const suggestions: ChalkLeeTypeSuggestion[] = [];
  let total = 0, unset = 0, level = UNNUMBERED_LEVEL;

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

  doc.forEach((node, offset) => {
    const type = chalkLeeBlockTypeOf(node);
    if (!type) {
      if (node.type.name === "box") { objects.box += 1; visit(node); }
      else if (node.type.name === "question" || node.type.name === "questionGroup") take(node);
      else if (node.type.name === "table") objects.table += 1;
      else if (node.type.name === "image") objects.image += 1;
      else objects.other += 1;
      return;
    }
    counts[type] += 1;
    const heading = /^heading-([1-6])$/.exec(type);
    if (heading) { level = Number(heading[1]); return; }
    if (type !== "paragraph") return;
    const read = headingIn(node, level);
    if (!read) return;
    level = read.level;
    suggestions.push({
      id: String(node.attrs.id ?? `at-${offset}`),
      position: offset,
      words: node.textContent.replace(/\s+/g, " ").trim().slice(0, 30),
      value: `heading-${read.level}` as ChalkLeeBlockType,
      reason: read.reason
    });
  });
  return { counts, objects, questions: { total, byCategory, unset }, suggestions };
}

