import type { JSONContent } from "@tiptap/core";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { chineseNumber, normalizeImportNumber } from "../../../shared/conversion/answerSource";
import { waitingAnswerPart } from "../../../shared/conversion/waitingAnswer";
import { wordAnalysisRegionLabel, wordAnswerLabel } from "../../../shared/conversion/wordSource";
import {
  blankBlock, changeQuestion, chalkLeeWaitingAnswers, keepingCaret, nameOf, opening, ownerOf, PART_ORDER, questionIn, settle, topQuestions, waitingPieces, type ChalkLeeSolutionPart
} from "./answerPlacing";
import { chalkLeeContentPreviewParts } from "./extensions/authoringShared";
import {
  BLANK, chalkLeeLineText, emptyPart, isEmptyLine, isPlain, KEY_TITLE, pieceBuilder, questionStart, readLines, readQuestion, readWhole, trimmedPiece,
  type ChalkLeeWordLine, type ChalkLeeWordPiece, type Reading, type Section
} from "./questionMarking";
import { chalkLeeQuestionNames, chalkLeeQuestionShownLabels } from "./questionNames";

/**
 * 放进题目: words that belong to a question and stand outside it, in another one or in the wrong part of theirs, put into
 * the question the teacher picks from a list, as its 题干, 答案 or 解析. The words are moved, not written again, and what
 * the question has already is added to, never replaced.
 */

/** 题干 is a group's 材料 too, and takes the options among the words. */
export type ChalkLeePutPart = "stem" | ChalkLeeSolutionPart;
export const CHALKLEE_PUT_PARTS: readonly ChalkLeePutPart[] = ["stem", "questionAnswer", "questionAnalysis"];

const newId = () => `node_${crypto.randomUUID()}`;
const isQuestion = (node: ProseMirrorNode | null | undefined) => node?.type.name === "question" || node?.type.name === "questionGroup";
/** The parts of a question lines can be taken from. */
const REGIONS = new Set(["questionStem", "questionMaterial", "option", "questionAnswer", "questionAnalysis"]);
const SOLUTIONS = new Set(["questionAnswer", "questionAnalysis"]);

/** The words to put into a question, and how they leave where they are. */
export interface ChalkLeePutWords {
  lines: readonly ChalkLeeWordLine[];
  /** Where they start. */
  near: number;
  /** What is taken, to show on the paper: whole blocks, or part of a line. */
  taken: ReadonlyArray<{ from: number; to: number; whole: boolean }>;
  /** The question they are in, their part of it, and where the caret goes as they leave; null for words of the paper. */
  inside: { topId: string; id: string; part: ChalkLeePutPart; caret: number } | null;
  /** The lines 第 3 题答案（待关联） among them, and the question they name. */
  waiting: ReadonlyArray<{ id: string; path: readonly string[] }>;
  take(transaction: Transaction): void;
}

/** Blocks standing one after another in the paper, a frame or one part of a question, the first and last perhaps cut. */
interface Taken { blocks: ReadonlyArray<{ node: ProseMirrorNode; position: number }>; from: number; to: number }

/**
 * The words selected, as they are: an end of the selection inside a line cuts it there. With only the caret, its line, and
 * a table the caret is in; a line the selection only touches at its edge is not of it.
 */
function takenBlocks(state: EditorState): Taken | null {
  const { selection, doc } = state, { $from, $to } = selection;
  let depth = $from.sharedDepth($to.pos);
  // The caret's own line, and a table or list it is in, are blocks of what holds them.
  while (depth > 0 && !REGIONS.has($from.node(depth).type.name) && $from.node(depth).type.name !== "box") depth--;
  const parent = $from.node(depth), contentStart = depth ? $from.start(depth) : 0;
  const at = (index: number) => { let position = contentStart; for (let child = 0; child < index; child++) position += parent.child(child).nodeSize; return position; };
  let first = $from.index(depth), last = $to.depth === depth ? $to.index(depth) - 1 : $to.index(depth);
  if (last > first) {
    const inside = Selection.findFrom(doc.resolve(at(last)), 1, true);
    if (inside && $to.pos <= inside.from) last--;
  }
  if (first < last) {
    const inside = Selection.findFrom(doc.resolve(at(first + 1)), -1, true);
    if (inside && $from.pos >= inside.from) first++;
  }
  // Selected from the end of a question's own words on, only what follows it is meant.
  if (first < last && isQuestion(parent.child(first))) first++;
  if (last < first || last >= parent.childCount) return null;
  const blocks = Array.from({ length: last - first + 1 }, (_, index) => ({ node: parent.child(first + index), position: at(first + index) }));
  if (!blocks.every(({ node }) => isPlain(node) && node.type.name !== "answerLines")) return null;
  const cutting = !selection.empty, head = blocks[0], tail = blocks[blocks.length - 1];
  const from = cutting && $from.parent === head.node ? $from.parentOffset : 0;
  const to = cutting && $to.parent === tail.node ? $to.parentOffset : tail.node.content.size;
  return { blocks, from, to };
}

