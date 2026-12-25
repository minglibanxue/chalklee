import { sameChalkLeeValue, type ChalkLeeDocument, type ChalkLeeKnowledgeMark } from "@chalklee/format";
import { CHALKLEE_COLUMNS_HELD } from "../document/columnRuns";
import { editCardAnchors, restoreCardAnchors, type CardAnchorChange } from "./cardSources";
import { blocksContentKey, blocksCopyWithEdit, type QuestionAssetHashes, type QuestionContentNode, type QuestionPicture } from "./contentEdit";
import { knowledgeColumnContent, knowledgeKindOf, knowledgeRanges, knowledgeReadingOrder, knowledgeShownBlocks } from "./knowledge";
import { knowledgeMarksShown, knowledgeMarkState, sameKnowledgeMarks, withKnowledgeMarks, type KnowledgeMarkState } from "./knowledgeMarks";
import { nodeText } from "./search";

type Block = QuestionContentNode;

/** A piece of knowledge opened for editing on its library card, from what its document holds now. */
export interface KnowledgeForEdit {
  path: string;
  knowledgeId: string;
  /** The document's look, holding only the piece as its card shows it. */
  document: ChalkLeeDocument;
  /** Its blocks as its card shows them: named by its name, without a heading that leads into examples. */
  nodes: Block[];
  /** What it says now, so an edit made meanwhile somewhere else is not written over. */
  key: string;
  assets: Array<{ id: string; path: string; mediaType: string; data: ArrayBuffer }>;
  /** Documents an edit reaches, this one included. */
  syncPapers: number;
}

/**
 * One document's piece of knowledge before and after a library edit, so the edit can be put back: its blocks in
 * order, the document's knowledge marks, and the pictures the edit took out, which saving leaves out of the document.
 */
export interface KnowledgeContentChange {
  path: string;
  before: Block[];
  after: Block[];
  /** Complete runs touched by the edit, including neighbours that must stay unchanged for undo. */
  columnHistory?: { before: Block[]; after: Block[] };
  marks: { before: KnowledgeMarkState; after: KnowledgeMarkState };
  pictures?: QuestionPicture[];
  anchors?: CardAnchorChange[];
}

/** Where a piece of knowledge is in its document, with its blocks as they are and as its card shows them. */
export interface KnowledgeEditTarget {
  /** Index in reading order, with the paragraphs of a run counted separately. */
  from: number;
  blocks: Block[];
  shown: Block[];
  /** The document's knowledge as marks, unmarked pieces included as they are found. */
  marks: KnowledgeMarkState;
  mark: ChalkLeeKnowledgeMark;
  /** A framed block that is knowledge by its kind: whatever is written, it stays that one block. */
  block?: Block;
}

const STARTS = new Set(["heading", "paragraph", "box"]);
const VISIBLE = new Set(["mathInline", "blockMath", "image", "imageInline", "graphic", "blank", "table"]);
const visible = (node: Block): boolean => node.type === "text" ? Boolean(node.text?.trim()) : VISIBLE.has(String(node.type)) || (node.content ?? []).some(visible);
const holdsQuestion = (node: Block): boolean => node.type === "question" || node.type === "questionGroup" || (node.content ?? []).some(holdsQuestion);
const tidy = (text: string) => text.replace(/[ \t　]+/g, " ").trim();
const idOf = (node: Block | undefined) => typeof node?.attrs?.id === "string" ? node.attrs.id : "";
const withoutMark = (node: Block): Block => {
  if (!node.attrs || !("knowledge" in node.attrs)) return node;
  const { knowledge: _mark, ...attrs } = node.attrs;
  return { ...node, attrs };
};

export function knowledgeEditTarget(document: ChalkLeeDocument, relativePath: string, knowledgeId: string): KnowledgeEditTarget | null {
  const all = knowledgeReadingOrder(document).content.content as unknown as Block[];
  const own = all.find(block => idOf(block) === knowledgeId);
  const block = own && knowledgeKindOf(own) !== null ? own : undefined;
  const marks = block ? knowledgeMarkState(document) : knowledgeMarksShown(document, relativePath);
  const mark = marks.marks[knowledgeId] ?? (block ? {} : undefined);
  if (!mark) return null;
  const range = knowledgeRanges(withKnowledgeMarks(document, marks), relativePath).find(candidate => candidate.id === knowledgeId);
  const from = range ? all.findIndex(block => idOf(block) === range.id) : -1;
  const to = range ? all.findIndex(block => idOf(block) === range.lastId) : -1;
  if (from < 0 || to < from) return null;
  const blocks = all.slice(from, to + 1);
  return { from, blocks, shown: knowledgeShownBlocks(blocks, mark.title) as Block[], marks, mark, ...(block ? { block } : {}) };
}

