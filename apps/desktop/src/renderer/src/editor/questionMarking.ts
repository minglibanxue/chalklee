import type { JSONContent } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode, type ResolvedPos, type Schema } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { chalkLeeQuestionLabelValue } from "@chalklee/format";
import {
  importAnswerBracket, importInstructionPoints, importPrintedExampleLabel, importQuestionAnchors, importQuestionLabel, importWrittenExampleLabel
} from "../../../shared/conversion/questionAnchors";
import { wordAnalysisLabel, wordAnalysisRegionLabel, wordAnswerLabel } from "../../../shared/conversion/wordSource";
import { waitingAnswerPart, waitingAnswerPath } from "../../../shared/conversion/waitingAnswer";
import { liftLeadingCitations, printedCitation, questionCitation } from "../../../shared/document/citation";
import { withSourceFormulas } from "./formulaSource";
import { parseChalkLeeInlineOptionSequence } from "./editing";
import { makeChalkLeeSequentialNumbersAuto } from "./extensions/questionCommands";
import { CHALKLEE_PRINTED_NUMBERS_KEPT } from "./fixedNumberRuns";
import { restoreChalkLeeGroupSolutions } from "./groupSolutionContent";
import { chalkLeeQuestionNames, chalkLeeQuestionShownLabels } from "./questionNames";

/**
 * 设为题目, 放进第 N 题 and 不是题目: how a teacher marks by hand what recognition left as words, or took for a question
 * that is not one. Selected words become questions read the way 按规则转换 reads a paper (printed numbers and 例1,
 * options, 【答案】 and 【解析】); the words themselves, with their formulas, pictures, tables and styles, are moved, not
 * written again, and each paragraph keeps its id, so comparing with the original still finds it. 不是题目 writes a
 * question out as the words it was read from, its number and labels printed in them, so 设为题目 reads it back.
 */

const newId = () => `node_${crypto.randomUUID()}`;
/** What a stem, an option, an answer or an analysis can hold, apart from words. */
const PLAIN_BLOCKS = new Set(["paragraph", "heading", "image", "graphic", "blockMath", "table", "answerLines"]);
const QUESTIONS = new Set(["question", "questionGroup"]);
const LETTERS = "ABCDEFGH";
/** A placeholder for each position a formula, a picture or another inline node takes in a line's words. */
const ATOM = "￼";
export const BLANK = /\s/u;

/** A chapter's or a section's title, as "一、选择题（每题 3 分）" and "第二部分": it ends a question and stays out of it. */
const SECTION_TITLE = /^\s*(?:[一二三四五六七八九十百]+\s*[、.．]|第\s*[一二三四五六七八九十]+\s*(?:部分|节|章|单元|大题))\s*\S/u;
/** "第一步", "步骤2": a numbered step of a solution, not a question. */
const NUMBERED_STEP = /^(?:第[一二三四五六七八九十百\d]+步(?:骤)?|步骤?)/;
/** A single option at the start of a line: "A．", "（A）", "A " before words. */
const OPTION_START = /^\s*(?:[（(]\s*)?([A-HＡ-Ｈ])\s*[.．、:：)）]\s*/u;
/** An analysis printed after an answer on its line: "【答案】B【解析】…". */
/** A part of a question, "（1）…", which can stand below a blank line in it. */
const PART_START = /^\s*[（(]\s*\d{1,2}\s*[）)]/u;
/** A part, a point ("②…") or the caption of the question's figure: printed after the options, still the question's. */
const CARRIES_ON = /^\s*(?:[（(]\s*\d{0,2}\s*[）)]|[①-⑳]|第\s*\d+\s*题图|图\s*\d)/u;
const INLINE_ANALYSIS = /【\s*(?:解\s*析|分\s*析|详\s*解|解\s*答|点\s*睛|点\s*评|点\s*拨)\s*】|(?<=\s)(?:解析|分析|详解)\s*[:：]/u;

export type Section = "stem" | "options" | "answer" | "analysis";
type Number = { mode: "fixed"; label: string } | { mode: "none" };

/** What a marker of the teacher's says a line is, and how much of its words the marker takes. */
export interface ChalkLeeLineMark {
  kind: "question" | "answer" | "analysis" | "heading" | "ignore";
  length: number;
  level?: number;
  /** A number alone, "1．", which steps of a solution begin with as well. */
  bare?: boolean;
}
export type ChalkLeeLineMarks = (text: string) => ChalkLeeLineMark | null;

export interface ChalkLeeWordLine {
  node: ProseMirrorNode;
  /** Its words, one character for each position its content takes; null for a picture, table or other block. */
  text: string | null;
  /** A title the paper prints, by its kind or its words. */
  title: boolean;
  /** The number an ordered list draws before it, which its words do not hold. */
  listNumber: number | null;
  mark?: ChalkLeeLineMark | null;
  /** 第 3 题答案（待关联）: the question whose answer stands below, waiting for it. */
  waiting?: string[] | null;
  /** The "答案" or "解析" standing alone under such a line. */
  waitingPart?: "answer" | "analysis";
}
type Line = ChalkLeeWordLine;

/** Part of a line: its words from `from` to `to`, or the whole block. */
export interface ChalkLeeWordPiece { line: number; from?: number; to?: number }

type Piece = ChalkLeeWordPiece;

export interface ReadOption { label: string; pieces: Piece[]; /** Already the question's, with nothing in it when empty. */ existing?: { empty: boolean } }

export interface Reading {
  stem: Piece[];
  options: ReadOption[];
  answer: Piece[] | null;
  analysis: Piece[] | null;
}

/**
 * `answer`: where the answer filled in the brackets before the number is, "(B) 1." `named`: a label that only opens a
 * question, 例2 or 【练习19】; a solution can speak of 习题2 at the start of a line.
 */
type Start = { value: number | null; label: string; length: number; named?: boolean; answer?: { from: number; to: number } };

/** The stop after a printed label, which its number is written without. */
const LABEL_STOP = /[.．、:：\s]+$/u;

