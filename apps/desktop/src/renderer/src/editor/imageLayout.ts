import { blockContentKinds, PAIRED, PICTURE } from "./blockContent";
import { chalkLeeQuestionNames } from "./questionNames";
import { chalkLeeCssPlacesPictures } from "@chalklee/format";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { dropPoint } from "@tiptap/pm/transform";
import type { ImagePlacement } from "./imagePlacement";
import { chalkLeeAutomaticImageRows } from "./imageRows";
import { chalkLeeLiftedPictures } from "./imageFlow";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

const resetPosition = { insetPt: null, offsetYPt: null, freeFloat: null, besideQuestionId: null, pictureAnchor: null, studentAnchor: null };

export type ChalkLeeImageLayout = "auto" | "block" | "inline" | "wrap-left" | "wrap-right";
export const isChalkLeeImage = (node: PMNode | null | undefined): node is PMNode => Boolean(node && ["image", "imageInline"].includes(node.type.name));
// Pointer moves repeatedly resolve the same picture against the same immutable
// document. A transaction or undo automatically selects the right positions.
const lastImage = new WeakMap<PMNode, { node: PMNode; pos: number }>();
export function findChalkLeeImage(doc: PMNode, id: string) {
  const cached = lastImage.get(doc);
  if (cached && cached.node.attrs.id === id) return cached;
  let result: { node: PMNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (!(blockContentKinds(node) & PICTURE)) return false;
    if (isChalkLeeImage(node) && node.attrs.id === id) result = { node, pos };
  });
  if (result) lastImage.set(doc, result);
  return result as { node: PMNode; pos: number } | null;
}
function selectImage(tr: Transaction, id: string, knownPosition?: number) {
  const image = knownPosition == null ? findChalkLeeImage(tr.doc, id) : { pos: knownPosition };
  return image ? tr.setSelection(NodeSelection.create(tr.doc, image.pos)).scrollIntoView() : tr;
}

/** Convert at the existing anchor. Splitting preserves paragraph formatting and all image metadata. */
export function chalkLeeImageLayoutTransaction(state: EditorState, id: string, layout: ChalkLeeImageLayout) {
  const found = findChalkLeeImage(state.doc, id);
  if (!found || (layout === "inline" && !state.schema.nodes.imageInline)) return null;
  const { node, pos } = found;
  if (layout === "inline" && chalkLeeImageRole(state.doc, pos) === "figure") return embedFigureTransaction(state, id);
  const attrs = { ...node.attrs, ...resetPosition, imagePairId: null, layout: layout === "auto" ? null : layout === "inline" ? "block" : layout };
  const tr = closeHistory(state.tr);
  const $pos = state.doc.resolve(pos);
  if (layout === "inline" && node.type.name === "image") {
    const image = state.schema.nodes.imageInline.create(attrs);
    const before = $pos.nodeBefore, after = state.doc.resolve(pos + node.nodeSize).nodeAfter;
    if (before?.isTextblock && before.canReplaceWith(before.childCount, before.childCount, image.type)) {
      tr.delete(pos, pos + node.nodeSize).insert(pos - 1, image);
    } else if (after?.isTextblock && after.canReplaceWith(0, 0, image.type)) {
      tr.delete(pos, pos + node.nodeSize).insert(pos + 1, image);
    } else {
      tr.replaceWith(pos, pos + node.nodeSize, state.schema.nodes.paragraph.create({ id: `node_${crypto.randomUUID()}` }, image));
    }
  } else if (layout !== "inline" && node.isInline) {
    const paragraph = $pos.parent;
    const left = paragraph.content.cut(0, $pos.parentOffset);
    const right = paragraph.content.cut($pos.parentOffset + node.nodeSize);
    const blocks: PMNode[] = [];
    if (left.size) blocks.push(paragraph.copy(left));
    blocks.push(state.schema.nodes.image.create(attrs));
    if (right.size) blocks.push(paragraph.type.create({ ...paragraph.attrs, id: left.size ? `node_${crypto.randomUUID()}` : paragraph.attrs.id }, right, paragraph.marks));
    const start = $pos.before();
    const parent = $pos.node($pos.depth - 1);
    const index = $pos.index($pos.depth - 1);
    if (!parent.canReplace(index, index + 1, Fragment.from(blocks))) return null;
    tr.replaceWith(start, $pos.after(), blocks);
  } else {
    if (node.attrs.layout === attrs.layout && !node.attrs.imagePairId && !node.attrs.pictureAnchor) return null;
    tr.setNodeMarkup(pos, undefined, attrs, node.marks);
  }
  // A floating image must precede the text it wraps. Keep the anchor in the same region.
  if (layout.startsWith("wrap-")) {
    const current = findChalkLeeImage(tr.doc, id)!;
    const $current = tr.doc.resolve(current.pos);
    const previous = $current.nodeBefore;
    if (previous?.isTextblock) {
      tr.delete(current.pos, current.pos + current.node.nodeSize).insert(current.pos - previous.nodeSize, current.node);
    }
  }
  return selectImage(tr, id);
}

