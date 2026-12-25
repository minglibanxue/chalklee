import type { ChalkLeeDocument } from "@chalklee/format";
import { importSectionLabel, normalizeImportNumber } from "../../shared/conversion/answerSource";
import { opensUnclaimedQuestion } from "./secondChoices";
import { assertImportDocument } from "../../shared/conversion/importDocument";
import { importInstructionPoints, importNumberedFirstOption, importOptionAnchors, importPrintedExampleLabel, importPunctuatedQuestionStart, importQuestionAnchors, importQuestionLabel, QUESTION_CAPTION } from "../../shared/conversion/questionAnchors";
import { compileOptionalSplitRules, headingLevelAt, matchQuestionPrefix, opensUnnumberedQuestion, questionStartAt, withLetteredRuns, type CompiledSplitRules } from "../../shared/conversion/splitRules";
import type { ImportFollowUp, ImportFollowUpItem, PreparedImport } from "../../shared/conversion/types";
import { joinFollowUpReasons } from "../../shared/conversion/tasks";
import { wordAnalysisLabel, wordAnswerLabel, wordBareLabel } from "../../shared/conversion/wordSource";
import { compileAutonomousDraft, STRUCTURE_DOUBT, type AutonomousDraft, type AutonomousFragment } from "./autonomous/state";
import { collectSourceRefs, referenceSourceEntries, takenItems, unsavedFragments, withOriginalParagraphs } from "./referenceDraft";
import { workingReferenceInput } from "./referenceSources";
import { captionedFigures } from "./pdfReferenceSource";
import { answerKeyLines, misprintedAnswerNumbers } from "./answers";
import { lettersInParenthesis } from "./optionRuns";

const MAX_ORGANIZE_MS = 20_000;

type Entry = ReturnType<typeof referenceSourceEntries>[number];
interface Candidate {
  number: string; at: number; entries: Entry[]; stem: any[]; options: { label: string; content: any[] }[]; answer: any[]; analysis: any[];
  /** Something between its options that belongs to neither, so its parts cannot be told apart. */
  unclear?: boolean;
  /** Its options printed on one line, kept in the stem. */
  inlineOptions?: boolean;
  /** Pictures on lines of their own after its options, the question's own unless another option follows. */
  pictures?: Entry[];
  /** What is printed after its last option and is none of it, as the passage of the next questions, unless another option follows. */
  after?: Entry[];
  /** Where separately solved parts start within the original reading order. */
  partStarts?: Map<string, string>;
}

/** A line that is only pictures: as read from the original, or kept as its address where a web picture did not download. */
const PICTURE_LINE = /^(?:\s*(?:\[图片 [^\]]+\]|\[图片：[^\]]*\]\s*\(\S+\)))+\s*$/;
/** The answer brackets of a choice question on a line of their own, printed after its options. */
const BRACKETS_LINE = /^\s*[（(]\s*[)）]\s*$/;
/** A picture's name under it: "图2", "第5题图"; under pictures side by side, a row of them: "图1　图2". */
const ONE_CAPTION = `(?:[（(]?图\\s*\\d{1,2}[）)]?|${QUESTION_CAPTION.source.slice(1, -1)})`;
const FIGURE_CAPTION = new RegExp(`^${ONE_CAPTION}(?:\\s*${ONE_CAPTION})*$`);

/** An option's letter with nothing after it. */
const BARE_OPTION = /^\s*[A-H]\s*[.．、]\s*$/;
/** A caption naming its question, with the figure's own number after it at times: "第7题图", "第17题图4". */
const OWN_CAPTION = /^[（(]?第\s*\d{1,3}\s*题图\s*\d{0,2}[)）]?$/;

/** An answer label alone on its line carries nothing of its own; the label prefix is left for the compiler otherwise. */
const solutionRef = (entry: Entry) => {
  const label = wordBareLabel.test(entry.text) ? entry.text.match(wordAnswerLabel)?.[0].trim() : undefined;
  return label ? { ref: entry.ref, stripPrefix: label } : { ref: entry.ref };
};

/** Printed questions among the paragraphs nobody has placed, split by the labels the paper itself prints, or by the teacher's rules. */
/**
 * "【问题提出】", "【拓展运用】": a short title in brackets, as printed over the stages of an investigation question. One
 * numbered ("【知识点二】", "【考点1】") is a section of the paper.
 */
const INNER_TITLE = /^\s*【[^】\d一二三四五六七八九十]{2,8}】\s*$/;
/** "(1)", "（2）", "⑶": a line opening a part of a question. */
const PART_LINE = /^\s*(?:[（(]\s*\d{1,2}\s*[)）]|[⑴-⒇])/;

/**
 * Whether the bracketed title at `at` is printed inside the question above it: a part of that question ("(1)") follows,
 * past its words, figures and other such titles, before another question, section or solution.
 */
function titleInQuestion(entries: Entry[], at: number, placed: Set<string>): boolean {
  if (!INNER_TITLE.test(entries[at].text)) return false;
  for (const entry of entries.slice(at + 1)) {
    if (placed.has(entry.ref) || entry.role === "heading" && !INNER_TITLE.test(entry.text)) return false;
    if (entry.role === "heading") continue;
    if (entry.role !== "body" || importPunctuatedQuestionStart(entry.text) || importSectionLabel(entry.text)) return false;
    if (PART_LINE.test(entry.text)) return true;
  }
  return false;
}

/** A part ("(2)") or a point ("②若只有一只弹簧秤…") printed after the options: still the question's. */
const CARRIES_ON = new RegExp(`${PART_LINE.source}|^\\s*[①-⑳]`);
/** Whether a line only carries on the one before it, cut in two as it was read: "A. 90≤x≤100," then "B 组的…". */
const runsOn = (before: string, after: string) => /[，,、；;：:（(]\s*$/.test(before) || /^\s*[a-z，,、；;：:。）)]/.test(after);
/**
 * A number the paper prints without its point, "80，It is said…", "95 。The school…": the next after the question
 * before it, with the one after that printed further on, so "3，4 班" in the middle of a question is not taken for one.
 */
function oddNumber(entries: readonly Entry[], at: number, before: string | undefined) {
  const match = entries[at].text.match(/^\s*(\d{1,3})\s*[,，。]\s*(?=\D)/);
  if (!match || !before || Number(match[1]) !== Number(before) + 1) return undefined;
  const next = new RegExp(`^\\s*${Number(match[1]) + 1}\\s*[.．、,，。]\\s*(?=\\D)`);
  return entries.slice(at + 1, at + 16).some(entry => next.test(entry.text)) ? { number: match[1], prefix: match[0].trim() } : undefined;
}
/** How many options the last question with a set of its own had, before the one being read: one with fewer may have lost one. */
const optionsBefore = (found: readonly Candidate[]) => found.slice(0, -1).findLast(candidate => candidate.options.length >= 2)?.options.length ?? 0;

