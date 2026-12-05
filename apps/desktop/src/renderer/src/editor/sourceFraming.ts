import type { ChalkLeeSourceAnchor } from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { SourceFigureFrame, SourceQuestionFrame } from "../viewers/types";
import { answerNodeIds, figuresOf, sourceInsertionAfter, sourceNodesWithin, type SourceBox, type SourceRegionPart } from "./sourceLinks";

const QUESTIONS = new Set(["question", "questionGroup"]);
const FIGURES = new Set(["image", "imageInline"]);
/** Where a group's material or a question's stem is: the blocks a picture can be put among. */
const STEMS = new Set(["questionStem", "questionMaterial"]);

const area = (box: SourceBox) => box[2] * box[3];
const overlap = (a: SourceBox, b: SourceBox) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]))
  * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
const union = (a: SourceBox, b: SourceBox): SourceBox => {
  const left = Math.min(a[0], b[0]), top = Math.min(a[1], b[1]);
  return [left, top, Math.max(a[0] + a[2], b[0] + b[2]) - left, Math.max(a[1] + a[3], b[1] + b[3]) - top];
};

/** The outermost question or group a position is in. */
function outermostQuestion(doc: ProseMirrorNode, position: number): string | undefined {
  const $position = doc.resolve(position);
  for (let depth = 1; depth <= $position.depth; depth++) {
    const node = $position.node(depth);
    if (QUESTIONS.has(node.type.name)) return String(node.attrs.id);
  }
  return undefined;
}

/** Every node with an id: the outermost question it is in ("" for none), as a question is its own. */
function ownersById(doc: ProseMirrorNode) {
  const owners = new Map<string, string>();
  doc.descendants((node, position) => {
    const id = node.attrs.id;
    if (typeof id !== "string" || !id) return true;
    owners.set(id, outermostQuestion(doc, position) ?? (QUESTIONS.has(node.type.name) ? id : ""));
    return true;
  });
  return owners;
}

/** Where on this original each node is printed, when the conversion knew where on its page. */
function boxedPlaces(anchors: readonly ChalkLeeSourceAnchor[], sourceId?: string) {
  const places = new Map<string, SourceRegionPart>();
  for (const anchor of anchors) {
    const { locator } = anchor;
    if (sourceId && anchor.sourceId !== sourceId || locator?.kind !== "pdf" || typeof locator.page !== "number" || !locator.box || places.has(anchor.nodeId)) continue;
    places.set(anchor.nodeId, { page: locator.page, box: locator.box as SourceBox });
  }
  return places;
}

/** Each picture of a document where it was cut from this original, with the outermost question it is in. */
export function sourceFigureFrames(doc: ProseMirrorNode, anchors: readonly ChalkLeeSourceAnchor[], sourceId: string): SourceFigureFrame[] {
  const places = boxedPlaces(anchors, sourceId), frames: SourceFigureFrame[] = [];
  doc.descendants((node, position) => {
    if (!FIGURES.has(node.type.name)) return true;
    const id = node.attrs.id, place = typeof id === "string" ? places.get(id) : undefined;
    const question = place && outermostQuestion(doc, position);
    if (place) frames.push({ id, page: place.page, box: place.box, ...(question ? { question } : {}) });
    return false;
  });
  return frames;
}

/** The blocks a framed area holds that the document still has, not counting answers printed at the back. */
function heldBlocks(doc: ProseMirrorNode, anchors: readonly ChalkLeeSourceAnchor[], parts: readonly SourceRegionPart[], sourceId?: string) {
  const answers = answerNodeIds(doc), owners = ownersById(doc);
  return { owners, ids: sourceNodesWithin(anchors, parts, sourceId).ids.filter(id => owners.has(id) && !answers.has(id)) };
}

/**
 * The picture a box framed on the original is of, to replace with what is framed: the one picture it overlaps by at
 * least a third of the smaller of the two, when the box holds no other block but the paragraph that picture stands in.
 * Null for a box over more than one part, or over text.
 */
export function sourceReplaceTarget(doc: ProseMirrorNode, anchors: readonly ChalkLeeSourceAnchor[], figures: readonly SourceFigureFrame[], parts: readonly SourceRegionPart[], sourceId?: string): string | null {
  if (parts.length !== 1) return null;
  const [{ page, box }] = parts;
  const touched = figures.filter(figure => figure.page === page && overlap(figure.box, box) >= Math.min(area(figure.box), area(box)) / 3);
  if (touched.length !== 1) return null;
  const id = touched[0].id, allowed = new Set([id]);
  // The paragraph a picture stands in, alone or in a row with others.
  doc.descendants(node => {
    if (node.type.name !== "paragraph") return true;
    if (figuresOf(node)?.some(figure => figure.attrs.id === id) && typeof node.attrs.id === "string") allowed.add(node.attrs.id);
    return false;
  });
  return heldBlocks(doc, anchors, parts, sourceId).ids.every(held => allowed.has(held)) ? id : null;
}

