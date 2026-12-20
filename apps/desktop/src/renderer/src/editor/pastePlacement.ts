import { Extension } from "@tiptap/core";
import { Fragment, Slice, type Node as ProseMirrorNode, type NodeType, type ResolvedPos } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, type Transaction } from "@tiptap/pm/state";
import { nextOptionLabel } from "./editing";

/** What holds blocks of its own and is never taken apart by a paste. */
const HOLDERS = new Set(["tableCell", "questionStem", "questionMaterial", "option", "questionAnswer", "questionAnalysis", "box", "doc"]);
/** Pasted whole, these go after the question or box the caret is in, not into it. */
const WHOLE = new Set(["question", "questionGroup", "box"]);
/** They part what is around them, and mean nothing inside a cell or a question. */
const SEPARATORS = new Set(["pageBreak", "divider"]);

const accepts = (holder: NodeType, node: ProseMirrorNode) => Boolean(holder.contentMatch.matchType(node.type));
const isOptions = (node: ProseMirrorNode) => node.type.name === "option" || node.type.name === "optionGroup";
const isBlank = (node: ProseMirrorNode) => {
  let blank = !node.textContent.trim();
  node.descendants(child => { if (child.isAtom && !child.isText && child.type.name !== "hardBreak") blank = false; return blank; });
  return blank;
};

/** A question copied from its stem, or a group from its material, on into what follows: still a question or a group. */
const keepsItsHead = (node: ProseMirrorNode) => node.childCount > 1
  && (node.type.name === "question" || node.type.name === "questionGroup") && node.firstChild!.type.name === (node.type.name === "question" ? "questionStem" : "questionMaterial");

const hasSeveralCells = (node: ProseMirrorNode) => node.type.name === "table" && (node.childCount > 1 || node.firstChild!.childCount > 1);

/** The depth of the holder the caret stands in, on a line of it or between its blocks; null anywhere else, as in answer lines. */
function holderDepth($from: ResolvedPos): number | null {
  const depth = $from.parent.isTextblock ? $from.depth - 1 : $from.depth;
  return depth >= 0 && HOLDERS.has($from.node(depth).type.name) ? depth : null;
}

/**
 * A block as `holder` can hold it: the words of a heading, options or a question as lines, as are those of a question
 * copied without its stem. What cannot be a line goes to `left`.
 */
function asHeld(node: ProseMirrorNode, holder: NodeType, left: ProseMirrorNode[], fits = accepts(holder, node)): ProseMirrorNode[] {
  const { paragraph } = node.type.schema.nodes;
  if (fits && (node.isTextblock || node.isAtom || node.isLeaf)) return [node];
  if (node.isTextblock) return node.content.size || node.type.name === "answerLine" ? [paragraph.create(null, node.content)] : [];
  if (node.isAtom || node.isLeaf) { left.push(node); return []; }
  if (fits) {
    const out: ProseMirrorNode[] = [], inside = Fragment.from(node.children.flatMap(child => asHeld(child, node.type, out, true)));
    if (node.type.validContent(inside)) { left.push(...out); return [node.copy(inside)]; }
  }
  const lines = node.children.flatMap(child => asHeld(child, holder, left));
  if (node.type.name !== "option" || !node.attrs.label) return lines;
  const label = node.type.schema.text(`${node.attrs.label}. `), [first, ...rest] = lines;
  return first?.type === paragraph ? [first.copy(first.content.addToStart(label)), ...rest] : [paragraph.create(null, label), ...lines];
}

/** What was copied as blocks `holder` can hold. */
export function chalkLeeHeldBlocks(slice: Slice, holder: NodeType): ProseMirrorNode[] {
  const { content } = slice;
  return content.firstChild?.isInline ? [holder.schema.nodes.paragraph.create(null, content)] : content.content.flatMap(node => asHeld(node, holder, []));
}

/** Options pasted with the caret in an option follow it, or take its place while it is empty, each with a letter of its own. */
function pasteOptions(transaction: Transaction, options: ProseMirrorNode[], depth: number) {
  const { $from } = transaction.selection, group = $from.node(depth - 1), empty = isBlank($from.node(depth));
  const labels = group.children.filter((_, index) => !empty || index !== $from.index(depth - 1)).map(option => String(option.attrs.label));
  const placed = options.map(option => {
    const label = labels.includes(String(option.attrs.label)) ? nextOptionLabel(labels) : String(option.attrs.label);
    labels.push(label);
    return option.type.create({ ...option.attrs, label }, option.content);
  });
  const from = empty ? $from.before(depth) : $from.after(depth);
  transaction.replaceWith(from, $from.after(depth), placed);
  transaction.setSelection(Selection.near(transaction.doc.resolve(from + Fragment.from(placed).size), -1));
}