function questionCandidates(entries: Entry[], placed: Set<string>, compiled?: CompiledSplitRules,
  solutionOwners = new Map<string, string>(), exerciseParts = new Map<string, { prompt: string; label?: string }>(),
  promptRefs = new Set<string>()): Candidate[] {
  const found: Candidate[] = [];
  const prompts = new Map<string, Candidate>();
  const paired = new Set(solutionOwners.values());
  let open: Candidate | undefined, listNext: string | undefined, opening = true;
  const points = importInstructionPoints(entries);
  // Titles and what is printed before the paper's first part, option or question: its title, who set it, its instructions.
  const front = new Set<string>(), words = (entry: Entry) => entry.text.replace(/\s/g, "");
  entries.forEach((entry, at) => {
    const part = exerciseParts.get(entry.ref);
    if (part && open && open.entries[0].ref === part.prompt && !placed.has(entry.ref) &&
        entry.questionNumber === open.number && !open.options.length && entry.role !== "heading") {
      if (part.label !== undefined) (open.partStarts ??= new Map()).set(entry.ref, part.label);
      open.entries.push(entry);
      if (entry.role === "body") open.stem.push({ ref: entry.ref });
      else open[entry.role].push(solutionRef(entry));
      return;
    }
    const prompt = solutionOwners.get(entry.ref);
    if (prompt && entry.role === "analysis") {
      open = undefined;
      listNext = undefined;
      const question = prompts.get(prompt);
      if (question && !placed.has(entry.ref) && question.number === entry.questionNumber) {
        const first = !question.analysis.length;
        const label = first ? entry.text.match(/^\s*(\d{1,3})\s*[.．、]/) : undefined;
        question.entries.push(entry);
        question.analysis.push({ ref: entry.ref, ...(label?.[1] === question.number ? { stripPrefix: label[0].trim() } : {}) });
      }
      return;
    }
    opening &&= !found.length && !importSectionLabel(entry.text) && !/^\s*[A-H]\s*[.．、]/.test(entry.text);
    // The stages of a question that runs on in parts are titled inside it: it stays open across them.
    if (open && entry.role === "heading" && !placed.has(entry.ref) && !open.options.length && !open.answer.length && !open.analysis.length && titleInQuestion(entries, at, placed)) {
      open.entries.push(entry); open.stem.push({ ref: entry.ref }); return;
    }
    if ((entry.role === "heading" || opening) && words(entry).length >= 4) front.add(words(entry));
    if (placed.has(entry.ref) || entry.role === "heading") { open = undefined; listNext = undefined; return; }
    // Printed again, as over its answers or a copy with them, it ends the question before it.
    // A score-only first line can be identical in two separate papers.
    if (found.length && front.has(words(entry)) && !paired.has(entry.ref) && !promptRefs.has(entry.ref)) { open = undefined; listNext = undefined; return; }
    // "习题1：计算…" in a question that shows two exercises, "习题2 中第三步应为…" in its solution: a label of the paper's own
    // exercises (习题1, 练习2, 第3题), not the teacher's marker nor a worked example's, on a line the reading gives the
    // question open, is that question speaking of them, as the reading has it.
    const spoken = !!open && entry.questionNumber === open.number && !importPunctuatedQuestionStart(entry.text)
      && !importPrintedExampleLabel(importQuestionLabel(entry.text)?.label ?? "") && !compiled?.questionPrefixes.some(pattern => pattern.exec(entry.text)?.index === 0);
    // A teacher's marker opens a question even where the lines after a solution were all read as that solution
    // ("【解答】…", then "例2 …"), unless the line itself opens with an answer label.
    const marker = compiled && entry.role !== "body" && !wordAnswerLabel.test(entry.text) && matchQuestionPrefix(entry.text, compiled) ? questionStartAt(entry.text, compiled) : undefined;
    // A key labelled "例1" belongs to the answer the source already assigned
    // to 例1. Only a new marker can end the preceding question's solution.
    const marked = marker !== entry.questionNumber ? marker : undefined;
    let printed = marked ?? (entry.role !== "body" ? undefined : compiled ? questionStartAt(entry.text, compiled) : importPunctuatedQuestionStart(entry.text));
    // "要求：1．简单介绍…" and then "2．景点或者物产；": a list begun inside a line goes on in the lines after it, as its items.
    const before = entries[at - 1];
    // So are the points of a paper's instructions ("说明：", then "1. 答题前…").
    const listed = !marked && !!printed && /^\d{1,2}$/.test(printed) && (printed === listNext || points.has(entry.ref)
      || !!before && before.role === "body" && !placed.has(before.ref) && new RegExp(`[：:]\\s*${Number(printed) - 1}\\s*[.．、]\\s*\\S`).test(before.text));
    listNext = listed ? String(Number(printed) + 1) : undefined;
    if ((listed || spoken) && !promptRefs.has(entry.ref)) printed = undefined;
    const odd = !printed && entry.role === "body" ? oddNumber(entries, at, found.at(-1)?.number) : undefined;
    printed ??= odd?.number;
    if (printed) {
      // A teacher's marker with words in it ("例1．", "【练习2】") stays printed, as a book's worked examples do; a number
      // is taken off as printed.
      const custom = compiled && matchQuestionPrefix(entry.text, compiled)?.label;
      const prefix = odd?.prefix ?? (custom ? (/^\d+$/.test(printed) ? custom : undefined) : importQuestionAnchors(entry.text).find(match => match.index === 0)![0].trim());
      // "41. A. fantasy": a cloze question prints its number on the first option and has no stem of its own.
      const first = importNumberedFirstOption(entry.text)?.replace(/\s/g, "");
      open = { number: printed, at, entries: [entry], stem: first ? [] : [{ ref: entry.ref, ...(prefix ? { stripPrefix: prefix } : {}) }], options: first ? [{ label: "A", content: [{ ref: entry.ref, stripPrefix: first }] }] : [], answer: [], analysis: [] };
      found.push(open);
      if (paired.has(entry.ref)) prompts.set(entry.ref, open);
      return;
    }
    // Converting by rules, a question whose number the rules did not read, once the question before it has its own
    // options or solution: unnumbered, with its line kept as printed. Otherwise its options run into the question
    // above, which then cannot be told apart and is lost.
    const next = entries[at + 1];
    if (compiled && entry.role === "body" && next && !placed.has(next.ref) && next.role === "body" && opensUnnumberedQuestion(entry.text, next.text)
      && (!open || open.options.length || open.inlineOptions || open.answer.length || open.analysis.length)) {
      open = { number: "", at, entries: [entry], stem: [{ ref: entry.ref }], options: [], answer: [], analysis: [] };
      found.push(open);
      return;
    }
    if (!open) return;
    // A line the reading gives another question is not this one's, which could not be saved with it: it opens that question
    // where its number begins the line, however it is punctuated ("50 。It's reported…").
    const owner = entry.questionNumber;
    if (owner && owner !== open.number && /^\d{1,3}$/.test(owner) && /^\d{1,3}$/.test(open.number)) {
      const prefix = entry.role === "body" ? entry.text.match(new RegExp(`^\\s*${owner}(?!\\d)\\s*[。.．、,，]?`))?.[0].trim() : undefined;
      open = prefix ? { number: owner, at, entries: [entry], stem: [{ ref: entry.ref, stripPrefix: prefix }], options: [], answer: [], analysis: [] } : undefined;
      if (open) found.push(open);
      return;
    }
    // Past its options, words are the paper's own until the next question. A letter carrying the options on, or a solution,
    // says they were the question's, and its parts cannot be told apart; letters from A again are another question's.
    if (open.after && !open.unclear) {
      const option = entry.role === "body" ? entry.text.match(/^\s*([A-H])\s*[.．、]\s*/) : null, [head] = open.after;
      if (option?.[1] === "A") {
        open = open.after.length > 1 || !opensUnclaimedQuestion(head.text) ? undefined
          : { number: "", at: at - 1, entries: [head, entry], stem: [{ ref: head.ref }], options: [{ label: "A", content: [{ ref: entry.ref, stripPrefix: option[0].trim() }] }], answer: [], analysis: [] };
        if (open) found.push(open);
        return;
      }
      if (entry.role === "body" && option?.[1] !== String.fromCharCode(65 + open.options.length)) { open.after.push(entry); return; }
      open.unclear = true;
    }
    open.entries.push(entry);
    if (entry.role === "answer") open.answer.push(solutionRef(entry));
    else if (entry.role === "analysis") open.analysis.push(solutionRef(entry));
    else if (open.answer.length || open.analysis.length) { open.entries.pop(); open = undefined; }
    else {
      // Its point can be lost in recognition ("D  [图片]"): the letter that comes next, after two options, still opens one.
      const option = entry.text.match(/^\s*([A-H])\s*[.．、]\s*/)
        ?? (open.options.length >= 2 && open.options.length < 8 ? entry.text.match(new RegExp(`^\\s*(${String.fromCharCode(65 + open.options.length)})[^\\S\\r\\n]+(?=\\S)`)) : null);
      // "A." alone on its line, its picture on the next: that is the option.
      const last = open.options.at(-1);
      if (last && !open.unclear && !open.pictures?.length && PICTURE_LINE.test(entry.text) && last.content.length === 1 && BARE_OPTION.test(open.entries.at(-2)!.text)) { last.content.push({ ref: entry.ref }); return; }
      // A picture printed beside the options is read after them: it goes above them, as a figure below the choices does
      // in a conversion's reading. Followed by another option, it is one of them, and the question stays unclear.
      if (open.options.length && !open.unclear && (PICTURE_LINE.test(entry.text) || OWN_CAPTION.test(entry.text.trim()) || open.pictures?.length && FIGURE_CAPTION.test(entry.text.trim()))) { (open.pictures ??= []).push(entry); return; }
      if (open.pictures?.length) { open.unclear = true; return; }
      // Several options printed on one line stay with the stem rather than being cut by guesswork.
      if (option?.[1] === String.fromCharCode(65 + open.options.length) && importOptionAnchors(entry.text).length <= 1)
        open.options.push({ label: option[1], content: [{ ref: entry.ref, stripPrefix: option[0].trim() }] });
      else if (option?.[1] === "A" && open.options.length >= 2 && importOptionAnchors(entry.text).length <= 1) {
        // A, B, then a line opening a question ("（2）求…"), then A again: the next question, its number unread. Only
        // when nothing else came between: a stem whose words broke at "A、a 和" reads the same way, and stays for the
        // teacher to check rather than become a question with words for choices.
        const head = open.entries.at(-2), options = new Set(open.options.map(choice => choice.content[0].ref));
        const first = open.entries.findIndex(line => options.has(line.ref));
        if (!head || head !== entries[at - 1] || !opensUnclaimedQuestion(head.text) || !open.entries.slice(first, -2).every(line => options.has(line.ref))) {
          open.unclear = true; return;
        }
        open.entries.splice(-2);
        // Only that line made the question look unreadable, and it opens the next one.
        open.unclear = false;
        open = { number: "", at: at - 1, entries: [head, entry], stem: [{ ref: head.ref }],
          options: [{ label: "A", content: [{ ref: entry.ref, stripPrefix: option[0].trim() }] }], answer: [], analysis: [] };
        found.push(open);
        return;
      }
      else if (open.options.length && lettersInParenthesis(open.entries.filter(line => open!.stem.some(part => part.ref === line.ref)).map(line => line.text).join(""),
        open.options.map(choice => open!.entries.find(line => line.ref === choice.content[0].ref)?.text ?? "").join(" "))) {
        // "共分为4组:", "A. 90≤x≤100,", …, "D. x<70), 下面给出了部分信息": letters in the stem's parenthesis, its words.
        open.stem.push(...open.options.map(choice => ({ ref: choice.content[0].ref })), { ref: entry.ref });
        open.options = [];
      }
      else if (open.options.length && BRACKETS_LINE.test(entry.text)) open.stem.push({ ref: entry.ref });
      // A whole set of options, then words that carry none of them on: the question ends with its options, and the words
      // are what is printed next, as "阅读下列短文…" and its passage before the next question.
      // EE says itself what each question holds.
      else if (!promptRefs.size && open.options.length >= Math.max(3, Math.min(4, optionsBefore(found))) && !CARRIES_ON.test(entry.text) && !runsOn(open.entries.at(-2)!.text, entry.text)) {
        open.entries.pop();
        open.after = [entry];
      }
      else if (open.options.length) open.unclear = true;
      else {
        open.stem.push({ ref: entry.ref });
        if (option?.[1] === "A") open.inlineOptions = true;
      }
    }
  });
  for (const candidate of found) if (candidate.pictures?.length && !candidate.unclear) candidate.stem.push(...candidate.pictures.map(entry => ({ ref: entry.ref })));
  return found;
}

