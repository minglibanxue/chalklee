import type { ChalkLeeAnswerBracketPlace } from "@chalklee/format";
import { courseQuestionTypeName } from "../questionBank/questionTypes";

/** Where a paper prints the bracket its choice and 判断 questions are answered in; `stem`, where the words have it, writes nothing. */
export type ChalkLeeAnswerBracketChoice = "stem" | ChalkLeeAnswerBracketPlace;
export const CHALKLEE_ANSWER_BRACKET_PLACES: ReadonlyArray<{ id: ChalkLeeAnswerBracketChoice; name: string }> = [
  { id: "stem", name: "题干后" }, { id: "right", name: "靠右" }, { id: "beforeNumber", name: "题号前" }
];
export const isChalkLeeAnswerBracketPlace = (value: unknown): value is ChalkLeeAnswerBracketPlace => value === "right" || value === "beforeNumber";

/** The bracket as it is drawn anew: room for a letter, the same on every question. */
export const CHALKLEE_ANSWER_BRACKET = "（　　）";
/** What stands for one thing that is not text in a line's words: a picture, or anything read as part of the sentence. */
export const ANSWER_BRACKET_PICTURE = "\uE000", ANSWER_BRACKET_INLINE = "\uFFFC";

/** A question as its bracket is looked for: each line of its stem, one character for every inline thing. */
export interface AnswerBracketQuestion {
  lines: readonly string[];
  /** The stem has a line to fill in. */
  blank: boolean;
  /** A bracket stands where it cannot be moved from: in a formula or a table. */
  fixed: boolean;
}
export interface AnswerBracketSpot {
  line: number;
  /** The spaces before it, which go with it, then the bracket itself. */
  gap: number; from: number; to: number;
  /** A letter or mark typed in it; "" for none. */
  answer: string;
}

const EMPTY = /[（(][\s\u3000]*[)）]/g;
const FILLED = /[（(][\s\u3000]*([A-H](?:[\s\u3000、，,]*[A-H]){0,3}|[√×✓✗✔✘])[\s\u3000]*[)）]/g;
const WRITTEN_IN_TEX = /[（(]\s*(?:\\q?quad\s*)+[)）]/;
const ENDS = new RegExp(`^[\\s\\u3000]*[。．.，,；;：:？?！!]*[\\s\\u3000${ANSWER_BRACKET_PICTURE}]*`);
/** ①…②… after the bracket are the statements to choose from: the question itself ends with the bracket. */
const STATEMENTS = /^[①-⑳⑴-⒇]/;

/** A formula or cell with a bracket to answer in, as `M∩N=(\quad)`. */
export const answerBracketWritten = (text: string) => WRITTEN_IN_TEX.test(text) || /[（(][\s\u3000]*[)）]/.test(text);

/** The bracket that ends what a question asks; "fixed" when it has one that must stay: inside a sentence, or one of several. */
function spotOf({ lines, fixed }: AnswerBracketQuestion): (AnswerBracketSpot & { endsLine: boolean }) | "fixed" | null {
  const found = (pattern: RegExp) => lines.flatMap((text, line) => [...text.matchAll(pattern)].map(match => {
    const from = match.index!, to = from + match[0].length;
    const after = text.slice(to).replace(ENDS, "");
    return { line, gap: from - /[\s\u3000]*$/.exec(text.slice(0, from))![0].length, from, to, answer: match[1]?.replace(/[\s\u3000]+/g, "") ?? "",
      endsLine: !after, ends: !after || STATEMENTS.test(after) };
  }));
  const empty = found(EMPTY);
  if (fixed || empty.length > 1 || lines.some(text => WRITTEN_IN_TEX.test(text))) return "fixed";
  const { ends, ...spot } = empty[0] ?? found(FILLED).filter(match => match.ends).at(-1) ?? { ends: null };
  if (ends === null) return null;
  return ends ? spot as AnswerBracketSpot & { endsLine: boolean } : "fixed";
}

