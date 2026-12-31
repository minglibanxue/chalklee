import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as PMNode, type ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { chalkLeeCircledNumber, chalkLeeQuestionLabelText, chalkLeeQuestionLabelValue, chalkLeeQuestionNumberText } from "@chalklee/format";
import { canSplitQuestionParts, splitQuestionParts, type PartWriting } from "../../../shared/document/subquestionColumns";
import { chalkLeeSolutionWritesNumber } from "../../../shared/document/solutionNumbers";
import { QUESTION_ROOM_MAX_PT } from "../../../shared/document/questionRoom";
import { findChalkLeeQuestionContext } from "./editorContext";
import { restoreChalkLeeGroupSolutions } from "./groupSolutionContent";
import { groupForRange } from "./questionMerging";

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
  return canSplitQuestionParts(node.toJSON()) ? "split" : "first";
}

/** Leave the existing stem and its answers with the parent. Never create a question inside a subquestion. */
export function addSubquestionTransaction(state: EditorState, id: string): Transaction | null {
  const found = findChalkLeeQuestionContext(state.doc, id);
  if (!found) return null;
  const { position, node } = found, action = subquestionAction(state.doc, position);
  if (!action) return null;
  const { nodes } = state.schema;
  const tr = state.tr;
  let start: number;
  if (action === "split") {
    const split = splitQuestionParts(node.toJSON(), 1, newId, { rememberWriting: true });
    if (!split) return null;
    let group: PMNode;
    try { group = groupForRange(state, split, position, position + node.nodeSize); }
    catch { return null; }
    tr.replaceWith(position, position + node.nodeSize, group);
    start = position + 2 + group.firstChild!.nodeSize;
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

/** Flatten only a question's own parts. Options and links to blanks need their separate owners. */
export function canJoinSubquestions(group: PMNode) {
  return ordinaryGroup(group) && !parts(group.child(1)).some(hasOptions);
}

/** The action always applies to the whole group, even from a part's toolbar. */
export function joinableGroupAt(doc: PMNode, position: number) {
  const at = doc.resolve(position);
  const start = at.parent.type.name === "subQuestionList" ? at.before(-1) : position;
  const group = doc.nodeAt(start);
  return group && canJoinSubquestions(group) ? { group, start } : null;
}

/** Number the opening paragraph without rewriting its inline marks, formulas, pictures or subsequent blocks. */
function appendNumbered(target: PMNode[], region: PMNode, label: string) {
  const blocks = parts(region).filter(block => block.attrs.runtimeAuto == null);
  const first = blocks[0], schema = region.type.schema;
  const source: PartWriting | null = first?.attrs.runtimeAuthoringSource?.kind === "part-number" ? first.attrs.runtimeAuthoringSource : null;
  const value = chalkLeeQuestionLabelValue(label);
  const marker = source && chalkLeeQuestionLabelValue(source.marker) === value ? source.marker : label;
  const written = region.toJSON();
  // A typed (2) can replace ②. In the other direction, ① and ② may be steps within (1).
  const alreadyNumbered = chalkLeeSolutionWritesNumber(written, marker)
    || value !== null && marker === chalkLeeCircledNumber(value) && chalkLeeSolutionWritesNumber(written, `(${value})`);
  if (!label || !source && alreadyNumbered) {
    target.push(...blocks);
    return;
  }
  if (first?.type.name !== "paragraph") {
    target.push(schema.nodes.paragraph.create({ id: newId() }, schema.text(label)), ...blocks);
    return;
  }
  const previous = target.at(-1);
  const sameLine = source && previous?.type.name === "paragraph" && previous.attrs.id === source.line;
  // A number typed after splitting replaces the marker, but the separator still belongs between the parts.
  const separator = source && (sameLine || first.attrs.id === source.line) ? source.before : "";
  const prefix = separator + (alreadyNumbered ? "" : marker + (source?.after ?? ""));
  const inline = prefix.split("\n").flatMap((text, index) => [
    ...index ? [schema.nodes.hardBreak.create()] : [], ...text ? [schema.text(text)] : []
  ]);
  const content = Fragment.fromArray(inline).append(first.content);
  if (sameLine) target[target.length - 1] = previous.copy(previous.content.append(content));
  else target.push(first.type.createChecked({ ...first.attrs, runtimeAuthoringSource: null }, content));
  target.push(...blocks.slice(1));
}

/** 合回题干 keeps the parent and the current contents of every part, including edits made after splitting. */
export function joinSubquestionsTransaction(state: EditorState, position: number): Transaction | null {
  const found = joinableGroupAt(state.doc, position);
  if (!found) return null;
  const { group, start } = found, { nodes } = state.schema;
  // Restore answers printed at the end as well as those shown immediately below each part.
  const restored = state.schema.nodeFromJSON(restoreChalkLeeGroupSolutions(group.toJSON()));
  const material = restored.firstChild!, items = parts(restored.child(1));
  const body = parts(material).filter(block => block.attrs.runtimeAuto == null);
  if (body.length === 1 && body[0].type.name === "paragraph" && !body[0].content.size) body.pop();
  const tags = new Set<string>(group.attrs.tags ?? []);
  const numbered: { question: PMNode; label: string }[] = [];
  const style = state.doc.attrs.runtimeLayout?.questionNumbering?.subStyle ?? "paren";
  for (const item of items) {
    if (item.type.name === "questionMaterial") {
      body.push(...parts(item));
      continue;
    }
    const number = item.attrs.number;
    const label = number?.mode === "none" ? "" : number?.mode === "fixed"
      ? chalkLeeQuestionLabelText(style, number.label) : chalkLeeQuestionNumberText(style, numbered.length + 1);
    numbered.push({ question: item, label });
    appendNumbered(body, item.firstChild!, label);
    body.push(...parts(item).filter(isRoom));
    for (const tag of item.attrs.tags ?? []) tags.add(tag);
  }
  const stem = nodes.questionStem.createChecked(material.attrs, body.length ? body : nodes.paragraph.create({ id: newId() }));
  const solutions = ["questionAnswer", "questionAnalysis"].flatMap(type => {
    const common = parts(restored).find(child => child.type.name === type);
    const content = common ? [...parts(common)] : [];
    let first = common, ai = common?.attrs.origin === "ai";
    for (const { question, label } of numbered) {
      const region = parts(question).find(child => child.type.name === type);
      if (!region) continue;
      first ??= region;
      ai ||= region.attrs.origin === "ai";
      appendNumbered(content, region, label);
    }
    return first ? [first.type.createChecked({ ...first.attrs, origin: ai ? "ai" : null }, content)] : [];
  });
  const attrs = { ...group.attrs };
  if (tags.size) attrs.tags = [...tags];
  if (numbered.every(({ question }) => question.attrs.answerSpace === "none")) attrs.answerSpace = "none";
  for (const key of ["roomPt", "solvedRoomPt"]) {
    const spaces = numbered.map(({ question }) => question.attrs[key]).filter(value => typeof value === "number");
    if (spaces.length) attrs[key] = Math.min(QUESTION_ROOM_MAX_PT, spaces.reduce((a, b) => a + b, attrs[key] ?? 0));
  }
  const question = nodes.question.createChecked(attrs, [stem, ...solutions]);
  const tr = state.tr.replaceWith(start, start + group.nodeSize, question);
  return closeHistory(tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)))).scrollIntoView();
}