// A numbered exercise can have choices inside a subpart, several runs of
// choices, or even start with "A、B 表示…". When no single set can be
// separated, keep all the printed labels in the stem and the solution in
// its own fields. The question number is the only prefix to remove.
function keepEmbeddedChoices(candidate: Candidate) {
  const { entries, number } = candidate;
  if (!number || (!candidate.unclear && candidate.options.length !== 1) ||
      entries.some(entry => entry.role === "heading" || entry.questionNumber && entry.questionNumber !== number)) return;
  const body = entries.filter(entry => entry.role === "body");
  if (body[0] !== entries[0] || body[0].questionNumber !== number &&
      body.filter(entry => /^\s*A[.．、]/.test(entry.text)).length < 2) return;
  let first = candidate.stem[0];
  if (first?.ref !== body[0].ref) {
    const label = body[0].text.match(/^\s*(\d+)\s*[．.、]/);
    if (label?.[1] !== number) return;
    first = { ref: body[0].ref, stripPrefix: label[0].trim() };
  }
  candidate.stem = [first, ...body.slice(1).map(entry => ({ ref: entry.ref }))];
  candidate.options = [];
  candidate.unclear = false;
  candidate.inlineOptions = true;
}

/** What a question asks with: a blank, answer brackets, a question mark, or its marks. */
const ASKS = /_{2,}|[（(]\s*[)）]|[?？]\s*$|^\s*\d{1,3}\s*[.．、]\s*[（(]\s*\d{1,2}\s*分\s*[)）]|(?:完成|回答)下列(?:要求|各题|问题)/m;

/**
 * Whether a number the questions so far do not lead up to opens a run of its own: the next question printed is numbered
 * one more, both ask something, and the number goes on past those before it. A number misprinted ("80，"), or a paper that
 * starts at 26, breaks the count, and every question after it with no options or solution would stay as text.
 */
function followsOn(found: readonly Candidate[], candidate: Candidate, known: ReadonlySet<string>) {
  const next = found[found.indexOf(candidate) + 1], number = Number(candidate.number);
  const asks = (one: Candidate) => ASKS.test(one.entries.filter(entry => entry.role === "body").map(entry => entry.text).join("\n"));
  return /^\d+$/.test(candidate.number) && number > 1 && !known.has(plainNumber(candidate.number)) && Number(next?.number) === number + 1 && asks(candidate) && asks(next);
}

/** "02" is number 2. */
const plainNumber = (number: string) => /^\d+$/.test(number) ? String(Number(number)) : number;

const questionBlock = (candidate: Candidate) => {
  if (candidate.partStarts && candidate.partStarts.size >= 2) {
    const questions: { type: "question"; number: string; stem: any[]; kind?: "choice"; answer?: any[]; analysis?: any[] }[] = [];
    // A single solution printed after all the parts can refer to the whole
    // exercise. Only distribute solutions actually interleaved with the parts.
    const starts = candidate.partStarts;
    const shared = candidate.entries.findLastIndex(e => starts.has(e.ref)) <
      candidate.entries.findIndex(e => e.role === "answer" || e.role === "analysis");
    const lines = new Map(candidate.entries.map(entry => [entry.ref, entry.text]));
    const material = [];
    for (const [index, entry] of candidate.entries.entries()) {
      const label = candidate.partStarts.get(entry.ref);
      if (label !== undefined) questions.push({ type: "question", number: label, stem: [] });
      const current = questions.at(-1);
      if (!current) material.push(index ? { ref: entry.ref } : candidate.stem[0]);
      else if (entry.role === "answer" || entry.role === "analysis") {
        if (!shared) (current[entry.role] ??= []).push(solutionRef(entry));
      }
      else current.stem.push({ ref: entry.ref, ...(label ? { stripPrefix: label } : {}) });
    }
    for (const child of questions) {
      if (child.stem.some((line, index) => /^\s*A[．.、]/.test(lines.get(line.ref) ?? "") &&
          /^\s*B[．.、]/.test(lines.get(child.stem[index + 1]?.ref) ?? ""))) child.kind = "choice";
    }
    return { type: "questionGroup", kind: "composite", number: /^\d*$/.test(candidate.number) ? candidate.number : "", material, questions,
      ...(shared && candidate.answer.length ? { answer: candidate.answer } : {}),
      ...(shared && candidate.analysis.length ? { analysis: candidate.analysis } : {}) };
  }
  const stemText = candidate.entries.filter(entry => candidate.stem.some(part => part.ref === entry.ref)).map(entry => entry.text).join("\n");
  return {
    // Its label printed in the stem, a question with a marker of words ("例1") is not numbered again.
    type: "question", number: /^\d*$/.test(candidate.number) ? candidate.number : "",
    kind: candidate.options.length ? "choice" : /_{2,}/.test(stemText) ? "fill-blank" : "free-response",
    stem: candidate.stem,
    ...(candidate.options.length ? { options: candidate.options } : {}),
    ...(candidate.answer.length ? { answer: candidate.answer } : {}),
    ...(candidate.analysis.length ? { analysis: candidate.analysis } : {})
  };
};

/** A question's entry in a key: its number line opens the answer, or the analysis when it has no answer. */
const keyEntry = (candidate: Candidate) => {
  const first = candidate.answer.length ? "answer" : "analysis", solved = { answer: candidate.answer, analysis: candidate.analysis, [first]: [...candidate.stem, ...candidate[first]] };
  return { type: "answerEntry", number: candidate.number, ...(solved.answer.length ? { answer: solved.answer } : {}), ...(solved.analysis.length ? { analysis: solved.analysis } : {}) };
};

/**
 * Lines the agent left loose that can only be a question: a number on option A, then B, C, D in order. They become
 * questions without retyping, under the passage just before them when there is one. Anything else stays as written.
 */
export function settleNumberedChoices(input: PreparedImport, template: ChalkLeeDocument, draft: AutonomousDraft): AutonomousDraft {
  const text = new Map(referenceSourceEntries(workingReferenceInput(input, draft.sourceRevisions)).filter(entry => entry.role === "body").map(entry => [entry.ref, entry.text]));
  const taken = new Set<string>();
  const collect = (value: any): void => {
    if (!value || typeof value !== "object") return;
    if (value.type === "question" && value.number !== undefined) taken.add(String(value.number));
    Object.values(value).forEach(collect);
  };
  draft.fragments.forEach(fragment => collect(fragment.blocks));
  const plain = (block: any) => typeof block?.ref === "string" && block.as === undefined;
  const read = (blocks: any[], at: number) => {
    const opening = plain(blocks[at]) ? text.get(blocks[at].ref) : undefined;
    const prefix = opening && importNumberedFirstOption(opening), number = opening && importPunctuatedQuestionStart(opening);
    if (!prefix || !number || taken.has(number) || importOptionAnchors(opening).length > 1) return undefined;
    const options = [{ label: "A", content: [{ ref: blocks[at].ref, stripPrefix: prefix.replace(/\s/g, "") }] }];
    let next = at + 1;
    for (; next < blocks.length && plain(blocks[next]); next++) {
      const line = text.get(blocks[next].ref) ?? "", option = line.match(/^\s*([B-H])\s*[.．、]\s*/);
      if (option?.[1] !== String.fromCharCode(65 + options.length) || importOptionAnchors(line).length > 1) break;
      options.push({ label: option[1], content: [{ ref: blocks[next].ref, stripPrefix: option[0].replace(/\s/g, "") }] });
    }
    return options.length >= 2 ? { block: { type: "question", number, kind: "choice", stem: [], options }, next } : undefined;
  };
  // Options the agent laid out in a table are the same lines, as long as the whole table reads as such questions.
  const expand = (block: any): any[] => {
    if (block?.type !== "table" || !Array.isArray(block.rows)) return [block];
    const refs = block.rows.flat(2);
    if (!refs.every(plain)) return [block];
    for (let at = 0; at < refs.length;) { const question = read(refs, at); if (!question) return [block]; at = question.next; }
    return refs;
  };
  const build = (grouped: boolean) => draft.fragments.map(fragment => {
    if ((fragment as { answerFor?: unknown }).answerFor !== undefined) return fragment;
    const blocks = (fragment.blocks as any[]).flatMap(expand), written: any[] = [];
    let changed = false;
    for (let at = 0; at < blocks.length;) {
      const questions: unknown[] = [];
      for (let question = read(blocks, at); question; question = read(blocks, at)) { questions.push(question.block); at = question.next; }
      if (!questions.length) { written.push(blocks[at++]); continue; }
      changed = true;
      const passage = written.at(-1);
      if (grouped && questions.length >= 2 && plain(passage) && (text.get(passage.ref)?.length ?? 0) >= 80) written.splice(-1, 1, { type: "questionGroup", number: "", kind: "cloze", material: [passage], questions });
      else written.push(...questions);
    }
    return changed ? { ...fragment, blocks: written } : fragment;
  });
  for (const grouped of [true, false]) {
    const fragments = build(grouped);
    if (fragments.every((fragment, index) => fragment === draft.fragments[index])) return draft;
    const settled = { ...draft, fragments };
    try { assertImportDocument(compileAutonomousDraft(input, template, withOriginalParagraphs(input, settled), true).document); return settled; }
    catch { /* The next form, or the agent's own placement. */ }
  }
  return draft;
}

/** "(4)", "（4）", "⑷": the number of a part printed under its question. */
const partNumber = (number: unknown) => typeof number === "string" ? number.normalize("NFKC").match(/^\s*\(\s*(\d{1,2})\s*\)\s*$/)?.[1] : undefined;