export function chalkLeeMoveImageTransaction(state: EditorState, id: string, destination: number) {
  const found = findChalkLeeImage(state.doc, id);
  if (!found || destination < 0 || destination > state.doc.content.size) return null;
  if (destination >= found.pos && destination <= found.pos + found.node.nodeSize) return null;
  const image = found.node.type.create({ ...found.node.attrs, imagePairId: null }, null, found.node.marks);
  const tr = closeHistory(state.tr).delete(found.pos, found.pos + found.node.nodeSize);
  const mapped = tr.mapping.map(destination);
  const target = dropPoint(tr.doc, mapped, new Slice(Fragment.from(image), 0, 0));
  if (target == null) return null;
  // Inline drops never silently create a new paragraph or leave the intended text line.
  if (image.isInline && !tr.doc.resolve(target).parent.inlineContent) return null;
  tr.insert(target, image);
  if (tr.doc.eq(state.doc)) return null;
  return selectImage(tr, id);
}

export type ChalkLeePairImage = { node: PMNode; pos: number; question: PMNode; questionPos: number; index: number; label: string };
/** Pictures of two to four questions one after another, one each, in their order. `rowAt` is where the shared row is
 * drawn: after the last question's stem and options, before its answer and analysis, so the solutions shown under it
 * can continue on the next page while the pictures stay with the prompts. */
export type ChalkLeeImagePair = { id: string; images: ChalkLeePairImage[]; from: number; to: number; rowAt: number };

/** The most pictures one row holds: more would be too small to read. */
export const CHALKLEE_PAIR_ROW_LIMIT = 4;

const candidateCache = new WeakMap<PMNode, ChalkLeePairImage[]>();

/** Only direct stem images of adjacent, unframed top-level questions are eligible: block
 * pictures, and figure lines (a stem paragraph holding one picture), which pairing makes block. */
export function chalkLeePairCandidates(doc: PMNode, around?: number): ChalkLeePairImage[] {
  const cached = candidateCache.get(doc);
  if (cached) return cached;
  const images: ChalkLeePairImage[] = [];
  // Named by the numbers the paper prints; questions in a box are numbered with the paper but their pictures are not paired.
  const names = chalkLeeQuestionNames(doc);
  const collect = (question: PMNode, questionPos: number, index: number) => {
    if (question.type.name !== "question") return;
    if (question.attrs.sourceBlankId) return;
    const stem = question.firstChild;
    if (stem?.type.name !== "questionStem") return;
    const label = question.attrs.number?.mode === "none" ? "" : names.get(String(question.attrs.id)) ?? "";
    stem.forEach((node, offset) => {
      if (node.type.name === "image") images.push({ node, pos: questionPos + 2 + offset, question, questionPos, index, label });
      else if (chalkLeePictureParagraph(node)) {
        const pictures: ChalkLeePairImage[] = [];
        node.forEach((child, inner) => {
          if (child.type.name === "imageInline") pictures.push({ node: child, pos: questionPos + 3 + offset + inner, question, questionPos, index, label });
        });
        if (pictures.length === 1) images.push(pictures[0]);
      }
    });
  };
  // With no existing row to extend, the toolbar only needs the questions
  // immediately before and after the selected picture's own question.
  if (around != null && !(blockContentKinds(doc) & PAIRED)) {
    const point = doc.resolve(around), index = point.index(0);
    const pos = point.depth ? point.before(1) : point.pos;
    if (index) {
      const previous = doc.child(index - 1);
      collect(previous, pos - previous.nodeSize, index - 1);
    }
    const own = doc.child(index);
    collect(own, pos, index);
    if (index + 1 < doc.childCount) collect(doc.child(index + 1), pos + own.nodeSize, index + 1);
    return images;
  }
  doc.forEach(collect);
  candidateCache.set(doc, images);
  return images;
}

