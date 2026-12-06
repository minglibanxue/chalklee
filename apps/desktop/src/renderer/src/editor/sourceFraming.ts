import type { ChalkLeeSourceAnchor } from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { SourceFigureFrame, SourceQuestionFrame } from "../viewers/types";
import { answerNodeIds, figuresOf, sourceInsertionAfter, sourceNodesWithin, type SourceBox, type SourceRegionPart } from "./sourceLinks";

const QUESTIONS = new Set(["question", "questionGroup"]);
/** The parts of a question that are its answer, often printed at the back. */
const ANSWERS = new Set(["questionAnswer", "questionAnalysis", "questionSolution"]);
const FIGURES = new Set(["image", "imageInline"]);
/** Where a group's material or a question's stem is: the blocks a picture can be put among. */
const STEMS = new Set(["questionStem", "questionMaterial"]);

const area = (box: SourceBox) => box[2] * box[3];
const overlap = (a: SourceBox, b: SourceBox) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]))
  * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));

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
 * The question a box framed on the original over something the document lacks is in, as a picture the conversion left
 * out: the one whose frame most of each of its parts is in. Null when the box holds anything the document has, the pages
 * framed have no places of their own, or no frame takes most of it.
 */
export function sourceMissingQuestion(doc: ProseMirrorNode, anchors: readonly ChalkLeeSourceAnchor[], frames: readonly SourceQuestionFrame[], parts: readonly SourceRegionPart[], sourceId?: string): string | null {
  if (!parts.length || heldBlocks(doc, anchors, parts, sourceId).ids.length || sourceNodesWithin(anchors, parts, sourceId).unplaced) return null;
  const within = (frame: SourceQuestionFrame) => parts.reduce((sum, part) => sum + Math.max(0, ...frame.parts.filter(own => own.page === part.page).map(own => overlap(own.box, part.box))), 0);
  const total = parts.reduce((sum, part) => sum + area(part.box), 0);
  const best = frames.map(frame => ({ frame, share: total > 0 ? within(frame) / total : 0 })).sort((a, b) => b.share - a.share)[0];
  return best && best.share >= .6 ? best.frame.id : null;
}

/** A part of the document a box on the original stands for: a question or group whole, or a block, with the question it is in. */
export interface SourceFrameReplaced { id: string; whole: boolean; question?: string }

/**
 * What of the document a box framed on the original stands for, for ChalkLee AI to replace with what it reads there: a
 * question (or a group, or one question of a group) all of whose blocks printed on this original are in the box, whole;
 * else each block it holds, the outermost of those, with the question it is in. A table is taken whole. Answers are left
 * out, as they are often printed at the back. In the order of the document; `unplaced` where the pages framed have no
 * places of their own, so that what they hold is not known.
 */
export function sourceFrameReplacement(doc: ProseMirrorNode, anchors: readonly ChalkLeeSourceAnchor[], parts: readonly SourceRegionPart[], sourceId?: string): { replaced: SourceFrameReplaced[]; unplaced: boolean } {
  const { unplaced } = sourceNodesWithin(anchors, parts, sourceId);
  const held = new Set(heldBlocks(doc, anchors, parts, sourceId).ids);
  return { replaced: held.size ? heldReplacement(doc, held, new Set(boxedPlaces(anchors, sourceId).keys())) : [], unplaced };
}

/**
 * What of the document the blocks held in a box on the original stand for, as `sourceFrameReplacement` reads them:
 * `placed` are the blocks it is known where the original prints, which a question has to have all in the box to be taken
 * whole.
 */
