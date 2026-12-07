import { randomUUID } from "node:crypto";
import type { ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeQuestionNode } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";
import type { ImportNotice } from "../../shared/conversion/types";

/**
 * A line that reads like the start of a question the rules did not claim — `（2）求…`, `二、…`, `3：…`. Such a line
 * is the first thing printed for the question below it, so it goes with that question rather than trailing the one
 * above.
 */
const UNCLAIMED_START = /^\s*(?:[（(]\s*(?:\d{1,3}|[一二三四五六七八九十]{1,3})\s*[)）]|[一二三四五六七八九十]{1,3}\s*[、．.]\s|\d{1,3}\s*[：:])/;

/** The line opens a question whose number no rule read: `（2）求…`, `二、…`, `3：…`. */
export const opensUnclaimedQuestion = (text: string): boolean => UNCLAIMED_START.test(text);

type Block = ChalkLeeBlockNode;
type Region = ChalkLeeQuestionNode["content"][number];
type OptionGroup = Extract<Region, { type: "optionGroup" }>;

const nodeId = () => `node_${randomUUID()}`;

/**
 * Where the letters begin again from the first, or -1 when they do not. A letter read twice elsewhere ("A, B, B, C")
 * is a slip within one set, not a second question.
 */
export function secondRunAt(labels: readonly string[]): number {
  return labels[0] ? labels.indexOf(labels[0], 1) : -1;
}

/**
 * A question whose choices begin again — A, B, C, then A, B, C once more — holds two questions. The paper numbered
 * the second one where the rules could not read the number, so both sets of choices landed in the first; the document
 * would then refuse two options labelled A, and the whole conversion fails over a recognition slip. The second set,
 * with what is printed after it, becomes a question of its own: unnumbered, because the source gave no number that
 * could be read, with the line above it as its stem when that line opens a question.
 */
function splitQuestion(question: ChalkLeeQuestionNode): ChalkLeeQuestionNode | undefined {
  const content = question.content as Region[];
  const [stem, ...regions] = content;
  if (!stem || stem.type !== "questionStem") return undefined;
  const groupAt = regions.findIndex(region => region.type === "optionGroup");
  if (groupAt < 0) return undefined;
  const group = regions[groupAt] as OptionGroup;
  const options = group.content as { attrs: { label?: string } }[];
  const cut = secondRunAt(options.map(option => option.attrs.label ?? ""));
  if (cut <= 0) return undefined;
  // The line above the second set is that question's first line, not the tail of the one before it; a stem of that
  // one line is the first question's own ("（1）下列说法正确的是").
  const lines = stem.content as Block[], above = lines.at(-1);
  const moved = lines.length > 1 && above && UNCLAIMED_START.test(importText(above)) ? lines.pop() : undefined;
  const first: OptionGroup = { ...group, attrs: { ...group.attrs, id: nodeId() }, content: options.slice(0, cut) } as OptionGroup;
  const second: OptionGroup = { ...group, attrs: { ...group.attrs, id: nodeId() }, content: options.slice(cut) } as OptionGroup;
  // In place, so the question keeps its id, its number and its place in the original. What is printed after the
  // choices — the answer and the analysis — goes with the question those choices belong to.
  const trailing = regions.slice(groupAt + 1);
  const { sourceBlankId: _blank, ...attrs } = question.attrs;
  question.content = [stem, ...regions.slice(0, groupAt), first] as ChalkLeeQuestionNode["content"];
  return {
    type: "question",
    attrs: { ...attrs, id: nodeId(), number: { mode: "none" } },
    // A complete document requires a stem, and the source gave this question no words of its own: an empty line holds
    // its place, the way a question continued from the page before has one.
    content: [{
      type: "questionStem", attrs: { id: nodeId() },
      content: moved ? [moved] : [{ type: "paragraph", attrs: { id: nodeId() }, content: [] }]
    }, second, ...trailing]
  } as ChalkLeeQuestionNode;
}

/** What a split question is called in the notice: its printed number, or nothing when it had none. */
function nameOf(question: ChalkLeeQuestionNode): string {
  const number = question.attrs.number;
  return number.mode === "fixed" ? `第${number.label}题` : "一道题";
}

function splitBlocks(blocks: Block[], notices: ImportNotice[]): Block[] {
  const result: Block[] = [];
  for (const block of blocks) {
    if (block.type === "question") {
      result.push(block);
      const second = splitQuestion(block);
      if (!second) continue;
      result.push(second);
      // Located on the question cut off, so the list of places to check leads the teacher there.
      notices.push({ message: `${nameOf(block)}里有两组选项，已把第二组分成一道没有题号的题，请对照原稿检查。`, questionIds: [second.attrs.id] });
      continue;
    }
    // A passage's questions are questions too: the same slip happens inside a group.
    if (block.type === "questionGroup") {
      const list = block.content.find(region => region.type === "subQuestionList");
      if (list && list.type === "subQuestionList") (list as { content: Block[] }).content = splitBlocks(list.content as Block[], notices);
    }
    result.push(block);
  }
  return result;
}

/**
 * Puts every question holding two sets of choices back into two questions, and says how many were found.
 * Runs after the choices have been taken back and before the numbering is read, so the new questions are counted,
 * numbered and anchored like any other.
 */
export function splitSecondChoiceRuns(document: ChalkLeeDocument): ImportNotice[] {
  const notices: ImportNotice[] = [];
  document.content.content = splitBlocks(document.content.content as Block[], notices);
  return notices;
}