/** What a line keeps when its words from `from` to `to` go, with no blank space left at the cut; null for nothing. */
function remainder(node: ProseMirrorNode, from: number, to: number) {
  const words = chalkLeeLineText(node), blank = (at: number) => BLANK.test(words[at] ?? ""), size = words.length;
  const both = Boolean(words.slice(0, from).trim() && words.slice(to).trim());
  if (!both) while (from > 0 && blank(from - 1)) from--;
  if (!both || blank(from - 1)) while (to < size && blank(to)) to++;
  const rest = node.content.cut(0, from).append(to < size ? node.content.cut(to) : Fragment.empty);
  return rest.size ? { node: node.copy(rest), at: from } : null;
}

function wordsOf(doc: ProseMirrorNode, { blocks, from, to }: Taken): ChalkLeePutWords | null {
  const head = blocks[0], tail = blocks[blocks.length - 1], $head = doc.resolve(head.position), { parent } = $head;
  const cuts = blocks.map(({ node }, index) => {
    const start = index === 0 ? from : 0, end = index === blocks.length - 1 ? to : node.content.size, piece = node.isTextblock && (start > 0 || end < node.content.size) ? trimmedPiece(index, chalkLeeLineText(node), start, end) : null;
    return piece ? { start: piece.from!, end: piece.to! } : { start, end };
  });
  // What stays of the lines cut keeps their ids; the words taken from them are lines of their own.
  const left: ProseMirrorNode[] = [], whole: boolean[] = [];
  let caret: number | null = null;
  const lines = readLines(blocks.map(({ node, position }, index) => {
    const { start, end } = cuts[index], stays = node.isTextblock && (start > 0 || end < node.content.size) ? remainder(node, start, end) : null;
    whole.push(!stays);
    if (!stays) return node;
    left.push(stays.node);
    caret ??= position + 1 + stays.at;
    return node.type.create({ ...node.attrs, id: newId() }, node.content.cut(start, end), node.marks);
  }));
  if (!lines.some(line => !isEmptyLine(line) && !line.waiting && !line.waitingPart)) return null;
  const words = {
    lines, near: head.position,
    taken: blocks.map(({ node, position }, index) => whole[index] ? { from: position, to: position + node.nodeSize, whole: true }
      : { from: position + 1 + cuts[index].start, to: position + 1 + cuts[index].end, whole: false }),
    waiting: blocks.flatMap(({ node }, index) => lines[index].waiting ? [{ id: String(node.attrs.id), path: lines[index].waiting! }] : [])
  };
  if (!REGIONS.has(parent.type.name)) {
    const start = head.position, end = tail.position + tail.node.nodeSize;
    return { ...words, inside: null, take: transaction => {
      transaction.replaceWith(start, end, !left.length && end - start >= parent.content.size ? [doc.type.schema.nodes.paragraph.create({ id: newId() })] : left);
    } };
  }
  // A stem or an option is never left with nothing.
  const solution = SOLUTIONS.has(parent.type.name);
  if (!blocks.every(({ node }) => typeof node.attrs.id === "string") || !solution && !left.length && blocks.length === parent.childCount) return null;
  let id: string | null = null, topId = "", start = 0;
  for (let up = $head.depth; up > 0; up--) {
    const node = $head.node(up);
    if (node.type.name === "questionSolution") id ??= String(node.attrs.questionId);
    if (!isQuestion(node)) continue;
    id ??= String(node.attrs.id);
    topId = String(node.attrs.id);
    start = $head.before(up);
  }
  if (!id) return null;
  if (caret === null) {
    const before = Selection.findFrom($head, -1, true);
    caret = before && before.from > start ? before.from : Selection.near(doc.resolve(tail.position + tail.node.nodeSize), 1).from;
  }
  const stays = new Map(blocks.map(({ node }) => [String(node.attrs.id), [] as JSONContent[]]));
  for (const node of left) stays.get(String(node.attrs.id))!.push(node.toJSON() as JSONContent);
  return { ...words, inside: { topId, id, part: solution ? parent.type.name as ChalkLeeSolutionPart : "stem", caret },
    take: transaction => { changeQuestion(transaction, topId, saved => replaceLines(saved, stays)); } };
}