/** Where a question starts on a line: its printed number ("5．", "（ ）5．") or label (例1, 【变式1-2】, 练习4), and how long it is. */
export function questionStart(line: Line): Start | null {
  if (line.text === null || line.waiting || line.mark?.kind === "heading" || line.mark?.kind === "ignore") return null;
  if (line.listNumber !== null) return { value: line.listNumber, label: String(line.listNumber), length: 0 };
  const text = line.text;
  const named = importQuestionLabel(text), example = named && importPrintedExampleLabel(named.label);
  if (named) {
    const length = text.indexOf(named.label) + named.label.length;
    if (example) return { value: null, label: importWrittenExampleLabel(example), length, named: true };
    // 练习4 and 第6题 number the question whose words they open; on a line of their own they may be a title.
    if (text.slice(length).trim()) return { value: null, label: named.label.replace(LABEL_STOP, ""), length, named: /^[【[［〔]/u.test(named.label) };
  }
  const anchor = importQuestionAnchors(text).find(match => match.index === 0);
  if (!anchor || !/[.．、]/.test(anchor[0])) return null;
  const value = Number(anchor[1]), bracket = importAnswerBracket(text), letters = bracket ? bracket.prefix.indexOf(bracket.answer) : -1;
  return value > 0 ? { value, label: String(value), length: anchor[0].length, ...(bracket ? { answer: { from: letters, to: letters + bracket.answer.length } } : {}) } : null;
}

/** Whether a line opens a question by a writing of the teacher's own, which is left in its words: 巧练1, 真题再现. */
export type ChalkLeeOpensQuestion = (text: string) => boolean;
type Opens = ChalkLeeOpensQuestion;
const startOf = (line: Line, opens?: Opens): Start | null =>
  questionStart(line) ?? (line.mark?.kind === "question" || line.text !== null && opens?.(line.text) ? { value: null, label: "", length: 0, named: !line.mark?.bare } : null);

const answerLabel = (text: string) => wordAnswerLabel.exec(text);
const analysisLabel = (text: string) => wordAnalysisLabel.exec(text);
const labelLine = (line: Line) => line.text !== null && Boolean(line.mark?.kind === "answer" || line.mark?.kind === "analysis" || answerLabel(line.text) || analysisLabel(line.text));
const optionLine = (line: Line) => line.text !== null && (OPTION_START.test(line.text)
  || (parseChalkLeeInlineOptionSequence(line.text, "A")?.options.length ?? 0) >= 2);
export const isEmptyLine = (line: Line) => line.text !== null && !line.text.replace(/\s/gu, "");

/** The words of a paragraph or heading, one character for each position: formulas and pictures are placeholders. */
export function chalkLeeLineText(node: ProseMirrorNode) {
  let text = "";
  node.forEach(child => { text += child.isText ? child.text! : ATOM.repeat(child.nodeSize); });
  return text;
}

/** The number the list item before `index` draws, which an item there counts on from; 0 where none is. */
function listedBefore(parent: ProseMirrorNode, index: number) {
  let first = index;
  while (first > 0 && parent.child(first - 1).isTextblock && parent.child(first - 1).attrs.listType === "ordered") first--;
  let listed = 0;
  for (let at = first; at < index; at++) listed = typeof parent.child(at).attrs.listStart === "number" ? parent.child(at).attrs.listStart : listed + 1;
  return listed;
}

/** The lines of blocks, with the number each ordered list item draws, as the paper shows it: the first counts on from `listed`. */
export function readLines(blocks: readonly ProseMirrorNode[], listed = 0, marks?: ChalkLeeLineMarks): Line[] {
  let below = false;
  return blocks.map(node => {
    const words = node.isTextblock;
    const ordered = words && node.attrs.listType === "ordered";
    listed = ordered ? (typeof node.attrs.listStart === "number" ? node.attrs.listStart : listed + 1) : 0;
    const text = words ? chalkLeeLineText(node) : null;
    const mark = text === null ? null : marks?.(text);
    const waiting = text === null ? null : waitingAnswerPath(text), part = below && text !== null ? waitingAnswerPart(text) : null;
    below = waiting !== null || below && node.type.name !== "heading";
    return {
      node, text, listNumber: ordered ? listed : null, ...(mark ? { mark } : {}), ...(waiting ? { waiting } : {}), ...(part ? { waitingPart: part } : {}),
      title: waiting !== null || node.type.name === "heading" || mark?.kind === "heading" || (text !== null && SECTION_TITLE.test(text) && text.length <= 60)
    };
  });
}

/** The question before some lines: its number, and whether an answer or analysis ends it. */
export type Before = { value: number | null; solved: boolean };

/**
 * Which lines start a question, in order, as 整卷粘贴 reads numbers: a number that goes back or a numbered step does
 * not, nor, after an answer or analysis, a number other than the next with no options or labels of its own to show it
 * is a question. An answer waiting for its question is an answer to that number.
 */
export function questionStarts(lines: readonly Line[], from: number, before?: Before, opens?: Opens) {
  const candidates = lines.flatMap((line, index) => {
    if (index < from) return [];
    const start = startOf(line, opens);
    return start ? [{ index, start }] : [];
  });
  const accepted: Array<{ index: number; start: Start }> = [];
  let last = before?.value ?? null, previous = from, solved = before?.solved ?? false;
  candidates.forEach(({ index, start }, at) => {
    const between = lines.slice(previous, index), title = between.findLast(line => line.title);
    const titled = Boolean(title && !title.waiting);
    solved ||= between.some(labelLine);
    // Under it, the next number is a question, unless numbers came before it there: those are the answer's steps.
    let steps = false;
    if (title?.waiting) {
      solved = true;
      last = chalkLeeQuestionLabelValue(title.waiting[0]) ?? last;
      const from = lines.lastIndexOf(title, index);
      steps = candidates.slice(0, at).some(other => other.index > from && other.start.value !== null);
    }
    const rest = lines[index].text!.slice(start.length);
    if (start.value !== null && !titled && (NUMBERED_STEP.test(rest) || (last !== null && start.value <= last))) return;
    // The next number of the paper, or a label (例2, 【变式▪18】), is a question even right after a solution; another
    // number there is a step of it.
    if (solved && !titled && !start.named && (steps || !(start.value !== null && last !== null && start.value === last + 1))) {
      const next = candidates[at + 1]?.index ?? lines.length;
      const own = lines.slice(index, next);
      if (!own.some(line => optionLine(line) || labelLine(line))) return;
    }
    accepted.push({ index, start });
    if (start.value !== null) last = start.value;
    previous = index;
    solved = false;
  });
  return accepted;
}

/** The part of `text` from `from` to `to` without the blank space at either end, or null when nothing is left. */
export function trimmedPiece(line: number, text: string, from: number, to = text.length): Piece | null {
  while (from < to && BLANK.test(text[from])) from++;
  while (to > from && BLANK.test(text[to - 1])) to--;
  return from < to ? { line, from, to } : null;
}

/**
 * Reads the lines of one question into its parts, from `state` as far as it is read: the stem, then options, then
 * an answer and an analysis, each opened by its label. A picture after an option goes with it when another option
 * follows or the option has nothing else; after the last option it is the question's own, at the end of its stem.
 */
export function readQuestion(lines: readonly Line[], indexes: readonly number[], skip: number, state: Reading & { section: Section }, allowOptions: boolean): Reading {
  const reading: Reading = { stem: [...state.stem], options: state.options.map(option => ({ ...option, pieces: [...option.pieces] })), answer: state.answer && [...state.answer], analysis: state.analysis && [...state.analysis] };
  let section = state.section;
  let pending: Piece[] = [];
  const lastOption = () => reading.options[reading.options.length - 1];
  const optionEmpty = (option: ReadOption) => !option.pieces.length && (!option.existing || option.existing.empty);
  // Pictures after the options: the last option's when it is empty or another option follows, else the stem's.
  const settle = (optionFollows: boolean) => {
    if (!pending.length) return;
    const option = lastOption();
    if (option && (optionFollows || optionEmpty(option))) option.pieces.push(...pending);
    else reading.stem.push(...pending);
    pending = [];
  };
  const add = (piece: Piece | null) => {
    if (!piece) return;
    if (section === "answer") reading.answer!.push(piece);
    else if (section === "analysis") reading.analysis!.push(piece);
    else if (section === "options" && lastOption()) lastOption().pieces.push(piece);
    else reading.stem.push(piece);
  };
  indexes.forEach((index, at) => {
    const line = lines[index];
    if (line.text === null) {
      if (section === "options") pending.push({ line: index });
      else add({ line: index });
      return;
    }
    if (isEmptyLine(line)) return;
    const text = line.text, from = at === 0 ? skip : 0, rest = text.slice(from);
    const answer = answerLabel(rest);
    if (answer) {
      settle(false);
      section = "answer";
      reading.answer ??= [];
      const after = from + answer[0].length, inline = INLINE_ANALYSIS.exec(text.slice(after));
      if (!inline) { add(trimmedPiece(index, text, after)); return; }
      add(trimmedPiece(index, text, after, after + inline.index));
      section = "analysis";
      reading.analysis ??= [];
      add(trimmedPiece(index, text, after + inline.index + inline[0].length));
      return;
    }
    const analysis = analysisLabel(rest);
    if (analysis) {
      settle(false);
      section = "analysis";
      reading.analysis ??= [];
      // 【解析】 and 分析： are labels; 解： and 证明： start the solution's own words.
      const label = wordAnalysisRegionLabel.exec(rest);
      add(trimmedPiece(index, text, from + (label ? label[0].length : 0)));
      return;
    }
    // A marker of the teacher's stays in the words, as converting by it leaves it.
    if (line.mark?.kind === "answer" || line.mark?.kind === "analysis") {
      settle(false);
      section = line.mark.kind;
      reading[line.mark.kind] ??= [];
      add(trimmedPiece(index, text, from));
      return;
    }
    if (allowOptions && (section === "stem" || section === "options") && reading.options.length < LETTERS.length) {
      const expected = LETTERS[reading.options.length];
      const inline = parseChalkLeeInlineOptionSequence(rest, expected);
      if (inline && inline.options.length >= (reading.options.length ? 1 : 2) && inline.options.every(option => option.contentTo > option.contentFrom)) {
        const prefix = trimmedPiece(index, text, from, from + inline.prefixTo);
        if (prefix) { settle(false); add(prefix); }
        settle(true);
        for (const option of inline.options) {
          const piece = trimmedPiece(index, text, from + option.contentFrom, from + option.contentTo);
          reading.options.push({ label: option.label, pieces: piece ? [piece] : [] });
        }
        section = "options";
        return;
      }
      const single = OPTION_START.exec(rest);
      if (single && single[1].normalize("NFKC").toUpperCase() === expected) {
        settle(true);
        const piece = trimmedPiece(index, text, from + single[0].length);
        reading.options.push({ label: expected, pieces: piece ? [piece] : [] });
        section = "options";
        return;
      }
    }
    if (section === "options") settle(true);
    add(trimmedPiece(index, text, from));
  });
  settle(false);
  return reading;
}

/** How many options a line prints, the first of them the one after `read` options. */
function optionsOn(line: Line, read: number) {
  if (line.text === null || read >= LETTERS.length) return 0;
  const inline = parseChalkLeeInlineOptionSequence(line.text, LETTERS[read])?.options.length ?? 0;
  return inline || (OPTION_START.exec(line.text)?.[1].normalize("NFKC").toUpperCase() === LETTERS[read] ? 1 : 0);
}

/**
 * Where the lines of a question go on past it: words after a whole set of options, no option, solution, part or point
 * among them, are what the paper prints next, such as the passage of the questions after it. `to` where nothing does.
 */
function pastOptions(lines: readonly Line[], from: number, to: number) {
  let options = 0;
  for (let index = from; index < to; index++) {
    const line = lines[index];
    if (index > from && labelLine(line)) return to;
    const more = optionsOn(line, options);
    if (index > from && !more && options >= 3 && line.text !== null && !isEmptyLine(line) && !CARRIES_ON.test(line.text)) return index;
    options += more;
  }
  return to;
}

/** Reads a question, keeping lone "A．" lines in the words: only two options or more are a choice. */
export function readWhole(lines: readonly Line[], indexes: readonly number[], skip: number, state: Reading & { section: Section }) {
  const reading = readQuestion(lines, indexes, skip, state, true);
  const added = reading.options.filter(option => !option.existing).length;
  return added === 1 && !reading.options.some(option => option.existing) ? readQuestion(lines, indexes, skip, state, false) : reading;
}

const EMPTY_STATE = (): Reading & { section: Section } => ({ stem: [], options: [], answer: null, analysis: null, section: "stem" });

/** What 设为题目 makes of the lines: blocks left as they are, and questions with their numbers, in order. */
type Plan = Array<{ keep: number } | { question: Reading; number: Number }>;

/**
 * Lines with no number at all are one question, unless `among`: between questions read already, only what is printed as
 * a question is one, its number after the one `before`.
 */
function planQuestions(lines: readonly Line[], among?: { before?: Before }): Plan | null {
  const plan: Plan = [];
  let at = 0;
  // A title or blank line the selection starts on stays a line of its own.
  while (at < lines.length && (isEmptyLine(lines[at]) || (lines[at].title && !questionStart(lines[at])))) plan.push({ keep: at++ });
  let end = lines.length;
  while (end > at && isEmptyLine(lines[end - 1])) end--;
  if (at >= end) return null;
  const starts = questionStarts(lines.slice(0, end), at, among?.before);
  if (among && !starts.length) return null;
  const segments: Array<{ from: number; to: number; start: Start | null }> = [];
  if (!starts.length) segments.push({ from: at, to: end, start: null });
  else {
    for (; at < starts[0].index; at++) plan.push({ keep: at });
    starts.forEach(({ index, start }, which) => segments.push({ from: index, to: starts[which + 1]?.index ?? end, start }));
  }
  for (const { from, to, start } of segments) {
    // "二、解答题" ends the question above it; it and what follows before the next question stay as they are.
    let stop = to;
    for (let index = from + 1; index < to; index++) if (lines[index].title && !questionStart(lines[index])) { stop = index; break; }
    // Among several questions, the words after one's options are the next one's material; selected alone, they are its own.
    if (among || starts.length > 1) stop = pastOptions(lines, from, stop);
    const indexes = Array.from({ length: stop - from }, (_, offset) => from + offset);
    const question = readWhole(lines, indexes, start?.length ?? 0, { ...EMPTY_STATE(), ...(start?.answer ? { answer: [{ line: from, ...start.answer }] } : {}) });
    if (!question.stem.length && !question.options.length && !question.answer?.length && !question.analysis?.length) return null;
    plan.push({ question, number: start ? { mode: "fixed", label: start.label } : { mode: "none" } });
    for (let index = stop; index < to; index++) plan.push({ keep: index });
  }
  for (let index = end; index < lines.length; index++) plan.push({ keep: index });
  return plan;
}

export interface Run {
  from: number;
  to: number;
  blocks: Array<{ node: ProseMirrorNode; position: number }>;
  /** The number of the list item right before it. */
  listed: number;
  /** The question right before it, by its own block. */
  after: ProseMirrorNode | null;
}

export const isPlain = (node: ProseMirrorNode) => PLAIN_BLOCKS.has(node.type.name);
const isQuestion = (node: ProseMirrorNode | null | undefined) => Boolean(node && QUESTIONS.has(node.type.name));

/** The blocks of `parent` from one index to another, both in, as a run; `contentStart` is where its content starts. */
export function runOf(parent: ProseMirrorNode, contentStart: number, fromIndex: number, toIndex: number): Run {
  let position = contentStart;
  for (let child = 0; child < fromIndex; child++) position += parent.child(child).nodeSize;
  const from = position, blocks: Run["blocks"] = [];
  for (let index = fromIndex; index <= toIndex; index++) {
    blocks.push({ node: parent.child(index), position });
    position += parent.child(index).nodeSize;
  }
  const previous = fromIndex > 0 ? parent.child(fromIndex - 1) : null;
  return { from, to: position, blocks, listed: listedBefore(parent, fromIndex), after: isQuestion(previous) ? previous : null };
}

/**
 * The blocks a selection covers in the body or a box, from the first it reaches into to the last, leaving out one it
 * only touches at its edge. One block counts only when all its words are selected.
 */
export function selectedRun(state: EditorState): Run | null {
  const { selection, doc } = state;
  if (selection.empty) return null;
  const { $from, $to } = selection;
  let depth = $from.sharedDepth($to.pos);
  while (depth > 0 && $from.node(depth).type.name !== "box") depth--;
  const parent = $from.node(depth);
  const contentStart = depth === 0 ? 0 : $from.start(depth);
  const childStart = (index: number) => {
    let position = contentStart;
    for (let child = 0; child < index; child++) position += parent.child(child).nodeSize;
    return position;
  };
  let fromIndex = $from.index(depth);
  let toIndex = $to.depth === depth ? $to.index(depth) - 1 : $to.index(depth);
  if (toIndex > fromIndex) {
    const inside = Selection.findFrom(doc.resolve(childStart(toIndex)), 1, true);
    if (inside && $to.pos <= inside.from) toIndex--;
  }
  if (fromIndex < toIndex) {
    const inside = Selection.findFrom(doc.resolve(childStart(fromIndex + 1)), -1, true);
    if (inside && $from.pos >= inside.from) fromIndex++;
  }
  if (toIndex < fromIndex || toIndex >= parent.childCount) return null;
  const run = runOf(parent, contentStart, fromIndex, toIndex);
  if (run.blocks.length === 1) {
    const [{ node, position }] = run.blocks;
    if (!node.isTextblock || $from.pos > position + 1 || $to.pos < position + node.nodeSize - 1) return null;
  }
  return run;
}


/** The question before a run of blocks, for reading the numbers after it. */
export function beforeOf(doc: ProseMirrorNode, question: ProseMirrorNode | null): Before | undefined {
  if (!question) return undefined;
  const labels = chalkLeeQuestionShownLabels(doc);
  let last = question, solved = false;
  // A passage whose questions take the paper's numbers ends on the last of them.
  if (question.type.name === "questionGroup" && question.attrs.number?.mode === "continue") {
    childrenOf(question).find(child => child.type.name === "subQuestionList")?.forEach(child => { if (child.type.name === "question") last = child; });
  }
  question.descendants(node => { solved ||= node.type.name === "questionAnswer" || node.type.name === "questionAnalysis"; return !node.isTextblock; });
  const label = labels.get(String(last.attrs.id)) ?? null;
  return { value: label === null ? null : chalkLeeQuestionLabelValue(label), solved };
}

/**
 * Where a question printed at `from` ends, before `next`: at a title, at a blank line nothing of the question follows,
 * or at what is printed after its options.
 */
function questionEnd(lines: readonly Line[], from: number, next: number) {
  let end = from + 1;
  const past = pastOptions(lines, from, next);
  for (let index = from + 1; index < past && !lines[index].title; index++) {
    const line = lines[index];
    if (isEmptyLine(line)) continue;
    if (index > end && line.text !== null && !labelLine(line) && !optionLine(line) && !PART_START.test(line.text)) break;
    end = index + 1;
  }
  return end;
}

/**
 * The question the caret is in, among words not read as one: from the line printed with its number or label to the
 * next question, a title, or a blank line nothing of the question follows. Null where no number is printed above the
 * caret, or where only a number is and nothing (options, an answer) shows that the caret's line goes with it.
 */
function caretRun(state: EditorState): Run | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $from } = selection, depth = $from.depth - 1;
  if (!$from.parent.isTextblock || depth < 0 || depth > 0 && $from.node(depth).type.name !== "box") return null;
  const parent = $from.node(depth), contentStart = depth === 0 ? 0 : $from.start(depth), caret = $from.index(depth);
  let first = caret, last = caret;
  while (first > 0 && isPlain(parent.child(first - 1))) first--;
  while (last + 1 < parent.childCount && isPlain(parent.child(last + 1))) last++;
  const around = runOf(parent, contentStart, first, last);
  const lines = readLines(around.blocks.map(({ node }) => node), around.listed), at = caret - first;
  const starts = questionStarts(lines, 0, beforeOf(state.doc, around.after));
  const which = starts.findLastIndex(({ index }) => index <= at);
  if (which < 0) return null;
  const { index: from, start } = starts[which], end = questionEnd(lines, from, starts[which + 1]?.index ?? lines.length);
  if (at >= end) return null;
  const shows = start.value === null || lines.slice(from, end).some(line => labelLine(line) || optionLine(line));
  return at === from || shows ? runOf(parent, contentStart, first + from, first + end - 1) : null;
}