/**
 * Puts in what is pasted or dropped and does not fit where the caret is. Left to itself, the editor makes room by taking
 * the table or question around the caret apart, or puts in nothing. False when it fits as it is.
 */
export function placeChalkLeePaste(transaction: Transaction, slice: Slice): boolean {
  const { $from, $to, empty } = transaction.selection, depth = holderDepth($from);
  if (depth === null || !empty && holderDepth($to) !== depth) return false;
  let { content, openStart, openEnd } = slice;
  // The question or cell around a few copied lines is not part of what was copied; what holds several of its parts is.
  while (content.childCount === 1 && openStart > 1 && openEnd > 1 && !content.firstChild!.isTextblock
    && !hasSeveralCells(content.firstChild!) && !keepsItsHead(content.firstChild!)) {
    content = content.firstChild!.content; openStart--; openEnd--;
  }
  const { table, tableRow } = slice.content.firstChild?.type.schema.nodes ?? {};
  let blocks = content.content.flatMap(node => node.type.name === "subQuestionList" ? node.children : [node]);
  if (!blocks.length || !blocks[0].isBlock) return false;
  // Selected cells come as rows, or as the cells of one row.
  if (blocks.every(node => node.type.name === "tableCell") && blocks.length > 1) blocks = [tableRow.create(null, blocks)];
  if (blocks.every(node => node.type === tableRow) && hasSeveralCells(table.create(null, blocks))) { blocks = [table.create(null, blocks)]; openStart = openEnd = 2; }
  const holder = $from.node(depth).type, inCell = holder.name === "tableCell";
  // A table, a question or a box copied in part is still one. The editor would put its first lines in the caret's line and leave the rest loose.
  const parts = openStart > 1 && !blocks[0].isTextblock || openEnd > 1 && !blocks[blocks.length - 1].isTextblock;
  if (blocks.every(node => accepts(holder, node)) && !(parts && !inCell)) return false;

  if (holder.name === "option" && blocks.every(isOptions)) {
    pasteOptions(transaction, blocks.flatMap(node => node.type.name === "option" ? [node] : node.children), depth);
    return true;
  }

  const whole = blocks.filter(node => WHOLE.has(node.type.name) && !accepts(holder, node));
  if (whole.length && !inCell) for (let at = depth; at > 0; at--) {
    const parent = $from.node(at - 1).type;
    if (parent.name !== "doc" && parent.name !== "box" || !whole.every(node => accepts(parent, node))) continue;
    const placed = Fragment.from(blocks.flatMap(node => asHeld(node, parent, [])));
    transaction.insert($from.after(at), placed);
    transaction.setSelection(Selection.near(transaction.doc.resolve($from.after(at) + placed.size), -1));
    return true;
  }

  const left: ProseMirrorNode[] = [], held = blocks.flatMap(node => asHeld(node, holder, left));
  const before = transaction.mapping.maps.length;
  // Lines join the line the caret is on, as pasted text does.
  if (held.length) transaction.replaceSelection(new Slice(Fragment.from(held), held[0].isTextblock ? 1 : 0, held[held.length - 1].isTextblock ? 1 : 0));
  const pictures = left.filter(node => !SEPARATORS.has(node.type.name));
  if (pictures.length) for (let at = depth; at > 0; at--) {
    if (!pictures.every(node => accepts($from.node(at - 1).type, node))) continue;
    transaction.insert(transaction.mapping.slice(before).map($from.after(at)), pictures);
    break;
  }
  return true;
}

export const ChalkLeePastePlacement = Extension.create({
  name: "chalkLeePastePlacement",
  // After everything that takes a paste its own way: cells into cells, 答案： lines, pictures.
  priority: 1,
  addProseMirrorPlugins: () => [new Plugin({
    key: new PluginKey("chalkLeePastePlacement"),
    props: {
      handlePaste(view, _event, slice) {
        const transaction = view.state.tr;
        if (!placeChalkLeePaste(transaction, slice)) return false;
        view.dispatch(transaction.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"));
        return true;
      },
      // Whole blocks go to the nearest place that takes them already.
      handleDrop(view, event, slice, moved) {
        const at = slice.openStart ? view.posAtCoords({ left: event.clientX, top: event.clientY }) : null, transaction = view.state.tr;
        if (!at) return false;
        if (moved) transaction.deleteSelection();
        transaction.setSelection(Selection.near(transaction.doc.resolve(transaction.mapping.map(at.pos))));
        if (!placeChalkLeePaste(transaction, slice)) return false;
        view.focus();
        view.dispatch(transaction.setMeta("uiEvent", "drop"));
        return true;
      }
    }
  })]
});