/** Puts what stays in place of the lines with these ids; an answer or analysis left with none goes. */
function replaceLines(node: JSONContent, stays: ReadonlyMap<string, JSONContent[]>) {
  node.content = node.content?.flatMap(child => {
    const left = stays.get(String(child.attrs?.id));
    if (left) return left;
    const had = child.content?.length;
    replaceLines(child, stays);
    return had && !child.content!.length && SOLUTIONS.has(child.type!) ? [] : [child];
  });
}

/** An answer a conversion left waiting, with its line. */
function waitingBlocks(doc: ProseMirrorNode, id: string): Taken | null {
  const answer = chalkLeeWaitingAnswers(doc).find(item => item.id === id);
  if (!answer) return null;
  const $from = doc.resolve(answer.from), blocks: Array<Taken["blocks"][number]> = [];
  for (let index = $from.index(), position = answer.from; position < answer.to; index++) {
    const node = $from.parent.child(index);
    blocks.push({ node, position });
    position += node.nodeSize;
  }
  return { blocks, from: 0, to: blocks[blocks.length - 1].node.content.size };
}

/** The tag asks again whenever the paper moves, while the selection stands. */
const wordsByDoc = new WeakMap<ProseMirrorNode, { selection: Selection; words: ChalkLeePutWords | null }>();

/**
 * The words 放进题目 would put into a question: those selected, the caret's line, or the answer a conversion left waiting
 * under the line `waiting`. Null where the paper has no question, or for what cannot be taken: questions, words of two
 * parts of one, all a stem has.
 */
export function chalkLeePutWords(state: EditorState, waiting?: string): ChalkLeePutWords | null {
  if (!topQuestions(state.doc).length) return null;
  const read = (taken: Taken | null) => taken && wordsOf(state.doc, taken);
  if (waiting !== undefined) return read(waitingBlocks(state.doc, waiting));
  const cached = wordsByDoc.get(state.doc);
  if (cached?.selection.eq(state.selection)) return cached.words;
  const taken = read(takenBlocks(state));
  // 【答案】 alone has nothing to put.
  const words = taken && partsRead(readWords(taken, null, "stem")).size ? taken : null;
  wordsByDoc.set(state.doc, { selection: state.selection, words });
  return words;
}

/** Whether 放进题目 has words to put now; null where the paper has no question to put them in. */
export const chalkLeeCanPut = (state: EditorState): boolean | null => topQuestions(state.doc).length ? chalkLeePutWords(state) !== null : null;

/** Whether what is selected, a picture or table, stands outside every question and can go into one. */
export const chalkLeeCanPutLoose = (state: EditorState): boolean => chalkLeePutWords(state)?.inside === null;

/* The questions to choose from */

export interface ChalkLeePutPlace {
  id: string;
  topId: string;
  position: number;
  /** As the paper prints it: 第 3 题, 例1, in a group （2）; empty for a question with no number. */
  label: string;
  /** Its first words, formulas apart. */
  words: ReturnType<typeof chalkLeeContentPreviewParts>;
  /** The title it is under. */
  section: string;
  /** Whether it is a part of the group above it. */
  part: boolean;
  /** The parts that hold something already. */
  has: ReadonlySet<ChalkLeeSolutionPart>;
  key: Key;
}

/** A number as it is looked for: 例1 and 【例 1】 are 例, 1; 变式1-2 is 变式, 1, 2; the second part of 第 3 题 is 3, 2. */
interface Key { kind: string; numbers: readonly number[] }