/** The question the selection's words follow on from, and those words: what is put into it. */
export function joinTarget(run: Run) {
  const [first, ...rest] = run.blocks;
  if (first.node.type.name !== "question" || !rest.length || !rest.every(({ node }) => PLAIN_BLOCKS.has(node.type.name))) return null;
  return { question: first, rest };
}

/** A part with nothing in it but empty lines. */
export function emptyPart(node: ProseMirrorNode) {
  let empty = true;
  node.forEach(child => { if (child.type.name !== "paragraph" || child.content.size) empty = false; });
  return empty;
}

function childrenOf(node: ProseMirrorNode) {
  const children: ProseMirrorNode[] = [];
  node.forEach(child => { children.push(child); });
  return children;
}

function existingState(question: ProseMirrorNode): Reading & { section: Section } {
  const part = (type: string) => childrenOf(question).find(child => child.type.name === type) ?? null;
  const group = part("optionGroup");
  const options: ReadOption[] = (group ? childrenOf(group) : [])
    .map(option => ({ label: String(option.attrs.label ?? ""), pieces: [], existing: { empty: emptyPart(option) } }));
  const answer = part("questionAnswer"), analysis = part("questionAnalysis");
  return {
    stem: [], options, answer: answer ? [] : null, analysis: analysis ? [] : null,
    section: analysis ? "analysis" : answer ? "answer" : options.length ? "options" : "stem"
  };
}

