import { CHALKLEE_NOTE_MAX_LENGTH, chalkLeeNumberStart } from "@chalklee/format";
import { chalkLeeNumberKeepingStart, chalkLeeNumberWithStart } from "./numbering";

/**
 * 合成一道题 and 拆开: how a teacher redraws where one question ends, for a paper whose questions share
 * material, as 上海 papers print a passage, a flow chart or a diagram and then questions 7–11 on it, numbered
 * on from the paper. One question of several is a group whose subquestions keep the paper's numbers (`continue`).
 * Both work on the document as it is saved, where each subquestion holds its own answer and analysis.
 */

/** What a question's stem or a group's material holds. */
export const CHALKLEE_QUESTION_CONTENT_BLOCKS: ReadonlySet<string> = new Set(["paragraph", "image", "graphic", "blockMath", "table", "answerLines"]);

export type ChalkLeeGroupingBlock = { type: string; attrs?: Record<string, unknown>; content?: ChalkLeeGroupingBlock[]; [key: string]: unknown };

export interface ChalkLeeGroupingOptions {
  createId(): string;
  /** How the paper names a question or group, as 第 7 题, for a reason and before a note it passes on. */
  label?(block: ChalkLeeGroupingBlock): string | null;
}

const isQuestion = (block: ChalkLeeGroupingBlock) => block.type === "question" || block.type === "questionGroup";
const isEmptyLine = (block: ChalkLeeGroupingBlock) => block.type === "paragraph" && !block.content?.length;
const partOf = (node: ChalkLeeGroupingBlock, type: string) => node.content?.find(child => child.type === type);
const continuesNumbers = (group: ChalkLeeGroupingBlock) => (group.attrs?.number as { mode?: string } | undefined)?.mode === "continue";
const sharesOptions = (group: ChalkLeeGroupingBlock) => Boolean(partOf(group, "optionGroup")?.content?.length);
const fallbackLabel = (block: ChalkLeeGroupingBlock) => {
  const number = block.attrs?.number as { mode?: string; label?: string } | undefined;
  const label = number?.mode === "fixed" ? number.label?.trim().replace(/^[（(]\s*(.+?)\s*[)）]$/, "$1").replace(/(.)[.．、]$/, "$1") : "";
  return label ? `第 ${label} 题` : block.type === "questionGroup" ? "这道题组" : "这道题";
};

/** Without the empty lines at either end. */
function trimmed(blocks: readonly ChalkLeeGroupingBlock[]) {
  let start = 0, end = blocks.length;
  while (start < end && isEmptyLine(blocks[start])) start++;
  while (end > start && isEmptyLine(blocks[end - 1])) end--;
  return blocks.slice(start, end);
}

function noteOf(block: ChalkLeeGroupingBlock) {
  const note = block.attrs?.note;
  return typeof note === "string" && note.trim() ? note.trim() : null;
}

const joinNotes = (notes: readonly string[]) => notes.join("\n").slice(0, CHALKLEE_NOTE_MAX_LENGTH).trimEnd();

function withNote(attrs: Record<string, unknown>, notes: readonly string[]) {
  const next = { ...attrs };
  if (notes.length) next.note = joinNotes(notes);
  else delete next.note;
  return next;
}

/** Puts `blocks` before what a stem (or material) already says; an empty stem gives up its empty lines. */
function prepend(region: ChalkLeeGroupingBlock, blocks: readonly ChalkLeeGroupingBlock[]) {
  if (!blocks.length) return;
  const own = region.content ?? [];
  region.content = [...blocks, ...(own.every(isEmptyLine) ? [] : own)];
}