const NUMERALS = "[一二三四五六七八九十百]+";
/** 例一, 第十二题: a number written in characters, which 一元二次 is not. */
const WRITTEN = new RegExp(`^((?:第|\\p{L}{0,4}?))(${NUMERALS})(小?题)?$`, "u");

function keyOf(label: string): Key {
  const words = label.normalize("NFKC").replace(/[【】[\]〔〕〖〗\s]/gu, "").replace(WRITTEN, (all, name: string, number: string) => `${name}${chineseNumber(number) ?? number}`)
    .replace(/^第(?=.*\d)/u, "").replace(/小?题$/u, "").toLowerCase();
  return { kind: words.replace(/\d.*$/su, "").replace(/[^\p{L}]/gu, ""), numbers: [...words.matchAll(/\d+/gu)].map(([number]) => Number(number)) };
}
/** Whether what is typed reads as a number, 12, 例3, 变式1-2, 3(2), and not as words with one in them. */
const asNumber = (typed: string) => !/\d\s*\p{L}/u.test(typed.normalize("NFKC").replace(/[第小题]/gu, ""));

const placesByDoc = new WeakMap<ProseMirrorNode, readonly ChalkLeePutPlace[]>();

/** Every question of the paper, in order, each part of a group under it. */
export function chalkLeePutPlaces(doc: ProseMirrorNode): readonly ChalkLeePutPlace[] {
  const cached = placesByDoc.get(doc);
  if (cached) return cached;
  const names = chalkLeeQuestionNames(doc), labels = chalkLeeQuestionShownLabels(doc), sections = sectionsOf(doc), places: ChalkLeePutPlace[] = [];
  for (const { node, position } of topQuestions(doc)) {
    const topId = String(node.attrs.id), section = sections.get(topId) ?? "", has = solutionsOf(node);
    const add = (question: ProseMirrorNode, label: string, key: Key, part: boolean) => places.push({
      id: String(question.attrs.id), topId, position, label, words: chalkLeeContentPreviewParts(question.firstChild!).slice(0, 12), section, part, has: has.get(String(question.attrs.id)) ?? new Set(), key
    });
    const name = names.get(topId) ?? "", label = name === "题目" || name === "题组" ? "" : name, key = keyOf(label), continues = node.attrs.number?.mode === "continue";
    add(node, label, key, false);
    node.forEach(list => {
      if (list.type.name === "subQuestionList") list.forEach(part => {
        if (part.type.name !== "question") return;
        const own = labels.get(String(part.attrs.id)) ?? "";
        if (continues) { const shown = names.get(String(part.attrs.id)) ?? ""; add(part, shown === "题目" ? "" : shown, keyOf(shown), true); }
        else add(part, /^\d+$/u.test(own) ? `（${own}）` : own, { kind: key.kind, numbers: [...key.numbers, ...keyOf(own).numbers] }, true);
      });
    });
  }
  placesByDoc.set(doc, places);
  return places;
}

/** The parts of each question's solution that hold something, by its id; a group's parts have theirs under the group. */
function solutionsOf(node: ProseMirrorNode) {
  const found = new Map<string, Set<ChalkLeeSolutionPart>>();
  const read = (parent: ProseMirrorNode, id: string) => parent.forEach(child => {
    if (SOLUTIONS.has(child.type.name)) { if (!emptyPart(child)) found.set(id, (found.get(id) ?? new Set()).add(child.type.name as ChalkLeeSolutionPart)); }
    else if (child.type.name === "questionSolution") read(child, String(child.attrs.questionId));
    else if (child.type.name === "subQuestionList") child.forEach(part => read(part, String(part.attrs.id)));
  });
  read(node, String(node.attrs.id));
  return found;
}