/** English sentences, where a line marks the gap in the words and the letter chosen goes in the bracket before the number. */
const mostlyEnglish = (lines: readonly string[]) => {
  const words = lines.join(" ");
  return (words.match(/[A-Za-z]{2,}/g)?.length ?? 0) > (words.match(/[\u4e00-\u9fff]/g)?.length ?? 0);
};

/**
 * The bracket a choice or 判断 question prints at `place` instead of where its words have it: `spot`, the one in its
 * words that moves there, or null for one only drawn, before the number of a question written without any. Null when
 * the question prints as written: its bracket is inside a sentence, a formula or a table, it has several, or a Chinese
 * question ends in a line for the answer.
 */
export function chalkLeeAnswerBracketOf(question: AnswerBracketQuestion, place: ChalkLeeAnswerBracketPlace): { spot: AnswerBracketSpot | null } | null {
  const spot = spotOf(question);
  if (spot === "fixed") return null;
  if (place === "right") return spot?.endsLine ? { spot } : null;
  if (spot) return { spot };
  return question.blank && !mostlyEnglish(question.lines) ? null : { spot: null };
}

/** Whether a question is answered in a bracket: one with choices of its own, or a 判断题. */
export const chalkLeeAnsweredInBracket = (hasOptions: boolean, type: string | null | undefined) =>
  hasOptions || Boolean(type && courseQuestionTypeName(type, null) === "判断题");

/** A bracket with the answer typed in it, about as wide as an empty one. */
export const chalkLeeAnswerBracketText = (answer: string) => answer ? `（\u2002${answer}\u2002）` : CHALKLEE_ANSWER_BRACKET;

type Json = { type: string; attrs?: Record<string, any>; text?: string; content?: Json[] };
const inside = (node: Json, test: (node: Json) => boolean): boolean => test(node) || (node.content ?? []).some(child => inside(child, test));
const words = (node: Json): string => node.type === "text" ? node.text ?? "" : node.type === "hardBreak" ? "\n"
  : node.type === "imageInline" ? ANSWER_BRACKET_PICTURE : ANSWER_BRACKET_INLINE;

/**
 * A saved question's stem with the bracket taken out of its words, for a paper that prints it at `place`, and the
 * bracket to print there; `right` tells which of the stem's blocks ends in it. Null when it prints as written.
 */
export function chalkLeeAnswerBracketTaken(stem: { content?: unknown[] }, place: ChalkLeeAnswerBracketPlace): { content: Json[]; text: string; block: number } | null {
  const blocks = structuredClone(stem.content ?? []) as Json[];
  const lines = blocks.flatMap((block, index) => block.type === "paragraph" ? [{ index, text: (block.content ?? []).map(words).join("") }] : []);
  const found = chalkLeeAnswerBracketOf({
    lines: lines.map(line => line.text),
    blank: blocks.some(block => inside(block, node => node.type === "blank")),
    fixed: blocks.some(block => inside(block, node => /^(mathInline|blockMath)$/.test(node.type) ? answerBracketWritten(String(node.attrs?.latex ?? ""))
      : node.type === "table" && inside(node, cell => cell.type === "text" && answerBracketWritten(cell.text ?? ""))))
  }, place);
  if (!found) return null;
  const { spot } = found;
  if (!spot) return { content: blocks, text: CHALKLEE_ANSWER_BRACKET, block: -1 };
  const block = blocks[lines[spot.line].index];
  let at = 0;
  block.content = (block.content ?? []).flatMap(node => {
    const start = at, size = node.type === "text" ? node.text!.length : 1;
    at += size;
    if (at <= spot.gap || start >= spot.to) return [node];
    const text = node.type === "text" ? node.text!.slice(0, Math.max(0, spot.gap - start)) + node.text!.slice(Math.min(size, Math.max(0, spot.to - start))) : "";
    return text ? [{ ...node, text }] : [];
  });
  return { content: blocks, text: chalkLeeAnswerBracketText(spot.answer), block: lines[spot.line].index };
}