/**
 * A part placed after its question as a question of its own: "【拓展运用】(4)…" after question 20 whose parts end at (3),
 * as when the paper was organized in parts cut between them. It can only be that question's next part, so it moves in
 * with the titles printed just before it. A section title, any other content between them, or a number that does not
 * follow on leaves it where it is.
 */
export function settleStrandedParts(input: PreparedImport, template: ChalkLeeDocument, draft: AutonomousDraft): AutonomousDraft {
  const entries = new Map(referenceSourceEntries(workingReferenceInput(input, draft.sourceRevisions)).map(entry => [entry.ref, entry]));
  const fragments = new Map(draft.fragments.map(fragment => [fragment.key, structuredClone(fragment)]));
  const moved = new Set<unknown>();
  let parent: { fragment: AutonomousFragment; questions: any[] } | undefined, titles: any[] = [];
  for (const fragment of [...fragments.values()].sort((a, b) => a.order - b.order || a.key.localeCompare(b.key))) for (const block of fragment.blocks as any[]) {
    const number = block?.type === "question" ? partNumber(block.number) : undefined, last = partNumber(parent?.questions.at(-1)?.number);
    const entry = typeof block?.ref === "string" ? entries.get(block.ref) : undefined;
    if (parent && number && last && Number(number) === Number(last) + 1) {
      const { type: _type, ...part } = block;
      parent.questions.push({ ...part, stem: [...titles, ...(Array.isArray(block.stem) ? block.stem : [])] });
      for (const ref of collectSourceRefs([...titles, block])) {
        const unit = entries.get(ref)?.unitId;
        if (unit && !parent.fragment.unitIds.includes(unit)) parent.fragment.unitIds.push(unit);
      }
      [...titles, block].forEach(item => moved.add(item)); titles = [];
    } else if (parent && entry && (block.as === "heading" || block.as === undefined && entry.role === "heading") && !importSectionLabel(entry.text)) titles.push(block);
    else if (["question", "questionGroup"].includes(block?.type) && Array.isArray(block.questions) && block.questions.length) { parent = { fragment, questions: block.questions }; titles = []; }
    else { parent = undefined; titles = []; }
  }
  if (!moved.size) return draft;
  const kept = draft.fragments.map(fragment => fragments.get(fragment.key)!).map(fragment => ({ ...fragment, blocks: fragment.blocks.filter(block => !moved.has(block)) })).filter(fragment => fragment.blocks.length);
  const settled = { ...draft, fragments: kept, sourceChecks: draft.sourceChecks.map(check => ({ ...check, fragmentKeys: kept.filter(fragment => fragment.unitIds.includes(check.unitId)).map(fragment => fragment.key) })) };
  try { assertImportDocument(compileAutonomousDraft(input, template, withOriginalParagraphs(input, settled), true).document); return settled; }
  catch { return draft; }
}

/**
 * A figure whose caption names its question, as in a row "第5题图 第6题图 第8题图" printed after a later question,
 * goes to that question when the draft left it outside every question or put it in another one: the caption was read
 * with the figure, so it says where the figure belongs. A number a figure takes only from where it is printed moves
 * nothing, nor does a number the draft does not have exactly once; a draft that would no longer compile is kept.
 */
export function settleCaptionedFigures(input: PreparedImport, template: ChalkLeeDocument, draft: AutonomousDraft): AutonomousDraft {
  const working = workingReferenceInput(input, draft.sourceRevisions);
  const key = (number: unknown) => String(number ?? "").replace(/[.．、\s]/g, "");
  const captions = new Map<string, string>(), captioned = captionedFigures(working.units);
  for (const unit of working.units) for (const block of unit.blocks) {
    if (block.type !== "paragraph" || !block.content?.length || block.content.some(node => node.type !== "imageInline" && !(node.type === "text" && !node.text.trim()))) continue;
    const numbers = new Set(block.content.flatMap(node => node.type === "imageInline" ? [captioned.get(node.attrs.assetId)] : []));
    const [number] = numbers;
    if (numbers.size === 1 && number) captions.set(block.attrs.id, key(number));
  }
  if (!captions.size) return draft;
  const entries = new Map(referenceSourceEntries(working).map(entry => [entry.ref, entry]));
  const fragments = draft.fragments.map(fragment => structuredClone(fragment));
  // A question of nothing but figures captioned for questions, as the model may make of a row of them printed away from
  // their questions, is not one of them: its figures go to the questions their captions name, and it goes.
  const figuresOnly = (block: any) => ["question", "questionGroup"].includes(block?.type) && !block.options?.length && !block.questions?.length && !block.answer?.length && !block.analysis?.length
    && collectSourceRefs([block]).length > 0 && collectSourceRefs([block]).every(ref => captions.has(ref) || FIGURE_CAPTION.test(entries.get(ref)?.text.trim() ?? ""));
  const owners = new Map<string, { fragment: AutonomousFragment; block: any } | null>();
  for (const fragment of fragments) for (const block of fragment.blocks as any[]) {
    if (!["question", "questionGroup"].includes(block?.type) || !key(block.number) || figuresOnly(block)) continue;
    owners.set(key(block.number), owners.has(key(block.number)) ? null : { fragment, block });
  }
  const moves: { item: any; from: any[]; to: { fragment: AutonomousFragment; block: any } }[] = [];
  const consider = (item: any, from: any[], within?: string) => {
    const number = typeof item?.ref === "string" && !item.type ? captions.get(item.ref) : undefined;
    const to = number && number !== within ? owners.get(number) : undefined;
    if (to) moves.push({ item, from, to });
  };
  for (const fragment of fragments) for (const block of fragment.blocks as any[]) {
    if (["question", "questionGroup"].includes(block?.type)) for (const list of [block.stem, block.material]) (Array.isArray(list) ? [...list] : []).forEach(item => consider(item, list, figuresOnly(block) ? undefined : key(block.number)));
    else consider(block, fragment.blocks);
  }
  if (!moves.length) return draft;
  const emptied = new Set(fragments.flatMap(fragment => (fragment.blocks as any[]).filter(figuresOnly)));
  for (const { item, from, to } of moves) {
    from.splice(from.indexOf(item), 1);
    const region = to.block.type === "questionGroup" ? "material" : "stem";
    to.block[region] = [...(Array.isArray(to.block[region]) ? to.block[region] : []), item];
    const unit = entries.get(item.ref)?.unitId;
    if (unit && !to.fragment.unitIds.includes(unit)) to.fragment.unitIds.push(unit);
  }
  // What is left of a question of figures, a row of their captions, stays where it was printed, as text.
  for (const fragment of fragments) fragment.blocks = (fragment.blocks as any[]).flatMap(block => !emptied.has(block) ? [block]
    : [...Array.isArray(block.stem) ? block.stem : [], ...Array.isArray(block.material) ? block.material : []]);
  const kept = fragments.filter(fragment => fragment.blocks.length);
  const settled = { ...draft, fragments: kept, sourceChecks: draft.sourceChecks.map(check => ({ ...check, fragmentKeys: kept.filter(fragment => fragment.unitIds.includes(check.unitId)).map(fragment => fragment.key) })) };
  try { assertImportDocument(compileAutonomousDraft(input, template, withOriginalParagraphs(input, settled), true).document); return settled; }
  catch { return draft; }
}

/**
 * Lines the draft left out that can only be one question's, put in it without retyping:
 * - a line printing only a question's number ("1." in a row of a cloze's options), right before that question's
 *   content: the first line of its stem, the number taken off as it would be anywhere. Right before the lines of the
 *   answer numbered so (a key printing "1." on a line and "【参考答案】C" under it), it opens that answer the same way;
 * - a passage's introduction (【导语】) printed among the solutions with no number of its own: the analysis of the group
 *   whose questions the solutions after it explain, in printed order. Marked as a solution, it cannot stay as text.
 * Lines with a number of their own become answer entries when placed, and go to their questions as the answers do.
 * Only a number the draft has exactly once takes a line, and a question that would no longer compile is left as it was.
 */