/** What was written for a framed block, as that block: text written after it on its card goes in at its end. */
function asBlock(block: Block, blocks: readonly Block[]): Block[] {
  const at = blocks.findIndex(candidate => idOf(candidate) === idOf(block));
  const content = blocks.flatMap((candidate, index) => index === at || candidate.type === "box" ? candidate.content ?? [] : visible(candidate) ? [candidate] : []);
  return [{ ...(at < 0 ? block : blocks[at]), type: "box", attrs: { ...block.attrs, ...(at < 0 ? {} : blocks[at].attrs) }, content }].map(withoutMark);
}

/** Put a card's paragraphs back in their own runs. Added lines follow the preceding
 * paragraph. Headings stay across the page, splitting a run if necessary. */
function placeEditedBlocks(all: Block[], target: KnowledgeEditTarget, blocks: Block[], createId: () => string) {
  const order = all.flatMap((node, at) => {
    const children = knowledgeColumnContent(node);
    return (children ?? [node]).map(block => ({ block, at, run: children ? node : null }));
  });
  const end = target.from + target.blocks.length;
  const first = order[target.from].at, last = order[end - 1].at;
  const places = order.slice(target.from, end);
  if (!places.some(place => place.run)) return { first, last, placed: blocks, columns: false };
  const runs = new Map(places.map(({ block, run }) => [idOf(block), run]));
  let current = places[0].run;
  const edited = blocks.map(block => {
    if (runs.has(idOf(block))) current = runs.get(idOf(block))!;
    return { block, run: CHALKLEE_COLUMNS_HELD.has(block.type ?? "") ? current : null };
  });
  const before = order.slice(0, target.from).filter(place => place.at === first);
  const after = order.slice(end).filter(place => place.at === last);
  const placed: Block[] = [], used = new Set<Block>();
  let previous: Block | null = null;
  for (const { block, run } of [...before, ...edited, ...after]) {
    if (!run) placed.push(block);
    else if (run === previous) placed.at(-1)!.content!.push(block);
    else {
      const attrs = used.has(run) ? { ...run.attrs, id: createId() } : run.attrs;
      placed.push({ ...run, attrs, content: [block] });
      used.add(run);
    }
    previous = run;
  }
  return { first, last, placed, columns: true };
}

/** The document with a piece of knowledge's blocks replaced and its mark moved to its new first block. */
function replaced(document: ChalkLeeDocument, target: KnowledgeEditTarget, knowledgeId: string, blocks: Block[], renamed: boolean, createId: () => string) {
  const all = document.content.content as unknown as Block[];
  const { first, last, placed, columns } = placeEditedBlocks(all, target, blocks, createId);
  const content = [...all.slice(0, first), ...placed, ...all.slice(last + 1)];
  const { [knowledgeId]: _old, ...others } = target.marks.marks;
  const mark: ChalkLeeKnowledgeMark = { ...target.mark, ...(target.block ? {} : { lastBlockId: idOf(blocks.at(-1)) }) };
  if (renamed) delete mark.title;
  const marks: KnowledgeMarkState = { marked: target.block ? target.marks.marked : true, marks: { ...others, ...(Object.keys(mark).length ? { [idOf(blocks[0])]: mark } : {}) } };
  const next = withKnowledgeMarks({ ...document, content: { ...document.content, content: content as ChalkLeeDocument["content"]["content"] } }, marks);
  const anchors = editCardAnchors(next, target.blocks, blocks);
  const columnHistory = columns ? structuredClone({ before: all.slice(first, last + 1),
    after: (next.content.content as unknown as Block[]).slice(first, first + placed.length) }) : undefined;
  return { document: next, anchors, columnHistory, marks: { before: knowledgeMarkState(document), after: marks }, knowledgeId: idOf(blocks[0]) };
}

/**
 * The document once a piece of knowledge reads as edited on its card. What the card showed differently from the
 * document is put back: its heading keeps its own words under the name it was given, unless the teacher changed them,
 * and then they are its name; a heading the card left out stays where it was. Throws, saying why, when the edit
 * cannot be a piece of knowledge.
 */
