import type { ChalkLeePictureAnchor as Anchor } from "@chalklee/format";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { StepMap } from "@tiptap/pm/transform";
import { blockContentKinds, FREE } from "./blockContent";
import { chalkLeeFlowingQuestion, chalkLeeFreeRegion } from "./imageFlow";

export type Block = { node: PMNode; pos: number };
export type Owner = Block & { body: boolean };

/** The document owns the picture. A page and a rendering slot are temporary and can change on every reflow. */
export function ownerOf(doc: PMNode, pos: number): Owner | null {
  const $pos = doc.resolve(pos);
  if (!$pos.depth) return { pos, node: $pos.nodeAfter!, body: true };
  const root = $pos.node(1);
  if (!chalkLeeFlowingQuestion(root)) return null;
  const region = $pos.parent.type.name;
  if ($pos.depth === 2 && (region === "questionStem" || region === "questionMaterial")) {
    return { node: root, pos: $pos.before(1), body: false };
  }
  return null;
}

export type Picture = Block & { owner: Owner };
type IndexedPicture = Picture & { index: number };
const byDocument = new WeakMap<PMNode, IndexedPicture[]>();

export function pictures(doc: PMNode) {
  const cached = byDocument.get(doc);
  if (cached) return cached;
  const found: IndexedPicture[] = [];
  const add = (node: PMNode, pos: number, owner: Owner, index: number) => {
    if (node.type.name !== "image" || !(blockContentKinds(node) & FREE)) return;
    // Before text anchors, the distance was measured from the image node in the stem.
    const legacy = !owner.body && node.attrs.offsetYPt && !node.attrs.besideQuestionId;
    if (node.attrs.pictureAnchor || legacy) found.push({ node, pos, owner, index });
  };
  // Visit the same two locations as ownerOf, carrying the root position along.
  // Resolving each picture from the beginning is quadratic on illustrated papers.
  if (blockContentKinds(doc) & FREE) doc.forEach((node, pos, index) => {
    if (!(blockContentKinds(node) & FREE)) return;
    if (node.type.name === "image") return add(node, pos, { node, pos, body: true }, index);
    const region = chalkLeeFreeRegion(node);
    if (!region || !(blockContentKinds(region) & FREE)) return;
    const owner = { node, pos, body: false };
    region.forEach((child, offset) => add(child, pos + 2 + offset, owner, index));
  });
  byDocument.set(doc, found);
  return found;
}

/** Only text that can serve as a placement target. Never enter individual options or table cells. */
export function blocks(root: Block, visit: (block: Block) => void) {
  if (root.node.type.name === "paragraph") { visit(root); return; }
  if (!chalkLeeFlowingQuestion(root.node)) return;
  visit(root);
  root.node.descendants((node, offset) => {
    if (!node.isBlock) return false;
    if (node.attrs.id && ["paragraph", "optionGroup", "question", "questionAnswer", "questionAnalysis", "answerLines"].includes(node.type.name)) {
      visit({ node, pos: root.pos + 1 + offset });
    }
    return !node.isTextblock && node.type.name !== "optionGroup" && node.type.name !== "table";
  });
}

// Moving a picture in place changes the containing question node but not the
// addresses of its text. Resolve the current node within its root on demand.
type Address = { index: number; start: number; pos: number };
type AddressIndex = { targets: Map<string, Address>; shift?: StepMap };
const references = new WeakMap<PMNode, AddressIndex>();

export function reusePictureReferences(before: PMNode, after: PMNode, shift?: StepMap) {
  const index = references.get(before);
  if (!index) return;
  if (!shift) references.set(after, index);
  // A picture replacing its own paragraph leaves every root at the same
  // index. Map only the addresses we read, without retaining a chain of edits.
  else if (!index.shift) references.set(after, { targets: index.targets, shift });
}

function addressOf(doc: PMNode, id: string) {
  let index = references.get(doc);
  if (!index) {
    const targets = new Map<string, Address>();
    doc.forEach((node, start, index) => blocks({ node, pos: start }, block => {
      targets.set(block.node.attrs.id, { index, start, pos: block.pos });
    }));
    index = { targets };
    references.set(doc, index);
  }
  const at = index.targets.get(id);
  if (!at || !index.shift) return at;
  const mapped = index.shift.mapResult(at.pos);
  if (mapped.deleted) return;
  return { index: at.index, start: index.shift.map(at.start), pos: mapped.pos };
}