export function chalkLeeImagePairs(doc: PMNode): ChalkLeeImagePair[] {
  if (!(blockContentKinds(doc) & PAIRED)) return [];
  const groups = new Map<string, ChalkLeePairImage[]>();
  for (const image of chalkLeePairCandidates(doc)) {
    const id = image.node.attrs.imagePairId;
    if (image.node.type.name !== "image") continue;
    if (typeof id !== "string" || !id) continue;
    groups.set(id, [...(groups.get(id) ?? []), image]);
  }
  const claimed = new Set<number>();
  const pairs: ChalkLeeImagePair[] = [];
  for (const [id, images] of groups) {
    // A row is questions one after another. One a question came between, or one that left, keeps its longest run.
    let run: ChalkLeePairImage[] = [], current: ChalkLeePairImage[] = [];
    for (const image of images) {
      current = current.length && image.index === current[current.length - 1].index + 1 && current.length < CHALKLEE_PAIR_ROW_LIMIT ? [...current, image] : [image];
      if (current.length > run.length) run = current;
    }
    if (run.length < 2 || run.some(i => claimed.has(i.index))) continue;
    run.forEach(i => claimed.add(i.index));
    const last = run[run.length - 1], to = last.questionPos + last.question.nodeSize;
    let rowAt = to;
    last.question.forEach((child, offset) => {
      if (rowAt === to && (child.type.name === "questionAnswer" || child.type.name === "questionAnalysis")) rowAt = last.questionPos + 1 + offset;
    });
    pairs.push({ id, images: run, from: run[0].questionPos, to, rowAt });
  }
  return pairs;
}

/** Whether the picture `id` can go side by side with `otherId`: a picture of the question just before or after, or of
 * one at either end of the row that picture is in, while the row has room. */
export function chalkLeeCanPairImages(doc: PMNode, id: string, otherId: string, candidates = chalkLeePairCandidates(doc)) {
  const own = candidates.find(i => i.node.attrs.id === id), other = candidates.find(i => i.node.attrs.id === otherId);
  if (!own || !other || own.index === other.index) return false;
  const row = chalkLeeImagePairs(doc).find(pair => pair.images.some(image => image.node.attrs.id === otherId));
  if (!row) return Math.abs(own.index - other.index) === 1;
  if (row.images.some(image => image.node.attrs.id === id)) return false;
  return row.images.length < CHALKLEE_PAIR_ROW_LIMIT && (own.index === row.images[0].index - 1 || own.index === row.images[row.images.length - 1].index + 1);
}

/** Puts the picture `firstId` side by side with `secondId`: in the row `secondId` is in, at the end next to its own
 * question, or in a new row of the two. One row per question: the first picture leaves any row it was in, and so does
 * any other picture of its question; the rest of that row stays together while two remain. */
export function chalkLeePairImagesTransaction(state: EditorState, firstId: string, secondId: string) {
  if (!chalkLeeCanPairImages(state.doc, firstId, secondId)) return null;
  const candidates = chalkLeePairCandidates(state.doc);
  const first = candidates.find(i => i.node.attrs.id === firstId)!, second = candidates.find(i => i.node.attrs.id === secondId)!;
  const row = chalkLeeImagePairs(state.doc).find(pair => pair.images.some(image => image.node.attrs.id === secondId));
  const id = row?.id ?? `pair_${crypto.randomUUID()}`;
  const tr = closeHistory(state.tr);
  const leaving = new Set(candidates.filter(i => i.index === first.index && i.node.attrs.imagePairId).map(i => String(i.node.attrs.id)));
  // A new pair takes the other picture out of a row it shared with its neighbour, as before.
  if (!row && second.node.attrs.imagePairId) leaving.add(String(second.node.attrs.id));
  state.doc.descendants((node, pos) => {
    if (isChalkLeeImage(node) && leaving.has(String(node.attrs.id)) && node !== first.node && node !== second.node) tr.setNodeMarkup(pos, undefined, { ...node.attrs, imagePairId: null });
  });
  // Later one first, so a figure line turned into a block picture does not shift the other.
  for (const item of (row ? [first] : [first, second]).sort((a, b) => b.pos - a.pos)) {
    const attrs = { ...item.node.attrs, ...resetPosition, layout: "block", imagePairId: id };
    if (item.node.isInline) {
      const $pos = tr.doc.resolve(item.pos);
      tr.replaceWith($pos.before(), $pos.after(), state.schema.nodes.image.create(attrs));
    } else tr.setNodeMarkup(item.pos, undefined, attrs, item.node.marks);
  }
  return selectImage(tr, firstId);
}