export function heldReplacement(doc: ProseMirrorNode, held: ReadonlySet<string>, placed: ReadonlySet<string>): SourceFrameReplaced[] {
  if (!held.size) return [];
  const answers = answerNodeIds(doc);
  /** The ids a node and all in it have that say where on this original they are printed, answers aside. */
  const placedIn = (node: ProseMirrorNode) => {
    const ids: string[] = [];
    const take = (inner: ProseMirrorNode) => { const id = inner.attrs.id; if (typeof id === "string" && placed.has(id) && !answers.has(id)) ids.push(id); };
    take(node);
    node.descendants(inner => { take(inner); return true; });
    return ids;
  };
  const holds = (node: ProseMirrorNode) => {
    let found = false;
    node.descendants(inner => { if (!found && typeof inner.attrs.id === "string" && held.has(inner.attrs.id)) found = true; return !found; });
    return found || typeof node.attrs.id === "string" && held.has(node.attrs.id);
  };
  const replaced: SourceFrameReplaced[] = [];
  doc.descendants((node, position) => {
    const id = node.attrs.id;
    if (typeof id !== "string" || !id) return true;
    const question = outermostQuestion(doc, position);
    const owner = question && question !== id ? { question } : {};
    if (QUESTIONS.has(node.type.name)) {
      const inside = placedIn(node);
      if (inside.length && inside.every(inner => held.has(inner))) { replaced.push({ id, whole: true, ...owner }); return false; }
      return true;
    }
    if (node.type.name === "table") {
      if (holds(node)) replaced.push({ id, whole: false, ...owner });
      return false;
    }
    if (held.has(id) && !answers.has(id)) { replaced.push({ id, whole: false, ...owner }); return false; }
    return true;
  });
  return replaced;
}

/**
 * What of the document a box drawn on it stands for, by the blocks at least half in it: each question or group all of
 * whose lines but its answer are in it, whole; else each block in it, its answer and analysis too, as the teacher may
 * frame an answer that is wrong; a table whole.
 */
export function documentFrameReplacement(doc: ProseMirrorNode, held: ReadonlySet<string>): SourceFrameReplaced[] {
  if (!held.size) return [];
  const replaced: SourceFrameReplaced[] = [];
  doc.descendants((node, position) => {
    const id = node.attrs.id;
    if (typeof id !== "string" || !id) return true;
    const question = outermostQuestion(doc, position);
    const owner = question && question !== id ? { question } : {};
    if (QUESTIONS.has(node.type.name)) {
      let all = true, any = false;
      node.descendants(inner => {
        if (!all || ANSWERS.has(inner.type.name)) return false;
        if (!inner.isTextblock) return true;
        any = true;
        if (typeof inner.attrs.id !== "string" || !held.has(inner.attrs.id)) all = false;
        return false;
      });
      if (all && any) { replaced.push({ id, whole: true, ...owner }); return false; }
      return true;
    }
    if (node.type.name === "table") {
      let inside = held.has(id);
      node.descendants(inner => { if (!inside && typeof inner.attrs.id === "string" && held.has(inner.attrs.id)) inside = true; return !inside; });
      if (inside) replaced.push({ id, whole: false, ...owner });
      return false;
    }
    if (held.has(id) && (node.isTextblock || node.isBlock && node.isAtom)) { replaced.push({ id, whole: false, ...owner }); return false; }
    return true;
  });
  return replaced;
}

/**
 * What of the document a selection there stands for, as for a box on the original: each question or group all of whose
 * lines but its answer are selected, whole; else each block with an id it touches, a table whole.
 */
export function selectionReplacement(doc: ProseMirrorNode, from: number, to: number): SourceFrameReplaced[] {
  if (from >= to) return [];
  const covered = (node: ProseMirrorNode, position: number) => {
    let all = true, any = false;
    node.descendants((inner, offset) => {
      if (!all || ANSWERS.has(inner.type.name)) return false;
      if (!inner.isTextblock) return true;
      const start = position + 1 + offset + 1, end = start + inner.content.size;
      any = true;
      if (start < from || end > to) all = false;
      return false;
    });
    return all && any;
  };
  const replaced: SourceFrameReplaced[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    const id = node.attrs.id;
    if (ANSWERS.has(node.type.name)) return false;
    if (typeof id !== "string" || !id) return true;
    const question = outermostQuestion(doc, position);
    const owner = question && question !== id ? { question } : {};
    if (QUESTIONS.has(node.type.name)) {
      if (covered(node, position)) { replaced.push({ id, whole: true, ...owner }); return false; }
      return true;
    }
    // A line the selection only starts at the end of, or ends at the start of, is not selected.
    if (node.isTextblock && (position + 1 + node.content.size <= from || position + 1 >= to)) return false;
    if (node.type.name === "table" || node.isTextblock || node.isBlock && node.isAtom) { replaced.push({ id, whole: false, ...owner }); return false; }
    return true;
  });
  return replaced;
}