export function withEditedKnowledge(document: ChalkLeeDocument, relativePath: string, knowledgeId: string, edited: readonly Block[],
  createId: () => string = () => `node_${crypto.randomUUID()}`) {
  const target = knowledgeEditTarget(document, relativePath, knowledgeId);
  if (!target) throw new Error("这段知识已不存在，可能已被修改或删除，请重新搜索。");
  let blocks = edited.map(block => withoutMark(structuredClone(block)));
  // The editor keeps an empty line to type after a box or table; empty lines the piece did not have are left out.
  const leading = (list: readonly Block[]) => { let count = 0; while (count < list.length && !visible(list[count])) count++; return count; };
  const trailing = (list: readonly Block[]) => { let count = 0; while (count < list.length && !visible(list[list.length - 1 - count])) count++; return count; };
  blocks = blocks.slice(Math.max(0, leading(blocks) - leading(target.shown)));
  blocks = blocks.slice(0, blocks.length - Math.max(0, trailing(blocks) - trailing(target.shown)));
  if (!blocks.some(visible)) throw new Error("知识不能为空；不需要这段时，在卡片上点“移出题库”。");
  if (blocks.some(holdsQuestion)) throw new Error("知识里不能放题目，请把题目放在知识后面。");
  if (target.block) blocks = asBlock(target.block, blocks);
  if (!STARTS.has(String(blocks[0].type))) throw new Error("知识要以标题、段落或框开头。");
  const first = target.blocks[0];
  let renamed = false;
  const shownFirst = target.shown[0];
  if (first.type === "heading" && shownFirst && tidy(nodeText(shownFirst as never)) !== tidy(nodeText(first as never))) {
    // Shown by its name, its heading keeps its own words, or takes the teacher's in place of the name.
    const heading = blocks.find(block => idOf(block) === idOf(first));
    if (heading?.type === "heading") {
      if (tidy(nodeText(heading as never)) === tidy(nodeText(shownFirst as never))) heading.content = structuredClone(first.content);
      else renamed = true;
    }
  }
  // A heading the card left out goes back after the block it followed, where that block is still there.
  const shownIds = new Set(target.shown.map(idOf));
  target.blocks.forEach((block, index) => {
    if (shownIds.has(idOf(block))) return;
    let at = -1;
    for (let earlier = index - 1; earlier >= 0 && at < 0; earlier--) at = blocks.findIndex(candidate => idOf(candidate) === idOf(target.blocks[earlier]));
    blocks.splice(at + 1, 0, structuredClone(block));
  });
  const seen = new Set<string>();
  blocks = blocks.map(block => {
    const id = idOf(block);
    if (id && !seen.has(id)) { seen.add(id); return block; }
    const fresh = createId();
    seen.add(fresh);
    return { ...block, attrs: { ...block.attrs, id: fresh } };
  });
  const result = replaced(document, target, knowledgeId, blocks, renamed, createId);
  return { ...result, before: structuredClone(target.blocks).map(withoutMark), after: blocks, renamed };
}

/**
 * The same edit on another document's copy of the piece, when it reads as the edited one did; null when it reads
 * differently or is gone. Its blocks keep their own ids and look; `pictures` are those it must take from the edited
 * document, as for a question's copies.
 */
export function withKnowledgeCopyEdit(document: ChalkLeeDocument, relativePath: string, knowledgeId: string,
  edit: { before: readonly Block[]; after: readonly Block[]; renamed: boolean }, sourceHashes: QuestionAssetHashes, copyHashes: QuestionAssetHashes,
  createId: () => string = () => `node_${crypto.randomUUID()}`) {
  const target = knowledgeEditTarget(document, relativePath, knowledgeId);
  if (!target) return null;
  const merged = blocksCopyWithEdit(edit.before, edit.after, target.blocks.map(withoutMark), sourceHashes, copyHashes, createId);
  if (!merged || !merged.blocks.length) return null;
  const blocks = target.block ? asBlock(target.block, merged.blocks) : merged.blocks;
  const result = replaced(document, target, knowledgeId, blocks, edit.renamed, createId);
  return { ...result, before: structuredClone(target.blocks).map(withoutMark), after: blocks, pictures: merged.pictures };
}

/** What a piece's blocks say, for telling whether a copy or a document still reads as it did. */
export const knowledgeContentKey = (blocks: readonly Block[], hashes: QuestionAssetHashes) => blocksContentKey(blocks, hashes);

/**
 * The document with a library edit of a piece of knowledge put back; null when the piece or the document's knowledge
 * has changed since, and the newer state is kept.
 */
export function withKnowledgeEditUndone(document: ChalkLeeDocument, change: Omit<KnowledgeContentChange, "path">, hashes: QuestionAssetHashes): ChalkLeeDocument | null {
  const all = document.content.content as unknown as Block[];
  const { before, after } = change.columnHistory ?? change;
  const from = all.findIndex(block => idOf(block) === idOf(after[0]));
  if (from < 0) return null;
  const now = all.slice(from, from + after.length);
  if (change.columnHistory && !sameChalkLeeValue(now, after)) return null;
  if (now.map(idOf).join("\u0000") !== after.map(idOf).join("\u0000") || knowledgeContentKey(now, hashes) !== knowledgeContentKey(after, hashes)) return null;
  if (!sameKnowledgeMarks(knowledgeMarkState(document), change.marks.after)) return null;
  const content = [...all.slice(0, from), ...structuredClone(before), ...all.slice(from + after.length)];
  const restored = withKnowledgeMarks({ ...document, content: { ...document.content, content: content as never } }, change.marks.before);
  restoreCardAnchors(restored, change.anchors);
  return restored;
}