/** A picture whose question no longer comes right after the one it stood beside goes back to its own region, at its
 * place there: what it was lowered by counted from the other question. */
export function chalkLeeRepairLiftedPictures(doc: PMNode, tr: Transaction) {
  const lifted = new Set(chalkLeeLiftedPictures(doc).map(item => item.node));
  doc.descendants((node, pos) => {
    if (node.type.name === "image" && node.attrs.besideQuestionId && !lifted.has(node)) tr.setNodeMarkup(pos, undefined, { ...node.attrs, besideQuestionId: null, offsetYPt: null });
    return node.isBlock;
  });
  return tr.docChanged ? tr : null;
}

export function chalkLeeRepairImagePairs(state: EditorState) {
  const valid = new Set(chalkLeeImagePairs(state.doc).flatMap(pair => pair.images.map(image => image.node.attrs.id)));
  const tr = state.tr;
  state.doc.descendants((node, pos) => {
    if (isChalkLeeImage(node) && node.attrs.imagePairId && !valid.has(node.attrs.id)) tr.setNodeMarkup(pos, undefined, { ...node.attrs, imagePairId: null });
  });
  return tr.docChanged ? tr : null;
}

export type ChalkLeeImageAlign = "left" | "center" | "right";
/** How a picture sits in the flow. A paragraph holding only pictures is a picture line,
 * as conversion writes figures: one picture is a figure on its own line, several a row. */
export type ChalkLeeImageRole = "block" | "figure" | "row" | "text";
export type ChalkLeeImageDrop =
  | { kind: "place"; pos: number; placement: ImagePlacement }
  | { kind: "line"; pos: number }
  | { kind: "wrap"; pos: number; side: "left" | "right" }
  | { kind: "inline"; pos: number }
  | { kind: "beside"; with: string; after: boolean }
  | { kind: "pair"; with: string };

const newNodeId = () => `node_${crypto.randomUUID()}`;

export function chalkLeePictureParagraph(node: PMNode | null | undefined) {
  if (!node?.isTextblock) return false;
  let pictures = 0, other = false;
  node.forEach(child => {
    if (child.type.name === "imageInline") pictures++;
    else if (!(child.type.name === "hardBreak" || (child.isText && !child.text!.trim()))) other = true;
  });
  return pictures > 0 && !other;
}

export function chalkLeeImageRole(doc: PMNode, pos: number): ChalkLeeImageRole {
  if (!doc.nodeAt(pos)?.isInline) return "block";
  const paragraph = doc.resolve(pos).parent;
  if (!chalkLeePictureParagraph(paragraph)) return "text";
  let pictures = 0;
  paragraph.forEach(child => { if (child.type.name === "imageInline") pictures++; });
  return pictures === 1 ? "figure" : "row";
}

const pictureAlign = (value: unknown): ChalkLeeImageAlign | null => value === "left" || value === "center" || value === "right" ? value : null;
/** The alignment a picture block, or a line of pictures, has of its own; null where it is left to the paper. It holds
 * over the document's CSS, which only places the others. */
export const chalkLeeOwnPictureAlign = (node: PMNode): ChalkLeeImageAlign | null =>
  node.attrs.layout === "wrap-left" ? "left" : node.attrs.layout === "wrap-right" ? "right" : pictureAlign(node.attrs.textAlign);

/** Where the picture sits across its line; null when it moves with the text. */
export function chalkLeeImageAlignment(doc: PMNode, pos: number): ChalkLeeImageAlign | null {
  const node = doc.nodeAt(pos);
  if (!node) return null;
  const role = chalkLeeImageRole(doc, pos);
  if (role === "text") return null;
  return role === "block" ? chalkLeeOwnPictureAlign(node) ?? "center" : chalkLeeOwnPictureAlign(doc.resolve(pos).parent) ?? "left";
}

