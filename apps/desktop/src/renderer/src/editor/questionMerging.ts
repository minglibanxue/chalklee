import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import {
  CHALKLEE_QUESTION_CONTENT_BLOCKS, chalkLeeCanSplitGroup, chalkLeeFrameQuestion, chalkLeeMergeQuestions, chalkLeeSplitQuestionGroup,
  type ChalkLeeGroupingBlock
} from "../../../shared/document/questionGrouping";
import { projectChalkLeeGroupSolutions, restoreChalkLeeGroupSolutions } from "./groupSolutionContent";
import { chalkLeeQuestionNames } from "./questionNames";

const QUESTIONS = new Set(["question", "questionGroup"]);
const newId = () => `node_${crypto.randomUUID()}`;
const isEmptyLine = (node: ProseMirrorNode) => node.type.name === "paragraph" && node.content.size === 0;

/** A block as it is saved: a group's subquestions hold their own answers again. */
const saved = (node: ProseMirrorNode) => restoreChalkLeeGroupSolutions(node.toJSON()) as ChalkLeeGroupingBlock;

/** Ids in the paper outside `from`–`to`, which new answer summaries must not take. */
function idsOutside(doc: ProseMirrorNode, from: number, to: number) {
  const ids = new Set<string>();
  doc.descendants((node, position) => {
    if (position >= from && position + node.nodeSize <= to) return false;
    if (typeof node.attrs.id === "string") ids.add(node.attrs.id);
    return true;
  });
  return ids;
}

/** A saved block as the editor holds it, its answers shown together under its group. */
function editorNode(state: EditorState, block: ChalkLeeGroupingBlock, used: Set<string>) {
  const node = state.schema.nodeFromJSON(projectChalkLeeGroupSolutions(block as never, used));
  node.check();
  return node;
}

export interface ChalkLeeMergeRange {
  from: number;
  to: number;
  blocks: ProseMirrorNode[];
  /** Material, or two questions or more: something to make one question of. */
  meaningful: boolean;
}

/**
 * The blocks a selection would make one question: in the body or a box, the material just before the first question
 * it reaches, through the last question it reaches. A heading or anything else the selection starts on before the
 * material, and blocks after the last question, stay out, as does a block the selection only touches at its edge.
 */
export function chalkLeeQuestionMergeRange(state: EditorState): ChalkLeeMergeRange | null {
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
  const children = Array.from({ length: toIndex - fromIndex + 1 }, (_, index) => parent.child(fromIndex + index));
  const first = children.findIndex(node => QUESTIONS.has(node.type.name));
  if (first < 0) return null;
  let last = children.length - 1;
  while (!QUESTIONS.has(children[last].type.name)) last--;
  let start = first;
  while (start > 0 && CHALKLEE_QUESTION_CONTENT_BLOCKS.has(children[start - 1].type.name)) start--;
  while (start < first && isEmptyLine(children[start])) start++;
  const blocks = children.slice(start, last + 1);
  const questions = blocks.filter(node => QUESTIONS.has(node.type.name)).length;
  return { from: childStart(fromIndex + start), to: childStart(fromIndex + last + 1), blocks, meaningful: questions > 1 || start < first };
}

/** What 合成一道题 would do with the selection: nothing to offer, why it cannot, or the transaction. */
export function chalkLeeMergeQuestionsPlan(state: EditorState): { reason: string } | { transaction: Transaction } | null {
  const range = chalkLeeQuestionMergeRange(state);
  if (!range?.meaningful) return null;
  const names = chalkLeeQuestionNames(state.doc);
  const result = chalkLeeMergeQuestions(range.blocks.map(saved), {
    createId: newId,
    label: block => names.get(String(block.attrs?.id)) ?? null
  });
  if ("reason" in result) return result;
  let group: ProseMirrorNode;
  try {
    group = editorNode(state, result.group, idsOutside(state.doc, range.from, range.to));
  } catch {
    return { reason: "这些内容不能合成一道题" };
  }
  const transaction = state.tr.replaceWith(range.from, range.to, group);
  // The caret goes to the start of the new question's material, where its frame and the original's show it whole.
  return { transaction: transaction.setSelection(TextSelection.near(transaction.doc.resolve(range.from + 1))).scrollIntoView() };
}

/** Whether a group on the paper can be taken apart: see chalkLeeCanSplitGroup. */
export function chalkLeeCanSplitGroupNode(node: ProseMirrorNode) {
  return node.type.name === "questionGroup" && chalkLeeCanSplitGroup(saved(node));
}

/** 拆开 the group at `position`: its material and subquestions stay in place as blocks and questions of their own. */
export function chalkLeeSplitQuestionGroupTransaction(state: EditorState, position: number): Transaction | null {
  const node = state.doc.nodeAt(position);
  if (node?.type.name !== "questionGroup") return null;
  const result = chalkLeeSplitQuestionGroup(saved(node), { createId: newId });
  if ("reason" in result) return null;
  let blocks: ProseMirrorNode[];
  try {
    const used = idsOutside(state.doc, position, position + node.nodeSize);
    blocks = result.blocks.map(block => editorNode(state, block, used));
  } catch {
    return null;
  }
  const transaction = state.tr.replaceWith(position, position + node.nodeSize, blocks);
  const firstQuestion = blocks.findIndex(block => QUESTIONS.has(block.type.name));
  const at = position + blocks.slice(0, Math.max(0, firstQuestion)).reduce((size, block) => size + block.nodeSize, 0);
  return transaction.setSelection(TextSelection.near(transaction.doc.resolve(at + 1))).scrollIntoView();
}

