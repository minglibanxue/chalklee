import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeRange } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { sameChalkLeeValue, type ChalkLeeDocument } from "@chalklee/format";
import { knowledgeKindOf, knowledgeMarkOf, knowledgeOwnGrades, knowledgeRanges, knowledgeRemoved } from "../../../shared/questionBank/knowledge";
import { KNOWLEDGE_HOLDS, knowledgeBlockStands, withKnowledgeBlocks } from "../../../shared/questionBank/knowledgeBlocks";
import { isQuestionContextTag } from "../../../shared/questionBank/search";
import { knowledgeInsertLevel, knowledgeMarksShown, type KnowledgeMarkState } from "../../../shared/questionBank/knowledgeMarks";
import { chalkLeeBoxLabel, type ChalkLeeEditorLayout } from "./layoutAppearance";
import type { ChalkLeePaperSettings } from "./paperSettings";

/** A piece of knowledge on the paper, by its first and last top-level block. */
export interface ChalkLeeKnowledgePiece {
  id: string;
  lastId: string;
  /** Its name as the question bank lists it. */
  title: string;
  /** The name the teacher or ChalkLee AI gave it; null when its own words name it. */
  ownTitle: string | null;
  /** What names it without a name of its own: its heading, its box's title or its opening words. */
  autoTitle: string;
  tags: string[];
  /** Whether its knowledge points were set for it, rather than taken from the questions after it. */
  ownTags: boolean;
  /** The grades set on it; empty when it takes the paper's. */
  grades: number[];
  /** Marked by ChalkLee AI or the teacher, or knowledge by its kind, rather than found by its headings. */
  marked: boolean;
  /** What kind of block it is (知识要点, 方法), for one that is knowledge by its kind. */
  kind?: string;
  /** Kept out of the question bank: taken out by the teacher, or with nothing written in it yet. */
  unlisted?: "removed" | "empty";
  /** Its first and last top-level block's index in the paper it was read from. */
  from: number;
  to: number;
}

type JsonNode = { type?: string; text?: string; attrs?: Record<string, any>; content?: JsonNode[] };

const isQuestionNode = (node: ProseMirrorNode) => node.type.name === "question" || node.type.name === "questionGroup";
const holdsQuestionNode = (node: ProseMirrorNode) => {
  if (isQuestionNode(node)) return true;
  let found = false;
  node.descendants(child => { if (found) return false; if (isQuestionNode(child)) { found = true; return false; } return true; });
  return found;
};
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The paper as the question bank reads it for its knowledge: its questions only by their ids and knowledge points. */
export function chalkLeeKnowledgeDocument(doc: ProseMirrorNode, title: string): ChalkLeeDocument {
  const content: JsonNode[] = [];
  doc.forEach(node => content.push(isQuestionNode(node)
    ? { type: node.type.name, attrs: { id: node.attrs.id, ...(Array.isArray(node.attrs.tags) ? { tags: node.attrs.tags } : {}) } }
    : node.toJSON()));
  const paper = doc.attrs.runtimeMetadata as ChalkLeePaperSettings | null;
  return {
    metadata: { title, ...(paper?.grade != null ? { grade: paper.grade } : {}), ...(paper?.subject ? { subject: paper.subject } : {}), ...(paper?.knowledgeMarked ? { knowledgeMarked: true } : {}) },
    content: { type: "doc", content }
  } as unknown as ChalkLeeDocument;
}

function autoTitleOf(node: ProseMirrorNode, single: boolean) {
  if (node.type.name === "box" && typeof node.attrs.label === "string" && oneLine(node.attrs.label)) return oneLine(node.attrs.label);
  let first = "";
  if (node.type.name === "box") node.forEach(child => { first ||= oneLine(child.textContent); });
  else first = oneLine(node.textContent);
  if (node.type.name === "heading") return first;
  return first.length <= 24 && !single ? first : `${first.slice(0, 24)}…`;
}