/**
 * The one question a box framed on the original is of: the question or group all the blocks it holds are in, or, where it
 * holds nothing the document has, the question whose frame most of each of its parts is in (`missing`, as a picture the
 * conversion left out). Null when it holds blocks of more than one question or outside any, which 合成 is for.
 */
export function sourceQuestionTarget(doc: ProseMirrorNode, anchors: readonly ChalkLeeSourceAnchor[], frames: readonly SourceQuestionFrame[], parts: readonly SourceRegionPart[], sourceId?: string): { id: string; missing: boolean } | null {
  if (!parts.length) return null;
  const { owners, ids } = heldBlocks(doc, anchors, parts, sourceId);
  if (ids.length) {
    const held = new Set(ids.map(id => owners.get(id) ?? ""));
    const [only] = held;
    return held.size === 1 && only ? { id: only, missing: false } : null;
  }
  // The pages framed have places of their own, or no frame says where anything is.
  if (sourceNodesWithin(anchors, parts, sourceId).unplaced) return null;
  const within = (frame: SourceQuestionFrame) => parts.reduce((sum, part) => sum + Math.max(0, ...frame.parts.filter(own => own.page === part.page).map(own => overlap(own.box, part.box))), 0);
  const total = parts.reduce((sum, part) => sum + area(part.box), 0);
  const best = frames.map(frame => ({ frame, share: total > 0 ? within(frame) / total : 0 })).sort((a, b) => b.share - a.share)[0];
  return best && best.share >= .6 ? { id: best.frame.id, missing: true } : null;
}

/**
 * All of a question as framed on the original, with what the teacher framed of it: a part framed beside or under one of
 * its own on the same page joins it, as a line the conversion left out; one elsewhere comes as a part of its own.
 */
export function joinedRegion(own: readonly SourceRegionPart[], framed: readonly SourceRegionPart[]): SourceRegionPart[] {
  const parts = own.map(part => ({ page: part.page, box: [...part.box] as SourceBox }));
  // A few thousandths apart is still one column read down.
  const near = (a: SourceBox, b: SourceBox) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] + 30 && b[1] < a[1] + a[3] + 30;
  for (const part of framed) {
    const joined = parts.find(item => item.page === part.page && near(item.box, part.box));
    if (joined) joined.box = union(joined.box, part.box);
    else parts.push({ page: part.page, box: [...part.box] as SourceBox });
  }
  return parts.sort((a, b) => a.page - b.page || a.box[0] - b.box[0] || a.box[1] - b.box[1]);
}

/**
 * Where a picture framed on the original goes in a question: after the last block of its stem, a group's material or a
 * sub-question's stem printed before it, as a page is read; first in its stem (or material) where they are all printed
 * after it; at the end of it where none of them says where on the page. Null when the question is gone.
 */
export function figureInsertionPosition(doc: ProseMirrorNode, questionId: string, anchors: readonly ChalkLeeSourceAnchor[], part: SourceRegionPart, sourceId?: string): number | null {
  let question: { node: ProseMirrorNode; position: number } | null = null;
  doc.descendants((node, position) => {
    if (question) return false;
    if (QUESTIONS.has(node.type.name) && node.attrs.id === questionId) { question = { node, position }; return false; }
    return true;
  });
  const found = question as { node: ProseMirrorNode; position: number } | null;
  if (!found) return null;
  // The blocks of its stems, in order, each with the ids of all it holds and where it ends.
  const blocks: { ids: string[]; end: number }[] = [];
  let first: { start: number; end: number } | null = null;
  found.node.descendants((node, offset) => {
    if (!STEMS.has(node.type.name)) return !FIGURES.has(node.type.name) && node.type.name !== "paragraph";
    const start = found.position + 1 + offset + 1;
    first ??= { start, end: start + node.content.size };
    node.forEach((child, childOffset) => {
      const ids = typeof child.attrs.id === "string" ? [child.attrs.id] : [];
      child.descendants(inner => { if (typeof inner.attrs.id === "string") ids.push(inner.attrs.id); return true; });
      blocks.push({ ids, end: start + childOffset + child.nodeSize });
    });
    return false;
  });
  const stem = first as { start: number; end: number } | null;
  if (!stem) return null;
  const after = sourceInsertionAfter(blocks.map(block => block.ids), anchors, [part], sourceId);
  return after === undefined ? stem.end : after < 0 ? stem.start : blocks[after].end;
}

/** The pictures of a question that the conversion did not say where on this original it cut from. */
export function unplacedFigures(doc: ProseMirrorNode, questionId: string, anchors: readonly ChalkLeeSourceAnchor[], sourceId: string): string[] {
  const places = boxedPlaces(anchors, sourceId), found: string[] = [];
  doc.descendants((node, position) => {
    if (!FIGURES.has(node.type.name)) return true;
    const id = node.attrs.id;
    if (typeof id === "string" && !places.has(id) && outermostQuestion(doc, position) === questionId) found.push(id);
    return false;
  });
  return found;
}