/** "第 7 题" … "第 11 题" read as "第 7–11 题"; one as itself; others as "这几道题". */
function spanName(listed: readonly string[]) {
  const first = listed[0] ?? "", last = listed[listed.length - 1] ?? "";
  const numbered = /^第 .+ 题$/;
  return listed.length > 1 && numbered.test(first) && numbered.test(last)
    ? `${first.replace(/(?:–\S+)? 题$/, "")}–${last.replace(/^第 (?:\S+–)?/, "")}`
    : listed.length === 1 ? first : "这几道题";
}

export interface ChalkLeeFramePlan {
  plan: { reason: string } | { transaction: Transaction };
  /** What it puts together, as "材料和第 7–11 题", "第 13 题和后面的内容", "这几段". */
  names: string;
  /** The questions and groups it takes in. */
  questions: string[];
  /** Every block it takes in: the framed ones without the headings and empty lines at either end, and any between them. */
  blocks?: string[];
}

/**
 * A question framed on the original, over the blocks printed in the frame (see chalkLeeFrameQuestion): in the body or one
 * box, the blocks from the first of them to the last; headings at either end, as a section's title framed with its first
 * question, stay out. Null when they make nothing new, as one question framed alone.
 */
export function chalkLeeFrameQuestionPlan(state: EditorState, ids: readonly string[]): ChalkLeeFramePlan | null {
  const wanted = new Set(ids);
  // Each framed block's place among the blocks of the body, or of the box it is in.
  const places: { box: number; index: number }[] = [];
  const holds = (node: ProseMirrorNode) => {
    let found = typeof node.attrs.id === "string" && wanted.has(node.attrs.id);
    if (!found) node.descendants(child => { if (!found && typeof child.attrs.id === "string" && wanted.has(child.attrs.id)) found = true; return !found; });
    return found;
  };
  state.doc.forEach((node, _offset, index) => {
    if (node.type.name === "box") node.forEach((inner, _innerOffset, innerIndex) => { if (holds(inner)) places.push({ box: index, index: innerIndex }); });
    else if (holds(node)) places.push({ box: -1, index });
  });
  if (!places.length) return null;
  const box = places[0].box;
  if (places.some(place => place.box !== box)) return { plan: { reason: "框里的内容有的在盒子里、有的不在，不能合成一道题" }, names: "这些内容", questions: [] };
  const parent = box < 0 ? state.doc : state.doc.child(box);
  let from = Math.min(...places.map(place => place.index)), to = Math.max(...places.map(place => place.index));
  const outside = (node: ProseMirrorNode) => node.type.name === "heading" || isEmptyLine(node);
  while (from <= to && outside(parent.child(from))) from++;
  while (to >= from && outside(parent.child(to))) to--;
  if (to < from) return null;
  const blocks = Array.from({ length: to - from + 1 }, (_, index) => parent.child(from + index));
  const names = chalkLeeQuestionNames(state.doc);
  const questions = blocks.filter(block => QUESTIONS.has(block.type.name)).map(block => String(block.attrs.id));
  const members = blocks.map(block => String(block.attrs.id));
  const listed = spanName(questions.map(id => names.get(id) ?? ""));
  const first = blocks.findIndex(block => QUESTIONS.has(block.type.name)), last = blocks.findLastIndex(block => QUESTIONS.has(block.type.name));
  const named = first < 0 ? "这几段" : `${first > 0 ? "材料和" : ""}${listed}${last < blocks.length - 1 ? "和后面的内容" : ""}`;
  const result = chalkLeeFrameQuestion(blocks.map(saved), { createId: newId, label: block => names.get(String(block.attrs?.id)) ?? null });
  if (!result) return null;
  if ("reason" in result) return { plan: result, names: named, questions, blocks: members };
  // In a box, its content starts one past where the box does.
  let start = box < 0 ? 0 : 1;
  for (let child = 0; child < box; child++) start += state.doc.child(child).nodeSize;
  for (let child = 0; child < from; child++) start += parent.child(child).nodeSize;
  const end = start + blocks.reduce((sum, block) => sum + block.nodeSize, 0);
  let made: ProseMirrorNode;
  try {
    made = editorNode(state, result.question, idsOutside(state.doc, start, end));
  } catch {
    return { plan: { reason: "这些内容不能合成一道题" }, names: named, questions, blocks: members };
  }
  const transaction = state.tr.replaceWith(start, end, made);
  return { plan: { transaction: transaction.setSelection(TextSelection.near(transaction.doc.resolve(start + 1))).scrollIntoView() }, names: named, questions, blocks: members };
}