/** The reading of the words after a question, as more of it, or null when they hold a question of their own. */
function joinReading(state: EditorState, target: NonNullable<ReturnType<typeof joinTarget>>) {
  const lines = readLines(target.rest.map(({ node }) => node));
  if (!lines.some(line => line.text !== null && !isEmptyLine(line)) || lines.some(line => line.title && !isEmptyLine(line))) return null;
  const question = target.question.node;
  const label = chalkLeeQuestionShownLabels(state.doc).get(String(question.attrs.id)) ?? null;
  const value = label === null ? null : chalkLeeQuestionLabelValue(label);
  const before = existingState(question);
  if (questionStarts(lines, 0, { value, solved: before.answer !== null || before.analysis !== null }).length) return null;
  const reading = readWhole(lines, lines.map((_, index) => index), 0, before);
  const something = reading.stem.length || reading.options.some(option => option.pieces.length || !option.existing)
    || reading.answer?.length || reading.analysis?.length
    || (before.answer === null && reading.answer !== null) || (before.analysis === null && reading.analysis !== null);
  return something ? { lines, reading } : null;
}

/** Words of a run and the questions they are read as. */
interface Reread { run: Run; lines: Line[]; plan: Plan }

/** A web code block can have its stem, options and answer in one paragraph. Only
 * split it for marking when it actually has consecutive option lines. */
