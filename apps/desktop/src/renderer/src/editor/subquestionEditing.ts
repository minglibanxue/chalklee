import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { findChalkLeeQuestionContext } from "./editorContext";
import { restoreChalkLeeGroupSolutions } from "./groupSolutionContent";
import { chalkLeeSubquestionLayoutOf, chalkLeeSubquestionLayoutTransaction } from "./subquestionColumns";

const newId = () => `node_${crypto.randomUUID()}`;
const parts = (node: PMNode) => node.content.content;
const hasOptions = (node: PMNode) => parts(node).some(child => child.type.name === "optionGroup");
const isSolution = (node: PMNode) => node.type.name === "questionAnswer" || node.type.name === "questionAnalysis";
const isRoom = (node: PMNode) => node.type.name === "answerLines" && node.attrs.runtimeAuto == null;

/** A numbered question's own parts, excluding matching exercises and the blanks of a passage. */
function ordinaryGroup(group: PMNode) {
  return group.type.name === "questionGroup" && group.attrs.number?.mode !== "continue" && !group.attrs.sourceBlankId
    && !hasOptions(group) && parts(group).some(child => child.type.name === "subQuestionList" && parts(child).every(q => !q.attrs.sourceBlankId));
}

/** The last part of an ordinary group leaves its material in place. Other groups go with their last part. */
export function deletesOnlySubquestion(at: ResolvedPos) {
  return at.parent.type.name === "subQuestionList" && (at.parent.childCount > 1 || ordinaryGroup(at.node(-1)));
}

/** The additional material under the caret, including a caret inside a table. */
export function activeSupplement(state: EditorState, groupId: string) {
  const at = state.selection.$from;
  for (let depth = at.depth; depth >= 3; depth--) {
    if (at.node(depth).type.name === "questionMaterial" && at.node(depth - 1).type.name === "subQuestionList"
      && at.node(depth - 2).attrs.id === groupId) return { start: at.before(depth), end: at.after(depth) };
  }
  return null;
}

/** A run of opening or closing paragraphs selected inside a part. Leave the part itself and its writing space intact. */
export function selectedSupplement(state: EditorState, id: string) {
  const { $from, $to, empty } = state.selection;
  if (empty || $from.depth < 4 || $from.node(-1).type.name !== "questionStem" || $from.node(-2).attrs.id !== id
    || $from.node(-3).type.name !== "subQuestionList" || $to.depth !== $from.depth || $from.node(-1) !== $to.node(-1)) return null;
  const stem = $from.node(-1), first = $from.index(-1);
  const end = $to.index(-1) + ($to.parentOffset === 0 ? 0 : 1);
  const body = parts(stem).filter(part => part.type.name !== "answerLines");
  if (first >= end || end > body.length || end - first >= body.length || first !== 0 && end !== body.length) return null;
  // A selection can start and end inside the lines, as when marking several paragraphs on paper.
  return { from: $from.before(), to: $to.parentOffset === 0 ? $to.before() : $to.after(), before: first === 0, blocks: parts(stem).slice(first, end) };
}

/** Material belongs to the group. It is never part of the preceding question or its answer. */
export function addSupplementTransaction(state: EditorState, id: string, move = false): Transaction | null {
  const found = findChalkLeeQuestionContext(state.doc, id);
  if (!found || subquestionAction(state.doc, found.position) !== "after") return null;
  const selected = move ? selectedSupplement(state, id) : null;
  if (move && !selected) return null;
  const { nodes } = state.schema, tr = state.tr;
  const insert = found.position + (selected?.before ? 0 : found.node.nodeSize);
  if (selected) tr.delete(selected.from, selected.to);
  const pos = tr.mapping.map(insert);
  const material = nodes.questionMaterial.createChecked({ id: newId() }, selected?.blocks ?? [nodes.paragraph.create({ id: newId() })]);
  tr.insert(pos, material);
  return closeHistory(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)))).scrollIntoView();
}

/** The same command is offered on the stem, on the material, and on an individual part. */
export function subquestionAction(doc: PMNode, position: number) {
  const node = doc.nodeAt(position);
  if (!node || node.attrs.sourceBlankId) return null;
  if (node.type.name === "questionGroup") return ordinaryGroup(node) ? "append" : null;
  if (node.type.name !== "question") return null;
  const at = doc.resolve(position);
  if (at.parent.type.name === "subQuestionList") return ordinaryGroup(at.node(-1)) ? "after" : null;
  if (hasOptions(node)) return null;
  return chalkLeeSubquestionLayoutOf(node) === "written" ? "split" : "first";
}

/** Leave the existing stem and its answers with the parent. Never create a question inside a subquestion. */
export function addSubquestionTransaction(state: EditorState, id: string): Transaction | null {
  const found = findChalkLeeQuestionContext(state.doc, id);
  if (!found) return null;
  const { position, node } = found, action = subquestionAction(state.doc, position);
  if (!action) return null;
  const { nodes } = state.schema;
  let tr = state.tr, start: number;
  if (action === "split") {
    const split = chalkLeeSubquestionLayoutTransaction(state, position, 1);
    if (!split) return null;
    tr = split;
    start = position + 2 + tr.doc.nodeAt(position)!.firstChild!.nodeSize;
  } else {
    const original = node.firstChild!;
    const material = action === "first" ? [...parts(original)] : [];
    const room = action === "first" ? parts(node).filter(isRoom) : [];
    while (material.at(-1)?.type.name === "answerLines") {
      const lines = material.pop()!;
      if (isRoom(lines)) room.unshift(lines);
    }
    const stem = nodes.questionStem.createChecked({ id: newId() }, [nodes.paragraph.create({ id: newId() }), ...room]);
    const question = nodes.question.createChecked({ id: newId(), number: { mode: "auto" },
      answerSpace: action === "first" ? node.attrs.answerSpace : null }, stem);
    if (action === "first") {
      const lead = nodes.questionMaterial.createChecked(original.attrs, material.length ? material : nodes.paragraph.create({ id: newId() }));
      const list = nodes.subQuestionList.createChecked({ id: newId() }, question);
      const group = nodes.questionGroup.createChecked(node.attrs, [lead, list, ...parts(node).filter(isSolution)]);
      tr.replaceWith(position, position + node.nodeSize, group);
      start = position + 2 + lead.nodeSize;
    } else {
      // A group without shared options starts with its material and the list.
      start = action === "after" ? position + node.nodeSize
        : activeSupplement(state, id)?.end ?? position + original.nodeSize + node.child(1).nodeSize;
      tr.insert(start, question);
    }
  }
  return closeHistory(tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)))).scrollIntoView();
}

/** Deleting the last part leaves the question that was there before the first part was added. */
export function questionWithoutLastPart(group: PMNode): PMNode | null {
  if (!ordinaryGroup(group)) return null;
  const schema = group.type.schema, { nodes } = schema;
  const restored = schema.nodeFromJSON(restoreChalkLeeGroupSolutions(group.toJSON()));
  const material = restored.firstChild!, items = parts(restored.child(1));
  const last = items.find(item => item.type.name === "question")!;
  const extra = items.flatMap(item => item.type.name === "questionMaterial" ? parts(item) : []);
  // Room left for the answer may already have words written on it before the first part was added.
  const room = [...parts(last.firstChild!), ...parts(last)].filter(isRoom);
  const stem = nodes.questionStem.createChecked(material.attrs, [...parts(material), ...extra, ...room]);
  return nodes.question.createChecked({ ...group.attrs, answerSpace: last.attrs.answerSpace }, [stem, ...parts(restored).filter(isSolution)]);
}