let placingCss: { css: string | undefined; places: boolean } = { css: undefined, places: false };
/** Whether the document's CSS decides where this picture stands, as it has no alignment of its own. */
export function chalkLeeImageFollowsCss(doc: PMNode, pos: number) {
  const node = doc.nodeAt(pos), css: string | undefined = doc.attrs.runtimeDesign?.css;
  if (!css || !node || chalkLeeOwnPictureAlign(node.isInline ? doc.resolve(pos).parent : node)) return false;
  if (placingCss.css !== css) placingCss = { css, places: chalkLeeCssPlacesPictures(css) };
  return placingCss.places;
}
/** The picture needs no change to stand there: one that follows the CSS may stand anywhere. */
const standsAt = (doc: PMNode, pos: number, align: ChalkLeeImageAlign) => !chalkLeeImageFollowsCss(doc, pos) && chalkLeeImageAlignment(doc, pos) === align;

/** A picture line keeps its paragraph and aligns with it; a wrapped picture changes side. */
export function chalkLeeAlignImageTransaction(state: EditorState, id: string, align: ChalkLeeImageAlign, student = false) {
  const found = findChalkLeeImage(state.doc, id);
  if (!found || found.node.attrs.imagePairId) return null;
  if (found.node.attrs.pictureAnchor || student && found.node.attrs.freeFloat) {
    const attrs = found.node.attrs;
    const key = student ? "studentAnchor" : "pictureAnchor";
    const anchor = attrs[key] ?? attrs.pictureAnchor ?? { offsetPt: 0, side: attrs.layout === "wrap-left" ? "left" : "right", insetPt: attrs.insetPt };
    if (anchor.side === align && !anchor.insetPt) return null;
    const next = { ...attrs, [key]: { ...anchor, side: align, insetPt: 0 } };
    if (!student) Object.assign(next, { layout: align === "left" ? "wrap-left" : "wrap-right", insetPt: null, textAlign: align });
    return selectImage(closeHistory(state.tr).setNodeMarkup(found.pos, undefined, next, found.node.marks), id);
  }
  if (!found.node.attrs.insetPt && standsAt(state.doc, found.pos, align)) return null;
  const { node, pos } = found;
  const role = chalkLeeImageRole(state.doc, pos);
  if (role === "text") return null;
  const tr = closeHistory(state.tr);
  if (role === "block") {
    const wrapped = String(node.attrs.layout ?? "").startsWith("wrap-");
    if (wrapped && align === "center") return null;
    tr.setNodeMarkup(pos, undefined, wrapped ? { ...node.attrs, insetPt: null, layout: `wrap-${align}` } : { ...node.attrs, insetPt: null, textAlign: align }, node.marks);
  } else {
    const $pos = state.doc.resolve(pos);
    tr.setNodeMarkup($pos.before(), undefined, { ...$pos.parent.attrs, textAlign: align }, $pos.parent.marks);
  }
  return selectImage(tr, id);
}

/**
 * Whether the picture is one aligned along with the others: on a line of its own, or in a line of pictures. One with
 * text around it, shown beside another or dragged to a place stays there, and so does one in an option or a table
 * cell, which goes by its letter or its cell.
 */
function alignsWithOthers(doc: PMNode, pos: number, automatic: ReadonlySet<string>) {
  const node = doc.nodeAt(pos)!;
  if (node.attrs.imagePairId || node.attrs.insetPt || automatic.has(node.attrs.id) || String(node.attrs.layout ?? "").startsWith("wrap-") || chalkLeeImageRole(doc, pos) === "text") return false;
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) if (["option", "tableCell"].includes($pos.node(depth).type.name)) return false;
  return true;
}

/** Pictures in an automatic row, which are centred ones only: aligned otherwise, they would be put one under another. */
const automaticRowPictures = (doc: PMNode) => new Set(chalkLeeAutomaticImageRows(doc).flatMap(row => row.images.map(image => String(image.node.attrs.id))));

/** Writes `align` on a picture that is aligned along with the others, on it or the picture line it stands in. */
function alignPicture(transaction: Transaction, node: PMNode, pos: number, align: ChalkLeeImageAlign, paragraphs: Set<number>) {
  if (!node.isInline) { transaction.setNodeMarkup(pos, undefined, { ...node.attrs, textAlign: align }, node.marks); return; }
  const $pos = transaction.doc.resolve(pos);
  if (paragraphs.has($pos.before())) return;
  paragraphs.add($pos.before());
  transaction.setNodeMarkup($pos.before(), undefined, { ...$pos.parent.attrs, textAlign: align }, $pos.parent.marks);
}

