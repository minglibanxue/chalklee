import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { figuresOf } from "./sourceLinks";

const QUESTIONS = new Set(["question", "questionGroup"]);
const newId = () => `node_${crypto.randomUUID()}`;

interface Found { node: ProseMirrorNode; position: number; question?: string; inTable: boolean }

/** Every node with an id, where it is, and the outermost question it is in. */
function nodesById(doc: ProseMirrorNode) {
  const found = new Map<string, Found>();
  doc.descendants((node, position) => {
    const id = node.attrs.id;
    if (typeof id !== "string" || !id) return true;
    const $position = doc.resolve(position);
    let question: string | undefined, inTable = false;
    for (let depth = 1; depth <= $position.depth; depth++) {
      const above = $position.node(depth);
      if (!question && QUESTIONS.has(above.type.name)) question = String(above.attrs.id);
      if (above.type.name === "table") inTable = true;
    }
    if (!question && QUESTIONS.has(node.type.name)) question = id;
    found.set(id, { node, position, question, inTable });
    return true;
  });
  return found;
}

export interface ChalkLeeFramedFigures {
  /** The pictures, in document order. */
  figures: string[];
  /** The questions they are in now, in order; empty for pictures outside any question. */
  questions: string[];
  reason?: string;
}

/**
 * The pictures among what a box on the original holds, when it holds nothing else but what is in `own` (the question the
 * box joins): pictures, and paragraphs of pictures. Null when it holds text or questions too, or only pictures `own` has.
 */
export function chalkLeeFramedFigures(doc: ProseMirrorNode, ids: readonly string[], own?: string): ChalkLeeFramedFigures | null {
  const found = nodesById(doc), figures = new Set<string>();
  for (const id of ids) {
    const at = found.get(id);
    if (!at || own && at.question === own) continue;
    const kind = at.node.type.name;
    if (kind === "image" || kind === "imageInline") { figures.add(id); continue; }
    const row = figuresOf(at.node);
    if (!row) return null;
    for (const figure of row) if (typeof figure.attrs.id === "string") figures.add(figure.attrs.id);
  }
  const listed = [...figures].filter(id => found.has(id) && (!own || found.get(id)!.question !== own))
    .sort((a, b) => found.get(a)!.position - found.get(b)!.position);
  if (!listed.length) return null;
  const questions = [...new Set(listed.flatMap(id => found.get(id)!.question ?? []))];
  return { figures: listed, questions, ...(listed.some(id => found.get(id)!.inTable) ? { reason: "框里的图在表格里，请在文档里移动" } : {}) };
}

/** What separates the pictures of a row: the space between the first two, as the conversion laid them. */
function spacing(paragraph: ProseMirrorNode) {
  const children: ProseMirrorNode[] = [];
  paragraph.forEach(child => { children.push(child); });
  const first = children.findIndex(child => child.type.name === "imageInline");
  const between = children.slice(first + 1).find(child => child.type.name === "imageInline" || child.isText);
  return between?.isText && !between.text!.trim() ? between.text! : "  ";
}
function row(state: EditorState, figures: ProseMirrorNode[], space: string) {
  const content: ProseMirrorNode[] = [];
  figures.forEach((figure, index) => { if (index) content.push(state.schema.text(space)); content.push(figure); });
  return Fragment.from(content);
}

/**
 * Pictures taken to another question, as a figure the conversion put with the question printed before it: they go to the
 * end of its stem, or of a group's material, side by side in a paragraph of their own; the rest of a row they leave stays
 * as it was, and a paragraph left without pictures goes. One step to undo.
 */
export function chalkLeeMoveFiguresPlan(state: EditorState, figureIds: readonly string[], target: string): Transaction | null {
  const { doc } = state, found = nodesById(doc), goal = found.get(target);
  if (!goal || !QUESTIONS.has(goal.node.type.name) || !figureIds.length) return null;
  const moving = figureIds.map(id => found.get(id)).filter((at): at is Found => !!at && at.question !== target && !at.inTable)
    .sort((a, b) => a.position - b.position);
  if (!moving.length) return null;
  const inline = moving.filter(at => at.node.type.name === "imageInline"), blocks = moving.filter(at => at.node.type.name === "image");
  // Each paragraph the pictures leave, with what stays in it.
  const rows = new Map<number, { paragraph: ProseMirrorNode; leaving: Set<ProseMirrorNode> }>();
  for (const at of inline) {
    const $at = doc.resolve(at.position), start = $at.before($at.depth);
    const entry = rows.get(start) ?? { paragraph: $at.parent, leaving: new Set() };
    entry.leaving.add(at.node);
    rows.set(start, entry);
  }
  const first = inline[0] ? doc.resolve(inline[0].position).parent : null;
  const tr = state.tr;
  // From the end of the paper back, so that what is changed first does not move what is changed after.
  const changes = [
    ...[...rows].map(([start, entry]) => ({ start, apply: () => {
      const { paragraph, leaving } = entry, staying: ProseMirrorNode[] = [];
      paragraph.forEach(child => { if (child.type.name === "imageInline" && !leaving.has(child)) staying.push(child); });
      const $start = tr.doc.resolve(start);
      if (staying.length) tr.replaceWith(start + 1, start + paragraph.nodeSize - 1, row(state, staying, spacing(paragraph)));
      else if ($start.parent.childCount > 1) tr.delete(start, start + paragraph.nodeSize);
      else tr.replaceWith(start, start + paragraph.nodeSize, state.schema.nodes.paragraph.create({ id: newId() }));
    } })),
    ...blocks.map(at => ({ start: at.position, apply: () => {
      const $start = tr.doc.resolve(at.position);
      if ($start.parent.childCount > 1) tr.delete(at.position, at.position + at.node.nodeSize);
      else tr.replaceWith(at.position, at.position + at.node.nodeSize, state.schema.nodes.paragraph.create({ id: newId() }));
    } }))
  ].sort((a, b) => b.start - a.start);
  for (const change of changes) change.apply();
  // The end of the question's stem, or of its group's material: the first part of it.
  const stem = goal.node.firstChild!;
  const end = tr.mapping.map(goal.position + 1 + stem.nodeSize - 1, -1);
  const added: ProseMirrorNode[] = [];
  if (inline.length && first) added.push(state.schema.nodes.paragraph.create({ ...first.attrs, id: newId() }, row(state, inline.map(at => at.node), spacing(first))));
  added.push(...blocks.map(at => at.node));
  tr.insert(end, added);
  const after = end + added.reduce((size, node) => size + node.nodeSize, 0);
  const $after = tr.doc.resolve(Math.max(0, after - 1));
  tr.setSelection($after.parent.inlineContent ? TextSelection.create(tr.doc, $after.pos) : Selection.near($after, -1));
  return tr;
}
