import { Fragment, type Node } from "@tiptap/pm/model";

// The unmounted prefix and suffix stay fixed while the visible blocks change.
// Keep their context outside the document and its serialized attributes.
type Origin = { paper: Node; from: number; to: number; offset: number; initial: Node };
const origins = new WeakMap<Node, Origin>();
const offsets = new WeakMap<Node, number[]>();

export function paperRangeOrigin(doc: Node): Readonly<Origin> | undefined {
  return origins.get(doc);
}

export function carryPaperRange(before: Node, after: Node) {
  if (before === after) return;
  const origin = origins.get(before);
  if (origin) origins.set(after, origin);
}

export function hasFollowingPaperBlocks(doc: Node) {
  const origin = origins.get(doc);
  return !!origin && origin.to < origin.paper.childCount;
}

export function paperBlockOffset(doc: Node, index: number) {
  const starts = offsets.get(doc) ?? [0];
  for (let i = starts.length - 1; i < index; i++) starts.push(starts[i] + doc.child(i).nodeSize);
  offsets.set(doc, starts);
  return starts[index];
}

/** A contiguous range of whole root blocks. Positions inside the range differ
 * from paper positions by a constant even for operations with multiple steps. */
export function paperRange(doc: Node, from: number, to: number) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > doc.childCount)
    throw new RangeError("Invalid paper range");
  const content = doc.content.content;
  const local = doc.copy(Fragment.fromArray(content.slice(from, to)));
  // Advance the index once when measuring consecutive ranges of a long paper.
  const offset = paperBlockOffset(doc, from);
  origins.set(local, { paper: doc, from, to, offset, initial: local });
  return { from, to, offset, doc: local };
}