/** The title each question is under. One that two parts of the paper have is written after the title over it: 第一讲 例题. */
function sectionsOf(doc: ProseMirrorNode) {
  const found = new Map<string, readonly string[]>(), counts = new Map<string, Set<string>>();
  let path: Array<{ level: number; words: string }> = [];
  const read = (node: ProseMirrorNode) => {
    if (isQuestion(node)) { found.set(String(node.attrs.id), path.map(({ words }) => words)); return; }
    if (!node.isTextblock || !node.content.size) return;
    const [line] = readLines([node]);
    if (!line.title || line.waiting) return;
    // A title printed as a plain line, 二、填空题, is under any heading.
    const level = node.type.name === "heading" ? Number(node.attrs.level) || 1 : 9;
    path = [...path.filter(title => title.level < level), { level, words: chalkLeeContentPreviewParts(node).map(({ text }) => text).join("").trim() }];
    const { words } = path[path.length - 1], over = counts.get(words) ?? new Set();
    counts.set(words, over.add(path.slice(0, -1).map(title => title.words).join("\n")));
  };
  doc.forEach(node => { if (node.type.name === "box") node.forEach(read); else read(node); });
  return new Map([...found].map(([id, titles]) => {
    const last = titles[titles.length - 1] ?? "";
    return [id, titles.length > 1 && (counts.get(last)?.size ?? 0) > 1 ? `${titles[titles.length - 2]} ${last}` : last] as const;
  }));
}

const plainWords = (text: string) => text.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();
const isPrefix = (part: readonly number[], whole: readonly number[]) => part.length <= whole.length && part.every((number, index) => number === whole[index]);

/**
 * The questions what the teacher types finds: by number, however it is written (1, 例1, 【例 1】, 例题一, 变式1-2, 3(2)), or by
 * words they open with; and the best of them, the one nearest the words where several are as good.
 */
export function chalkLeeFindPlaces(places: readonly ChalkLeePutPlace[], typed: string, nearest: string | null): { found: readonly ChalkLeePutPlace[]; best: string | null } {
  const words = plainWords(typed);
  if (!words) return { found: places, best: nearest };
  const key = asNumber(typed) ? keyOf(typed) : { kind: "", numbers: [] }, alike = (kind: string) => !key.kind || Boolean(kind) && (kind.startsWith(key.kind) || key.kind.startsWith(kind));
  let found = places.filter(place => (key.numbers.length || key.kind) && alike(place.key.kind) && isPrefix(key.numbers, place.key.numbers));
  // A number finds questions by their words only where no question has it.
  if (!key.numbers.length || !found.length) {
    const said = new Set(places.filter(place => plainWords(place.words.map(({ text }) => text).join("")).includes(words)));
    // A number in the stem is useful for searching, but cannot identify whose answer this is.
    if (key.numbers.length) return { found: [...said], best: null };
    const numbered = new Set(found);
    found = places.filter(place => numbered.has(place) || said.has(place));
  }
  const exact = found.filter(place => place.key.kind === key.kind && place.key.numbers.length === key.numbers.length);
  const good = exact.length ? exact : found, before = places.findIndex(({ id }) => id === nearest);
  return { found, best: (good.findLast(place => places.indexOf(place) <= before) ?? good[0])?.id ?? null };
}

/* What the panel opens on */

/** 【答案】 or 【解析】 as a paper prints it, at the start of a line or after an answer on it. */
const PRINTED_LABEL = /【\s*(?:(?:参考)?(答案)|解\s*析|分\s*析|详\s*解|解\s*答)\s*】/gu;

/** Whether a line opens a part by its label: 【答案】, 解析：, "答案" alone under 第 3 题答案（待关联）. */
const labelled = (line: ChalkLeeWordLine) => line.text !== null
  && (Boolean(line.waiting) || Boolean(line.waitingPart) || wordAnswerLabel.test(line.text) || wordAnalysisRegionLabel.test(line.text) || line.text.search(PRINTED_LABEL) >= 0);

const REASONING = /^\s*(?:解|因|由|∵|根据|设)/u;

/** The part words with no label are likeliest to be, before the teacher says: `last`, what the ones put in just before were. */
function likelyPart(words: ChalkLeePutWords, underKey: boolean, last: ChalkLeePutPart | null): ChalkLeePutPart {
  const { inside, lines } = words;
  if (inside?.part === "questionAnswer") return "questionAnalysis";
  if (inside?.part === "questionAnalysis") return "questionAnswer";
  // Words that got into a stem and are not of it are its solution; a few of them, not reasoning, are the answer.
  if (inside) return lines.length === 1 && lines[0].text !== null && lines[0].text.trim().length <= 12 && !REASONING.test(lines[0].text) ? "questionAnswer" : "questionAnalysis";
  if (underKey) return last && last !== "stem" ? last : "questionAnswer";
  return last ?? "stem";
}