export function settleLeftLines(input: PreparedImport, template: ChalkLeeDocument, draft: AutonomousDraft): AutonomousDraft {
  const entries = referenceSourceEntries(workingReferenceInput(input, draft.sourceRevisions));
  const position = new Map(entries.map((entry, index) => [entry.ref, index]));
  const placed = new Set(draft.fragments.flatMap(fragment => collectSourceRefs(fragment.blocks)));
  const key = (number: unknown) => normalizeImportNumber(String(number ?? "")).replace(/[.．、\s]/g, "");
  /** The question numbered so and the group it is a part of, when the draft has that number exactly once. */
  const find = (fragments: AutonomousFragment[], number: string) => {
    const found: { fragment: AutonomousFragment; block: any; group?: any }[] = [];
    const visit = (fragment: AutonomousFragment, block: any, group?: any) => {
      if (!["question", "questionGroup"].includes(block?.type)) return;
      if (key(block.number) === number) found.push({ fragment, block, group });
      if (Array.isArray(block.questions)) block.questions.forEach((child: any) => visit(fragment, child, block));
    };
    fragments.forEach(fragment => fragment.blocks.forEach(block => visit(fragment, block)));
    return found.length === 1 ? found[0] : undefined;
  };
  /** The answer entry numbered so that has the line `ref`. */
  const answerWith = (fragments: AutonomousFragment[], number: string, ref: string) => {
    for (const fragment of fragments) for (const block of fragment.blocks as any[])
      if (block?.type === "answerEntry" && key(block.number) === number && collectSourceRefs(block).includes(ref)) return { fragment, block };
    return undefined;
  };
  const moves: { number: string; lines: Entry[]; kind: "number" | "answer" | "introduction"; prefix?: string; next?: string }[] = [];
  entries.forEach((entry, at) => {
    if (placed.has(entry.ref)) return;
    // The number read from Word's own numbering, or else from the line itself; read as an answer, it is a key's.
    const printed = entry.role === "body" || entry.role === "answer" ? importQuestionAnchors(entry.text).find(match => match.index === 0 && (!entry.questionNumber || match[1] === entry.questionNumber)) : undefined;
    if (printed && !entry.text.slice(printed[0].length).trim()) {
      // Only right before the question's own lines: nothing placed elsewhere comes between.
      const number = key(entry.questionNumber ?? printed[1]);
      const owner = find(draft.fragments, number);
      const own = new Set(owner ? collectSourceRefs(owner.block) : []);
      const next = entries.slice(at + 1).find(item => placed.has(item.ref));
      if (next && own.has(next.ref) && entry.role === "body") moves.push({ number, lines: [entry], kind: "number", prefix: entry.text.trim() });
      else if (next && answerWith(draft.fragments, number, next.ref)) moves.push({ number, lines: [entry], kind: "answer", prefix: entry.text.trim(), next: next.ref });
      return;
    }
    if (entry.role !== "analysis" || entry.questionNumber) return;
    const previous = moves.at(-1), last = previous?.lines.at(-1);
    if (previous?.kind === "introduction" && last && position.get(last.ref) === at - 1) { previous.lines.push(entry); return; }
    if (!wordAnalysisLabel.test(entry.text) || !entry.text.replace(wordAnalysisLabel, "").trim()) return;
    const next = entries.slice(at + 1).find(item => (item.role === "answer" || item.role === "analysis") && item.questionNumber);
    if (next) moves.push({ number: key(next.questionNumber), lines: [entry], kind: "introduction" });
  });
  // All of them at once, and halves of them where a question would no longer compile.
  const apply = (chosen: typeof moves) => {
    const trial = { ...draft, fragments: draft.fragments.map(fragment => structuredClone(fragment)) };
    for (const move of chosen) {
      if (move.kind === "answer") {
        const target = answerWith(trial.fragments, move.number, move.next!);
        if (!target) continue;
        const field = Array.isArray(target.block.answer) && target.block.answer.length ? "answer" : "analysis";
        target.block[field] = [...move.lines.map(line => ({ ref: line.ref, stripPrefix: move.prefix })), ...(Array.isArray(target.block[field]) ? target.block[field] : [])];
        for (const line of move.lines) if (!target.fragment.unitIds.includes(line.unitId)) target.fragment.unitIds.push(line.unitId);
        continue;
      }
      const owner = find(trial.fragments, move.number);
      if (!owner) continue;
      for (const line of move.lines) {
        if (move.kind === "number") {
          const region = owner.block.type === "questionGroup" ? "material" : "stem";
          owner.block[region] = [{ ref: line.ref, stripPrefix: move.prefix }, ...(Array.isArray(owner.block[region]) ? owner.block[region] : [])];
        } else {
          const block = owner.group ?? owner.block, list = Array.isArray(block.analysis) ? block.analysis : [];
          // Before the first line of the analysis printed after it, so the analysis reads as printed.
          const after = list.findIndex((item: any) => typeof item?.ref === "string" && (position.get(item.ref) ?? -1) > position.get(line.ref)!);
          block.analysis = after < 0 ? [...list, { ref: line.ref }] : [...list.slice(0, after), { ref: line.ref }, ...list.slice(after)];
        }
        if (!owner.fragment.unitIds.includes(line.unitId)) owner.fragment.unitIds.push(line.unitId);
      }
    }
    return trial;
  };
  const target = (move: (typeof moves)[number]) => (move.kind === "answer" ? answerWith(draft.fragments, move.number, move.next!) : find(draft.fragments, move.number))?.fragment.key;
  // A move the compiler cannot take is left out; which one, among those into the same fragment.
  const accepted = takenItems(moves.filter(target), move => target(move)!,
    group => { try { assertImportDocument(compileAutonomousDraft(input, template, withOriginalParagraphs(input, apply(group)), true).document); return undefined; } catch (error) { return error instanceof Error ? error.message : String(error); } },
    group => unsavedFragments(input, template, withOriginalParagraphs(input, apply(group))));
  return accepted.length ? apply(accepted) : draft;
}

/** What the program puts right before a draft is delivered, without retyping a word. */
export const settleReferenceDraft = (input: PreparedImport, template: ChalkLeeDocument, draft: AutonomousDraft) =>
  settleCaptionedFigures(input, template, settleStrandedParts(input, template, settleNumberedChoices(input, template, draft)));

export interface OrganizedQuestion { number: string; ref: string }

export interface ReferenceFill {
  draft: AutonomousDraft;
  /** Printed numbers the program turned into questions. */
  organized: string[];
  /** Printed numbers that look like questions and stayed as ordinary text. */
  left: string[];
  /** Both, each with its first paragraph: a book prints the same number many times. */
  places: OrganizedQuestion[];
  /** Some of the paper's text is still outside any structure, so the teacher is told even when it has no number to name. */
  unplaced: boolean;
  /** Converting by rules, where the program could not be sure how the paper divides into questions. */
  doubts: RuleDoubt[];
  /** Converting by rules, what each paragraph became, by its reference: the line opening a question, a part of one, or a section title. */
  parts: Map<string, RulePart>;
}

export type RulePart = { part: "question"; label: string } | { part: "stem" | "option" | "answer" | "analysis" | "section" };

/** One place a conversion by rules may have divided wrong: the question's printed number, its first paragraph, and why. */
/** `whole`: about the question `ref` opens, such as its options left in its stem, not that one line. */
export interface RuleDoubt { number?: string; ref: string; reason: string; whole?: boolean }

/** Words that open what comes next: a section, a passage, a recording. */
const LEADS_IN = /^\s*(?:[（(]?[一二三四五六七八九十]+[)）、.．]|第[一二三四五六七八九十\d]+[节部卷页章]|听第|Section|Part\b|Passage|[A-H]\s*$)|阅读|材料|短文|小题|下图|下列|选项/i;
const OPTION_A = /^\s*A\s*[.．、]/, OPTION_B = /^\s*B\s*[.．、]/;

/**
 * Where a conversion by rules may have divided the paper wrong, so the teacher checks those few places rather than every
 * question: a question without a number, one left as text, a number that does not follow the one before (examples and
 * practice are numbered apart, and a heading may start the numbering again), and lines with options in no question.
 * `inlineOptions`: also a question whose options stay in its stem, printed on a line the rules could not divide surely.
 */
function ruleDoubts(entries: Entry[], found: Candidate[], accepted: Candidate[], rest: Candidate[], covered: Set<string>, placed: Set<string>, inlineOptions = false): RuleDoubt[] {
  const doubts: RuleDoubt[] = [];
  const add = (number: string | undefined, ref: string, reason: string, whole = false) => doubts.push({ ...(number ? { number } : {}), ref, reason, ...(whole ? { whole } : {}) });
  const last = new Map<string, number>(), words = new Map<string, string>();
  /** Whether each number from one to another is printed within a question's lines, as two to a line are. */
  const within = (text: string, from: number, to: number) => {
    for (let number = from; number <= to; number++) if (!new RegExp(`(?:^|[\\s_])${number}\\s*[.．、]`).test(text)) return false;
    return true;
  };
  // Questions left unread one after another, as after a number misprinted ("80,") breaks the run, are one place.
  let unread: { doubt: RuleDoubt; to: number } | undefined;
  let from = 0;
  for (const candidate of found) {
    // Questions ChalkLee AI organized in between carry the numbering on, as does a heading starting it again.
    if (entries.slice(from, candidate.at).some(entry => entry.role === "heading" || placed.has(entry.ref))) last.clear();
    from = candidate.at + 1;
    const ref = candidate.entries[0].ref, taken = accepted.includes(candidate);
    const dropped = !taken && (candidate.unclear || candidate.options.length === 1), left = rest.includes(candidate);
    // A numbered line with nothing of a question, such as "1. 本卷满分 100 分", is none of the paper's numbering; one that
    // carries on no number, as "2." after a "1." taken into a solution, is a question that was not read.
    if (!taken && !dropped && !left && (!candidate.number || Number(candidate.number) === 1)) continue;
    if (!candidate.number) { add(undefined, ref, taken ? "没有读到题号，单独整理成了一道题，请核对" : "没能整理成题目，留作了普通段落，请核对"); last.clear(); continue; }
    const doubted = !taken;
    const digits = candidate.number.match(/\d+/)?.[0];
    if (dropped) add(candidate.number, ref, "没能分清这道题的选项，留作了普通段落，请核对");
    else if (left) add(candidate.number, ref, "没能整理成题目，留作了普通段落，请核对");
    else if (!taken && unread && /^\d+$/.test(candidate.number) && Number(candidate.number) === unread.to + 1) {
      unread.to = Number(candidate.number);
      unread.doubt.reason = `从这里到第 ${unread.to} 题都像是题目，没有认出来，留作了普通段落，请核对`;
    } else if (!taken) {
      add(candidate.number, ref, "像是一道题，没有认出来，留作了普通段落，请核对");
      if (/^\d+$/.test(candidate.number)) unread = { doubt: doubts.at(-1)!, to: Number(candidate.number) };
    }
    if (taken || dropped || left) unread = undefined;
    if (!digits) continue;
    const kind = candidate.number.replace(/\d+/, "#"), number = Number(digits), before = last.get(kind), above = words.get(kind) ?? "";
    last.set(kind, number); words.set(kind, candidate.entries.map(entry => entry.text).join("\n"));
    // Printed two to a line, "9. stop…    10. in the past", nothing is missing between them.
    if (before !== undefined && number > before + 1 && within(above, before + 1, number - 1)) continue;
    if (doubted || before === undefined || number === 1 || number === before + 1) continue;
    const previous = kind === "#" ? `第 ${before} 题` : kind.replace("#", String(before));
    add(candidate.number, ref, number > before + 1 ? `前一题是${previous}，中间的题可能没有认出来，请核对`
      : number === before ? `前一题也是${previous}，请核对` : `前一题是${previous}，题号接不上，请核对`);
  }
  // Options on one line that could not be told apart without guessing stay in the stem, for the teacher to divide.
  if (inlineOptions) for (const candidate of accepted) if (candidate.inlineOptions && !candidate.options.length) add(candidate.number || undefined, candidate.entries[0].ref, "选项写在了题干里，没有分开，请核对", true);
  // A run of options after an answer, under a line that is neither the label nor an introduction ("逐项分析如下："), is
  // most likely the next question, its number unread, taken for the rest of the answer.
  for (const candidate of accepted) {
    const answer = candidate.entries.filter(entry => entry.role === "answer");
    const at = answer.findIndex((entry, index) => index > 0 && OPTION_A.test(entry.text) && answer.slice(index + 1).some(other => OPTION_B.test(other.text)));
    const stem = answer[at - 1];
    if (stem && !wordAnswerLabel.test(stem.text) && !/[:：]\s*$/.test(stem.text)) add(undefined, stem.ref, "像是另一道题，并进了上一题的答案，请核对");
  }
  // A few words after the options and before the next question, neither a title nor the material of the next: likely this
  // question's own, as an analysis printed without its label.
  for (const { number, after = [] } of accepted) if (after.length && after.length <= 2 && after.map(entry => entry.text.trim()).join("").length < 40 && !after.some(entry => LEADS_IN.test(entry.text)))
    add(number || undefined, after[0].ref, "这几行印在选项后面，留在了题外，请核对");
  // Options in no question: the question they belong to was not read, and they are there as text.
  const inQuestions = new Set(found.flatMap(candidate => candidate.entries.map(entry => entry.ref)));
  let run: Entry[] = [];
  const flush = () => {
    // Points of an answer under a line that introduces them ("（2）原因（10分）：", "A.肯定原因…") are no question.
    const at = run.findIndex(entry => OPTION_A.test(entry.text)), lead = run[at - 1];
    if (at >= 0 && !(lead && /[:：]\s*$/.test(lead.text)) && (importOptionAnchors(run[at].text).length >= 2 || run.slice(at + 1).some(entry => OPTION_B.test(entry.text))))
      add(undefined, (lead ?? run[at]).ref, "像是一道题，没有认出来，留作了普通段落，请核对");
    run = [];
  };
  for (const entry of entries) {
    if (entry.role === "body" && !covered.has(entry.ref) && !inQuestions.has(entry.ref)) run.push(entry);
    else flush();
  }
  flush();
  return doubts;
}

