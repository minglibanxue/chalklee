import type { Node as PaperNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import { chalkLeeContentPreviewParts } from "./extensions/authoringShared";
import type { ChalkLeeAlignEquals } from "@chalklee/format";
import {
  chalkLeeEqualsAligned, chalkLeeEqualsGroups, chalkLeeOpensWithEquals, chalkLeeUnalignedEquals, type EqualsGroup, type EqualsNode
} from "../../../shared/document/equalsAlign";

const isLine = (node: PaperNode) => node.type.name === "paragraph" || node.type.name === "blockMath";
const lines = new WeakMap<PaperNode, EqualsNode>();
function lineOf(node: PaperNode): EqualsNode {
  const known = lines.get(node);
  if (known) return known;
  const line: EqualsNode = { type: node.type.name, attrs: node.attrs };
  if (node.type.name === "paragraph") {
    line.content = node.content.content.map(part => ({ type: part.type.name, text: part.text, attrs: part.attrs }));
  }
  lines.set(node, line);
  return line;
}

/** A calculation stays inside its own solution, stem, cell or stretch of body text. */
type Region = { nodes: EqualsNode[]; offsets: number[]; groups: EqualsGroup[] };
const regions = new WeakMap<PaperNode, Region>();
function regionOf(parent: PaperNode): Region {
  const known = regions.get(parent);
  if (known) return known;
  const nodes: EqualsNode[] = [], offsets: number[] = [];
  parent.forEach((node, offset) => { nodes.push(lineOf(node)); offsets.push(offset); });
  const region = { nodes, offsets, groups: chalkLeeEqualsGroups(nodes) };
  regions.set(parent, region);
  return region;
}

export type EqualsFinding = { group: "equals"; from: number; to: number; parts: ReturnType<typeof chalkLeeContentPreviewParts> };
export function unalignedCalculations(doc: PaperNode): EqualsFinding[] {
  const found: EqualsFinding[] = [];
  const visit = (parent: PaperNode, start: number) => {
    if (parent.content.content.some(isLine)) {
      const { nodes, offsets } = regionOf(parent);
      for (const { head, last } of chalkLeeUnalignedEquals(nodes)) {
        const line = parent.child(head);
        const parts = line.isLeaf ? [{ text: String(line.attrs.latex), latex: true as const }] : chalkLeeContentPreviewParts(line);
        found.push({ group: "equals", from: start + offsets[head], to: start + offsets[last] + parent.child(last).nodeSize, parts });
      }
    }
    parent.forEach((node, offset) => {
      if (!node.isLeaf && !node.isTextblock && node.type.name !== "outputAppendix") visit(node, start + offset + 1);
    });
  };
  visit(doc, 0);
  return found;
}

type Change = { position: number; value: ChalkLeeAlignEquals | null };
type Action = { active: boolean; changes: Change[] };

/** A selection in one region, or the calculation at the caret. Never join two questions or table cells. */
export function equalsAction(state: EditorState): Action | null {
  const { $from, $to, empty } = state.selection;
  const depth = $from.depth - Number($from.parent.inlineContent);
  if (depth !== $to.depth - Number($to.parent.inlineContent) || $from.start(depth) !== $to.start(depth)) return null;
  for (let d = depth; d >= 0; d--) if ($from.node(d).type.name === "outputAppendix") return null;
  const parent = $from.node(depth), start = $from.start(depth);
  const from = $from.index(depth);
  // A selection ending at the start of the next paragraph leaves that paragraph out.
  const to = $to.index(depth) - Number(!empty && ($to.depth === depth || $to.parentOffset === 0));
  if (from > to || to >= parent.childCount || !isLine(parent.child(from)) || !isLine(parent.child(to))) return null;
  // A selected continuation can reach back to its starting line. A caret can only cancel an existing group.
  const inAlignedLine = from === to && equalsMarks(parent).some(mark => mark.from <= $from.pos - start && mark.to > $from.pos - start);
  if (from === to && !inAlignedLine && (empty || !chalkLeeOpensWithEquals(lineOf(parent.child(from))))) return null;
  const { nodes, offsets, groups } = regionOf(parent);
  const at = (index: number) => start + offsets[index];
  const selected = groups.filter(group => group.some(({ index }) => index >= from && index <= to));
  const plan = inAlignedLine ? null : chalkLeeEqualsAligned(nodes, from, to);
  const covered = new Set(selected.flatMap(group => group.map(({ index }) => index)));
  if (selected.length && (!plan || [...plan].every(([index, value]) => covered.has(index)
    || !value && !chalkLeeOpensWithEquals(nodes[index])))) {
    const changes: Change[] = [];
    for (const group of selected) {
      // A line such as “解：” may carry the start immediately above the first sign.
      let first = group[0].index;
      if (!nodes[first].attrs?.alignEquals && first > 0 && nodes[first - 1].attrs?.alignEquals === "start") first--;
      for (let i = first; i <= group.at(-1)!.index; i++) {
        if (nodes[i].attrs?.alignEquals) changes.push({ position: at(i), value: null });
      }
    }
    return changes.length ? { active: true, changes } : null;
  }
  if (!plan) return null;
  // Only save markers that actually form a group. A stray equation remains untouched.
  const first = plan.keys().next().value!;
  const proposed = nodes.slice(first, to + 1).map((node, i) => ({ ...node, attrs: { ...node.attrs, alignEquals: plan.get(i + first) } }));
  const members = new Set(chalkLeeEqualsGroups(proposed).flatMap(group => group.map(({ index }) => index + first)));
  const changes: Change[] = [];
  for (const [index, value] of plan) {
    if (members.has(index) && value !== (nodes[index].attrs?.alignEquals ?? null)) changes.push({ position: at(index), value });
  }
  return changes.length ? { active: false, changes } : null;
}

export function toggleEqualsTransaction(state: EditorState): Transaction | null {
  const action = equalsAction(state);
  if (!action) return null;
  const transaction = closeHistory(state.tr);
  for (const { position, value } of action.changes) transaction.setNodeAttribute(position, "alignEquals", value);
  return transaction;
}

type Mark = { from: number; to: number; nth: number; head: boolean };
const marks = new WeakMap<PaperNode, Mark[]>();
/** Relative positions let an unchanged question keep its analysis when earlier paragraphs change. */
export function equalsMarks(parent: PaperNode): Mark[] {
  const known = marks.get(parent);
  if (known) return known;
  const result: Mark[] = [];
  if (parent.content.content.some(node => node.attrs.alignEquals)) {
    const { groups, offsets } = regionOf(parent);
    for (const group of groups) for (const { index, role, place } of group) {
      const from = offsets[index];
      result.push({ from, to: from + parent.child(index).nodeSize, nth: place.nth, head: role === "head" });
    }
  }
  parent.forEach((node, offset) => {
    if (!node.isLeaf && !node.isTextblock) for (const mark of equalsMarks(node)) {
      result.push({ ...mark, from: offset + 1 + mark.from, to: offset + 1 + mark.to });
    }
  });
  marks.set(parent, result);
  return result;
}