/** The paper's knowledge as the question bank finds it: marked, or else found by its headings. */
export function chalkLeeKnowledgePieces(doc: ProseMirrorNode, title: string, relativePath: string): ChalkLeeKnowledgePiece[] {
  const document = chalkLeeKnowledgeDocument(doc, title);
  const marked = document.metadata.knowledgeMarked === true;
  const blocks = document.content.content as unknown as JsonNode[];
  const index = new Map(blocks.map((block, at) => [String(block.attrs?.id ?? ""), at]));
  return knowledgeRanges(document, relativePath).flatMap(range => {
    const from = index.get(range.id), to = index.get(range.lastId);
    if (from === undefined || to === undefined) return [];
    const mark = marked || range.kind ? knowledgeMarkOf(blocks[from]) : null;
    return [{ ...range, ownTitle: mark?.title ?? null, autoTitle: autoTitleOf(doc.child(from), from === to),
      ownTags: Boolean(mark?.tags?.some(tag => !isQuestionContextTag(tag))), grades: knowledgeOwnGrades(mark?.tags), marked: marked || Boolean(range.kind), from, to }];
  });
}

/** A block that is knowledge by its kind and the question bank does not list: taken out of it, or empty or just made. */
function unlistedPiece(node: ProseMirrorNode, at: number): ChalkLeeKnowledgePiece | null {
  if (node.type.name !== "box" || typeof node.attrs.kind !== "string") return null;
  const block: JsonNode = { type: "box", attrs: node.attrs, content: holdsQuestionNode(node) ? [{ type: "question" }] : [] };
  const kind = knowledgeKindOf(block), id = String(node.attrs.id ?? "");
  if (!kind || !id) return null;
  const mark = knowledgeMarkOf(block), words = oneLine(node.textContent);
  return { id, lastId: id, title: mark?.title ?? (words.length > 24 ? `${words.slice(0, 24)}…` : words || kind), ownTitle: mark?.title ?? null, autoTitle: autoTitleOf(node, true) || kind,
    tags: mark?.tags?.filter(tag => !isQuestionContextTag(tag)) ?? [], ownTags: Boolean(mark?.tags?.some(tag => !isQuestionContextTag(tag))), grades: knowledgeOwnGrades(mark?.tags),
    marked: true, kind, unlisted: knowledgeRemoved(block) ? "removed" : "empty", from: at, to: at };
}

/**
 * The pieces where the paper holds them now, by their blocks' ids, with its blocks of knowledge the question bank does
 * not list; a piece whose blocks are gone or out of order is left out.
 */
export function chalkLeeKnowledgeSpans(doc: ProseMirrorNode, pieces: readonly ChalkLeeKnowledgePiece[]): ChalkLeeKnowledgePiece[] {
  const index = new Map<string, number>();
  const listed = new Set(pieces.map(piece => piece.id));
  const others: ChalkLeeKnowledgePiece[] = [];
  doc.forEach((node, _offset, at) => {
    if (typeof node.attrs.id !== "string") return;
    index.set(node.attrs.id, at);
    const other = listed.has(node.attrs.id) ? null : unlistedPiece(node, at);
    if (other) others.push(other);
  });
  const spans = pieces.flatMap(piece => {
    const from = index.get(piece.id), to = index.get(piece.lastId);
    return from === undefined || to === undefined || to < from ? [] : [from === piece.from && to === piece.to ? piece : { ...piece, from, to }];
  });
  return others.length ? [...spans, ...others].sort((left, right) => left.from - right.from || right.to - left.to) : spans;
}

/** The piece a top-level block is in: of two, as 方法 under a heading that is knowledge too, the smaller. */
export const chalkLeeKnowledgeAt = (spans: readonly ChalkLeeKnowledgePiece[], index: number) =>
  spans.reduce<ChalkLeeKnowledgePiece | null>((found, span) => span.from <= index && index <= span.to && (!found || span.to - span.from < found.to - found.from) ? span : found, null);

/** Where a top-level block starts and ends. */
function blockBounds(doc: ProseMirrorNode, index: number) {
  let position = 0;
  for (let at = 0; at < index; at++) position += doc.child(at).nodeSize;
  return { from: position, to: position + doc.child(index).nodeSize };
}