/** Adds what one region says after what another of its kind says, making the region when the node has none. */
function appendRegion(node: ChalkLeeGroupingBlock, type: "questionAnswer" | "questionAnalysis", blocks: readonly ChalkLeeGroupingBlock[], createId: () => string, before = false) {
  if (!blocks.length) return;
  const content = node.content ?? (node.content = []);
  const existing = content.find(child => child.type === type);
  if (existing) {
    existing.content = before ? [...blocks, ...(existing.content ?? [])] : [...(existing.content ?? []), ...blocks];
    return;
  }
  const region = { type, attrs: { id: createId() }, content: [...blocks] };
  // An answer comes before an analysis, both after the stem, options and subquestions.
  const analysis = content.findIndex(child => child.type === "questionAnalysis");
  if (type === "questionAnswer" && analysis >= 0) content.splice(analysis, 0, region);
  else content.push(region);
}

export type ChalkLeeMergeResult = { group: ChalkLeeGroupingBlock } | { reason: string };

/**
 * 合成一道题: blocks that follow one another in the body or a box, ending with a question, become one group.
 * What comes before the first question is the group's material; whatever lies between two questions goes at the
 * start of the later one's stem for paper-wide numbering, or stands on its own between numbered parts. The questions become subquestions with the numbers
 * they had; a note of theirs passes to the group after their name, as a subquestion has none. Questions numbered
 * (1)(2)(3) are the parts of one question, which takes a number of its own: the one its material opens with, or the next.
 *
 * A group that continues the paper's numbers gives up its own place: the first among the blocks is the one the
 * others join, keeping its id, answer and analysis; a later one's material goes before its first subquestion and
 * its answer and analysis after the first one's. A group whose subquestions are numbered on their own, (1)(2), or
 * that shares options among them, can only take material before it, as one question cannot hold another.
 */
export function chalkLeeMergeQuestions(blocks: readonly ChalkLeeGroupingBlock[], options: ChalkLeeGroupingOptions): ChalkLeeMergeResult {
  const label = (block: ChalkLeeGroupingBlock) => options.label?.(block) ?? fallbackLabel(block);
  const first = blocks.findIndex(isQuestion);
  if (first < 0) return { reason: "选中的内容里没有题目" };
  if (!isQuestion(blocks[blocks.length - 1])) return { reason: "合成的一道题要以题目结尾" };
  const other = blocks.find(block => !isQuestion(block) && !CHALKLEE_QUESTION_CONTENT_BLOCKS.has(block.type));
  if (other) return { reason: other.type === "heading" ? "标题不能放进题目，请只选材料和题目" : "选中的内容里有不能放进题目的部分" };
  const material = trimmed(blocks.slice(0, first)).map(block => structuredClone(block));
  const questions = blocks.filter(isQuestion);
  if (questions.length === 1 && !material.length) {
    return { reason: questions[0].type === "questionGroup" ? "这已经是一道题" : "请连同前面的材料或后面的题一起选中" };
  }
  // Material before one group, whatever its subquestions, goes before its own.
  if (questions.length === 1) {
    const group = structuredClone(questions[0]);
    if (group.type === "question") return { group: startingAs(makeGroup([group], material, options.createId, label), questions[0]) };
    const own = partOf(group, "questionMaterial");
    if (own) prepend(own, material);
    else group.content = [{ type: "questionMaterial", attrs: { id: options.createId() }, content: material }, ...(group.content ?? [])];
    return { group };
  }
  for (const question of questions) {
    if (question.type !== "questionGroup") continue;
    if (!continuesNumbers(question)) return { reason: `${label(question)}有自己的小题，不能再并进一道题` };
    if (sharesOptions(question)) return { reason: `${label(question)}的小题共用选项，不能再并进一道题` };
  }
  const numberedParts = areParts(questions);
  const base = blocks[first].type === "questionGroup" ? structuredClone(blocks[first]) : null;
  const subquestions: ChalkLeeGroupingBlock[] = [];
  const notes: string[] = [];
  const tags = new Set<string>(Array.isArray(base?.attrs?.tags) ? base!.attrs!.tags as string[] : []);
  const answers: ChalkLeeGroupingBlock[] = [], analyses: ChalkLeeGroupingBlock[] = [];
  let between: ChalkLeeGroupingBlock[] = [];
  for (const block of blocks.slice(first)) {
    if (!isQuestion(block)) { between.push(structuredClone(block)); continue; }
    const loose = trimmed(between);
    between = [];
    if (block === blocks[first] && base) {
      subquestions.push(...(partOf(base, "subQuestionList")?.content ?? []));
      continue;
    }
    if (block.type === "question") {
      const question = structuredClone(block);
      const stem = partOf(question, "questionStem");
      if (numberedParts && loose.length) subquestions.push({ type: "questionMaterial", attrs: { id: options.createId() }, content: loose });
      else if (stem) prepend(stem, loose);
      const note = noteOf(question);
      if (note) notes.push(`${label(block)}：${note}`);
      question.attrs = withNote(question.attrs ?? {}, []);
      subquestions.push(question);
      continue;
    }
    const group = structuredClone(block);
    const own = partOf(group, "subQuestionList")?.content ?? [];
    const firstStem = own[0] && partOf(own[0], "questionStem");
    const introduction = [...loose, ...trimmed(partOf(group, "questionMaterial")?.content ?? [])];
    if (firstStem) prepend(firstStem, introduction);
    else if (introduction.length) subquestions.push({ type: "questionMaterial", attrs: { id: options.createId() }, content: introduction });
    answers.push(...(partOf(group, "questionAnswer")?.content ?? []));
    analyses.push(...(partOf(group, "questionAnalysis")?.content ?? []));
    const note = noteOf(group);
    if (note) notes.push(`${label(block)}：${note}`);
    if (Array.isArray(group.attrs?.tags)) for (const tag of group.attrs!.tags as string[]) tags.add(tag);
    subquestions.push(...own);
  }
  const group = base ?? makeGroup(subquestions, material, options.createId, label);
  if (base) {
    const ownMaterial = partOf(base, "questionMaterial");
    if (ownMaterial) prepend(ownMaterial, material);
    const list = partOf(base, "subQuestionList");
    if (list) list.content = subquestions;
  }
  appendRegion(group, "questionAnswer", answers, options.createId);
  appendRegion(group, "questionAnalysis", analyses, options.createId);
  group.attrs = withNote({ ...group.attrs, ...(tags.size ? { tags: [...tags] } : {}) }, [...(noteOf(group) ? [noteOf(group)!] : []), ...notes]);
  return { group: startingAs(group, questions[0]) };
}