/**
 * The paper's 图片 setting: every picture aligned along with the others stands as `align`, and so do those put in later.
 * One undoable change; `changed` counts the pictures that stood elsewhere. Null when neither they nor the setting change.
 */
export function chalkLeeAlignPicturesTransaction(state: EditorState, align: ChalkLeeImageAlign): { transaction: Transaction; changed: number } | null {
  const { doc } = state, automatic = automaticRowPictures(doc), transaction = closeHistory(state.tr), paragraphs = new Set<number>();
  let changed = 0;
  doc.descendants((node, pos) => {
    if (!(blockContentKinds(node) & PICTURE)) return false;
    if (!isChalkLeeImage(node) || !alignsWithOthers(doc, pos, automatic) || standsAt(doc, pos, align)) return;
    changed += 1;
    alignPicture(transaction, node, pos, align, paragraphs);
  });
  const layout = doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (layout && layout.pictureAlign !== align) transaction.setDocAttribute("runtimeLayout", { ...layout, pictureAlign: align });
  return transaction.docChanged ? { transaction, changed } : null;
}

/** Aligns the other pictures as the picture `id` is, as the paper's 图片 setting; null when there is nothing to change. */
export function chalkLeeAlignAllImagesTransaction(state: EditorState, id: string): { transaction: Transaction; changed: number } | null {
  const { doc } = state, found = findChalkLeeImage(doc, id);
  if (!found || !alignsWithOthers(doc, found.pos, automaticRowPictures(doc))) return null;
  return chalkLeeAlignPicturesTransaction(state, chalkLeeImageAlignment(doc, found.pos)!);
}

/** Pictures just put in, by id, stand as the paper's 图片 setting says, where they are aligned along with the others. */
export function chalkLeeAlignNewPictures(transaction: Transaction, ids: ReadonlySet<string>, align: ChalkLeeImageAlign) {
  const { doc } = transaction, paragraphs = new Set<number>();
  let automatic: Set<string> | null = null;
  doc.descendants((node, pos) => {
    if (!(blockContentKinds(node) & PICTURE)) return false;
    if (!isChalkLeeImage(node) || !ids.has(String(node.attrs.id))) return;
    automatic ??= automaticRowPictures(doc);
    if (alignsWithOthers(doc, pos, automatic) && !standsAt(doc, pos, align)) alignPicture(transaction, node, pos, align, paragraphs);
  });
}

function removeFromFlow(tr: Transaction, from: number, node: PMNode) {
  const $from = tr.doc.resolve(from);
  // A region that must hold a block keeps an empty paragraph to type in.
  if ($from.parent.canReplace($from.index(), $from.index() + 1)) tr.delete(from, from + node.nodeSize);
  else tr.replaceWith(from, from + node.nodeSize, tr.doc.type.schema.nodes.paragraph.create({ id: newNodeId() }));
}

/** One undoable move. `place` keeps a position relative to a block in the flow.
 * `line` puts the picture on its own line at a block boundary; `wrap`
 * floats it beside the text block that starts at `pos`; `inline` places it in text or a
 * picture row. Positions refer to `state.doc`. A figure line moves with its paragraph. */