/**
 * Organizes what the agent left, without a model and without retyping: every paragraph keeps its reference. Only what
 * the paper marks clearly becomes a question; a numbered note that merely looks like one stays as text. With the
 * teacher's markers (`splitRules`), it reads as converting by rules does and says where it is not sure; `inlineOptions`,
 * where options stay in a stem as well.
 */
export function organizeRemainingReferences(input: PreparedImport, template: ChalkLeeDocument, written: AutonomousDraft, options: { inlineOptions?: boolean } = {}): ReferenceFill {
  const compiles = (draft: AutonomousDraft) => {
    try { assertImportDocument(compileAutonomousDraft(input, template, withOriginalParagraphs(input, draft), true).document); return true; }
    catch { return false; }
  };
  // An agent's draft that no longer compiles is left out, as the unfinished paper leaves it out. Converting by rules
  // starts from no draft at all, which has nothing to check or settle.
  const base = !written.fragments.length ? written : compiles(written) ? settleReferenceDraft(input, template, written) : { ...written, fragments: [] };
  const known = new Set(base.fragments.length ? compileAutonomousDraft(input, template, base, true).summary.mainQuestions : []);
  const entries = referenceSourceEntries(workingReferenceInput(input, base.sourceRevisions));
  const placed = new Set(base.fragments.flatMap(fragment => collectSourceRefs(fragment.blocks)));
  const candidates: Candidate[] = [];
  const rules = compileOptionalSplitRules(input.splitRules);
  const compiled = rules && withLetteredRuns(rules, entries.map(entry => entry.text));
  // A line the teacher marked as a heading opens a section: it is never read as a question, whatever number it prints.
  const headingLevels = new Map<string, number>();
  if (compiled) for (const entry of entries) {
    const level = headingLevelAt(entry.text, compiled);
    if (level) headingLevels.set(entry.ref, level);
  }
  const solutionOwners = new Map(input.units.flatMap(unit => Object.entries(unit.solutionOwners ?? {})));
  const exerciseParts = new Map(input.units.flatMap(unit => Object.entries(unit.exerciseParts ?? {})));
  const promptRefs = new Set(input.units.flatMap(unit => unit.promptRefs ?? []));
  const found = questionCandidates(entries, headingLevels.size ? new Set([...placed, ...headingLevels.keys()]) : placed, compiled, solutionOwners, exerciseParts, promptRefs),
    numbers = new Set(found.map(candidate => candidate.number));
  // A number with nothing after it but a solution ("1." over "【参考答案】C" and "解析：……"), where a question so numbered
  // is printed before it, is that question's entry in a key, not the question again: it goes to the question as the
  // answers of a key do. The questions the model wrote count as printed before.
  const asked = new Set(known), keyed = new Set<Candidate>();
  for (const candidate of found) {
    // A question shows by its options or solution, or by carrying on the numbering of one that did. A teacher's own
    // marker is a question by their word; so is the first of a run they number from 1, and, converting by rules, one
    // with its options printed on a line.
    const custom = !!compiled && !!matchQuestionPrefix(candidate.entries[0].text, compiled);
    // The first of the run may also come before a question 2 the model wrote, once the paper has no question 1.
    const opensRun = !!compiled && Number(candidate.number) === 1 && (numbers.has(candidate.number.replace("1", "2")) || (known.has("2") && !known.has("1")));
    const marked = custom || followsOn(found, candidate, known) || promptRefs.has(candidate.entries[0].ref) || opensRun || !!candidate.partStarts?.size || (!!compiled && !!candidate.inlineOptions) || candidate.options.length >= 2 || candidate.answer.length > 0 || candidate.analysis.length > 0 || known.has(String(Number(candidate.number) - 1));
    if (!marked) continue;
    // Converting by rules, a question whose options cannot be told apart is still a question, its words as printed: easier
    // to put right than a page of loose lines, and listed for checking.
    if (/\.wsd$/i.test(input.sourcePath) || options.inlineOptions && (candidate.unclear || candidate.options.length === 1)) keepEmbeddedChoices(candidate);
    // One whose options cannot be told apart is still a question by its number: the numbering goes on after it, as the
    // questions after it, with no options or solution of their own, are known by.
    if (candidate.unclear || candidate.options.length === 1) { known.add(plainNumber(candidate.number)); continue; }
    const bare = !candidate.options.length && !candidate.inlineOptions && candidate.stem.every(part => {
      const text = candidate.entries.find(entry => entry.ref === part.ref)?.text.replace(/\s/g, "") ?? "";
      return !text || text === String(part.stripPrefix ?? "").replace(/\s/g, "");
    });
    if (bare && promptRefs.has(candidate.entries[0].ref) && !candidate.answer.length && !candidate.analysis.length) continue;
    if (bare && (candidate.answer.length || candidate.analysis.length) && /^\d+$/.test(candidate.number) && asked.has(candidate.number)) keyed.add(candidate);
    else if (!bare) asked.add(candidate.number);
    known.add(plainNumber(candidate.number));
    candidates.push(candidate);
  }
  const fragment = (candidate: Candidate): AutonomousFragment => ({
    // A key takes plain characters only: a teacher's marker such as "例1" is left out of it.
    key: `program_${candidate.number.replace(/[^\w-]/g, "")}_${candidate.at}`, order: candidate.at, unitIds: [...new Set(candidate.entries.map(entry => entry.unitId))],
    blocks: [keyed.has(candidate) ? keyEntry(candidate) : questionBlock(candidate)], continuesPrevious: false, warnings: []
  });
  // "二、填空题" keeps working as a section in the outline and the question numbering; so does a line the teacher
  // marked as a heading, whatever it prints and however long it is.
  const sections = entries.flatMap((entry, at): AutonomousFragment[] => {
    if (placed.has(entry.ref)) return [];
    const marked = headingLevels.get(entry.ref);
    if (!marked && (entry.role !== "heading" || !importSectionLabel(entry.text) || entry.text.trim().length > 30)) return [];
    return [{ key: `program_section_${at}`, order: at, unitIds: [entry.unitId], blocks: [{ ref: entry.ref, as: "heading", level: marked ?? 2 }], continuesPrevious: false, warnings: [] }];
  });
  const withFragments = (fragments: AutonomousFragment[]) => ({ ...base, fragments: [...base.fragments, ...sections, ...fragments] });
  // A question the compiler cannot take stays as text and does not hold back the others; the time limit keeps a very long
  // paper from holding up the app.
  const accepted = takenItems(candidates, candidate => fragment(candidate).key, group => compiles(withFragments(group.map(fragment))) ? undefined : "不能保存",
    group => unsavedFragments(input, template, withOriginalParagraphs(input, withFragments(group.map(fragment)))), undefined, Date.now() + MAX_ORGANIZE_MS);
  const draft = withFragments(accepted.map(fragment));
  const covered = new Set(draft.fragments.flatMap(item => collectSourceRefs(item.blocks)));
  const rest = candidates.filter(candidate => !accepted.includes(candidate));
  const parts = new Map<string, RulePart>();
  if (compiled) {
    for (const candidate of accepted) {
      const answer = new Set(candidate.answer.map(item => item.ref)), analysis = new Set(candidate.analysis.map(item => item.ref));
      const options = new Set(candidate.options.flatMap(option => option.content.map(item => item.ref)));
      // A key's entry is all solution, its number line too.
      const lead = !keyed.has(candidate) ? undefined : candidate.answer.length ? "answer" as const : "analysis" as const;
      candidate.entries.forEach((entry, index) => parts.set(entry.ref, index === 0 ? lead ? { part: lead } : { part: "question", label: candidate.number }
        : { part: answer.has(entry.ref) ? "answer" : analysis.has(entry.ref) ? "analysis" : options.has(entry.ref) ? "option" : "stem" }));
    }
    for (const section of sections) parts.set((section.blocks[0] as { ref: string }).ref, { part: "section" });
  }
  return {
    places: [...accepted, ...rest].flatMap(candidate => candidate.entries.length ? [{ number: candidate.number, ref: candidate.entries[0].ref }] : []),
    draft, organized: accepted.filter(candidate => !keyed.has(candidate)).map(candidate => candidate.number),
    left: rest.map(candidate => candidate.number),
    unplaced: entries.some(entry => !covered.has(entry.ref)),
    doubts: compiled ? ruleDoubts(entries, found, accepted, rest, covered, placed, options.inlineOptions) : [],
    parts
  };
}