export function reference(doc: PMNode, owner: Owner, anchor: Anchor) {
  if (!anchor.blockId) return owner;
  const at = addressOf(doc, anchor.blockId);
  if (!at) return;
  const root = doc.child(at.index);
  const node = at.pos === at.start ? root : root.nodeAt(at.pos - at.start - 1);
  if (node) return { node, pos: at.pos };
}

function regionHidden(doc: PMNode, block: Block, hidden: Set<string>) {
  if (!hidden.size) return false;
  const at = doc.resolve(block.pos);
  if (hidden.has(block.node.type.name)) return true;
  for (let i = 1; i <= at.depth; i++) if (hidden.has(at.node(i).type.name)) return true;
  return false;
}

type Visibility = { hidden: Set<string>; heights?: WeakMap<PMNode, number>; columns?: boolean };
const studentHeights = new WeakMap<Element, WeakMap<PMNode, number>>();

export function pictureVisibility(paper: Element | null): Visibility {
  const hidden = new Set<string>();
  if (paper?.matches(".hide-analysis, .solutions-at-end")) hidden.add("questionAnalysis");
  if (paper?.matches(".hide-answers, .solutions-at-end")) hidden.add("questionAnswer");
  return { hidden, heights: paper ? studentHeights.get(paper) : undefined, columns: Number(paper?.getAttribute("data-column-count")) > 1 };
}

function wholeQuestion(anchor: Anchor, target: Block, owner: Owner) {
  return (target.pos < owner.pos || target.pos >= owner.pos + owner.node.nodeSize)
    && anchor.offsetPt > 0 && chalkLeeFlowingQuestion(target.node)
    && target.node.content.content.some(child => child.type.name === "questionAnalysis" || child.type.name === "questionAnswer");
}

/** Older placements can refer to the whole question instead of a line in its solution.
 * Resolve them once for this paper width, before either end scrolls out of the window. */
export function studentPictureTargets(paper: Element, doc: PMNode, heights: WeakMap<PMNode, number>) {
  studentHeights.set(paper, heights);
  const targets = new Set<Block>();
  if (paper.matches(".hide-analysis.hide-answers")) for (const { node, owner } of pictures(doc)) {
    const anchor: Anchor | undefined = node.attrs.pictureAnchor;
    if (!anchor?.blockId || node.attrs.studentAnchor) continue;
    const at = reference(doc, owner, anchor);
    if (at && !heights.has(at.node) && wholeQuestion(anchor, at, owner)) targets.add(at);
  }
  return targets;
}

function visibleReference(doc: PMNode, { owner, node }: Picture, { hidden, heights }: Visibility) {
  const anchor: Anchor | undefined = node.attrs.pictureAnchor;
  const target = anchor && reference(doc, owner, anchor);
  const student = hidden.has("questionAnswer") && hidden.has("questionAnalysis");
  // During the first measurement keep the picture out of the question whose height we need.
  const below = !!(student && heights && anchor && target && wholeQuestion(anchor, target, owner)
    && anchor.offsetPt > (heights.get(target.node) ?? 0) + .5);
  const fallback = !!target && regionHidden(doc, target, hidden)
    || student && !!node.attrs.studentAnchor || below;
  const active: Anchor | undefined = fallback ? node.attrs.studentAnchor : anchor;
  const at = fallback ? active && reference(doc, owner, active) : target;
  return { at: at ?? owner, fallback, anchor: active };
}

/** The visible page of a picture can be far from the selected node's page. */
export function picturePagePosition(doc: PMNode, pos: number, visibility: Visibility) {
  // A saved single-column reference is dormant while the picture is in its own column.
  if (visibility.columns) return pos;
  const list = pictures(doc);
  const picture = list[lowerBound(list, pos)];
  if (picture?.pos !== pos) return pos;
  const { at, anchor } = visibleReference(doc, picture, visibility);
  return at.node.isTextblock && anchor?.textOffset != null
    ? at.pos + 1 + Math.min(anchor.textOffset, at.node.content.size) : at.pos;
}

type DisplayPicture = Picture & { remote?: boolean; hidden?: boolean };
type PictureWindow = { visible: DisplayPicture[]; outside: number[] };