export function chalkLeeDropImageTransaction(state: EditorState, id: string, drop: ChalkLeeImageDrop, nudge = false) {
  if (drop.kind === "pair") return chalkLeePairImagesTransaction(state, id, drop.with);
  if (drop.kind === "beside") return besideBlockImageTransaction(state, id, drop.with, drop.after);
  const found = findChalkLeeImage(state.doc, id);
  if (!found || drop.pos < 0 || drop.pos > state.doc.content.size) return null;
  const { node, pos } = found;
  const { schema } = state;
  const role = chalkLeeImageRole(state.doc, pos);
  const $pos = state.doc.resolve(pos);
  const attrs = { ...node.attrs, ...resetPosition, imagePairId: null };
  const from = role === "figure" ? $pos.before() : pos;
  const removed = role === "figure" ? $pos.parent : node;
  let insert: PMNode;
  if (drop.kind === "place") {
    const { layout, textAlign, insetPt, offsetYPt, free, besideQuestionId, anchor, student } = drop.placement;
    if (role === "text" || ![insetPt, offsetYPt].every(n => Number.isFinite(n) && n >= 0)) return null;
    const paragraph = role === "figure" ? removed.attrs : null;
    insert = schema.nodes.image.create({
      ...attrs, layout, textAlign, insetPt: insetPt || null, offsetYPt: offsetYPt || null, freeFloat: free && layout.startsWith("wrap-") ? true : null,
      besideQuestionId: free && layout.startsWith("wrap-") && besideQuestionId || null,
      ...anchor && (student && node.attrs.freeFloat
        ? { ...node.attrs, studentAnchor: anchor }
        : { pictureAnchor: anchor, studentAnchor: node.attrs.studentAnchor }),
      spaceBeforePt: paragraph?.spaceBeforePt ?? node.attrs.spaceBeforePt,
      spaceAfterPt: paragraph?.spaceAfterPt ?? node.attrs.spaceAfterPt
    });
  } else if (drop.kind === "line") {
    insert = role === "figure" ? removed
      : node.isInline ? schema.nodes.paragraph.create(role === "row" ? { ...$pos.parent.attrs, id: newNodeId() } : { id: newNodeId() }, node.type.create(attrs, null, node.marks))
      : node.type.create(String(node.attrs.layout ?? "").startsWith("wrap-") ? { ...attrs, layout: "block" } : attrs, null, node.marks);
  } else if (drop.kind === "wrap") {
    insert = schema.nodes.image.create({ ...attrs, layout: `wrap-${drop.side}` });
  } else {
    insert = node.isInline ? node.type.create(attrs, null, node.marks) : schema.nodes.imageInline.create({ ...attrs, layout: "block" });
  }
  const tr = nudge ? state.tr : closeHistory(state.tr);
  const select = (pos: number) => drop.kind === "place" && drop.placement.anchor
    ? tr.setSelection(NodeSelection.create(tr.doc, pos))
    : selectImage(tr, id, drop.kind === "place" ? pos : undefined);
  // Repositioning the only picture in a required region must not leave a filler paragraph.
  if (drop.kind !== "inline" && (drop.pos === from || drop.pos === from + removed.nodeSize)) {
    const at = state.doc.resolve(from);
    if (insert.eq(removed) || !at.parent.canReplaceWith(at.index(), at.index() + 1, insert.type)) return null;
    tr.replaceWith(from, from + removed.nodeSize, insert);
    return select(from);
  }
  removeFromFlow(tr, from, removed);
  const target = tr.mapping.map(drop.pos);
  const $target = tr.doc.resolve(target);
  if ($target.parent.inlineContent !== (drop.kind === "inline")) return null;
  if (!$target.parent.canReplaceWith($target.index(), $target.index(), insert.type)) return null;
  tr.insert(target, insert);
  if (tr.doc.eq(state.doc)) return null;
  return select(target);
}

/** A picture dropped beside a picture on its own line makes a picture row with it, aligned as that picture was. */
function besideBlockImageTransaction(state: EditorState, id: string, otherId: string, after: boolean) {
  const found = findChalkLeeImage(state.doc, id), other = findChalkLeeImage(state.doc, otherId);
  if (!found || !other || id === otherId || other.node.isInline || other.node.attrs.imagePairId
    || String(other.node.attrs.layout ?? "").startsWith("wrap-")) return null;
  const role = chalkLeeImageRole(state.doc, found.pos);
  if (role === "text") return null;
  const { schema } = state;
  const align = chalkLeeImageAlignment(state.doc, other.pos) ?? "center";
  const $pos = state.doc.resolve(found.pos);
  const from = role === "figure" ? $pos.before() : found.pos;
  const tr = closeHistory(state.tr);
  removeFromFlow(tr, from, role === "figure" ? $pos.parent : found.node);
  const target = findChalkLeeImage(tr.doc, otherId)!;
  const picture = (node: PMNode) => schema.nodes.imageInline.create({ ...node.attrs, ...resetPosition, layout: "block", imagePairId: null }, null, node.marks);
  const pictures = [picture(target.node), picture(found.node)];
  const line = schema.nodes.paragraph.create({ id: newNodeId(), textAlign: align }, after ? pictures : pictures.reverse());
  const $target = tr.doc.resolve(target.pos);
  if (!$target.parent.canReplace($target.index(), $target.index() + 1, Fragment.from(line))) return null;
  tr.replaceWith(target.pos, target.pos + target.node.nodeSize, line);
  return selectImage(tr, id);
}

/** Embedding a figure line places the picture at the end of the text before it,
 * otherwise at the start of the text after it. */