/**
 * Places name the paragraphs of the original; the document's nodes made from them have ids of their own. A place whose
 * paragraph is no longer a node of its own keeps the original's, and is gone to by its question.
 */
export function followUpInDocument(followUp: ImportFollowUp, sourceNodes: ReadonlyMap<string, string>, document: ChalkLeeDocument): ImportFollowUp {
  const ids = new Set<string>();
  const walk = (node: any) => { if (typeof node?.attrs?.id === "string") ids.add(node.attrs.id); if (Array.isArray(node?.content)) node.content.forEach(walk); };
  walk(document.content);
  const node = (ref: string) => { const id = sourceNodes.get(ref); return id && ids.has(id) ? id : ref; };
  return followUp.items ? { ...followUp, items: followUp.items.map(item => item.nodeId ? { ...item, nodeId: node(item.nodeId) } : item) } : followUp;
}

const CONCERN_REF = /(?<![\w-])[\w-]*source_[\w-]+/;
/** A few printed words to name a passage by, as the teacher sees them in the original: no formula source or image ids. */
function quoted(text?: string) {
  const parts = (text ?? "").split(/\$[^$]*\$|\[图片[^\]]*\]/).map(part => part.replace(/\s+/g, " ").trim()).filter(Boolean);
  // Punctuation left between formulas ("；" after "$CN=\\frac12CD$") names nothing a teacher could find.
  const words = parts.find(part => part.replace(/\s/g, "").length >= 4) ?? parts.find(part => /[\p{L}\p{N}]/u.test(part));
  if (!words) return /\[图片/.test(text ?? "") ? "一张图" : /\$[^$]+\$/.test(text ?? "") ? "一段公式" : "有一段内容";
  return `“${words.length > 14 ? `${words.slice(0, 14)}…` : words}”`;
}
/** Words of a line that can be looked up in the original: no formulas or images, and not just its number. */
function searchableText(text: string) {
  const part = text.split(/\$[^$]*\$|\[图片[^\]]*\]/).map(item => item.trim()).find(item => item.replace(/\s/g, "").length >= 4);
  if (!part) return undefined;
  const unnumbered = part.replace(/^\d{1,3}\s*[.．、]\s*/, "");
  return (unnumbered.replace(/\s/g, "").length >= 4 ? unnumbered : part).slice(0, 40);
}

/** The question or sub-question a passage was put in against the number printed on it. */
const movedTo = (concern: string) => concern.match(/不能移入第\s*(\S+?)\s*题/)?.[1];

/** What recognition is unsure of, said in the teacher's words after the paragraph it is about. */
export const RECOGNITION_DOUBT = "识别存疑：";
const CONCERN_PICTURE = /\[图片 ([^\]]+)\]/;

/**
 * The question each paragraph is printed in. The same number with other questions, or a title, in between is another
 * question: a book starts again from 1 in every part. A solution further on belongs to the question only when its
 * number is printed once.
 */
function printedQuestions(entries: readonly Entry[]) {
  const of = new Map<string, string>(), times = new Map<string, number>();
  let previous: string | undefined;
  for (const { ref, role, questionNumber: number } of entries) {
    if (role === "heading") previous = undefined;
    if (role !== "body" || !number) continue;
    if (number !== previous) times.set(number, (times.get(number) ?? 0) + 1);
    previous = number;
    of.set(ref, `${number}#${times.get(number)}`);
  }
  for (const { ref, questionNumber: number } of entries) if (number && !of.has(ref)) of.set(ref, (times.get(number) ?? 0) <= 1 ? `${number}#1` : `${number}#solution`);
  return { of, times };
}

/**
 * What recognition kept for the teacher to check, each at its paragraph, so the question holding it is named: figures
 * kept as cropped after their repairs, and lines read with fewer blanks than the text layer prints.
 */
export function recognitionDoubtConcerns(input: PreparedImport): string[] {
  const entries = referenceSourceEntries(input);
  const at = (ref: string) => entries.find(entry => entry.ref === ref || entry.ref.startsWith(`${ref}_`));
  return input.units.flatMap(unit => [
    ...(unit.figureDoubts ?? []).flatMap(doubt => {
      const entry = entries.find(entry => entry.text.includes(`[图片 ${doubt.assetId}]`));
      return entry ? [`${RECOGNITION_DOUBT}${entry.ref} [图片 ${doubt.assetId}] ${figureDoubtReason(doubt.issue)}`] : [];
    }),
    ...(unit.textDoubts ?? []).flatMap(doubt => {
      const entry = at(doubt.ref);
      if (!entry) return [];
      if (doubt.note) return [`${RECOGNITION_DOUBT}${entry.ref} ${doubt.note}`];
      const printed = doubt.issue.replace(/_{3,}|＿{2,}/g, "____").trim(), quoted = `“${printed.length > 24 ? `${printed.slice(0, 24)}…` : printed}”`;
      return [`${RECOGNITION_DOUBT}${entry.ref} ${doubt.unsettled ? `${quoted}可能识别得不准，请核对` : doubt.missing ? `原稿这附近的${quoted}可能没有识别出来，请核对` : `${quoted}的填空横线可能漏掉了，或被填上了内容，请核对`}`];
    })
  ]);
}

/** What the last check of a figure found, as the teacher sees it on the crop. */
function figureDoubtReason(issue: string) {
  if (issue.includes("题图核对没有返回可用结果")) return "题图没有核对完，请对照原稿看看";
  if (issue.startsWith("题图归属不符：")) return "题图可能放错了题目或选项，请核对";
  if (issue.startsWith("图文类型不符：")) return "这张图可能是文字或公式，请核对";
  // The pixel check's own wording names a cut and strokes brought in at once; it only means an edge crosses ink.
  const clauses = issue.replace(/裁框 [a-z、]+ 边穿过原稿的深色笔画，可能切断数字\/标签或带入相邻文字残笔；请对照原图将边界移到空白处，保留完整图形和刻度。/g, "")
    .split(/[，；。]/).filter(clause => !/未见|没有|未发现|并无|无明显/.test(clause)).join("；");
  const extra = /混入|带入|残笔|残片|残段|残字|多出/.test(clauses);
  const missing = /缺少|缺失|遗漏|截断|切断|裁掉|裁去|不完整|未包含|未显示|不可见/.test(clauses);
  return extra && missing ? "题图可能缺了一部分，也带进了旁边的内容，请核对"
    : extra ? "题图可能带进了旁边的内容，请核对" : missing ? "题图可能缺了一部分，请核对" : "题图可能没有裁好，请核对";
}

/** What a check found, in the words of someone looking at the paper. */
function concernReason(concern: string, textOf: (ref: string) => string | undefined): string {
  if (concern.startsWith(RECOGNITION_DOUBT)) return concern.slice(RECOGNITION_DOUBT.length).replace(CONCERN_REF, "").replace(CONCERN_PICTURE, "").trim();
  const passage = () => quoted(textOf(concern.match(CONCERN_REF)?.[0] ?? ""));
  const moved = movedTo(concern), from = concern.match(/属于第\s*(\S+?)\s*题(?:的小问\s*\((\S+?)\))?/);
  if (concern.includes("留在了题外")) return "没有整理成题目";
  // An answer whose number no question has: the question itself is what was not converted.
  if (concern.includes("文档里没有这道题")) return "文档里没有这道题，原稿上的题目可能没有转换出来";
  if (concern.includes("已保留在原答案位置待核对")) return "答案没有归到题目里";
  if (concern.includes("答案印了两遍")) return "原稿印了两遍答案，请核对";
  if (concern.includes("两处答案不一致")) return "原稿两处答案不一致，请核对";
  // Told at the question the passage went into, so it names where else it may belong.
  if (moved && /^\d+$/.test(moved) && from) return `${passage()}可能属于第 ${from[1]} 题${from[2] ? `的小问 (${from[2]})` : ""}，请核对`;
  if (moved) return `${passage()}放在了第 ${moved} ${/^\d+$/.test(moved) ? "题" : "小问"}，请核对`;
  const heading = concern.match(/是标题，不能放入(答案|解析)/)?.[1];
  if (heading) return `标题${passage()}放进了${heading}，请核对`;
  const unmarked = concern.match(/没有标为(答案|解析)/)?.[1];
  if (unmarked) return `${passage()}放进了${unmarked}，原稿没有这样标注`;
  if (concern.includes("没有题干")) return "没有题干，原稿里也没有这个空";
  if (concern.includes("引用配图")) return "题目提到图，这里没有图";
  if (concern.includes("不在任何题目中")) return "前面的材料没有和题目放在一起";
  if (concern.includes("尚未建立对应小题")) return "原稿有这个空，但没有对应的小题";
  if (concern.includes("没有对应答案或解析")) return "答案没有归到题目里";
  return "结构可能不对";
}