/**
 * Where what ChalkLee AI reads from a box stands until it puts it in place: before the first of what it replaces, or after
 * the question that is in where only some of the question is replaced. Null where nothing is.
 */
export function sourceFramePlacement(doc: ProseMirrorNode, replaced: readonly SourceFrameReplaced[]): number | null {
  const first = replaced[0];
  if (!first) return null;
  const goal = first.question ?? first.id;
  let found: number | null = null;
  doc.descendants((node, position) => {
    if (found !== null) return false;
    if (node.attrs.id !== goal) return true;
    found = first.question ? position + node.nodeSize : position;
    return false;
  });
  return found;
}

/**
 * Where in the document what a box framed on the original stands for is, counted in its lines (blocks of text), so that
 * what follows on with only the edges of blocks or a picture between is next to it: from the first line of what it
 * replaces to the last, a block of a question taken as that whole question (the innermost, so that the questions of a
 * group are each their own; a group's material as itself); where it replaces nothing, the one place what the document
 * lacks goes, after the top-level block `after` (-1 for first). Null where that is not known.
 */
export function sourceFrameSpan(doc: ProseMirrorNode, replaced: readonly SourceFrameReplaced[], after: number | undefined): [number, number] | null {
  /** The lines of the document that start before a position. */
  const linesBefore = (position: number) => {
    let count = 0;
    doc.nodesBetween(0, position, (node, start) => { if (node.isTextblock && start < position) count++; return !node.isTextblock; });
    return count;
  };
  if (!replaced.length) {
    if (after === undefined || after >= doc.childCount) return null;
    let point = 0;
    for (let index = 0; index <= after; index++) point += doc.child(index).nodeSize;
    const line = linesBefore(point);
    return [line, line];
  }
  const wanted = new Set(replaced.map(item => item.id));
  let from = Infinity, to = -Infinity;
  doc.descendants((node, position) => {
    const id = node.attrs.id;
    if (typeof id !== "string" || !wanted.has(id)) return true;
    let start = position, end = position + node.nodeSize;
    if (!QUESTIONS.has(node.type.name)) {
      const $position = doc.resolve(position);
      for (let depth = $position.depth; depth >= 1; depth--) {
        if ($position.node(depth).type.name !== "question") continue;
        start = $position.before(depth);
        end = $position.after(depth);
        break;
      }
    }
    from = Math.min(from, start);
    to = Math.max(to, end);
    return false;
  });
  return from <= to ? [linesBefore(from), linesBefore(to)] : null;
}

/**
 * What several boxes of one place framed on the original stand for together: what the teacher selected for some, with
 * what is printed in the rest. In the order of the document, each once, nothing inside a question taken whole beside it.
 */
export function joinedReplacement(doc: ProseMirrorNode, ...lists: readonly (readonly SourceFrameReplaced[])[]): SourceFrameReplaced[] {
  const spans = new Map<string, [number, number]>();
  doc.descendants((node, position) => { if (typeof node.attrs.id === "string") spans.set(node.attrs.id, [position, position + node.nodeSize]); return true; });
  const items = [...new Map(lists.flat().filter(item => spans.has(item.id)).map(item => [item.id, item])).values()];
  const whole = items.filter(item => item.whole).map(item => spans.get(item.id)!);
  return items.filter(item => {
    const [from, to] = spans.get(item.id)!;
    return !whole.some(([start, end]) => start < from && to <= end);
  }).sort((a, b) => spans.get(a.id)![0] - spans.get(b.id)![0]);
}