function linesForMarking(node: ProseMirrorNode) {
  if (node.type.name !== "paragraph" || node.attrs.listType || !node.children.some(child => child.type.name === "hardBreak")) return [node];
  const lines: ProseMirrorNode[] = [];
  let start = 0, options = 0;
  const add = (end: number) => {
    const line = node.cut(start, end);
    const label = OPTION_START.exec(chalkLeeLineText(line))?.[1].normalize("NFKC");
    if (label && label === LETTERS[options]) options++;
    lines.push(line);
    start = end + 1;
  };
  node.forEach((child, offset) => { if (child.type.name === "hardBreak") add(offset); });
  add(node.content.size);
  if (options < 2) return [node];
  return lines.map((line, i) => i === 0 ? line : line.type.create({ ...line.attrs, id: newId() }, line.content, line.marks));
}

/**
 * What 设为题目 reads in a run: its words, or, where it holds questions already, the ones printed as questions among
 * the words between them. The questions there stay as they are.
 */
function rereadRun(state: EditorState, run: Run): Reread[] {
  const read = (part: Run, among?: { before?: Before }): Reread[] => {
    const lines = readLines(part.blocks.flatMap(({ node }) => linesForMarking(node)), part.listed), plan = planQuestions(lines, among);
    return plan ? [{ run: part, lines, plan }] : [];
  };
  if (run.blocks.every(({ node }) => isPlain(node))) return read(run);
  const found: Reread[] = [];
  let blocks: Run["blocks"] = [], after = run.after;
  const settle = () => {
    if (blocks.length) {
      const last = blocks[blocks.length - 1];
      const part: Run = { from: blocks[0].position, to: last.position + last.node.nodeSize, blocks, listed: after ? 0 : run.listed, after };
      found.push(...read(part, { before: beforeOf(state.doc, after) }));
    }
    blocks = [];
  };
  for (const block of run.blocks) {
    if (isPlain(block.node)) { blocks.push(block); continue; }
    settle();
    after = isQuestion(block.node) ? block.node : null;
  }
  settle();
  return found;
}

/** What the margin beside a selection offers for questions: 设为题目, more of the question before it, or nothing. */
export type ChalkLeeQuestionMarkOffer = { kind: "make"; from: number; lastFrom: number } | { kind: "join"; from: number; lastFrom: number; name: string };

/** The tag asks again whenever the paper moves, while the selection stands. */
const offersByDoc = new WeakMap<ProseMirrorNode, { from: number; to: number; offer: ChalkLeeQuestionMarkOffer | null }>();

export function chalkLeeQuestionMarkOffer(state: EditorState): ChalkLeeQuestionMarkOffer | null {
  if (state.selection.empty) return null;
  const { from, to } = state.selection, cached = offersByDoc.get(state.doc);
  if (cached?.from === from && cached.to === to) return cached.offer;
  const offer = readOffer(state);
  offersByDoc.set(state.doc, { from, to, offer });
  return offer;
}

function readOffer(state: EditorState): ChalkLeeQuestionMarkOffer | null {
  const run = selectedRun(state);
  if (!run) return null;
  const lastFrom = run.blocks[run.blocks.length - 1].position;
  const join = joinTarget(run);
  if (join && joinReading(state, join)) {
    const name = chalkLeeQuestionNames(state.doc).get(String(join.question.node.attrs.id)) ?? "题目";
    return { kind: "join", from: run.from, lastFrom, name: name === "题目" ? "这道题" : name };
  }
  return rereadRun(state, run).some(({ lines }) => lines.some(line => line.text !== null && !isEmptyLine(line) && !line.title) || lines.some(line => questionStart(line)))
    ? { kind: "make", from: run.from, lastFrom } : null;
}

/** Builds the blocks of pieces: words cut from their paragraph, which keeps its id on its first piece. */
export function pieceBuilder(schema: Schema, lines: readonly Line[]) {
  const used = new Set<number>();
  return (pieces: readonly Piece[]) => pieces.map(({ line, from, to }) => {
    const { node } = lines[line];
    const first = !used.has(line);
    used.add(line);
    if (!node.isTextblock) return node;
    const attrs = { ...node.attrs, id: first ? node.attrs.id : newId(), knowledge: null, listType: node.attrs.listType === "ordered" ? null : node.attrs.listType, listStart: null };
    const content = from === undefined ? node.content : node.content.cut(from, to);
    return schema.nodes.paragraph.create(attrs, content, node.type === schema.nodes.paragraph ? node.marks : undefined);
  });
}

const emptyParagraph = (schema: Schema) => schema.nodes.paragraph.create({ id: newId() });

function region(schema: Schema, type: string, nodes: readonly ProseMirrorNode[]) {
  return schema.nodes[type].create({ id: newId() }, nodes.length ? nodes : [emptyParagraph(schema)]);
}

function buildQuestion(schema: Schema, reading: Reading, number: Number, build: ReturnType<typeof pieceBuilder>) {
  const parts = [region(schema, "questionStem", build(reading.stem))];
  if (reading.options.length) parts.push(schema.nodes.optionGroup.create({ id: newId(), layout: "auto" },
    reading.options.map(option => schema.nodes.option.create({ id: newId(), label: option.label }, option.pieces.length ? build(option.pieces) : [emptyParagraph(schema)]))));
  if (reading.answer) parts.push(region(schema, "questionAnswer", build(reading.answer)));
  if (reading.analysis) parts.push(region(schema, "questionAnalysis", build(reading.analysis)));
  const question = schema.nodes.question.create({ id: newId(), number }, parts);
  // "（2018 蛟川二模）" at the start of its words is the question's source, printed after its number, as converting reads it.
  const json = question.toJSON() as JSONContent;
  liftLeadingCitations({ content: { type: "doc", content: [json] } } as never);
  const lifted = withSourceFormulas(schema.nodeFromJSON(json));
  lifted.check();
  return lifted;
}

/** Puts what was read after a question into it: more stem, options, answer and analysis after what it has. */
function joinQuestion(schema: Schema, question: ProseMirrorNode, reading: Reading, build: ReturnType<typeof pieceBuilder>) {
  const parts: ProseMirrorNode[] = [];
  const byType = new Map(childrenOf(question).map(child => [child.type.name, child]));
  // An empty part gives up its empty line to what is added.
  const append = (node: ProseMirrorNode, nodes: readonly ProseMirrorNode[]) =>
    nodes.length ? node.copy(Fragment.fromArray([...(emptyPart(node) ? [] : childrenOf(node)), ...nodes])) : node;
  parts.push(append(byType.get("questionStem")!, build(reading.stem)));
  const options = reading.options;
  if (options.length) {
    const existing = byType.get("optionGroup");
    const children = existing ? childrenOf(existing) : [];
    const nodes = options.map((option, index) => {
      const own = children[index];
      if (own) return append(own, build(option.pieces));
      return schema.nodes.option.create({ id: newId(), label: option.label }, option.pieces.length ? build(option.pieces) : [emptyParagraph(schema)]);
    });
    parts.push(existing ? existing.copy(Fragment.fromArray(nodes)) : schema.nodes.optionGroup.create({ id: newId(), layout: "auto" }, nodes));
  }
  // Room to write in under the options stays where it is.
  const room = byType.get("answerLines");
  if (room) parts.push(room);
  for (const [type, pieces] of [["questionAnswer", reading.answer], ["questionAnalysis", reading.analysis]] as const) {
    const own = byType.get(type);
    if (own) parts.push(append(own, build(pieces ?? [])));
    else if (pieces) parts.push(region(schema, type, build(pieces)));
  }
  const joined = question.copy(Fragment.fromArray(parts));
  joined.check();
  return joined;
}