/** The titles and lines between the words and the question before them. */
function between(doc: ProseMirrorNode, near: number) {
  const before = topQuestions(doc).findLast(({ position }) => position < near), start = before ? before.position + before.node.nodeSize : 0;
  const found: ChalkLeeWordLine[] = [];
  doc.nodesBetween(Math.min(start, near), near, (node, position) => {
    if (node.type.name === "box") return true;
    if (position >= start && position < near && node.isTextblock && node.content.size) found.push(...readLines([node]));
    return false;
  });
  return found;
}

export interface ChalkLeePutStart {
  /** The question the list opens on. */
  place: string | null;
  /** The part, or null where the words say theirs and each goes where it says. */
  part: ChalkLeePutPart | null;
  /** The parts they say. */
  written: ReadonlySet<ChalkLeePutPart>;
  /** The part of those before any label. */
  likely: ChalkLeePutPart;
}

/** What the panel opens on for these words: the question they belong to by the look of it, and the part. */
export function chalkLeePutStart(doc: ProseMirrorNode, words: ChalkLeePutWords, last: ChalkLeePutPart | null = null): ChalkLeePutStart {
  const over = words.inside ? [] : between(doc, words.near), underKey = over.some(line => line.text !== null && !line.waiting && line.text.trim().length <= 40 && KEY_TITLE.test(line.text));
  const part = likelyPart(words, underKey, last), written = words.lines.some(labelled) ? partsRead(readWords(words, null, part)) : new Set<ChalkLeePutPart>();
  return { place: placeOf(doc, words, over, underKey), part: written.size ? null : part, written, likely: part };
}

function placeOf(doc: ProseMirrorNode, { inside, lines, near, waiting }: ChalkLeePutWords, over: readonly ChalkLeeWordLine[], underKey: boolean): string | null {
  if (inside) return inside.id;
  // An answer waiting says whose it is, and so does "3．B" in a key at the end of the paper.
  const first = underKey ? lines.find(line => !isEmptyLine(line)) : undefined, label = waiting[0]?.path[0] ?? (first && questionStart(first)?.label);
  if (label) {
    const only = ownerOf(doc, waiting[0]?.path ?? [label], near);
    if (only) return only.id;
    // Of several with the number, the first that has no answer yet.
    const { numbers } = keyOf(label), matches = chalkLeeFindPlaces(chalkLeePutPlaces(doc), label, null);
    const named = matches.best ? matches.found.filter(({ key }) => numbers.length && key.numbers.length === numbers.length) : [];
    const numbered = named.find(({ has }) => !has.size) ?? named[0];
    if (numbered) return numbered.id;
    if (waiting.length || numbers.length) return null;
  }
  const questions = topQuestions(doc), next = questions.find(({ position }) => position >= near), before = questions.findLast(({ position }) => position < near);
  // Under a title of their own, the words go with what follows it.
  const chosen = next && !underKey && !waiting.length && over.some(line => line.title && !line.waiting) ? next : before ?? next;
  return chosen ? String(chosen.node.attrs.id) : null;
}

/* Putting them in */

const nothing = (): Reading => ({ stem: [], options: [], answer: null, analysis: null });
const partsRead = ({ stem, options, answer, analysis }: Reading) => new Set<ChalkLeePutPart>([
  ...stem.length || options.length ? ["stem" as const] : [], ...answer?.length ? ["questionAnswer" as const] : [], ...analysis?.length ? ["questionAnalysis" as const] : []
]);

/** The lines with "B【解析】…" as two, where a label starts another part; `from`, where each starts in its own line. */
function splitAtLabels(lines: readonly ChalkLeeWordLine[]) {
  const found: Array<{ line: ChalkLeeWordLine; index: number; from: number }> = [];
  let part = "";
  lines.forEach((line, index) => {
    if (line.text === null) { found.push({ line, index, from: 0 }); return; }
    let from = 0;
    const add = (to: number) => { if (line.text!.slice(from, to).trim()) found.push({ line: { ...line, text: line.text!.slice(from, to) }, index, from }); from = to; };
    for (const label of line.text.matchAll(PRINTED_LABEL)) {
      const next = label[1] ? "answer" : "analysis";
      if (next !== part) add(label.index);
      part = next;
    }
    add(line.text.length);
  });
  return found;
}