/** The top-level blocks of a piece as positions: the start of its first and the end of its last. */
export function chalkLeeKnowledgeBounds(doc: ProseMirrorNode, span: Pick<ChalkLeeKnowledgePiece, "from" | "to">) {
  if (span.to >= doc.childCount) return null;
  return { from: blockBounds(doc, span.from).from, to: blockBounds(doc, span.to).to };
}

/** The whole text of a piece selected, as the teacher drags over it: to copy, delete or type over it. */
export function chalkLeeSelectKnowledgeTransaction(state: EditorState, span: Pick<ChalkLeeKnowledgePiece, "from" | "to">) {
  const bounds = chalkLeeKnowledgeBounds(state.doc, span);
  if (!bounds) return null;
  const start = Selection.findFrom(state.doc.resolve(bounds.from), 1, true);
  const end = Selection.findFrom(state.doc.resolve(bounds.to), -1, true);
  if (!start || !end || end.to < start.from) return null;
  return state.tr.setSelection(TextSelection.create(state.doc, start.from, end.to));
}

/** These knowledge marks and no others on the paper a transaction leaves, with whether its knowledge is marked. */
export function applyChalkLeeKnowledgeMarks(transaction: Transaction, next: KnowledgeMarkState) {
  transaction.doc.forEach((node, position) => {
    if (!("knowledge" in node.attrs)) return;
    const wanted = typeof node.attrs.id === "string" ? next.marks[node.attrs.id] ?? null : null;
    if (JSON.stringify(node.attrs.knowledge ?? null) !== JSON.stringify(wanted)) transaction.setNodeAttribute(position, "knowledge", wanted);
  });
  const paper = (transaction.doc.attrs.runtimeMetadata as ChalkLeePaperSettings | null) ?? { year: null, grade: null, note: null, citation: null, subject: null };
  if ((paper.knowledgeMarked === true) !== next.marked) transaction.setDocAttribute("runtimeMetadata", { ...paper, knowledgeMarked: next.marked });
  return transaction;
}

/** The paper with these knowledge marks and no others, as one step: undone together with whether it is marked. */
export function chalkLeeKnowledgeMarksTransaction(state: EditorState, next: KnowledgeMarkState) {
  const transaction = applyChalkLeeKnowledgeMarks(state.tr, next);
  return transaction.steps.length ? transaction : null;
}

/**
 * Where knowledge goes in at `position`: the heading level it starts at there, and the paper's knowledge as it shows now,
 * to be kept as marks once the paper is marked by the piece going in. In a document found by its headings, a piece put
 * in without a mark would be read by them too, and run on past its end into what follows it.
 */
export function chalkLeeKnowledgeInsertPlan(doc: ProseMirrorNode, title: string, relativePath: string, position: number) {
  const paper = chalkLeeKnowledgeDocument(doc, title);
  const { marks } = knowledgeMarksShown(paper, relativePath);
  const lastIds = new Map(Object.entries(marks).flatMap(([id, mark]) => mark.lastBlockId ? [[id, mark.lastBlockId] as const] : []));
  return { marks, level: knowledgeInsertLevel(paper.content.content as never, doc.resolve(position).index(0), new Set(Object.keys(marks)), lastIds) };
}

/**
 * Knowledge put in between `from` and `to`, with questions among it or not, as one step with the marks that keep it and
 * the rest as they were; each piece's first node carries its own mark.
 */
export function chalkLeeInsertKnowledgeTransaction(state: EditorState, from: number, to: number, nodes: readonly ProseMirrorNode[], marks: KnowledgeMarkState["marks"]) {
  const transaction = state.tr.replaceWith(from, to, nodes);
  const own = Object.fromEntries(nodes.flatMap(node => node.attrs.knowledge ? [[String(node.attrs.id), node.attrs.knowledge]] : []));
  // A block that is knowledge by its kind needs no mark to be told from the rest: the paper's other knowledge is still
  // found as it was.
  const kinds = (node: ProseMirrorNode) => isQuestionNode(node) || knowledgeKindOf({ type: node.type.name, attrs: node.attrs, content: holdsQuestionNode(node) ? [{ type: "question" }] : [] }) !== null;
  if (nodes.every(kinds)) return transaction;
  return applyChalkLeeKnowledgeMarks(transaction, { marked: true, marks: { ...marks, ...own } });
}

