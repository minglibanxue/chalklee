import { NodeRange, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { chalkLeeKnowledgeSelection } from "./knowledgePieces";
import { CHALKLEE_BOX_PRESETS, CHALKLEE_KNOWLEDGE_BOX_PRESET, chalkLeeBoxPresetStyleName } from "../../../shared/document/boxPresets";
import { chalkLeeBoxKindReader, chalkLeeBoxKinds } from "./boxKinds";
import { chalkLeeBoxTitleWord } from "./boxNumbering";
import { chalkLeeBoxLabel, type ChalkLeeEditorLayout } from "./layoutAppearance";

/**
 * Knowledge is a 栏目 like 方法 or 注意: what is set as knowledge goes into a 知识 栏目, which 排版 gives a look as it
 * does any other, 不加框 to start with so the paper looks as before. Its headings stay outside, above it: they are the
 * paper's own, numbered and in its contents. Taken back, the 栏目 goes and its words stay where they are.
 */
export const CHALKLEE_KNOWLEDGE_WORD = "知识";

/** What a 知识 栏目 holds: what a 栏目 may hold, apart from questions. */
const HELD = new Set(["paragraph", "image", "graphic", "blockMath", "table", "answerLines"]);

const layoutOf = (doc: ProseMirrorNode) => doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;

/** Whether the box is a 知识 栏目. */
export function chalkLeeIsKnowledgeBox(doc: ProseMirrorNode, box: ProseMirrorNode) {
  return box.type.name === "box" && chalkLeeBoxKindReader(doc)(box.attrs).word === CHALKLEE_KNOWLEDGE_WORD;
}

/**
 * The look and title a new 知识 栏目 takes: that of the paper's 知识 栏目 when it has some, so they stay one kind;
 * else 不加框, copied into the document by the layout returned.
 */
export function chalkLeeKnowledgeBoxKind(doc: ProseMirrorNode): { styleRef: string | null; label: string | null; layout: ChalkLeeEditorLayout | null } {
  const layout = layoutOf(doc);
  const titled = (styleRef: string | null) => {
    const own = chalkLeeBoxTitleWord(chalkLeeBoxLabel(layout, { styleRef }).trim());
    return own === CHALKLEE_KNOWLEDGE_WORD ? null : CHALKLEE_KNOWLEDGE_WORD;
  };
  const known = chalkLeeBoxKinds(doc).find(kind => kind.word === CHALKLEE_KNOWLEDGE_WORD);
  if (known) return { styleRef: known.style, label: titled(known.style), layout: null };
  const name = chalkLeeBoxPresetStyleName(CHALKLEE_KNOWLEDGE_BOX_PRESET);
  const preset = CHALKLEE_BOX_PRESETS.find(item => item.id === CHALKLEE_KNOWLEDGE_BOX_PRESET)!;
  const added = !layout || layout.boxStyles[name] ? null : { ...layout, boxStyles: { ...layout.boxStyles, [name]: structuredClone(preset.style) } };
  return { styleRef: name, label: CHALKLEE_KNOWLEDGE_WORD, layout: added };
}

/** The top-level index of the block with this id, or -1. */
function topIndex(doc: ProseMirrorNode, id: string) {
  let found = -1;
  doc.forEach((node, _, index) => { if (found < 0 && String(node.attrs.id) === id) found = index; });
  return found;
}

/**
 * The top-level blocks from `firstId` to `lastId` put in 知识 栏目, in `transaction`: each run of plain blocks in one,
 * headings and other 栏目 (an 注意 in the knowledge) left as they are; with `retype`, a 栏目 among them becomes 知识
 * too. A mark of knowledge a block brings goes onto its 栏目, and marks that end at one end at its 栏目. Returns the
 * ids of the first and last top-level block the blocks now are, or null where there is nothing to do.
 */
export function chalkLeeWrapKnowledge(transaction: Transaction, firstId: string, lastId: string, retype = false): { firstId: string; lastId: string } | null {
  const start = topIndex(transaction.doc, firstId), end = topIndex(transaction.doc, lastId);
  if (start < 0 || end < start) return null;
  const kind = chalkLeeKnowledgeBoxKind(transaction.doc);
  if (kind.layout) transaction.setDocAttribute("runtimeLayout", kind.layout);
  const { schema } = transaction.doc.type;
  const knowledgeBox = (node: ProseMirrorNode) => chalkLeeIsKnowledgeBox(transaction.doc, node);
  // The runs, by top-level index, before anything moves.
  const runs: Array<[number, number]> = [];
  const boxes: number[] = [];
  for (let index = start; index <= end; index++) {
    const node = transaction.doc.child(index);
    if (HELD.has(node.type.name)) {
      const last = runs[runs.length - 1];
      if (last && last[1] === index - 1) last[1] = index;
      else runs.push([index, index]);
    } else if (retype && node.type.name === "box" && !knowledgeBox(node)) boxes.push(index);
  }
  const positionOf = (index: number) => { let position = 0; for (let at = 0; at < index; at++) position += transaction.doc.child(at).nodeSize; return position; };
  // A 栏目 made 知识 keeps what it holds and its id.
  for (const index of boxes) {
    const at = positionOf(index), node = transaction.doc.child(index);
    transaction.setNodeMarkup(at, undefined, { ...node.attrs, styleRef: kind.styleRef, label: kind.label });
  }
  const moved = new Map<string, string>();
  for (const [from, to] of [...runs].reverse()) {
    const at = positionOf(from);
    let size = 0;
    for (let index = from; index <= to; index++) size += transaction.doc.child(index).nodeSize;
    const firstNode = transaction.doc.child(from);
    const id = `node_${crypto.randomUUID()}`;
    for (let index = from; index <= to; index++) moved.set(String(transaction.doc.child(index).attrs.id), id);
    const range = new NodeRange(transaction.doc.resolve(at), transaction.doc.resolve(at + size), 0);
    transaction.wrap(range, [{ type: schema.nodes.box, attrs: {
      id, ...(kind.styleRef ? { styleRef: kind.styleRef } : {}), ...(kind.label !== null ? { label: kind.label } : {}),
      ...(firstNode.attrs.knowledge ? { knowledge: firstNode.attrs.knowledge } : {})
    } }]);
    // Marks are the top level's: the 栏目 carries the one its first block brought.
    let inner = at + 1;
    for (let index = from; index <= to; index++) {
      const node = transaction.doc.nodeAt(inner)!;
      if (node.attrs.knowledge) transaction.setNodeMarkup(inner, undefined, { ...node.attrs, knowledge: null });
      inner += node.nodeSize;
    }
  }
  transaction.doc.forEach((node, position) => {
    const ends = node.attrs.knowledge?.lastBlockId;
    if (typeof ends === "string" && moved.has(ends)) {
      transaction.setNodeMarkup(position, undefined, { ...node.attrs, knowledge: { ...node.attrs.knowledge, lastBlockId: moved.get(ends) } });
    }
  });
  return { firstId: moved.get(firstId) ?? firstId, lastId: moved.get(lastId) ?? lastId };
}

/** The 知识 栏目 from `firstId` to `lastId` taken off in `transaction`, their words left where they are. */
export function chalkLeeUnwrapKnowledge(transaction: Transaction, firstId: string, lastId: string) {
  const start = topIndex(transaction.doc, firstId), end = topIndex(transaction.doc, lastId);
  if (start < 0 || end < start) return;
  const found: number[] = [];
  transaction.doc.forEach((node, at, index) => {
    if (index >= start && index <= end && chalkLeeIsKnowledgeBox(transaction.doc, node)) found.push(at);
  });
  for (const at of found.reverse()) {
    const box = transaction.doc.nodeAt(at)!;
    const $from = transaction.doc.resolve(at + 1), $to = transaction.doc.resolve(at + box.nodeSize - 1);
    transaction.lift(new NodeRange($from, $to, 1), 0);
  }
}

/**
 * What 知识 in the type menu puts in a 知识 栏目: the blocks selected, or the paragraph the caret is in, as 方法 or
 * 注意 would take it. Null where the caret is in a question, a 栏目 or a table, or nothing selected can be knowledge.
 */
export function chalkLeeKnowledgeRangeAt(state: EditorState): { firstId: string; lastId: string } | null {
  const selected = chalkLeeKnowledgeSelection(state);
  if (selected) return { firstId: selected.firstId, lastId: selected.lastId };
  const { $from, $to } = state.selection;
  if ($from.depth !== 1 || $to.depth !== 1 || $from.index(0) !== $to.index(0)) return null;
  const block = $from.node(1);
  return HELD.has(block.type.name) && typeof block.attrs.id === "string" ? { firstId: block.attrs.id, lastId: block.attrs.id } : null;
}