/**
 * The words by the part of the question each goes into: all into `part`, with the options printed among a stem's told
 * apart; or, null, each where its label says, those before any label into `likely`. `options` are those the question has,
 * whose letters the words go on from, null where they are not looked for; `skip`, how much of the first line is the
 * question's own number.
 */
function readWords({ lines }: ChalkLeePutWords, part: ChalkLeePutPart | null, likely: ChalkLeePutPart, options: Reading["options"] | null = [], skip = 0): Reading {
  const indexes = lines.flatMap((line, index) => line.waiting || line.waitingPart || isEmptyLine(line) ? [] : [index]), first = lines[indexes[0]];
  const whole = (from: number): ChalkLeeWordPiece[] => indexes.flatMap((index, at) => {
    const { text } = lines[index], piece = at || !from || text === null ? { line: index } : trimmedPiece(index, text, from);
    return piece ? [piece] : [];
  });
  if (part === "questionAnswer" || part === "questionAnalysis") {
    // Its own label is printed by the question.
    const label = first.text === null ? null : (part === "questionAnswer" ? wordAnswerLabel : wordAnalysisRegionLabel).exec(first.text.slice(skip));
    const pieces = whole(skip + (label?.[0].length ?? 0));
    return { ...nothing(), ...part === "questionAnswer" ? { answer: pieces } : { analysis: pieces } };
  }
  if (part === "stem" && lines.some(labelled)) return { ...nothing(), stem: whole(skip) };
  if (part === null && lines.some(line => line.waiting || line.waitingPart)) {
    const pieces = waitingPieces(lines.map(line => line.waiting ? { ...line, text: "" } : line));
    return { ...nothing(), answer: pieces.questionAnswer, analysis: pieces.questionAnalysis };
  }
  const split = splitAtLabels(lines), read = split.map(({ line }) => line), all = read.map((_, index) => index);
  const section: Section = part === null && likely === "questionAnswer" ? "answer" : part === null && likely === "questionAnalysis" ? "analysis"
    : options?.at(-1)?.existing?.empty ? "options" : "stem";
  const state = { ...nothing(), options: options ?? [], section, ...section === "answer" ? { answer: [] } : section === "analysis" ? { analysis: [] } : {} };
  const found = options ? readWhole(read, all, skip, state) : readQuestion(read, all, skip, state, false);
  const placed = (pieces: readonly ChalkLeeWordPiece[]) => pieces.map(({ line, from, to }) => {
    const { index, from: start } = split[line], { text } = lines[index], cut = read[line].text;
    return text === null || cut === text && from === undefined ? { line: index } : { line: index, from: start + (from ?? 0), to: start + (to ?? cut!.length) };
  });
  const reading: Reading = {
    stem: placed(found.stem), options: found.options.map(option => ({ ...option, pieces: placed(option.pieces) })), answer: found.answer && placed(found.answer), analysis: found.analysis && placed(found.analysis)
  };
  // "B【解析】…": a few words before an analysis, with no answer of its own, are the answer.
  const short = ({ line, from = 0, to }: ChalkLeeWordPiece) => lines[line].text !== null && (to ?? lines[line].text!.length) - from <= 20;
  return part === null && reading.analysis?.length && !reading.answer && reading.stem.length === 1 && short(reading.stem[0]) && reading.options.every(option => option.existing)
    ? { ...reading, stem: [], answer: reading.stem } : reading;
}

const append = (own: JSONContent[] | undefined, words: JSONContent[], first = false) => !own || own.every(blankBlock) ? words : first ? [...words, ...own] : [...own, ...words];

/**
 * Puts the words into the question `id` as `part`, or, null, each where its label says. Those printed right before the
 * question go to the start of its stem, any others to the end of what is there. One step to undo; the paper stays where
 * the teacher is.
 */