const caretAt = (transaction: Transaction, position: number) =>
  transaction.setSelection(TextSelection.near(transaction.doc.resolve(Math.min(position, transaction.doc.content.size)), 1));

/** The position of the paragraph with this id after a transaction, to put the caret where moved words went. */
function positionOf(doc: ProseMirrorNode, id: unknown, from: number, to: number) {
  let found: number | null = null;
  doc.nodesBetween(from, Math.min(to, doc.content.size), (node, position) => {
    if (found !== null) return false;
    if (node.isTextblock && node.attrs.id === id) { found = position + 1; return false; }
    return true;
  });
  return found;
}

/** 放进第 N 题 on the selection: the words after a question become more of it. One step to undo. */
export function chalkLeeJoinQuestionTransaction(state: EditorState): { transaction: Transaction; notice: string } | null {
  const run = selectedRun(state), join = run && joinTarget(run), found = join && joinReading(state, join);
  if (!run || !join || !found) return null;
  let joined: ProseMirrorNode;
  try { joined = joinQuestion(state.schema, join.question.node, found.reading, pieceBuilder(state.schema, found.lines)); } catch { return null; }
  const name = chalkLeeQuestionNames(state.doc).get(String(join.question.node.attrs.id)) ?? "题目";
  const transaction = state.tr.replaceWith(run.from, run.to, joined).setMeta(CHALKLEE_PRINTED_NUMBERS_KEPT, true);
  const firstId = join.rest.find(({ node }) => node.isTextblock)?.node.attrs.id;
  const caret = positionOf(transaction.doc, firstId, run.from, run.from + joined.nodeSize);
  caretAt(transaction, caret ?? run.from + 1).scrollIntoView();
  return { transaction, notice: `已放进${name === "题目" ? "这道题" : name}，可撤销` };
}

/**
 * 设为题目 on the words selected, or on the question the caret is in: one step to undo, the numbers the paper printed
 * kept. `made` are the ids of the questions, in order.
 */
export function chalkLeeMakeQuestionsTransaction(state: EditorState): { transaction: Transaction; made: string[] } | null {
  const run = state.selection.empty ? caretRun(state) : selectedRun(state);
  const parts = run ? rereadRun(state, run) : [];
  // One line with a plain number is made a question as a paragraph's type, which 正文 takes back as it was.
  if (state.selection.empty && parts[0]?.lines.length === 1 && questionStart(parts[0].lines[0])?.value != null) return null;
  if (!parts.length) return null;
  const { schema } = state;
  const transaction = state.tr.setMeta(CHALKLEE_PRINTED_NUMBERS_KEPT, true);
  const made: string[] = [];
  let first: number | null = null;
  try {
    for (const { run: part, lines, plan } of parts) {
      const build = pieceBuilder(schema, lines);
      const nodes = plan.map(step => "keep" in step ? lines[step.keep].node : buildQuestion(schema, step.question, step.number, build));
      const from = transaction.mapping.map(part.from), to = transaction.mapping.map(part.to);
      transaction.replaceWith(from, to, nodes);
      let position = from;
      for (const node of nodes) {
        if (node.type.name === "question") { first ??= position; made.push(String(node.attrs.id)); }
        position += node.nodeSize;
      }
    }
    // Numbers that make the paper read 1, 2, 3… follow later edits like typed ones; any other stays as printed.
    makeChalkLeeSequentialNumbersAuto(transaction);
  } catch {
    return null;
  }
  caretAt(transaction, (first ?? transaction.mapping.map(run!.from)) + 1).scrollIntoView();
  return { transaction, made };
}

/** A question printed on the paper that is still words: `from` and `to` are its blocks', `id` its first block's. */
export interface ChalkLeeMissedQuestion { id: string; from: number; to: number; label: string; words: string }

