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
      start = position + (action === "after" ? node.nodeSize : original.nodeSize + node.child(1).nodeSize);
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
  const material = restored.firstChild!, last = restored.child(1).firstChild!;
  // Room left for the answer may already have words written on it before the first part was added.
  const room = [...parts(last.firstChild!), ...parts(last)].filter(isRoom);
  const stem = nodes.questionStem.createChecked(material.attrs, [...parts(material), ...room]);
  return nodes.question.createChecked({ ...group.attrs, answerSpace: last.attrs.answerSpace }, [stem, ...parts(restored).filter(isSolution)]);
}
