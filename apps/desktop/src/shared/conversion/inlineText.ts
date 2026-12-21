import type { ChalkLeeInlineNode, ChalkLeeMark } from "@chalklee/format";
import { chalkLeeMarksWith } from "../document/textMarks";

/**
 * The inline formatting of the concise content format that conversion transcripts and ChalkLee AI write
 * (main/agent/content.ts): $formula$, or $$formula$$ where it stands on a line of its own, bold as <b>, <strong> or **text**, italic as <i> or <em>, underline as <u>,
 * a 波浪线 as <wave>, 着重号 as <dot>, a fill-in line whose answer is the words in it as <blank>, and <br> for a line
 * break. Any other HTML stays text.
 */
const INLINE = /(?<!\\)(\$\$?)([^$\n]+)(?<!\\)\1|<(u|b|strong|i|em|wave|dot|blank)>([\s\S]*?)<\/\3>|\*\*([^*\n]+)\*\*|(<br\s*\/?>)/g;

/** What each tag says of the words in it. */
export const CONCISE_MARKS: Readonly<Record<string, ChalkLeeMark>> = {
  b: { type: "bold" }, strong: { type: "bold" }, i: { type: "italic" }, em: { type: "italic" }, u: { type: "underline" },
  wave: { type: "underline", attrs: { style: "wavy" } }, dot: { type: "textStyle", attrs: { emphasis: "dot" } }
};

/** Whether text carries any of that formatting besides formulas. */
export const hasConciseMarks = (text: string) => /<(u|b|strong|i|em|wave|dot|blank)>[\s\S]*?<\/\1>|\*\*[^*\n]+\*\*|<br\s*\/?>/.test(text);

/**
 * A fill-in line that keeps its answer, as the explanation of a lesson has them: the teacher's paper prints the answer on
 * it, the students' leaves it empty. As wide as the answer with a character and a half to spare, at half a character of
 * the body (10.5pt) to a letter and a whole one to a Chinese character.
 */
export function chalkLeeAnsweredBlank(answer: string, marks: ChalkLeeMark[] = []): ChalkLeeInlineNode {
  const text = answer.trim().slice(0, 200);
  let units = 0;
  for (const character of text.replace(/\$([^$]+)\$/g, (_, latex: string) => "x".repeat(Math.ceil(latex.length / 2)))) {
    units += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(character) ? 2 : 1;
  }
  const widthPt = Math.min(360, Math.max(36, Math.round((units + 3) * 5.25)));
  return { type: "blank", attrs: { id: `node_${crypto.randomUUID()}`, widthPt, ...(text ? { answer: text } : {}) }, ...(marks.length ? { marks } : {}) } as ChalkLeeInlineNode;
}

export interface ConciseInlineOptions {
  /** Nodes for the plain text between the formatting, carrying the marks around it. */
  text(value: string, marks: ChalkLeeMark[]): ChalkLeeInlineNode[];
  /** Applied to the nodes of each formatted run and of the whole text, such as turning underscores into blanks. */
  finish?(nodes: ChalkLeeInlineNode[]): ChalkLeeInlineNode[];
}

export function conciseInline(text: string, options: ConciseInlineOptions, marks: ChalkLeeMark[] = []): ChalkLeeInlineNode[] {
  const output: ChalkLeeInlineNode[] = [];
  let end = 0;
  for (const match of text.matchAll(INLINE)) {
    output.push(...options.text(text.slice(end, match.index), marks));
    if (match[6]) output.push({ type: "hardBreak" });
    else if (match[1]) output.push({ type: "mathInline", attrs: { latex: match[1] === "$$" ? match[2].trim() : match[2] } });
    else if (match[3] === "blank") output.push(chalkLeeAnsweredBlank(match[4], marks));
    else {
      output.push(...conciseInline(match[4] ?? match[5], options, chalkLeeMarksWith(marks, CONCISE_MARKS[match[3] ?? "b"])));
    }
    end = match.index! + match[0].length;
  }
  output.push(...options.text(text.slice(end), marks));
  return options.finish ? options.finish(output) : output;
}
