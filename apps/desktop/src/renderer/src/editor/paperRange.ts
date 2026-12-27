import { Fragment, type Node } from "@tiptap/pm/model";

// The unmounted prefix and suffix stay fixed while the visible blocks change.
// Keep their context outside the document and its serialized attributes.
type Origin = { paper: Node; from: number; to: number; offset: number; initial: Node };
const origins = new WeakMap<Node, Origin>();
const offsets = new WeakMap<Node, number[]>();
const headingCounts = new WeakMap<Fragment, { level: number; before: number[][] }>();

export const TILE_BUDGET = 800;
const costs = new WeakMap<Node, number>();
export function paperBlockCost(block: Node) {
  const previous = costs.get(block);
  if (previous) return previous;
  let weight = 1;
  block.descendants(node => {
    const name = node.type.name;
    weight += name === "mathInline" || name === "blockMath" ? 30 : name === "question" ? 35
      : name === "imageInline" || name === "image" ? 14 : 1;
  });
  costs.set(block, weight);
  return weight;
}

// A top-level question also mounts its own controls, just like a question in a group.
export function paperMountCost(block: Node) {
  return paperBlockCost(block) + (block.type.name === "question" ? 35 : 0);
}

/** Before the first page is measured, mount at most one batch. Even one question group may fill several pages. */
export function initialPaperEnd(doc: Node) {
  const limit = Math.min(32, doc.childCount);
  let weight = 0;
  for (let i = 0; i < limit; i++) {
    weight += paperMountCost(doc.child(i));
    if (weight > TILE_BUDGET) return Math.max(1, i);
  }
  return limit;
}

/** Seed the three automatic heading counters with the chapters before a
 * mounted range. Only numbered headings need a new set of counts. */
export function paperHeadingCounts(doc: Node, from: number, level: number) {
  let index = headingCounts.get(doc.content);
  if (index?.level !== level) {
    let counts = [0, 0, 0];
    const before = [counts];
    doc.forEach(node => {
      if (node.type.name === "heading") {
        const rank = Number(node.attrs.level) - level;
        if (rank >= 0 && rank < counts.length) {
          counts = counts.slice();
          counts[rank]++;
          counts.fill(0, rank + 1);
        }
      }
      before.push(counts);
    });
    headingCounts.set(doc.content, index = { level, before });
  }
  return index.before[from];
}

export function seedPaperHeadings(surface: HTMLElement, doc: Node, from: number, level: number) {
  const reset = level ? paperHeadingCounts(doc, from, level).map((n, i) => `chalklee-heading-${i + 1} ${n}`).join(" ") : "";
  if (surface.style.counterReset !== reset) surface.style.counterReset = reset;
}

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