/** What a question asks with: answer brackets, a line to write on, a question mark, or its marks after its number. */
const ASKS = /_{2,}|[（(]\s*[)）]|[?？]\s*$|^\s*[（(]\s*\d{1,2}\s*分\s*[)）]/u;
/** What a key prints after a number: the answer alone, or only the marks its solution is worth. */
const KEY_WORDS = /^\s*(?:(?:[A-HＡ-Ｈ]{1,6}|[√×✓✗对错TF])\s*[.。]?|(?:[（(][^（()）]{0,12}\d{1,2}\s*分\s*[)）])?)\s*$/u;
/** 第 3 题答案, 例2 解析: the title of a solution, not a question. */
const SOLUTION_WORDS = /^(?:的)?(?:参考)?(?:答案|解析|解答|详解)/u;
/** The title of a paper's key: what is numbered under it answers questions. */
export const KEY_TITLE = /^[\s【（(]*(?:参考)?答案(?:速查|[与及和、]?(?:评分标准|评分细则|解析|详解|提示))?[\s】）)]*$|参考答案/u;
/** A title over points of knowledge, numbered and at times with blanks to fill: 知识梳理, 要点归纳. */
const NOTES_TITLE = /知识|要点|梳理|归纳|概念|总结|目标/u;
/** A sentence a point of knowledge is shown by, "例：…", "教材例句：…". */
const NOTES_EXAMPLE = /^[\s*（(]*.{0,4}例(?:句|如|子)?\s*[:：]/u;

const asks = (line: Line) => {
  let found = line.text !== null && ASKS.test(line.text);
  if (!found && line.node.isTextblock) line.node.forEach(child => { found ||= child.type.name === "blank"; });
  return found;
};

/** "28．____We go out more…": alone, the numbered blank of a passage; one after another, words to fill in. */
function opensWithBlank(line: Line, skip: number) {
  const text = line.text!, first = skip + /^\s*/u.exec(text.slice(skip))![0].length;
  return text[first] === "_" || line.node.childCount > 0 && line.node.childAfter(first).node?.type.name === "blank";
}

const missedByDoc = new WeakMap<ProseMirrorNode, readonly ChalkLeeMissedQuestion[]>();

/**
 * The questions printed on the paper that are still words, in order: a label only a question has (例2, 【变式▪17】), or a
 * number whose lines show a question, by options, a solution or something to answer. Numbered points of knowledge, the
 * paper's instructions and its key are none. With `opens`, the lines a writing of the teacher's own begins instead; with
 * `marks`, those the teacher's markers open as well, in frames too.
 */
export function chalkLeeMissedQuestions(doc: ProseMirrorNode, opens?: ChalkLeeOpensQuestion, marks?: ChalkLeeLineMarks): readonly ChalkLeeMissedQuestion[] {
  const cached = opens || marks ? undefined : missedByDoc.get(doc);
  if (cached) return cached;
  const found: ChalkLeeMissedQuestion[] = [];
  let title = "", key = false;
  const read = (blocks: Run["blocks"], listed: number, previous: ProseMirrorNode | null, framed: boolean) => {
    const lines = readLines(blocks.map(({ node }) => node), listed, marks);
    const points = importInstructionPoints(lines.map((line, index) => ({ ref: String(index), role: line.title ? "heading" : "body", text: line.text ?? "" })));
    const starts = lines.some(line => startOf(line, opens)) ? questionStarts(lines, 0, beforeOf(doc, previous), opens) : [];
    let which = 0;
    lines.forEach((line, index) => {
      if (line.text !== null && !isEmptyLine(line) && line.text.length <= 40) {
        if (line.waiting || line.waitingPart) return;
        if (KEY_TITLE.test(line.text)) key = true;
        else if (line.title) { title = line.text; if (line.node.type.name === "heading") key = false; }
      }
      if (starts[which]?.index !== index) return;
      const at = which++, { start } = starts[at], marked = line.mark?.kind === "question";
      if (framed && !marked) return;
      if (!marked && (opens ? !opens(line.text!) || line.node.type.name === "heading" : key || points.has(String(index)))) return;
      const end = questionEnd(lines, index, starts[which]?.index ?? lines.length);
      const own = lines.slice(index, end), reading = readWhole(own, own.map((_, row) => row), start.length, EMPTY_STATE());
      const words = line.text!.slice(start.length).replaceAll(ATOM, " ").trim();
      // A marker on a line of its own, with nothing below it before the next question, is a title.
      if (marked ? !line.text!.slice(line.mark!.length).trim() && reading.stem.length < 2 && !reading.options.length : SOLUTION_WORDS.test(words) || !reading.options.length && (!reading.stem.length || KEY_WORDS.test(words))) return;
      // A number alone asks something on its own line or in a part, "（1）…"; what a point of knowledge shows below does not.
      // Its own answer waiting right under it says as much.
      const under = lines.slice(end).find(item => !isEmptyLine(item)), answered = under?.waiting != null && chalkLeeQuestionLabelValue(under.waiting[0]) === start.value;
      if (!opens && !marked && !answered && start.value !== null && !reading.options.length && !reading.answer && !reading.analysis
        && (NOTES_TITLE.test(title) || own.some(item => item.text !== null && NOTES_EXAMPLE.test(item.text))
          || !own.some((item, row) => asks(row ? item : { ...item, text: item.text!.slice(start.length) }) && (!row || PART_START.test(item.text!)))
          || opensWithBlank(line, start.length) && ![at - 1, at + 1].some(near => Math.abs((starts[near]?.start.value ?? NaN) - start.value!) === 1))) return;
      const last = blocks[end - 1];
      found.push({ id: String(line.node.attrs.id ?? ""), from: blocks[index].position, to: last.position + last.node.nodeSize, label: start.label, words: words.slice(0, 40) });
    });
  };
  const visit = (parent: ProseMirrorNode, position: number, framed: boolean) => {
    let blocks: Run["blocks"] = [], first = 0, after: ProseMirrorNode | null = null;
    const settle = () => { if (blocks.length) read(blocks, listedBefore(parent, first), after, framed); blocks = []; };
    parent.forEach((child, _offset, index) => {
      if (isPlain(child)) { if (!blocks.length) first = index; blocks.push({ node: child, position }); }
      else {
        settle(); after = isQuestion(child) ? child : null;
        if (marks && child.type.name === "box") visit(child, position + 1, true);
      }
      position += child.nodeSize;
    });
    settle();
  };
  visit(doc, 0, false);
  if (!opens && !marks) missedByDoc.set(doc, found);
  return found;
}

/** Makes a question of the blocks from one place to another, its number as printed; its id, or null where they cannot be one. */
function makeQuestionAt(transaction: Transaction, from: number, to: number, opens?: Opens, marks?: ChalkLeeLineMarks): string | null {
  const { doc } = transaction, blocks: ProseMirrorNode[] = [], $from = doc.resolve(from);
  for (let index = $from.index(), at = from; at < to && index < $from.parent.childCount; index++) {
    blocks.push($from.parent.child(index));
    at += $from.parent.child(index).nodeSize;
  }
  if (!blocks.length || !blocks.every(isPlain)) return null;
  const lines = readLines(blocks, listedBefore($from.parent, $from.index()), marks), start = startOf(lines[0], opens);
  const reading = readWhole(lines, lines.map((_, index) => index), start?.length ?? 0, { ...EMPTY_STATE(), ...(start?.answer ? { answer: [{ line: 0, ...start.answer }] } : {}) });
  if (!reading.stem.length && !reading.options.length) return null;
  const { schema } = doc.type;
  try {
    const question = buildQuestion(schema, reading, start?.label ? { mode: "fixed", label: start.label } : { mode: "none" }, pieceBuilder(schema, lines));
    transaction.replaceWith(from, to, question);
    return String(question.attrs.id);
  } catch { return null; }
}

/**
 * Makes these places of the document before `transaction` questions in it, from the last one back; the ids of the
 * questions, in order. A place the transaction took away is left out.
 */
export function chalkLeeMakeMissedQuestions(transaction: Transaction, places: readonly { from: number; to: number }[], opens?: ChalkLeeOpensQuestion, marks?: ChalkLeeLineMarks): string[] {
  const made: string[] = [];
  for (const place of [...places].sort((left, right) => right.from - left.from)) {
    const from = transaction.mapping.map(place.from, 1), to = transaction.mapping.map(place.to, -1);
    const id = to > from ? makeQuestionAt(transaction, from, to, opens, marks) : null;
    if (id) made.unshift(id);
  }
  // Numbers that make the paper read 1, 2, 3… follow later edits like typed ones; any other stays as printed.
  if (made.length) makeChalkLeeSequentialNumbersAuto(transaction.setMeta(CHALKLEE_PRINTED_NUMBERS_KEPT, true));
  return made;
}

/**
 * Words a conversion left out of any question, at the block `position` is before: the question printed there, through
 * the one numbered `through` where several follow on, or, printed without a number right after a question and with no
 * options of its own, more of that question. Null where the place is no such words.
 */
export function chalkLeeWordsAt(state: EditorState, position: number, through?: number): { places: Array<{ from: number; to: number }> } | { join: ProseMirrorNode; to: number } | null {
  const { doc } = state, node = doc.nodeAt(position), $place = doc.resolve(position), { parent } = $place;
  if (!node || !isPlain(node) || parent.type.name !== "doc" && parent.type.name !== "box") return null;
  let first = $place.index(), last = first;
  while (first > 0 && isPlain(parent.child(first - 1))) first--;
  while (last + 1 < parent.childCount && isPlain(parent.child(last + 1))) last++;
  const run = runOf(parent, $place.start(), first, last), lines = readLines(run.blocks.map(block => block.node), run.listed), at = $place.index() - first;
  const starts = questionStarts(lines, 0, beforeOf(doc, run.after)), nextAfter = (index: number) => starts.find(start => start.index > index);
  const placeOf = (index: number, end: number) => ({ from: run.blocks[index].position, to: run.blocks[end - 1].position + run.blocks[end - 1].node.nodeSize });
  if (startOf(lines[at])) {
    const places = [placeOf(at, questionEnd(lines, at, nextAfter(at)?.index ?? lines.length))];
    let number = startOf(lines[at])!.value;
    for (let next = nextAfter(at); through && number !== null && number < through && next; next = nextAfter(next.index)) {
      if (next.start.value !== null && next.start.value > through) break;
      places.push(placeOf(next.index, questionEnd(lines, next.index, nextAfter(next.index)?.index ?? lines.length)));
      number = next.start.value ?? number;
    }
    return { places };
  }
  const end = questionEnd(lines, at, nextAfter(at)?.index ?? lines.length), own = lines.slice(at, end);
  const shows = own.some(line => optionLine(line) || labelLine(line));
  if (!shows && at === 0 && run.after?.type.name === "question") return { join: run.after, to: placeOf(0, end).to };
  return { places: [placeOf(at, shows ? end : at + 1)] };
}

/**
 * The words right after the question at `position` that one of the teacher's markers says are its answer or analysis,
 * put into it, through the next question, title or blank line nothing of it follows. Whether there were any.
 */
export function chalkLeeJoinMarkedSolution(transaction: Transaction, position: number, marks: ChalkLeeLineMarks): boolean {
  const { doc } = transaction, question = doc.nodeAt(position), $place = doc.resolve(position), { parent } = $place;
  if (question?.type.name !== "question") return false;
  const first = $place.index() + 1;
  let last = first;
  while (last < parent.childCount && isPlain(parent.child(last))) last++;
  if (last === first) return false;
  const run = runOf(parent, $place.start(), first, last - 1), lines = readLines(run.blocks.map(block => block.node), 0, marks);
  const from = lines.findIndex(line => !isEmptyLine(line));
  if (from < 0 || lines[from].mark?.kind !== "answer" && lines[from].mark?.kind !== "analysis") return false;
  const next = questionStarts(lines, from, beforeOf(doc, question)).find(start => start.index > from)?.index ?? lines.length;
  const end = questionEnd(lines, from, next), own = lines.slice(from, end), to = run.blocks[end - 1];
  try {
    const joined = joinQuestion(doc.type.schema, question, readWhole(own, own.map((_, index) => index), 0, existingState(question)), pieceBuilder(doc.type.schema, own));
    transaction.replaceWith(position, to.position + to.node.nodeSize, joined);
    return true;
  } catch { return false; }
}

/* 不是题目 */

const textNode = (text: string): JSONContent => ({ type: "text", text });

/** Prints `prefix` before a part's first words, in a line of its own when it starts with a picture or a table. */
function printedBefore(blocks: readonly JSONContent[], prefix: string): JSONContent[] {
  if (!prefix) return [...blocks];
  const [first, ...rest] = blocks;
  if (first?.type === "paragraph") return [{ ...first, content: [textNode(prefix), ...(first.content ?? [])] }, ...rest];
  return [{ type: "paragraph", attrs: { id: newId() }, content: [textNode(prefix.trimEnd())] }, ...blocks];
}

const emptyRegion = (node?: JSONContent) => !node?.content?.length
  || node.content.every(block => block.type === "paragraph" && !block.content?.length);

const partOf = (node: JSONContent, type: string) => node.content?.find(child => child.type === type);

/** A number as words print it: "5．", a subquestion's "（2）", a label as it is, "例1．", "【例1】". */
function numberText(label: string | null | undefined, sub: boolean) {
  if (!label) return "";
  const value = chalkLeeQuestionLabelValue(label);
  if (value !== null) return sub ? `（${value}）` : `${value}．`;
  return /[】\]）)．.、:：]$/.test(label) ? label : `${label}．`;
}

