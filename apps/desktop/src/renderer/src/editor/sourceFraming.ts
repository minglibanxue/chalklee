import type { ChalkLeeSourceAnchor } from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { answerNodeIds, figuresOf, sourceNodesWithin, type SourceRegionPart } from "./sourceLinks";

const QUESTIONS = new Set(["question", "questionGroup"]);
/** The parts of a question that are its answer, often printed at the back. */
const ANSWERS = new Set(["questionAnswer", "questionAnalysis", "questionSolution"]);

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

/** The blocks on this original the conversion knew where on its page it printed. */
function boxedBlocks(anchors: readonly ChalkLeeSourceAnchor[], sourceId?: string) {
  const ids = new Set<string>();
  for (const { nodeId, sourceId: own, locator } of anchors) {
    if (sourceId && own !== sourceId || locator?.kind !== "pdf" || typeof locator.page !== "number" || !locator.box) continue;
    ids.add(nodeId);
  }
  return ids;
}

/** The blocks a framed area holds that the document still has, not counting answers printed at the back. */
function heldBlocks(doc: ProseMirrorNode, anchors: readonly ChalkLeeSourceAnchor[], parts: readonly SourceRegionPart[], sourceId?: string) {
  const answers = answerNodeIds(doc), owners = ownersById(doc);
  return sourceNodesWithin(anchors, parts, sourceId).ids.filter(id => owners.has(id) && !answers.has(id));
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
  const held = new Set(heldBlocks(doc, anchors, parts, sourceId));
  return { replaced: held.size ? heldReplacement(doc, held, boxedBlocks(anchors, sourceId)) : [], unplaced };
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

const KIND_NAMES: Record<string, string> = {
  paragraph: "段落", heading: "标题", image: "图片", imageInline: "图片", table: "表格", option: "选项", optionGroup: "选项",
  questionStem: "题干", questionMaterial: "材料", mathBlock: "公式", box: "带框内容"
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