function embedFigureTransaction(state: EditorState, id: string) {
  const found = findChalkLeeImage(state.doc, id)!;
  const $pos = state.doc.resolve(found.pos);
  const start = $pos.before(), end = $pos.after();
  const before = $pos.node($pos.depth - 1).maybeChild($pos.index($pos.depth - 1) - 1);
  const after = $pos.node($pos.depth - 1).maybeChild($pos.index($pos.depth - 1) + 1);
  const text = (block: PMNode | null) => Boolean(block?.isTextblock && block.textContent.trim() && !chalkLeePictureParagraph(block));
  if (text(before)) return chalkLeeDropImageTransaction(state, id, { kind: "inline", pos: start - 1 });
  if (text(after)) return chalkLeeDropImageTransaction(state, id, { kind: "inline", pos: end + 1 });
  return null;
}

/** Arrow keys on the move handle: up and down move a picture line past its neighbour;
 * left and right align it, change the side it wraps on, or step through a picture row.
 * A picture in running text moves one character at a time. */
/** The automatic row a block picture is shown in, if it shares one with other pictures. */
export function chalkLeeAutomaticRowOf(doc: PMNode, id: string) {
  return chalkLeeAutomaticImageRows(doc).find(row => row.images.some(image => image.node.attrs.id === id)) ?? null;
}

export function chalkLeeNudgeImageTransaction(state: EditorState, id: string, direction: "up" | "down" | "left" | "right") {
  const image = findChalkLeeImage(state.doc, id);
  if (!image || image.node.attrs.imagePairId) return null;
  const role = chalkLeeImageRole(state.doc, image.pos);
  const back = direction === "up" || direction === "left";
  if (role === "text") return chalkLeeMoveImageTransaction(state, id, image.pos + (back ? -1 : 2));
  // A picture in an automatic row changes places within it, or leaves past the block beside the row.
  const row = role === "block" ? chalkLeeAutomaticRowOf(state.doc, id) : null;
  if (row) {
    if (direction === "left" || direction === "right") {
      const sibling = row.images[row.images.findIndex(item => item.node.attrs.id === id) + (back ? -1 : 1)];
      return sibling ? chalkLeeDropImageTransaction(state, id, { kind: "line", pos: back ? sibling.pos : sibling.pos + sibling.node.nodeSize }) : null;
    }
    const beside = back ? state.doc.resolve(row.from).nodeBefore : state.doc.resolve(row.to).nodeAfter;
    return beside ? chalkLeeDropImageTransaction(state, id, { kind: "line", pos: back ? row.from - beside.nodeSize : row.to + beside.nodeSize }) : null;
  }
  const $pos = state.doc.resolve(image.pos);
  if (direction === "left" || direction === "right") {
    if (role === "row") {
      const sibling = $pos.parent.maybeChild($pos.index() + (back ? -1 : 1));
      if (!sibling) return null;
      return chalkLeeDropImageTransaction(state, id, { kind: "inline", pos: back ? image.pos - sibling.nodeSize : image.pos + image.node.nodeSize + sibling.nodeSize });
    }
    const order: ChalkLeeImageAlign[] = ["left", "center", "right"];
    const current = chalkLeeImageAlignment(state.doc, image.pos)!;
    const wrapped = String(image.node.attrs.layout ?? "").startsWith("wrap-");
    const next = wrapped ? (back ? "left" : "right") : order[order.indexOf(current) + (back ? -1 : 1)];
    return next ? chalkLeeAlignImageTransaction(state, id, next) : null;
  }
  if (role === "row") return chalkLeeDropImageTransaction(state, id, { kind: "line", pos: back ? $pos.before() : $pos.after() });
  const start = role === "figure" ? $pos.before() : image.pos;
  const line = role === "figure" ? $pos.parent : image.node;
  const sibling = back ? state.doc.resolve(start).nodeBefore : state.doc.resolve(start + line.nodeSize).nodeAfter;
  if (!sibling) return null;
  const pos = back ? start - sibling.nodeSize : start + line.nodeSize + sibling.nodeSize;
  const layout = String(image.node.attrs.layout ?? "");
  return chalkLeeDropImageTransaction(state, id, role === "block" && layout.startsWith("wrap-")
    ? { kind: "wrap", pos, side: layout === "wrap-left" ? "left" : "right" } : { kind: "line", pos });
}