function lowerBound(items: { pos: number }[], pos: number) {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (items[mid].pos < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Both the viewport and the measurer visit whole top-level blocks. Merge
 * pictures stored here and pictures linked here, keeping document order
 * even when both versions of a picture point into the same window. */
function windowCandidates(doc: PMNode, start: number, end: number) {
  const all = pictures(doc);
  const incoming = linkedPictures(doc);
  const local = all.slice(lowerBound(all, start), lowerBound(all, end));
  const first = lowerBound(incoming, start);
  if (first === incoming.length || incoming[first].pos >= end) return local;
  const candidates = new Set(local);
  for (let i = first; i < incoming.length && incoming[i].pos < end; i++) candidates.add(incoming[i].picture);
  return [...candidates].sort((a, b) => a.pos - b.pos);
}

/** An editor window and each independent measurement range can contain either end of a
 * cross-page placement. Only render where the anchor appears. The document is never sliced
 * or rewritten by this function. Positions in a measurement range have a constant offset. */
export function picturesInWindow(doc: PMNode, start: number, end: number, offset: number, visibility: Visibility): PictureWindow {
  const visible: DisplayPicture[] = [], outside: number[] = [];
  const inside = (pos: number) => pos >= start && pos < end;
  for (const item of windowCandidates(doc, start, end)) {
    const { node, owner, pos } = item;
    const local = inside(pos);
    const { at, fallback } = visibleReference(doc, item, visibility);
    if (!inside(at.pos)) {
      if (local) outside.push(pos - offset);
      continue;
    }
    if (local) {
      visible.push({ node, pos: pos - offset, owner: { ...owner, pos: owner.pos - offset }, hidden: fallback });
    } else {
      const point = doc.resolve(at.pos);
      const root = point.depth ? point.before(1) : at.pos;
      visible.push({ node, pos: pos - offset, remote: true, hidden: fallback,
        owner: { node: doc.nodeAt(root)!, pos: root - offset, body: false } });
    }
  }
  return { visible, outside };
}

type Link = { pos: number; index: number; picture: IndexedPicture; anchor: Anchor };
const links = new WeakMap<PMNode, Link[]>();
const dependencies = new WeakMap<PMNode, Map<number, PMNode[]>>();

function linkedPictures(doc: PMNode) {
  const cached = links.get(doc);
  if (cached) return cached;
  const incoming: Link[] = [];
  for (const picture of pictures(doc)) {
    const { attrs } = picture.node;
    for (const anchor of [attrs.pictureAnchor, attrs.studentAnchor]) {
      if (!anchor?.blockId) continue;
      const address = addressOf(doc, anchor.blockId);
      if (!address || address.index === picture.index) continue;
      incoming.push({ pos: address.pos, index: address.index, picture, anchor });
    }
  }
  incoming.sort((a, b) => a.pos - b.pos);
  links.set(doc, incoming);
  return incoming;
}

/** Build the two-way measurement dependencies only when pagination starts.
 * The visible drop only needs incoming pictures, even on a heavily linked paper. */
function byRoot(doc: PMNode) {
  const cached = dependencies.get(doc);
  if (cached) return cached;
  const index = new Map<number, PMNode[]>();
  for (const link of linkedPictures(doc)) {
    const { picture, anchor } = link;
    for (const key of [link.index, picture.index]) {
      const group = index.get(key) ?? [];
      group.push(picture.node);
      // Editing the other question can move an old student placement back to its owner.
      if (key === picture.index && anchor.offsetPt > 0) {
        const target = reference(doc, picture.owner, anchor);
        if (target && wholeQuestion(anchor, target, picture.owner)) group.push(target.node);
      }
      index.set(key, group);
    }
  }
  dependencies.set(doc, index);
  return index;
}

/** A later question can change the text wrap on a much earlier page. Reuse
 * page breaks only up to the first change of either content or pictures. */
export function unchangedPaperBlocks(before: PMNode, after: PMNode) {
  const old = byRoot(before), next = byRoot(after);
  const limit = Math.min(before.childCount, after.childCount);
  let i = 0;
  for (; i < limit && before.child(i) === after.child(i); i++) {
    if (!old.size && !next.size) continue;
    const a = old.get(i), b = next.get(i);
    if (a?.length !== b?.length || a?.some((node, j) => b?.[j] !== node)) break;
  }
  return i;
}

export function pictureDependencies(doc: PMNode, from: number, to: number) {
  const index = byRoot(doc);
  const result: PMNode[] = [];
  if (index.size) for (let i = from; i < to; i++) {
    const group = index.get(i);
    if (group) result.push(...group);
  }
  return result;
}