/** A finding without its paragraphs, numbers and part labels: the kind of doubt it is, whichever question it is about. */
export const concernKind = (concern: string) => concern.replace(/(?<![\w-])[\w-]*source_[\w-]+/g, "REF")
  .replace(/[（(]\s*[^（()）\s]{1,4}\s*[）)]/g, "(N)").replace(/\d+/g, "N");
/** In this many questions, one kind of structure doubt kept after checking the original is the program misreading the paper. */
const MISFIT_QUESTIONS = 3;

/** The questions and pages to point the teacher to, from what the program organized and what its checks still doubt. */
export function referenceFollowUp(input: PreparedImport, numbers: readonly (string | OrganizedQuestion)[], concerns: string[], pages: number[], service?: string, unplaced = false, doubts: readonly RuleDoubt[] = []): ImportFollowUp | undefined {
  const entries = referenceSourceEntries(input);
  const owner = new Map(entries.map(entry => [entry.ref, entry.questionNumber]));
  const printed = printedQuestions(entries);
  /**
   * `found`: what recognition doubts there, and in how many pictures or lines. `exact`: found by its paragraph, as a
   * question the program left as text is not in the document as one. `whole`: the doubt is about the question the
   * paragraph opens.
   */
  interface Place { question?: string; line?: Entry; reason?: string; found: Map<string, number>; picture?: string; exact?: boolean; whole?: boolean }
  const places = new Map<string, Place>();
  const placeOf = (number: string | undefined, line?: Entry) => {
    // Without its paragraph, a number says which question it is only where it is printed once.
    const own = line && printed.of.get(line.ref);
    const key = !number ? `ref:${line!.ref}` : own?.startsWith(`${number}#`) ? own : (printed.times.get(number) ?? 0) <= 1 ? `${number}#1` : number;
    let place = places.get(key);
    if (!place) places.set(key, place = { ...(number ? { question: number } : {}), found: new Map() });
    return place;
  };
  // The first finding about a question's structure speaks for the others, which are mostly the same thing seen again.
  const note = (number: string, reason: string, line?: Entry) => {
    if (!/^\d+$/.test(number)) return;
    const place = placeOf(number, line);
    if (!place.reason) { place.reason = reason; place.line = line ?? place.line; }
  };
  const keyLines = answerKeyLines(entries);
  const pageOfUnit = (unitId: string) => input.units.find(unit => unit.id === unitId)?.page;
  const byRef = new Map(entries.map(entry => [entry.ref, entry]));
  for (const { printed: misprint, expected, line } of misprintedAnswerNumbers(keyLines.map(entry => entry.text))) {
    note(expected, `原稿答案的题号印成了 ${misprint}，请核对这题和第 ${misprint} 题的答案`, keyLines[line]);
  }
  const questionsOf = (concern: string) => {
    // A recognition doubt is about its paragraph; the printed words it quotes may name other questions.
    if (concern.startsWith(RECOGNITION_DOUBT)) { const number = owner.get(concern.match(CONCERN_REF)?.[0] ?? ""); return number ? [number] : []; }
    const named = [...concern.matchAll(/第\s*(\d{1,3})(?:\s*[–～~-]\s*\d{1,3})?\s*[题空]/g)].map(match => match[1]);
    const owned = [...concern.matchAll(/(?<![\w-])[\w-]*source_[\w-]+/g)].flatMap(match => owner.get(match[0]) ?? []);
    // A passage put in another question is looked at there, once, rather than also at the number printed on it.
    const moved = movedTo(concern);
    return moved && /^\d+$/.test(moved) ? [moved] : named.length ? named : owned;
  };
  // A doubt about the program's own reading that the original answers the same way in question after question (each
  // "【小问1详解】" taken as another part) is a rule that does not fit this paper: the teacher is not sent to each of them.
  // The findings and their reasons stay in the conversion record.
  const spread = new Map<string, Set<string>>();
  for (const concern of concerns.filter(concern => concern.startsWith(STRUCTURE_DOUBT))) {
    const questions = spread.get(concernKind(concern)) ?? new Set<string>();
    questionsOf(concern).forEach(number => questions.add(number));
    spread.set(concernKind(concern), questions);
  }
  const misfit = (concern: string) => concern.startsWith(STRUCTURE_DOUBT) && (spread.get(concernKind(concern))?.size ?? 0) >= MISFIT_QUESTIONS;
  for (const concern of concerns.filter(concern => !misfit(concern))) {
    const line = byRef.get(concern.match(CONCERN_REF)?.[0] ?? ""), reason = concernReason(concern, ref => byRef.get(ref)?.text);
    if (concern.startsWith(RECOGNITION_DOUBT)) {
      // Each is something else to look at, in an example or explanation without a number as much as in a question.
      if (!line) continue;
      const number = questionsOf(concern).find(value => /^\d+$/.test(value)), place = placeOf(number, line);
      place.found.set(reason, (place.found.get(reason) ?? 0) + 1);
      place.line ??= line;
      place.picture ??= concern.match(CONCERN_PICTURE)?.[1];
      continue;
    }
    for (const number of questionsOf(concern)) note(number, reason, line);
  }
  for (const item of numbers) {
    if (typeof item === "string") note(item, "由程序整理，请核对");
    else note(item.number, "由程序整理，请核对", byRef.get(item.ref));
  }
  const doubted = new Set<string>();
  for (const doubt of doubts) {
    const line = byRef.get(doubt.ref);
    if (!line) continue;
    // A teacher's marker such as "例2" is no number to go to: its words are. A number doubted twice is two places.
    const number = doubt.number && /^\d+$/.test(doubt.number) ? doubt.number : undefined;
    const key = `ref:${line.ref}`, again = !!number && doubted.has(number);
    if (number) doubted.add(number);
    let place = number && !again ? placeOf(number, line) : places.get(key);
    if (!place) places.set(key, place = { ...(number ? { question: number } : {}), found: new Map() });
    if (!place.reason) { place.reason = doubt.reason; place.line = line; place.whole = doubt.whole; }
    place.exact = true;
  }
  // A structure doubt that names no question gives the teacher nothing to look at, so it raises no notice by itself.
  if (!places.size && !pages.length && !service && !unplaced) return undefined;
  // A label printed under every question ("【小问1详解】") would always find its first copy in the original.
  const printedTimes = new Map<string, number>();
  for (const entry of entries) { const text = searchableText(entry.text); if (text) printedTimes.set(text, (printedTimes.get(text) ?? 0) + 1); }
  const once = (entry?: Entry) => { const text = entry && searchableText(entry.text); return text && printedTimes.get(text) === 1 ? text : undefined; };
  const locate = ({ question: number, line: known, exact: byParagraph }: Place) => {
    const times = number ? printed.times.get(number) ?? 0 : 0;
    const line = known ?? (number && times <= 1 ? entries.find(entry => entry.questionNumber === number) : undefined);
    const page = line && pageOfUnit(line.unitId);
    // A number that comes again, in this part or another, and a place without one are told apart by the paragraph.
    const exact = line && (!number || times > 1 || input.part || byParagraph) ? { nodeId: line.ref } : {};
    if (line && !number) {
      // The words just before a picture say where it is, as in "例 5 看图 2-3".
      const at = entries.indexOf(line), near = entries.slice(Math.max(0, at - 6), at + 1).reverse().find(entry => entry.unitId === line.unitId && searchableText(entry.text));
      const sourceText = near && searchableText(near.text);
      return { ...(page ? { page } : {}), ...(sourceText ? { sourceText } : {}), ...exact };
    }
    if (!line || page) return { ...(page ? { page } : {}), ...exact };
    // The line itself if its words are printed only there, else the next such line of the same question, else its first line.
    const at = entries.indexOf(line), owner = line.questionNumber;
    const following = entries.slice(at, at + 12).filter((entry, index) => !index || entry.questionNumber === owner);
    const sourceText = following.map(once).find(Boolean) ?? once(entries.find(entry => entry.questionNumber === number)) ?? searchableText(line.text);
    return { ...(sourceText ? { sourceText } : {}), ...exact };
  };
  const list = [...new Set([...places.values()].flatMap(place => place.question ?? []))];
  const items: ImportFollowUpItem[] = [
    ...[...places.values()].map(place => {
      const found = [...place.found].map(([reason, count]) => count > 1 && reason.startsWith("题图") ? `${count} 张${reason}` : reason);
      const at = locate(place);
      return { ...(place.question ? { question: place.question } : {}), ...at, ...("nodeId" in at && place.picture && !place.reason ? { assetId: place.picture } : {}),
        ...("nodeId" in at && place.whole ? { whole: true } : {}), reason: joinFollowUpReasons([...(place.reason ? [place.reason] : []), ...found]) };
    }),
    ...pages.map(page => ({ page, reason: "保留为原图" }))
  ];
  return { questions: list, pages, items, ...(service ? { service } : {}), ...(numbers.length || pages.length || unplaced ? { rerun: true } : {}) };
}