export function chalkLeePutTransaction(state: EditorState, words: ChalkLeePutWords, id: string, part: ChalkLeePutPart | null, likely: ChalkLeePutPart = "stem"): { transaction: Transaction; notice: string } | null {
  const { doc } = state, places = chalkLeePutPlaces(doc), index = places.findIndex(place => place.id === id), place = places[index];
  if (!place || words.inside?.id === id && words.inside.part === part) return null;
  const node = questionNode(doc, place), group = node.firstChild!.type.name === "questionMaterial";
  const from = words.inside ? places.findIndex(({ id: own }) => own === words.inside!.id) : places.findLastIndex(({ position }) => position < words.near), leads = index === from + 1;
  const own: Reading["options"] = [];
  node.forEach(child => { if (child.type.name === "optionGroup") child.forEach(option => { own.push({ label: String(option.attrs.label ?? ""), pieces: [], existing: { empty: emptyPart(option) } }); }); });
  // "3．B" into question 3: the number is the question's.
  const first = words.lines.find(line => !isEmptyLine(line) && !line.waiting && !line.waitingPart), start = first ? questionStart(first) : null;
  const shown = normalizeImportNumber(chalkLeeQuestionShownLabels(doc).get(id) ?? ""), skip = start && !start.answer && shown && normalizeImportNumber(start.label) === shown ? start.length : 0;
  const read = (from: number) => readWords(words, part, likely, leads ? null : own, from), rest = read(skip);
  // The number alone is put as it is written.
  const reading = partsRead(rest).size ? rest : read(0);
  if (!partsRead(reading).size) return null;
  const build = pieceBuilder(doc.type.schema, words.lines), blocks = (pieces: readonly ChalkLeeWordPiece[]) => build(pieces).map(block => block.toJSON() as JSONContent);
  const stem = blocks(reading.stem), options = reading.options.map(option => ({ ...option, blocks: blocks(option.pieces) }));
  const solutions = ([["questionAnswer", reading.answer], ["questionAnalysis", reading.analysis]] as const).flatMap(([type, pieces]) => pieces?.length ? [{ type, blocks: blocks(pieces) }] : []);
  const transaction = state.tr;
  if (words.inside) transaction.setSelection(TextSelection.create(doc, words.inside.caret));
  try {
    keepingCaret(transaction, () => {
      words.take(transaction);
      changeQuestion(transaction, place.topId, saved => {
        const question = questionIn(saved, id) ?? saved, parts = question.content!, find = (type: string) => parts.find(child => child.type === type);
        const body = find("questionStem") ?? find("questionMaterial");
        if (stem.length && body) body.content = append(body.content, stem, leads);
        const added = options.filter(option => !option.existing).map(option => ({ type: "option", attrs: { id: newId(), label: option.label }, content: option.blocks.length ? option.blocks : [{ type: "paragraph", attrs: { id: newId() } }] }));
        const choices = find("optionGroup");
        options.forEach((option, at) => { if (option.existing && option.blocks.length) choices!.content![at].content = append(choices!.content![at].content, option.blocks); });
        if (choices) choices.content!.push(...added);
        else if (added.length) parts.push({ type: "optionGroup", attrs: { id: newId(), layout: "auto" }, content: added });
        for (const { type, blocks: solution } of solutions) {
          const has = find(type);
          if (has) has.content = append(has.content, solution);
          else parts.push({ type, attrs: { id: newId() }, content: solution });
        }
        parts.sort((left, right) => PART_ORDER.indexOf(left.type!) - PART_ORDER.indexOf(right.type!));
      });
    }, words.inside ? [] : [{ from: words.taken[0].from, to: words.taken[words.taken.length - 1].to }]);
  } catch { return null; }
  if (!transaction.docChanged) return null;
  settle(transaction, words.waiting.map(({ id: line, path }) => ({ id: line, number: path[0] })));
  const into = partsRead(reading), only = into.size === 1 ? [...into][0] : null;
  const what = only === "questionAnswer" ? "的答案" : only === "questionAnalysis" ? "的解析" : only ? !reading.stem.length ? "的选项" : group ? "的材料" : "的题干" : "";
  return { transaction, notice: `已放进${nameOf(doc, id)}${opening(doc, place)}${what}，可撤销` };
}

function questionNode(doc: ProseMirrorNode, { id, position }: ChalkLeePutPlace) {
  const top = doc.nodeAt(position)!;
  let found = top;
  top.descendants(node => { if (node.type.name === "question" && String(node.attrs.id) === id) found = node; return node.type.name === "subQuestionList"; });
  return found;
}