/**
 * Where the caret goes for 配题 on a piece of knowledge, so the questions chosen beside the paper follow its examples:
 * in the last question straight after it, or at its own end when none follows. `after` names that question.
 */
export function chalkLeeKnowledgePairTransaction(state: EditorState, span: Pick<ChalkLeeKnowledgePiece, "to">) {
  const { doc } = state;
  const last = knowledgeExamplesEnd(doc, span);
  let position = 0;
  for (let at = 0; at < last; at++) position += doc.child(at).nodeSize;
  const node = doc.child(last);
  const end = position + node.nodeSize;
  const selection = node.isTextblock ? TextSelection.create(doc, end - 1)
    : last > span.to || node.type.spec.selectable === false ? TextSelection.near(doc.resolve(end - 1), -1)
    : NodeSelection.create(doc, position);
  return { transaction: state.tr.setSelection(selection).scrollIntoView(), after: last > span.to ? String(node.attrs.id) : null };
}

/** The last top-level block of a piece and the questions straight after it, its examples. */
function knowledgeExamplesEnd(doc: ProseMirrorNode, span: Pick<ChalkLeeKnowledgePiece, "to">) {
  let last = span.to;
  while (last + 1 < doc.childCount && ["question", "questionGroup"].includes(doc.child(last + 1).type.name)) last++;
  return last;
}

/**
 * Where knowledge goes after a piece, with the caret in it: past its examples, so it neither splits the piece nor
 * comes between the piece and its questions. The id of the block it follows.
 */
export function chalkLeeKnowledgeAfter(doc: ProseMirrorNode, span: Pick<ChalkLeeKnowledgePiece, "to">): string | null {
  if (span.to >= doc.childCount) return null;
  const id = doc.child(knowledgeExamplesEnd(doc, span)).attrs.id;
  return typeof id === "string" ? id : null;
}

/**
 * Another piece in place of `span`: the positions it takes, the paper's other knowledge as it shows now (kept as
 * marks), and the heading level the new piece starts at, the old one's when it opened with a heading. Its examples
 * stay after it.
 */
export function chalkLeeKnowledgeReplacePlan(doc: ProseMirrorNode, title: string, relativePath: string, span: Pick<ChalkLeeKnowledgePiece, "id" | "from" | "to">) {
  const bounds = chalkLeeKnowledgeBounds(doc, span);
  if (!bounds) return null;
  const paper = chalkLeeKnowledgeDocument(doc, title);
  const { marks } = knowledgeMarksShown(paper, relativePath);
  const others = Object.fromEntries(Object.entries(marks).filter(([id]) => id !== span.id));
  const first = doc.child(span.from);
  const lastIds = new Map(Object.entries(others).flatMap(([id, mark]) => mark.lastBlockId ? [[id, mark.lastBlockId] as const] : []));
  const level = first.type.name === "heading" ? Math.max(1, Math.min(6, Number(first.attrs.level) || 1))
    : knowledgeInsertLevel(paper.content.content as never, span.from, new Set(Object.keys(others)), lastIds);
  return { ...bounds, marks: others, level };
}

/**
 * The pieces whose words stand on the paper without a frame, so nothing but the bar beside the caret tells they are
 * knowledge and 排版 has no look for them: those of an older document, or put in from one.
 */
export const chalkLeeUnframedKnowledge = (doc: ProseMirrorNode, spans: readonly ChalkLeeKnowledgePiece[]) => spans.filter(span => {
  if (span.kind) return false;
  for (let at = span.from; at <= span.to && at < doc.childCount; at++) {
    const node = doc.child(at);
    if (KNOWLEDGE_HOLDS.has(node.type.name) && knowledgeBlockStands(node.toJSON())) return true;
  }
  return false;
});