/**
 * The places several boxes framed on the original are, for ChalkLee AI to read each from a picture of its own: boxes
 * over what follows on in the document — a question printed over two columns, material and the questions after it on
 * the next page, lines the document lacks just after a question — make one place, the rest each their own. `spans`:
 * each box's, as `sourceFrameSpan` gives it; a box where that is not known is a place of its own, after the rest. Each
 * place lists its boxes by where they are in the document, the places in its order.
 */
export function sourceFramePlaces(spans: readonly (readonly [number, number] | null)[]): number[][] {
  const known = spans.flatMap((span, index) => span ? [index] : []);
  const sorted = known.sort((a, b) => spans[a]![0] - spans[b]![0] || spans[a]![1] - spans[b]![1] || a - b);
  const places: { boxes: number[]; end: number }[] = [];
  for (const index of sorted) {
    const [from, to] = spans[index]!, last = places.at(-1);
    if (last && from <= last.end) { last.boxes.push(index); last.end = Math.max(last.end, to); }
    else places.push({ boxes: [index], end: to });
  }
  return [...places.map(place => place.boxes), ...spans.flatMap((span, index) => span ? [] : [[index]])];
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

const KIND_NAMES: Record<string, string> = {
  paragraph: "段落", heading: "标题", image: "图片", imageInline: "图片", table: "表格", option: "选项", optionGroup: "选项",
  questionStem: "题干", questionMaterial: "材料", mathBlock: "公式", box: "盒子"
};
/** A question as the teacher reads it: 第 6 题, or 一道题 for one without a number. */
const questionLabel = (name: string | undefined) => !name || name === "题目" ? "一道题" : name === "题组" ? "一道题组" : name;

/**
 * What a box on the original replaces, each part named as the teacher reads it (第 6 题, 第 6 题中的段落“如图所示……”), and
 * all of it in a few words (第 6 题的一部分和第 7 题).
 */
export function sourceFrameNames(doc: ProseMirrorNode, replaced: readonly SourceFrameReplaced[], names: ReadonlyMap<string, string>): { parts: { id: string; label: string }[]; all: string } {
  const nodes = new Map<string, { node: ProseMirrorNode; position: number }>();
  doc.descendants((node, position) => { if (typeof node.attrs.id === "string") nodes.set(node.attrs.id, { node, position }); return true; });
  /** The question a block is a part of, as the teacher reads it: the one it is in of a group's, else the group. */
  const questionOf = (item: SourceFrameReplaced) => {
    const found = item.question ? nodes.get(item.id) : undefined;
    if (!found) return item.question;
    const $position = doc.resolve(found.position);
    for (let depth = $position.depth; depth >= 1; depth--) {
      const node = $position.node(depth);
      if (QUESTIONS.has(node.type.name) && typeof node.attrs.id === "string") return node.attrs.id;
    }
    return item.question;
  };
  const parts = replaced.map(item => {
    if (item.whole) return { id: item.id, label: questionLabel(names.get(item.id)) };
    const node = nodes.get(item.id)?.node, question = questionOf(item);
    const pictures = node?.type.name === "paragraph" && figuresOf(node);
    const kind = pictures ? "图片" : KIND_NAMES[node?.type.name ?? ""] ?? "内容";
    const words = (node?.textContent ?? "").replace(/\s+/g, " ").trim();
    const quoted = !pictures && words ? `“${words.length > 16 ? `${words.slice(0, 16)}……` : words}”` : "";
    return { id: item.id, label: `${question ? `${questionLabel(names.get(question))}中的` : ""}${kind}${quoted}` };
  });
  const wholes = replaced.filter(item => item.whole).map(item => questionLabel(names.get(item.id)));
  const partly = [...new Set(replaced.filter(item => !item.whole && item.question).map(questionOf))].map(id => `${questionLabel(names.get(id!))}的一部分`);
  const loose = replaced.filter(item => !item.whole && !item.question).length;
  const said = [...partly, ...(wholes.length > 2 ? [`${wholes[0]}等 ${wholes.length} 道题`] : wholes), ...(loose ? [loose > 1 ? "这几段" : "这一段"] : [])];
  return { parts, all: said.join("和") };
}