/** The group with the paper's numbers beginning again at it as they did at the first question it was made of. */
function startingAs(group: ChalkLeeGroupingBlock, first: ChalkLeeGroupingBlock) {
  for (const question of partOf(group, "subQuestionList")?.content ?? []) {
    if (chalkLeeNumberStart(question.attrs?.number) !== null) question.attrs = { ...question.attrs, number: chalkLeeNumberWithStart(question.attrs!.number, null) };
  }
  group.attrs = { ...group.attrs, number: chalkLeeNumberKeepingStart(group.attrs!.number as object, first.attrs?.number) };
  return group;
}

/** Whether questions are numbered (1), (2), (3)… from the first, as the parts of one question are. */
function areParts(questions: readonly ChalkLeeGroupingBlock[]) {
  return questions.every((question, index) => {
    const number = question.attrs?.number as { mode?: string; label?: string } | undefined;
    return number?.mode === "fixed" && number.label?.trim().match(/^[（(]\s*(\d{1,2})\s*[)）]$/)?.[1] === String(index + 1);
  });
}

/** The number written at the start of a question's material, as in "15. 如图", taken out of its words; automatic without one. */
function takeNumber(material: readonly ChalkLeeGroupingBlock[]) {
  const first = material[0]?.type === "paragraph" ? material[0].content?.[0] : undefined;
  const written = first?.type === "text" ? String(first.text).match(/^\s*(\d{1,3})\s*[.．、](?!\d)\s*/) : null;
  if (!written || String(first!.text).length === written[0].length && material[0].content!.length === 1) return { mode: "auto" };
  if (String(first!.text).length === written[0].length) material[0].content!.shift();
  else first!.text = String(first!.text).slice(written[0].length);
  return { mode: "fixed", label: written[1] };
}