/**
 * The paper's older knowledge made blocks of 知识要点, as one step: the words of each piece framed where they stand, the
 * headings over them the paper's own, and its name and knowledge points kept. A frame a piece had already becomes the
 * kind its title says. From then on the paper's knowledge is its blocks; a heading with nothing under it, or only a
 * picture for what follows to run round, is not knowledge any more.
 */
export function chalkLeeFrameKnowledgeTransaction(state: EditorState, title: string, relativePath: string): Transaction | null {
  const { doc, schema } = state;
  const layout = doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const paper = chalkLeeKnowledgeDocument(doc, title);
  const blocks = paper.content.content as unknown as JsonNode[];
  const items = chalkLeeKnowledgePieces(doc, title, relativePath).filter(piece => !piece.kind).map(piece => {
    const tags = paper.metadata.knowledgeMarked ? knowledgeMarkOf(blocks[piece.from])?.tags : undefined;
    return { id: piece.id, lastBlockId: piece.lastId, ...(piece.ownTitle ? { title: piece.ownTitle } : {}), ...(tags?.length ? { tags } : {}) };
  });
  // Each block by its place, so the paper's own blocks stay as they are and only what becomes of them is read back.
  const placed = blocks.map((block, index) => ({ ...block, attrs: { ...block.attrs, place: index,
    ...(block.type === "box" ? { label: chalkLeeBoxLabel(layout, block.attrs ?? {}) } : {}) } }));
  const made = withKnowledgeBlocks({ ...paper, appearance: { boxStyles: layout?.boxStyles ?? {}, defaults: layout?.boxStyleRef ? { boxStyleRef: layout.boxStyleRef } : {} },
    content: { type: "doc", content: placed } } as unknown as ChalkLeeDocument, items, { rest: "keep", pictures: true });
  const starts: number[] = [];
  doc.forEach((_node, position) => { starts.push(position); });
  const transaction = state.tr;
  const set = (at: number, name: string, value: unknown) => {
    if (name in doc.child(at).attrs && !sameChalkLeeValue(doc.child(at).attrs[name] ?? null, value ?? null)) transaction.setNodeAttribute(starts[at], name, value ?? null);
  };
  const frames: Array<{ from: number; to: number; attrs: Record<string, unknown> }> = [];
  for (const block of made.content.content as unknown as JsonNode[]) {
    const place = block.attrs?.place as number | undefined;
    if (place !== undefined) {
      set(place, "knowledge", block.attrs!.knowledge);
      if (block.type === "box") set(place, "kind", block.attrs!.kind);
      continue;
    }
    const held = block.content!.map(child => child.attrs!.place as number);
    for (const at of held) set(at, "knowledge", null);
    frames.push({ from: held[0], to: held[held.length - 1], attrs: { ...block.attrs, id: `node_${crypto.randomUUID()}` } });
  }
  if (!frames.length) return null;
  // Wrapped where they stand, the last first, so the caret and what is selected stay on the same words.
  for (const { from, to, attrs } of frames.reverse()) {
    const end = starts[to] + doc.child(to).nodeSize;
    transaction.wrap(new NodeRange(transaction.doc.resolve(starts[from]), transaction.doc.resolve(end), 0), [{ type: schema.nodes.box, attrs }]);
  }
  if (!sameChalkLeeValue(layout?.boxStyles ?? {}, made.appearance.boxStyles ?? {})) transaction.setDocAttribute("runtimeLayout", { ...layout, boxStyles: made.appearance.boxStyles });
  const settings = doc.attrs.runtimeMetadata as ChalkLeePaperSettings | null;
  if (!settings?.knowledgeMarked) transaction.setDocAttribute("runtimeMetadata", { ...settings ?? { year: null, grade: null, note: null, citation: null, subject: null }, knowledgeMarked: true });
  return transaction;
}
