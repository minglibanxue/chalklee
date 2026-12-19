import type { ChalkLeeBlockNode, ChalkLeeInlineNode, ChalkLeeTableNode } from "@chalklee/format";
import { importOptionAnchors, importQuestionLabel } from "./questionAnchors";
import { wordSourceText } from "./wordSource";

/**
 * Words an original draws a frame round, read as a table of one cell, as a Word original draws a knowledge box: the
 * conversion keeps them as one framed passage.
 */
type Block = ChalkLeeBlockNode;

const QUESTION_NUMBER = /^\s*(?:\d{1,3}\s*[.．、](?!\d)|[（(]\s*\d{1,2}\s*[)）])/;
const SOLUTION = /^\s*(?:[【[]\s*(?:答案|解析|分析|详解|解答|点拨|点睛|点评|证明|思路|解)|(?:答案|解析|分析|详解|解答|点拨|证明|解)\s*(?:[:：]|$)|分析与解|略解)/;
const BLANK = /[（(][\s　]{2,}[)）]|_{3,}|＿{2,}/;
const ASKS = /[？?]/;
const KEPT = new Set(["paragraph", "image", "blockMath"]);

/**
 * Whether framed words are, or are part of, a question: a worked example's or practice label, an answer or a solution,
 * lettered choices, or a numbered line with a blank or a question in it. Read as one table, a question's number would be
 * lost in it, so a frame round a question is left to be read as it was; numbered points of a knowledge box are not.
 */
function holdsQuestion(blocks: readonly Block[]) {
  const texts = blocks.map(wordSourceText);
  if (texts.some(text => importQuestionLabel(text) || SOLUTION.test(text))) return true;
  if (importOptionAnchors(texts.join("\n")).length >= 2) return true;
  return texts.some(text => QUESTION_NUMBER.test(text) && (BLANK.test(text) || ASKS.test(text)));
}

/** A heading set in a frame is its title, in bold: a cell holds paragraphs, pictures and formulas. */
const inCell = (block: Block): Block => block.type !== "heading" ? block : {
  type: "paragraph", attrs: { id: block.attrs.id },
  content: (block.content ?? []).map((inline: ChalkLeeInlineNode) => inline.type === "text" && !inline.marks?.some(mark => mark.type === "bold") ? { ...inline, marks: [...inline.marks ?? [], { type: "bold" as const }] } : inline)
} as Block;

/** The run as that table, or null where the frame goes round a question, a table or a heading after its first line. */
export function framedRunTable(run: readonly Block[]): ChalkLeeTableNode | null {
  const fits = run.every((block, at) => KEPT.has(block.type) || block.type === "heading" && at === 0) && run.some(block => wordSourceText(block).trim());
  if (!fits || holdsQuestion(run)) return null;
  const id = `${String(run[0].attrs.id)}_frame`;
  return { type: "table", attrs: { id }, content: [{ type: "tableRow", attrs: { id: `${id}_row` }, content: [{ type: "tableCell", attrs: { id: `${id}_cell` }, content: run.map(inCell) as never }] }] };
}

/** What marks the words a framed table holds, to know it again once the document has ids of its own. */
export const framedWordsKey = (block: { content?: unknown }): string => {
  const read = (node: { text?: string; content?: unknown }): string => node.text ?? (Array.isArray(node.content) ? node.content.map(read).join("") : "");
  return read(block).replace(/\s+/g, "").slice(0, 200);
};