/** A new group of `questions` under `material`, their notes passed on to it. */
function makeGroup(questions: ChalkLeeGroupingBlock[], material: ChalkLeeGroupingBlock[], createId: () => string, label: (block: ChalkLeeGroupingBlock) => string): ChalkLeeGroupingBlock {
  const notes: string[] = [];
  const subquestions = questions.map(question => {
    const note = noteOf(question);
    if (!note) return question;
    notes.push(`${label(question)}：${note}`);
    return { ...question, attrs: withNote(question.attrs ?? {}, []) };
  });
  return {
    type: "questionGroup",
    attrs: withNote({ id: createId(), number: areParts(questions.filter(isQuestion)) ? takeNumber(material) : { mode: "continue" } }, notes),
    content: [
      { type: "questionMaterial", attrs: { id: createId() }, content: material.length ? material : [{ type: "paragraph", attrs: { id: createId() } }] },
      { type: "subQuestionList", attrs: { id: createId() }, content: subquestions }
    ]
  };
}

/**
 * Whether 拆开 can take a group apart: only one whose subquestions continue the paper's numbers, as questions that
 * share material do. One with subquestions numbered (1)(2) is a single question in parts, and shared options
 * (七选五, matching) belong to every subquestion at once.
 */
export function chalkLeeCanSplitGroup(group: ChalkLeeGroupingBlock) {
  return group.type === "questionGroup" && continuesNumbers(group) && !sharesOptions(group)
    && Boolean(partOf(group, "subQuestionList")?.content?.length);
}

export type ChalkLeeSplitResult = { blocks: ChalkLeeGroupingBlock[] } | { reason: string };

/**
 * 拆开: the group's material stays where it was as ordinary blocks and its subquestions become questions of their
 * own, numbered as they were. Its answer and analysis go before its first subquestion's, its note to the first
 * subquestion, and its tags and difficulty to each subquestion, which they described.
 */
export function chalkLeeSplitQuestionGroup(group: ChalkLeeGroupingBlock, options: ChalkLeeGroupingOptions): ChalkLeeSplitResult {
  if (group.type !== "questionGroup") return { reason: "这不是题组" };
  if (sharesOptions(group)) return { reason: "这道题的小题共用选项，不能拆开" };
  if (!continuesNumbers(group)) return { reason: "这道题的小题按 (1)(2) 编号，是一道题的几问，不能拆开" };
  const items = structuredClone(partOf(group, "subQuestionList")?.content ?? []);
  const subquestions = items.filter(isQuestion);
  if (!subquestions.length) return { reason: "这道题组没有小题" };
  const groupTags = Array.isArray(group.attrs?.tags) ? group.attrs!.tags as string[] : [];
  const difficulty = group.attrs?.difficulty;
  for (const question of subquestions) {
    const attrs = { ...question.attrs };
    if (groupTags.length) attrs.tags = [...new Set([...(Array.isArray(attrs.tags) ? attrs.tags as string[] : []), ...groupTags])];
    if (difficulty != null && attrs.difficulty == null) attrs.difficulty = difficulty;
    question.attrs = attrs;
  }
  const first = subquestions[0];
  if (chalkLeeNumberStart(group.attrs?.number) !== null) first.attrs = { ...first.attrs, number: chalkLeeNumberKeepingStart((first.attrs?.number ?? { mode: "auto" }) as object, group.attrs!.number) };
  appendRegion(first, "questionAnswer", structuredClone(partOf(group, "questionAnswer")?.content ?? []), options.createId, true);
  appendRegion(first, "questionAnalysis", structuredClone(partOf(group, "questionAnalysis")?.content ?? []), options.createId, true);
  const note = noteOf(group);
  if (note) first.attrs = withNote(first.attrs ?? {}, [note, ...(noteOf(first) ? [noteOf(first)!] : [])]);
  return { blocks: [...trimmed(structuredClone(partOf(group, "questionMaterial")?.content ?? [])), ...items.flatMap(item => item.type === "questionMaterial" ? item.content ?? [] : [item])] };
}