function solutionBlocks(node: JSONContent): JSONContent[] {
  const answer = partOf(node, "questionAnswer"), analysis = partOf(node, "questionAnalysis");
  return [
    ...(emptyRegion(answer) ? [] : printedBefore(answer!.content!, "【答案】")),
    ...(emptyRegion(analysis) ? [] : printedBefore(analysis!.content!, "【解析】"))
  ];
}

function optionBlocks(node: JSONContent): JSONContent[] {
  return (partOf(node, "optionGroup")?.content ?? []).flatMap(option =>
    printedBefore(option.content?.length ? option.content : [{ type: "paragraph", attrs: { id: newId() } }], `${String(option.attrs?.label ?? "")}．`));
}

/** Whether the words already begin with this number, as when a line was taken for a question with its number kept. */
function printedAlready(blocks: readonly JSONContent[], label: string | null | undefined) {
  const first = blocks[0]?.type === "paragraph" ? blocks[0].content?.[0] : undefined;
  if (!label || first?.type !== "text" || !first.text) return false;
  const value = chalkLeeQuestionLabelValue(label)?.toString() ?? label.replace(/[【】\[\]（）()．.、:：\s]/g, "");
  if (!value) return false;
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\s*(?:[（(【\\[]\\s*)?${escaped}\\s*[.．、:：)）】\\]]`, "u").test(first.text);
}

function questionWords(node: JSONContent, labels: ReadonlyMap<string, string | null>, sub: boolean): JSONContent[] {
  const citation = questionCitation(node.attrs?.citation);
  const label = labels.get(String(node.attrs?.id));
  const opening = partOf(node, node.type === "questionGroup" ? "questionMaterial" : "questionStem");
  const number = printedAlready(emptyRegion(opening) ? [] : opening!.content!, label) ? "" : numberText(label, sub);
  const lead = `${number}${citation ? printedCitation(citation) : ""}`;
  if (node.type === "questionGroup") {
    const continues = (node.attrs?.number as { mode?: string } | undefined)?.mode === "continue";
    const material = partOf(node, "questionMaterial");
    return [
      ...printedBefore(emptyRegion(material) ? [] : material!.content!, lead),
      ...optionBlocks(node),
      ...(partOf(node, "subQuestionList")?.content ?? []).flatMap(question => question.type === "questionMaterial" ? question.content ?? [] : questionWords(question, labels, !continues)),
      ...solutionBlocks(node)
    ];
  }
  const stem = partOf(node, "questionStem");
  return [...printedBefore(emptyRegion(stem) ? [] : stem!.content!, lead), ...optionBlocks(node), ...solutionBlocks(node)];
}

/** A question written out as the words it was read from, its number and labels printed in them; null where it cannot be. */
export function chalkLeeQuestionAsWords(node: ProseMirrorNode, labels: ReadonlyMap<string, string | null>): ProseMirrorNode[] | null {
  try {
    const words = questionWords(restoreChalkLeeGroupSolutions(node.toJSON() as JSONContent), labels, false);
    const blocks = (words.length ? words : [{ type: "paragraph", attrs: { id: newId() } }]).map(block => node.type.schema.nodeFromJSON(block));
    blocks.forEach(block => block.check());
    return blocks;
  } catch { return null; }
}

/** Whether 不是题目 is offered for the node at `position`: a question or group of the paper, not a subquestion. */
export function chalkLeeCanUnmarkQuestion(state: EditorState, position: number) {
  const node = state.doc.nodeAt(position);
  if (!node || !QUESTIONS.has(node.type.name)) return false;
  const $position: ResolvedPos = state.doc.resolve(position);
  return $position.parent.type.name === "doc" || $position.parent.type.name === "box";
}

/**
 * 不是题目: the question at `position` goes back to the words it was read from, its number, options' letters and
 * 【答案】【解析】 printed in them, its paragraphs keeping their ids. What only a question has (tags, difficulty, score,
 * note) goes with it; one step undoes it. The numbers of the questions around it stay as printed.
 */
export function chalkLeeUnmarkQuestionTransaction(state: EditorState, position: number): Transaction | null {
  if (!chalkLeeCanUnmarkQuestion(state, position)) return null;
  const node = state.doc.nodeAt(position)!;
  const blocks = chalkLeeQuestionAsWords(node, chalkLeeQuestionShownLabels(state.doc));
  if (!blocks) return null;
  const transaction = state.tr.replaceWith(position, position + node.nodeSize, blocks).setMeta(CHALKLEE_PRINTED_NUMBERS_KEPT, true);
  return caretAt(transaction, position + 1).scrollIntoView();
}
