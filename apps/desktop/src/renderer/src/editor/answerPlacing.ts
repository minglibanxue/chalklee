import type { JSONContent } from "@tiptap/core";
import { EditorState, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { chalkLeeQuestionLabelValue } from "@chalklee/format";
import { normalizeImportNumber } from "../../../shared/conversion/answerSource";
import { waitingAnswerPart, waitingAnswerPath } from "../../../shared/conversion/waitingAnswer";
import { wordAnalysisRegionLabel, wordAnswerLabel } from "../../../shared/conversion/wordSource";
import { makeChalkLeeSequentialNumbersAuto } from "./extensions/questionCommands";
import { CHALKLEE_PRINTED_NUMBERS_KEPT } from "./fixedNumberRuns";
import { projectChalkLeeGroupSolutions, restoreChalkLeeGroupSolutions } from "./groupSolutionContent";
import {
  beforeOf, chalkLeeLineText, chalkLeeMakeMissedQuestions, chalkLeeMissedQuestions, isEmptyLine, isPlain, joinTarget, pieceBuilder, questionStarts, readLines, readQuestion, runOf,
  selectedRun, type ChalkLeeWordLine, type ChalkLeeWordPiece, type Run
} from "./questionMarking";
import { chalkLeeQuestionNames, chalkLeeQuestionShownLabels } from "./questionNames";

/**
 * 放进第 N 题: an answer that stands outside its question, or in the wrong part of it, put where it belongs by hand. One a
 * conversion left under 第 3 题答案（待关联） knows its question by number; any other words are given to one by selecting
 * them. The words are moved, not written again, and what a question already has is added to, never replaced.
 */

export type ChalkLeeSolutionPart = "questionAnswer" | "questionAnalysis";
type Parts = Array<{ type: ChalkLeeSolutionPart; blocks: JSONContent[] }>;

/** The lines 第 3 题答案（待关联） a transaction settled, for the places to check they are among. */
export const CHALKLEE_ANSWERS_PLACED = "chalkLeeAnswersPlaced";
export interface ChalkLeePlacedAnswer { id: string; number: string }

const newId = () => `node_${crypto.randomUUID()}`;
const isQuestion = (node: ProseMirrorNode | null | undefined) => node?.type.name === "question" || node?.type.name === "questionGroup";

/** The questions of the paper itself and of its frames, in order. */
function topQuestions(doc: ProseMirrorNode) {
  const found: Array<{ node: ProseMirrorNode; position: number }> = [];
  doc.forEach((node, position) => {
    if (isQuestion(node)) found.push({ node, position });
    else if (node.type.name === "box") node.forEach((child, offset) => { if (isQuestion(child)) found.push({ node: child, position: position + 1 + offset }); });
  });
  return found;
}

/** A question answers can go into: itself or a part of a group; `lead`, a part's number the question has no part for, to write before the words. */
interface Owner { topId: string; id: string; name: string; position: number; lead: string }

interface NumberedQuestion { label: string; topId: string; id: string; position: number; parts: ReadonlyMap<string, string> }
const numberedByDoc = new WeakMap<ProseMirrorNode, readonly NumberedQuestion[]>();

/** Every question by the number it prints; in a group whose parts go on with the paper's numbers, each part by its own. */
function numberedQuestions(doc: ProseMirrorNode) {
  const cached = numberedByDoc.get(doc);
  if (cached) return cached;
  const labels = chalkLeeQuestionShownLabels(doc), found: NumberedQuestion[] = [];
  const labelOf = (node: ProseMirrorNode) => normalizeImportNumber(labels.get(String(node.attrs.id)) ?? "");
  for (const { node, position } of topQuestions(doc)) {
    const topId = String(node.attrs.id), parts = new Map<string, string>(), continues = node.attrs.number?.mode === "continue";
    node.forEach(child => {
      if (child.type.name === "subQuestionList") child.forEach(part => {
        const label = labelOf(part), id = String(part.attrs.id);
        if (!label) return;
        parts.set(label, id);
        if (continues) found.push({ label, topId, id, position, parts: new Map() });
      });
    });
    const label = labelOf(node);
    if (label) found.push({ label, topId, id: topId, position, parts });
  }
  numberedByDoc.set(doc, found);
  return found;
}

/** A part's number as an answer opens with it: （2）, or ② as printed. */
const partLead = (path: readonly string[]) => path.map(part => /^\d+$/.test(part) ? `（${part}）` : part).join("");

/**
 * The question a number means for words at `near`: the one right before them when it has the number, or the only one that
 * has. Of several others it is none, unless `closest`: a number the teacher typed means the last one before the words.
 */
function ownerOf(doc: ProseMirrorNode, path: readonly string[], near: number, closest = false): Owner | null {
  const wanted = normalizeImportNumber(path[0]), all = numberedQuestions(doc), matching = all.filter(question => question.label === wanted);
  if (!matching.length) return null;
  const before = topQuestions(doc).findLast(({ position }) => position < near);
  const right = matching.find(question => question.topId === String(before?.node.attrs.id));
  const question = right ?? (matching.length === 1 ? matching[0] : closest ? matching.findLast(({ position }) => position < near) ?? matching[0] : null);
  if (!question) return null;
  const part = path.length > 1 ? question.parts.get(normalizeImportNumber(path[1])) : undefined, id = part ?? question.id;
  return { topId: question.topId, id, name: nameOf(doc, id), position: question.position, lead: partLead(path.slice(part ? 2 : 1)) };
}

const nameOf = (doc: ProseMirrorNode, id: string) => {
  const name = chalkLeeQuestionNames(doc).get(id);
  return !name || name === "题目" || name === "题组" ? "这道题" : name;
};

/** The first words of a question, to tell it from others with its number. */
function opening(doc: ProseMirrorNode, owner: Owner) {
  const same = numberedQuestions(doc), label = same.find(({ id }) => id === owner.id)?.label;
  if (!label || same.filter(question => question.label === label).length < 2) return "";
  const words = doc.nodeAt(owner.position)?.firstChild?.textContent.replace(/\s+/gu, " ").trim() ?? "";
  return words ? `“${words.length > 12 ? `${words.slice(0, 12)}…` : words}”` : "";
}

const blankBlock = (node: JSONContent) => node.type === "paragraph" && !node.content?.length;
const PART_ORDER = ["questionStem", "questionMaterial", "optionGroup", "answerLines", "subQuestionList", "questionAnswer", "questionAnalysis"];

/** The top question at `topId` changed as it is saved, its parts holding their own answers, and laid out again. */
function changeQuestion(transaction: Transaction, topId: string, change: (saved: JSONContent) => void): boolean {
  const found = topQuestions(transaction.doc).find(({ node }) => String(node.attrs.id) === topId);
  if (!found) return false;
  const saved = structuredClone(restoreChalkLeeGroupSolutions(found.node.toJSON() as JSONContent));
  change(saved);
  const next = found.node.type.schema.nodeFromJSON(projectChalkLeeGroupSolutions(saved));
  next.check();
  transaction.replaceWith(found.position, found.position + found.node.nodeSize, next);
  return true;
}

function questionIn(node: JSONContent, id: string): JSONContent | null {
  if ((node.type === "question" || node.type === "questionGroup") && node.attrs?.id === id) return node;
  for (const child of node.content ?? []) {
    const found = questionIn(child, id);
    if (found) return found;
  }
  return null;
}

/** Adds the words after what the question's answer or analysis has. */
function addParts(transaction: Transaction, owner: Owner, parts: Parts) {
  return changeQuestion(transaction, owner.topId, saved => {
    const question = questionIn(saved, owner.id) ?? saved;
    parts.forEach(({ type, blocks }, index) => {
      const words = index || !owner.lead ? blocks : ledBy(blocks, owner.lead);
      const own = question.content!.find(part => part.type === type);
      if (own) own.content = own.content?.every(blankBlock) ? words : [...own.content!, ...words];
      else question.content!.push({ type, attrs: { id: newId() }, content: words });
    });
    question.content!.sort((left, right) => PART_ORDER.indexOf(left.type!) - PART_ORDER.indexOf(right.type!));
  });
}

/** The part's number written before its answer, unless the answer opens with it. */
function ledBy(blocks: JSONContent[], lead: string): JSONContent[] {
  const [first, ...rest] = blocks, text = first?.type === "paragraph" ? first.content?.[0] : undefined;
  if (text?.type === "text" && text.text!.normalize("NFKC").trimStart().startsWith(lead.normalize("NFKC"))) return blocks;
  return first?.type === "paragraph" ? [{ ...first, content: [{ type: "text", text: lead }, ...(first.content ?? [])] }, ...rest]
    : [{ type: "paragraph", attrs: { id: newId() }, content: [{ type: "text", text: lead }] }, ...blocks];
}

/** Whether a question's answer or analysis holds anything. */
function holds(doc: ProseMirrorNode, owner: Owner, types: ReadonlySet<ChalkLeeSolutionPart>) {
  const top = doc.nodeAt(owner.position);
  if (!top) return false;
  const question = questionIn(restoreChalkLeeGroupSolutions(top.toJSON() as JSONContent), owner.id);
  return Boolean(question?.content?.some(part => types.has(part.type as ChalkLeeSolutionPart) && !part.content?.every(blankBlock)));
}

/**
 * Runs a change that rebuilds whole questions with the caret kept in the paragraph it was in, or, where that is in one of
 * the ranges `leaving`, left where the words were: a teacher going down a key stays on it.
 */
function keepingCaret(transaction: Transaction, change: () => void, leaving: ReadonlyArray<{ from: number; to: number }> = []) {
  const { $from, from } = transaction.selection, id = $from.parent.isTextblock ? $from.parent.attrs.id : null, offset = $from.parentOffset;
  const left = leaving.find(range => from >= range.from && from <= range.to), start = transaction.steps.length;
  change();
  const { doc } = transaction;
  let found: number | null = null;
  if (!left && typeof id === "string") doc.descendants((node, position) => {
    if (found === null && node.isTextblock && node.attrs.id === id) found = position + 1 + Math.min(offset, node.content.size);
    return found === null;
  });
  transaction.setSelection(found !== null ? TextSelection.create(doc, found)
    : Selection.near(doc.resolve(Math.min(transaction.mapping.slice(start).map(left ? left.from : from, -1), doc.content.size)), -1));
}

/** Takes blocks out, leaving an empty line where they were all a frame or the paper held. */
function takeOut(transaction: Transaction, from: number, to: number) {
  const $from = transaction.doc.resolve(from), { parent } = $from;
  if (to - from >= parent.content.size) transaction.replaceWith(from, to, transaction.doc.type.schema.nodes.paragraph.create({ id: newId() }));
  else transaction.delete(from, to);
}

/* Answers waiting for their questions */

export interface ChalkLeeWaitingAnswer {
  /** The id of its line 第 3 题答案（待关联）. */
  id: string;
  /** That line and the words under it, to the next answer, question or title. */
  from: number;
  to: number;
  path: readonly string[];
  /** What there is under it. */
  lines: readonly ChalkLeeWordLine[];
}

const waitingByDoc = new WeakMap<ProseMirrorNode, readonly ChalkLeeWaitingAnswer[]>(), titles = new WeakMap<ProseMirrorNode, boolean>();
const NONE: readonly ChalkLeeWaitingAnswer[] = [];

function isWaitingTitle(node: ProseMirrorNode) {
  if (!node.isTextblock) return false;
  let title = titles.get(node);
  if (title === undefined) titles.set(node, title = node.content.size < 60 && waitingAnswerPath(chalkLeeLineText(node)) !== null);
  return title;
}

/** The answers a conversion left waiting, in order; one with nothing under it is none. */
export function chalkLeeWaitingAnswers(doc: ProseMirrorNode): readonly ChalkLeeWaitingAnswer[] {
  const cached = waitingByDoc.get(doc);
  if (cached) return cached;
  let found: ChalkLeeWaitingAnswer[] | null = null;
  const read = (parent: ProseMirrorNode, contentStart: number) => {
    for (let index = 0; index < parent.childCount; index++) {
      if (!isPlain(parent.child(index))) continue;
      let last = index, waits = isWaitingTitle(parent.child(index));
      while (last + 1 < parent.childCount && isPlain(parent.child(last + 1))) waits = isWaitingTitle(parent.child(++last)) || waits;
      if (waits) (found ??= []).push(...waitingIn(doc, runOf(parent, contentStart, index, last)));
      index = last;
    }
  };
  read(doc, 0);
  doc.forEach((node, position) => { if (node.type.name === "box") read(node, position + 1); });
  const all = found ?? NONE;
  waitingByDoc.set(doc, all);
  return all;
}

function waitingIn(doc: ProseMirrorNode, run: Run): ChalkLeeWaitingAnswer[] {
  const lines = readLines(run.blocks.map(({ node }) => node), run.listed), starts = questionStarts(lines, 0, beforeOf(doc, run.after));
  return lines.flatMap((line, index) => {
    if (!line.waiting) return [];
    let end = index + 1;
    while (end < lines.length && !lines[end].title && !starts.some(start => start.index === end)) end++;
    while (end > index + 1 && isEmptyLine(lines[end - 1])) end--;
    const under = lines.slice(index + 1, end);
    if (!under.some(item => !isEmptyLine(item) && !item.waitingPart)) return [];
    const last = run.blocks[end - 1];
    return [{ id: String(line.node.attrs.id ?? ""), from: run.blocks[index].position, to: last.position + last.node.nodeSize, path: line.waiting, lines: under }];
  });
}

/** The answer and the analysis under such a line, told apart by the lines "答案" and "解析" alone, as the conversion wrote them. */
function waitingParts(doc: ProseMirrorNode, lines: readonly ChalkLeeWordLine[]): Parts {
  const pieces: Record<ChalkLeeSolutionPart, ChalkLeeWordPiece[]> = { questionAnswer: [], questionAnalysis: [] };
  let type: ChalkLeeSolutionPart = "questionAnswer";
  lines.forEach((line, index) => {
    const part = line.text === null ? null : waitingAnswerPart(line.text);
    if (part) type = part === "answer" ? "questionAnswer" : "questionAnalysis";
    else if (!isEmptyLine(line)) pieces[type].push({ line: index });
  });
  return partsOf(doc, lines, pieces);
}

/** The lines or pieces of lines of each part, as an answer holds them. */
function partsOf(doc: ProseMirrorNode, lines: readonly ChalkLeeWordLine[], pieces: Record<ChalkLeeSolutionPart, readonly ChalkLeeWordPiece[]>): Parts {
  // One builder for both, as a line shared by them keeps its id on its first piece only.
  const build = pieceBuilder(doc.type.schema, lines);
  return (["questionAnswer", "questionAnalysis"] as const).flatMap(type =>
    pieces[type].length ? [{ type, blocks: build(pieces[type]).map(node => node.toJSON() as JSONContent) }] : []);
}

/** Which parts there are under such a line. */
function waitingTypes(lines: readonly ChalkLeeWordLine[]) {
  const types = new Set<ChalkLeeSolutionPart>();
  let type: ChalkLeeSolutionPart = "questionAnswer";
  for (const line of lines) {
    const part = line.text === null ? null : waitingAnswerPart(line.text);
    if (part) type = part === "answer" ? "questionAnswer" : "questionAnalysis";
    else if (!isEmptyLine(line)) types.add(type);
  }
  return types;
}

/** The first words under such a line. */
export const chalkLeeWaitingWords = ({ lines }: ChalkLeeWaitingAnswer) =>
  (lines.find(line => line.text !== null && !isEmptyLine(line) && !line.waitingPart)?.text ?? "").replaceAll("\uFFFC", " ").trim().slice(0, 40);

/** The question a waiting answer goes into: one there already, or `words`, printed with its number and not read as one yet. */
export type ChalkLeeWaitingPlace = { name: string; words: { from: number; to: number } | null };
const placesByDoc = new WeakMap<ProseMirrorNode, Map<string, ChalkLeeWaitingPlace | null>>();

export function chalkLeeWaitingPlace(doc: ProseMirrorNode, answer: ChalkLeeWaitingAnswer): ChalkLeeWaitingPlace | null {
  let places = placesByDoc.get(doc);
  if (!places) placesByDoc.set(doc, places = new Map());
  let place = places.get(answer.id);
  if (place === undefined) places.set(answer.id, place = readPlace(doc, answer));
  return place;
}

function readPlace(doc: ProseMirrorNode, { path, from }: ChalkLeeWaitingAnswer): ChalkLeeWaitingPlace | null {
  const wanted = normalizeImportNumber(path[0]);
  const printed = chalkLeeMissedQuestions(doc).filter(question => normalizeImportNumber(question.label) === wanted);
  // Printed after the last question before the answer, the words with its number are what it answers.
  const before = topQuestions(doc).findLast(({ position }) => position < from)?.position ?? -1;
  const words = printed.findLast(question => question.to <= from && question.from > before);
  const owner = words ? null : ownerOf(doc, path, from);
  if (owner) return { name: owner.name, words: null };
  const only = words ?? (printed.length === 1 && !numberedQuestions(doc).some(({ label }) => label === wanted) ? printed[0] : null);
  return only && { name: chalkLeeQuestionLabelValue(only.label) === null ? only.label : `第 ${chalkLeeQuestionLabelValue(only.label)} 题`, words: { from: only.from, to: only.to } };
}

/**
 * Whether an answer goes into its question with nothing to decide: the question is there and has no such part yet, or its
 * words are, the only ones with the number or those right before the answer.
 */
export function chalkLeeWaitingIsSure(doc: ProseMirrorNode, answer: ChalkLeeWaitingAnswer) {
  const place = chalkLeeWaitingPlace(doc, answer);
  if (!place) return false;
  if (place.words) {
    const { from, to } = place.words, missed = chalkLeeMissedQuestions(doc), number = missed.find(question => question.from === from)?.label;
    return missed.filter(({ label }) => label === number).length === 1 || !missed.some(question => question.from >= to && question.from < answer.from);
  }
  const owner = ownerOf(doc, answer.path, answer.from);
  return Boolean(owner && !holds(doc, owner, waitingTypes(answer.lines)));
}

/** The waiting answers that can all be placed at once. */
export const chalkLeeSureAnswers = (doc: ProseMirrorNode) => chalkLeeWaitingAnswers(doc).filter(answer => chalkLeeWaitingIsSure(doc, answer));

/**
 * What a place to check after converting is about: the waiting answer whose line it names, or those of the question with
 * its number, which must be one question's. None where they have no question to go into.
 */
export function chalkLeeWaitingOf(doc: ProseMirrorNode, place: { nodeId?: string; question?: string }): { ids: string[]; place: ChalkLeeWaitingPlace } | null {
  const all = chalkLeeWaitingAnswers(doc), named = all.filter(({ id }) => id === place.nodeId);
  const answers = named.length ? named : all.filter(({ path }) => path[0] === place.question);
  const places = answers.map(answer => chalkLeeWaitingPlace(doc, answer)), first = places[0];
  if (!first) return null;
  const whole = (item: ChalkLeeWaitingPlace | null, index: number) => item?.words?.from ?? (item ? ownerOf(doc, answers[index].path, answers[index].from)?.position : null);
  return places.every((item, index) => whole(item, index) === whole(first, 0)) ? { ids: answers.map(({ id }) => id), place: first } : null;
}

/** Puts these waiting answers into their questions, in `transaction`; those placed. */
function placeAnswers(transaction: Transaction, answers: ReadonlyArray<{ answer: ChalkLeeWaitingAnswer; owner: Owner }>) {
  const { doc } = transaction, start = transaction.steps.length;
  // The words leave first, from the last back, so none of them is in the paper twice.
  const moving = answers.map(({ answer, owner }) => ({ owner, parts: waitingParts(doc, answer.lines) }));
  for (const { answer } of [...answers].sort((left, right) => right.answer.from - left.answer.from)) {
    const map = transaction.mapping.slice(start);
    takeOut(transaction, map.map(answer.from, 1), map.map(answer.to, -1));
  }
  for (const { owner, parts } of moving) addParts(transaction, owner, parts);
  return answers.map(({ answer: { id, path } }) => ({ id, number: path[0] }));
}

export const chalkLeePlacedAnswers = (transaction: Transaction): readonly ChalkLeePlacedAnswer[] => transaction.getMeta(CHALKLEE_ANSWERS_PLACED) ?? [];
const settle = (transaction: Transaction, placed: readonly ChalkLeePlacedAnswer[]) =>
  transaction.setMeta(CHALKLEE_ANSWERS_PLACED, [...chalkLeePlacedAnswers(transaction), ...placed]).setMeta(CHALKLEE_PRINTED_NUMBERS_KEPT, true);

/**
 * After words became the questions `made`, the answers waiting for them go in, in the same step; how many. One made
 * without a number right above an answer takes the number the answer names.
 */
export function chalkLeePlaceAnswersOfMade(transaction: Transaction, made: readonly string[]): number {
  if (!made.length || !chalkLeeWaitingAnswers(transaction.doc).length) return 0;
  const ids = new Set(made);
  let placed: ChalkLeePlacedAnswer[] = [];
  keepingCaret(transaction, () => {
    const starts = new Map(chalkLeeWaitingAnswers(transaction.doc).map(answer => [answer.from, answer]));
    let numbered = false;
    for (const { node, position } of topQuestions(transaction.doc)) {
      const answer = ids.has(String(node.attrs.id)) && node.attrs.number?.mode === "none" ? starts.get(position + node.nodeSize) : undefined;
      if (!answer) continue;
      transaction.setNodeMarkup(position, undefined, { ...node.attrs, number: { mode: "fixed", label: answer.path[0] } });
      numbered = true;
    }
    if (numbered) makeChalkLeeSequentialNumbersAuto(transaction);
    const { doc } = transaction;
    const answers = chalkLeeWaitingAnswers(doc).flatMap(answer => {
      const owner = ownerOf(doc, answer.path, answer.from);
      return owner && ids.has(owner.topId) && chalkLeeWaitingIsSure(doc, answer) ? [{ answer, owner }] : [];
    });
    if (answers.length) placed = placeAnswers(transaction, answers);
  });
  if (placed.length) settle(transaction, placed);
  return placed.length;
}

/** The answers with these ids put into their questions, the words printed with a number made its question first; those placed. */
export function chalkLeePlaceWaitingIn(transaction: Transaction, wanted: ReadonlySet<string>): ChalkLeePlacedAnswer[] {
  let placed: ChalkLeePlacedAnswer[] = [];
  keepingCaret(transaction, () => {
    const asked = (doc: ProseMirrorNode) => chalkLeeWaitingAnswers(doc).filter(({ id }) => wanted.has(id));
    const words = new Map(asked(transaction.doc).flatMap(answer => {
      const place = chalkLeeWaitingPlace(transaction.doc, answer)?.words;
      return place ? [[place.from, place] as const] : [];
    }));
    // Places are of the document as it is now, whatever the transaction did before.
    if (words.size) {
      const making = EditorState.create({ doc: transaction.doc }).tr, made = chalkLeeMakeMissedQuestions(making, [...words.values()]);
      making.steps.forEach(step => transaction.step(step));
      if (!made.length) return;
    }
    const { doc } = transaction;
    const answers = asked(doc).flatMap(answer => { const owner = ownerOf(doc, answer.path, answer.from); return owner ? [{ answer, owner }] : []; });
    placed = placeAnswers(transaction, answers);
  }, chalkLeeWaitingAnswers(transaction.doc).filter(({ id }) => wanted.has(id)));
  if (placed.length) settle(transaction, placed);
  return placed;
}

type Placed = { transaction: Transaction; notice: string };

/** 放进第 3 题 on one waiting answer, or on all of `ids`; one step to undo. The paper stays where the teacher is. */
export function chalkLeePlaceWaitingTransaction(state: EditorState, ids: readonly string[]): Placed | null {
  try {
    const before = chalkLeeWaitingAnswers(state.doc).find(({ id }) => id === ids[0]), owner = before && ownerOf(state.doc, before.path, before.from);
    const name = before && chalkLeeWaitingPlace(state.doc, before)?.name, transaction = state.tr, placed = chalkLeePlaceWaitingIn(transaction, new Set(ids));
    if (!placed.length) return null;
    return { transaction, notice: placed.length > 1 ? `已放好 ${placed.length} 处答案，可撤销` : `已放进${name}${owner ? opening(state.doc, owner) : ""}，可撤销` };
  } catch { return null; }
}

/** A question by the number a teacher types: 12, 12(2) for a part, 例3. */
function typedPath(text: string): string[] {
  const words = text.normalize("NFKC").trim().replace(/^第\s*/, "").replace(/\s*题$/, "");
  const part = /^(.*?\d)\s*(?:题?\s*第?\s*\(\s*(\d{1,2})\s*\)|[-.·\s]+(\d{1,2}))\s*(?:小?题)?$/u.exec(words);
  return part ? [part[1], part[2] ?? part[3]] : [words];
}

/** The question a typed number means for words at `near`; its number as printed comes before a part of another's. */
const typedOwner = (doc: ProseMirrorNode, text: string, near: number) =>
  text.trim() ? ownerOf(doc, [text.normalize("NFKC").trim()], near, true) ?? ownerOf(doc, typedPath(text), near, true) : null;

/** The same for a waiting answer the teacher sends to another question than its number says. */
export function chalkLeePlaceWaitingInto(state: EditorState, id: string, typed: string): Placed | null {
  const answer = chalkLeeWaitingAnswers(state.doc).find(item => item.id === id), owner = answer && typedOwner(state.doc, typed, answer.from);
  if (!answer || !owner) return null;
  try {
    const transaction = state.tr;
    let placed: ChalkLeePlacedAnswer[] = [];
    keepingCaret(transaction, () => { placed = placeAnswers(transaction, [{ answer, owner }]); }, [answer]);
    settle(transaction, placed);
    return { transaction, notice: `已放进${owner.name}${opening(state.doc, owner)}，可撤销` };
  } catch { return null; }
}

/* Words the teacher selects */

/** Where the selected words are: whole blocks between questions, or lines of one part of a question. */
type Source = { near: number; lines: ChalkLeeWordLine[]; owner: Owner | null; range: { from: number; to: number } | null; inside: { topId: string; ids: ReadonlySet<string>; part: string } | null };

/** The parts of a question lines can be taken from. */
const REGIONS = new Set(["questionStem", "questionMaterial", "option", "questionAnswer", "questionAnalysis"]);

/** The lines selected in one part of a question, whole; not all a stem or an option has, which would leave it empty. */
function selectedInside(state: EditorState): Source | null {
  const { selection, doc } = state;
  if (!(selection instanceof TextSelection) || selection.empty) return null;
  const { $from, $to } = selection;
  let depth = $from.sharedDepth($to.pos);
  while (depth > 0 && !REGIONS.has($from.node(depth).type.name)) depth--;
  if (!depth) return null;
  const region = $from.node(depth), start = $from.start(depth), part = region.type.name;
  let first = $from.index(depth), last = $to.index(depth);
  const at = (index: number) => { let position = start; for (let child = 0; child < index; child++) position += region.child(child).nodeSize; return position; };
  if (last > first && $to.pos <= Selection.near(doc.resolve(at(last) + 1), 1).from) last--;
  if (first < last && $from.pos >= at(first) + region.child(first).nodeSize - 1) first++;
  if (first === last && ($from.pos > at(first) + 1 || $to.pos < at(first) + region.child(first).nodeSize - 1)) return null;
  const nodes = Array.from({ length: last - first + 1 }, (_, index) => region.child(first + index));
  if (!nodes.every(node => isPlain(node) && typeof node.attrs.id === "string") || !/Answer|Analysis/.test(part) && nodes.length === region.childCount) return null;
  let id: string | null = null, top: { id: string; position: number } | null = null;
  for (let up = depth; up > 0; up--) {
    const node = $from.node(up);
    if (node.type.name === "questionSolution") id ??= String(node.attrs.questionId);
    if (!isQuestion(node)) continue;
    id ??= String(node.attrs.id);
    top = { id: String(node.attrs.id), position: $from.before(up) };
  }
  if (!id || !top) return null;
  return {
    near: top.position + 1, lines: readLines(nodes), range: null, inside: { topId: top.id, ids: new Set(nodes.map(node => String(node.attrs.id))), part },
    owner: { topId: top.id, id, name: nameOf(doc, id), position: top.position, lead: "" }
  };
}

function sourceOf(state: EditorState): Source | null {
  const { doc } = state, inside = selectedInside(state);
  if (inside) return inside;
  const run = selectedRun(state);
  if (!run) return null;
  const join = joinTarget(run), blocks = join?.rest ?? run.blocks;
  if (!blocks.every(({ node }) => isPlain(node))) return null;
  const lines = readLines(blocks.map(({ node }) => node)), last = blocks[blocks.length - 1], from = blocks[0].position;
  if (!lines.some(line => !isEmptyLine(line) && !line.waiting && !line.waitingPart)) return null;
  const questions = topQuestions(doc);
  if (!questions.length) return null;
  const before = questions.findLast(({ position }) => position < from), named = lines.find(line => line.waiting)?.waiting;
  const id = String(before?.node.attrs.id);
  return {
    near: from, lines, range: { from, to: last.position + last.node.nodeSize }, inside: null,
    owner: (named ? ownerOf(doc, named, from) : null) ?? (before ? { topId: id, id, name: nameOf(doc, id), position: before.position, lead: "" } : null)
  };
}

/** What a line says it opens, by the label it is printed with. */
const opens = (line: ChalkLeeWordLine) => line.text !== null && (Boolean(line.waiting) || waitingAnswerPart(line.text) !== null || wordAnswerLabel.test(line.text) || wordAnalysisRegionLabel.test(line.text));

/** What the selected words can be made of a question's: of the one they follow or are in, by name, or of another. */
export interface ChalkLeeAnswerOffer {
  /** Null where no question comes before them. */
  name: string | null;
  /** They say which part they are, 【答案】 or 【解析】: one choice puts each where it says. */
  labelled: boolean;
  /** The part they are in already. */
  inside: string | null;
  /** Whether a number the teacher types is a question's. */
  accepts(typed: string): boolean;
}

/** The tag asks again whenever the paper moves, while the selection stands. */
const offersByDoc = new WeakMap<ProseMirrorNode, { from: number; to: number; offer: ChalkLeeAnswerOffer | null }>();

export function chalkLeeAnswerOffer(state: EditorState): ChalkLeeAnswerOffer | null {
  if (state.selection.empty) return null;
  const { from, to } = state.selection, cached = offersByDoc.get(state.doc);
  if (cached?.from === from && cached.to === to) return cached.offer;
  const offer = readOffer(state);
  offersByDoc.set(state.doc, { from, to, offer });
  return offer;
}

function readOffer(state: EditorState): ChalkLeeAnswerOffer | null {
  const source = sourceOf(state);
  if (!source) return null;
  const first = source.lines.find(line => !isEmptyLine(line));
  return {
    name: source.owner?.name ?? null, labelled: Boolean(first && opens(first)), inside: source.inside?.part ?? null,
    accepts: typed => typedOwner(state.doc, typed, source.near) !== null
  };
}

/** The words by their own labels: "【答案】B【解析】…" and the lines after each. */
function labelledParts(doc: ProseMirrorNode, lines: readonly ChalkLeeWordLine[]): Parts {
  if (lines.some(line => line.waiting || line.text !== null && waitingAnswerPart(line.text))) return waitingParts(doc, lines.map(line => line.waiting ? { ...line, text: "" } : line));
  const reading = readQuestion(lines, lines.map((_, index) => index), 0, { stem: [], options: [], answer: [], analysis: null, section: "answer" }, false);
  return partsOf(doc, lines, { questionAnswer: reading.answer ?? [], questionAnalysis: reading.analysis ?? [] });
}

/**
 * The selected words made a question's answer or analysis, `part`, or, null, each what its label says: of the question
 * they follow, or of the one numbered `typed`. One step to undo; the paper stays where it is.
 */
export function chalkLeeGiveAnswerTransaction(state: EditorState, part: ChalkLeeSolutionPart | null, typed?: string): Placed | null {
  const source = sourceOf(state), owner = source && (typed === undefined ? source.owner : typedOwner(state.doc, typed, source.near));
  if (!source || !owner) return null;
  const { doc } = state, transaction = state.tr;
  const all = source.lines.flatMap((line, index) => isEmptyLine(line) ? [] : [{ line: index }]);
  const parts = part ? partsOf(doc, source.lines, { questionAnswer: [], questionAnalysis: [], [part]: all }) : labelledParts(doc, source.lines);
  if (!parts.length) return null;
  try {
    keepingCaret(transaction, () => {
      if (source.range) takeOut(transaction, source.range.from, source.range.to);
      else changeQuestion(transaction, source.inside!.topId, saved => removeLines(saved, source.inside!.ids));
      addParts(transaction, owner, parts);
    }, source.range ? [source.range] : []);
  } catch { return null; }
  if (!transaction.docChanged) return null;
  settle(transaction, source.lines.flatMap(line => line.waiting ? [{ id: String(line.node.attrs.id), number: line.waiting[0] }] : []));
  const what = part === "questionAnswer" ? "的答案" : part ? "的解析" : "";
  return { transaction, notice: `已放进${owner.name}${opening(doc, owner)}${what}，可撤销` };
}

/** Takes the lines with these ids out of a question; an answer or analysis left with none goes. */
function removeLines(node: JSONContent, ids: ReadonlySet<string>) {
  node.content = node.content?.filter(child => {
    if (ids.has(String(child.attrs?.id))) return false;
    const had = child.content?.length;
    removeLines(child, ids);
    return !(had && !child.content!.length && (child.type === "questionAnswer" || child.type === "questionAnalysis"));
  });
}
