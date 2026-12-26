import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

/**
 * A number typed at the start of a heading, as part of its words: 第1讲 第三章 专题一 题型二 一、 （一） 1. 1.2. With the
 * separator after it (：、), without the space. A year or a measure (2024年, 1.5倍) is not a number of the heading.
 */
const TYPED = /^\s*(?:第\s*[一二三四五六七八九十百零〇\d]+\s*(?:单元|部分|课时|节课|[章节讲课部篇])|(?:微专题|专题|题型|考点|模块|类型|板块|课时|知识点)\s*[一二三四五六七八九十百零〇\d]+|[一二三四五六七八九十百]+\s*[、.．]|[（(]\s*[一二三四五六七八九十百\d]+\s*[)）]|\d+(?:\.\d+)*\s*[、．]|\d+\.(?!\d)|\d+(?:\.\d+)*(?=\s))\s*[：:、]?/;

/** Where a heading's typed number is in its words; null where it has none, or is nothing but one. */
export function chalkLeeHeadingTypedNumber(text: string): { from: number; to: number } | null {
  const match = TYPED.exec(text);
  if (!match) return null;
  const from = match[0].length - match[0].trimStart().length, to = match[0].trimEnd().length;
  return to > from && text.slice(to).trim() ? { from, to } : null;
}

/**
 * Whether the headings of these levels mostly start with a number typed by hand, which a look setting the number
 * apart draws as it would draw an automatic one.
 */
export function chalkLeeHeadingsHaveTypedNumbers(doc: ProseMirrorNode, levels: (level: number) => boolean): boolean {
  const headings: TypedHeading[] = [];
  doc.forEach(node => { if (node.type.name === "heading") headings.push({ level: Number(node.attrs.level), text: node.textContent, split: node.attrs.numberLength }); });
  return chalkLeeMostHeadingsTyped(headings, levels);
}

/** A heading's words, and where the teacher split its number from them by hand. */
type TypedHeading = { level: number; text: string; split?: unknown };
export function chalkLeeMostHeadingsTyped(all: readonly TypedHeading[], levels: (level: number) => boolean): boolean {
  const headings = all.filter(heading => levels(heading.level) && heading.text.trim());
  // One the teacher split by hand has its number in its words too; one set to draw none apart has none.
  const typed = headings.filter(({ text, split }) => typeof split === "number" ? split > 0 : chalkLeeHeadingTypedNumber(text));
  return headings.length > 0 && typed.length * 2 >= headings.length;
}
