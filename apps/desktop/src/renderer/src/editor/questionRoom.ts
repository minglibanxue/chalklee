import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { ANSWER_ROW_PT, ANSWER_ROWS_EDGE_PT, answerRowsHeightPt, QUESTION_ROOM_MAX_PT, questionRoomPt, type QuestionRoomView } from "../../../shared/document/questionRoom";
import { CHALKLEE_MAX_ANSWER_LINES } from "./answerLineKeys";
import { findChalkLeeQuestionContext } from "./editorContext";
import { chalkLeeQuestionEndRows } from "./questionRoomStyle";
import { chalkLeeArrangedWith } from "./subquestionColumns";
import { CHALKLEE_ROOM_GIVEN_AGAIN_META, CHALKLEE_TRANSIENT_ROOMS_META, chalkLeeAutoAnswerSpaceStyle, chalkLeeAutoAnswerSpaceStyleTransaction, chalkLeeGivesTransientRoom, isChalkLeeTransientRoom } from "./transientAnswerSpace";

/**
 * 留白, the room under a question, as the teacher sees and drags it: the lines to write on that end the question and
 * the blank height below them are one room. Its height is dragged; how many lines are drawn in it is chosen beside it.
 * Lines that fill the room follow its height; others keep their number, and only the blank below them changes.
 */

const isQuestion = (node: ProseMirrorNode | null | undefined) => node?.type.name === "question" || node?.type.name === "questionGroup";
const halfPoints = (pt: number) => Math.round(pt * 2) / 2;

export type ChalkLeeRoomRows = {
  pos: number;
  node: ProseMirrorNode;
  count: number;
  /** Rows up to the last with words on it: they stay, however small the room is made. */
  written: number;
  spacingPt: number;
  ruled: boolean;
  /** Lines drawn over the whole room, following its height. */
  fill: boolean;
  /** Room the paper gave: it becomes the question's own once the teacher changes it. */
  auto: boolean;
};

/** Where the teacher points: a question's room, or lines standing somewhere else, such as a composition's. */
export type ChalkLeeRoomTarget = { kind: "question" | "rows"; id: string };

export type ChalkLeeRoom = {
  target: ChalkLeeRoomTarget;
  view: QuestionRoomView;
  /**
   * Something printed stands between the question's lines and the blank under it, as its answer does on a teacher's
   * paper that also leaves room to write in: the lines are then a target of their own.
   */
  apart: boolean;
  /** The question the room is under; null for lines standing on their own. */
  question: { pos: number; node: ProseMirrorNode } | null;
  rows: ChalkLeeRoomRows | null;
  /** Blank height below the rows. */
  blankPt: number;
  totalPt: number;
};

function rowsOf(node: ProseMirrorNode, pos: number): ChalkLeeRoomRows {
  let written = 0;
  node.forEach((row, _offset, index) => { if (row.content.size) written = index + 1; });
  const ruled = node.attrs.style !== "blank", auto = isChalkLeeTransientRoom(node);
  return { pos, node, count: node.childCount, written, spacingPt: Number(node.attrs.spacingPt) || ANSWER_ROW_PT, ruled, fill: ruled && (auto || node.attrs.fill === true), auto };
}

/** The room at a target as it is now. */
export function chalkLeeRoomAt(doc: ProseMirrorNode, target: ChalkLeeRoomTarget, view: QuestionRoomView, apart = false): ChalkLeeRoom | null {
  if (target.kind === "rows") {
    let rows: ChalkLeeRoomRows | null = null;
    doc.descendants((node, pos) => {
      if (rows || node.isTextblock) return false;
      if (node.type.name === "answerLines" && node.attrs.id === target.id) rows = rowsOf(node, pos);
      return !rows;
    });
    const found = rows as ChalkLeeRoomRows | null;
    return found && { target, view, apart, question: null, rows: found, blankPt: 0, totalPt: answerRowsHeightPt(found.count, found.spacingPt) };
  }
  const context = findChalkLeeQuestionContext(doc, target.id);
  if (!context || !isQuestion(context.node)) return null;
  const { node, position: pos } = context;
  const end = chalkLeeQuestionEndRows(node), rowsPt = end ? answerRowsHeightPt(end.node.childCount, end.node.attrs.spacingPt) : 0;
  const rows = end && view === "room" && !apart ? rowsOf(end.node, pos + 1 + end.offset) : null;
  const blankPt = questionRoomPt(node.attrs, rowsPt, view);
  return { target, view, apart, question: { pos, node }, rows, blankPt, totalPt: (rows ? rowsPt : 0) + blankPt };
}

type Height = { count: number; blankPt: number };

/** The rows and the blank below them that make this height: blank is taken up first, then rows nobody wrote on. */
export function chalkLeeRoomOfHeight(room: ChalkLeeRoom, totalPt: number): Height {
  const total = Math.max(0, Math.min(QUESTION_ROOM_MAX_PT, totalPt)), { rows } = room;
  if (!rows) return { count: 0, blankPt: halfPoints(total) };
  const least = room.question ? rows.written : Math.max(1, rows.written);
  if (!room.question || rows.fill) {
    const wanted = Math.round((total - ANSWER_ROWS_EDGE_PT) / rows.spacingPt);
    return { count: Math.max(least, Math.min(CHALKLEE_MAX_ANSWER_LINES, wanted)), blankPt: 0 };
  }
  const now = answerRowsHeightPt(rows.count, rows.spacingPt);
  if (total >= now) return { count: rows.count, blankPt: halfPoints(total - now) };
  const count = Math.max(least, Math.min(rows.count, Math.floor((total - ANSWER_ROWS_EDGE_PT) / rows.spacingPt)));
  return { count, blankPt: halfPoints(Math.max(0, total - answerRowsHeightPt(count, rows.spacingPt))) };
}

const newId = () => `node_${crypto.randomUUID()}`;

function setAttribute(tr: Transaction, pos: number, name: string, value: unknown) {
  const node = tr.doc.nodeAt(pos);
  if (node && (node.attrs[name] ?? null) !== (value ?? null)) tr.setNodeAttribute(pos, name, value ?? null);
}

/** Writes a question's blank height for the paper it was set on; 0 is kept only where the other paper's would show instead. */
function setBlank(tr: Transaction, room: ChalkLeeRoom, blankPt: number) {
  if (!room.question) return;
  const { pos, node } = room.question;
  if (room.view === "solved") setAttribute(tr, pos, "solvedRoomPt", blankPt > 0 ? blankPt : null);
  else setAttribute(tr, pos, "roomPt", blankPt > 0 ? blankPt : node.attrs.solvedRoomPt != null ? 0 : null);
}

/** Gives the rows this number, taking or adding empty ones at the end, those of `source` first; none takes the block away. */
function setRowCount(tr: Transaction, rows: ChalkLeeRoomRows, count: number, source?: ProseMirrorNode) {
  const { pos, node } = rows, end = pos + node.nodeSize;
  if (count <= 0) { tr.delete(pos, end); return; }
  if (count < node.childCount) {
    let from = pos + 1;
    for (let index = 0; index < count; index++) from += node.child(index).nodeSize;
    tr.delete(from, end - 1);
  } else if (count > node.childCount) {
    tr.insert(end - 1, Array.from({ length: count - node.childCount }, (_, index) =>
      source?.maybeChild(node.childCount + index) ?? node.type.schema.nodes.answerLine.create({ id: newId() })));
  }
  if (!rows.auto) return;
  // The room the paper gave is the question's own from here on, drawn over its height as it was.
  setAttribute(tr, pos, "runtimeAuto", null);
  if (rows.fill) setAttribute(tr, pos, "fill", true);
}

/** Makes a room this high. */
export function chalkLeeSetRoomHeight(tr: Transaction, room: ChalkLeeRoom, totalPt: number): Transaction {
  const height = chalkLeeRoomOfHeight(room, totalPt);
  if (height.blankPt === room.blankPt && height.count === (room.rows?.count ?? 0)) return tr;
  setBlank(tr, room, height.blankPt);
  if (room.rows) setRowCount(tr, room.rows, height.count);
  return tr;
}

const asPreview = (tr: Transaction) => tr.docChanged ? tr.setMeta(CHALKLEE_TRANSIENT_ROOMS_META, true).setMeta("addToHistory", false) : null;

/**
 * One frame of a drag that began with this room: the paper is laid out as it will be, but nothing is saved or undone.
 * A question that loses its rows says so at once, or the paper would give them back while the pointer rests.
 */
export function chalkLeeRoomPreviewTransaction(state: EditorState, before: ChalkLeeRoom, totalPt: number): Transaction | null {
  const height = chalkLeeRoomOfHeight(before, totalPt), now = chalkLeeRoomAt(state.doc, before.target, before.view, before.apart);
  if (!now) return null;
  if (height.blankPt === before.blankPt && height.count === (before.rows?.count ?? 0)) return chalkLeeRoomRestoreTransaction(state, before);
  if (height.blankPt === now.blankPt && height.count === (now.rows?.count ?? 0)) return null;
  const tr = state.tr;
  setBlank(tr, now, height.blankPt);
  if (now.rows) setRowCount(tr, now.rows, height.count, before.rows?.node);
  else if (before.rows && before.question && now.question && height.count > 0) {
    const { node, pos, fill } = before.rows;
    tr.insert(now.question.pos + pos - before.question.pos,
      node.type.create({ ...node.attrs, runtimeAuto: null, fill: fill || null }, Fragment.fromArray(node.children.slice(0, height.count))));
  }
  if (now.question && before.rows) setAttribute(tr, now.question.pos, "answerSpace", height.count === 0 ? "none" : before.question!.node.attrs.answerSpace);
  return asPreview(tr);
}

const ROOM_ATTRS = ["roomPt", "solvedRoomPt", "answerSpace"], ROWS_ATTRS = ["runtimeAuto", "fill", "style", "spacingPt"];

/** Puts a room back as it was before a drag's previews; null when nothing differs. Rows written on are never touched. */
export function chalkLeeRoomRestoreTransaction(state: EditorState, before: ChalkLeeRoom): Transaction | null {
  const now = chalkLeeRoomAt(state.doc, before.target, before.view, before.apart);
  const tr = state.tr;
  if (before.question) {
    const pos = now?.question?.pos;
    if (pos === undefined) return null;
    for (const name of ROOM_ATTRS) setAttribute(tr, pos, name, before.question.node.attrs[name]);
  }
  if (before.rows) {
    const { node } = before.rows, at = now?.rows;
    if (!at) {
      if (!before.question || !now?.question) return null;
      tr.insert(now.question.pos + before.rows.pos - before.question.pos, node);
    } else {
      if (at.count > node.childCount) {
        let from = at.pos + 1;
        for (let index = 0; index < node.childCount; index++) from += at.node.child(index).nodeSize;
        tr.delete(from, at.pos + at.node.nodeSize - 1);
      } else if (at.count < node.childCount) {
        tr.insert(at.pos + at.node.nodeSize - 1, node.children.slice(at.count));
      }
      for (const name of ROWS_ATTRS) setAttribute(tr, at.pos, name, node.attrs[name]);
    }
  }
  return asPreview(tr);
}

/** The paper as it was when a drag began: its rooms, and what can be undone. */
export type ChalkLeeRoomsBefore = { doc: ProseMirrorNode; rooms: readonly ChalkLeeRoom[]; history: unknown };

const historyPlugin = (state: EditorState) => state.plugins.find(plugin => (plugin as unknown as { key: string }).key.startsWith("history$"));

export const chalkLeeRoomsBefore = (state: EditorState, rooms: readonly ChalkLeeRoom[]): ChalkLeeRoomsBefore =>
  ({ doc: state.doc, rooms, history: historyPlugin(state)?.getState(state) });

/**
 * Puts the rooms back as they were before a drag's previews. Rows a preview took away come back as new ones, and
 * earlier edits to undo would no longer find them; as the paper is what it was, so is what can be undone. Where
 * something else changed meanwhile, the history goes on over it.
 */
export function chalkLeeRoomsBackTransaction(state: EditorState, before: ChalkLeeRoomsBefore): Transaction | null {
  const tr = chalkLeeRoomsTransaction(state, before.rooms, chalkLeeRoomRestoreTransaction), plugin = historyPlugin(state);
  if (tr && plugin && before.history && tr.doc.eq(before.doc)) tr.setMeta(plugin, { historyState: before.history, redo: false });
  return tr;
}

/** The rooms of the subquestions set side by side with this one's, which are all one height. */
export function chalkLeeRoomsAlike(doc: ProseMirrorNode, room: ChalkLeeRoom): ChalkLeeRoom[] {
  if (!room.question) return [];
  return chalkLeeArrangedWith(doc, room.question.pos).flatMap(id => chalkLeeRoomAt(doc, { kind: "question", id }, room.view, room.apart) ?? []);
}

/** One transaction of what each room is given, all reckoned in this state: from the end of the paper back, each place still stands. */
export function chalkLeeRoomsTransaction(state: EditorState, rooms: readonly ChalkLeeRoom[], make: (state: EditorState, room: ChalkLeeRoom) => Transaction | null): Transaction | null {
  if (rooms.length === 1) return make(state, rooms[0]);
  const place = (room: ChalkLeeRoom) => chalkLeeRoomAt(state.doc, room.target, room.view, room.apart)?.question?.pos ?? -1;
  const ordered = rooms.map(room => ({ room, pos: place(room) })).filter(({ pos }) => pos >= 0).sort((a, b) => b.pos - a.pos);
  const together = state.tr;
  for (const { room } of ordered) {
    const own = make(state, room);
    if (!own) continue;
    for (const step of own.steps) together.step(step);
    for (const meta of [CHALKLEE_TRANSIENT_ROOMS_META, CHALKLEE_ROOM_GIVEN_AGAIN_META]) if (own.getMeta(meta)) together.setMeta(meta, true);
    if (own.getMeta("addToHistory") === false) together.setMeta("addToHistory", false);
  }
  return together.docChanged ? together : null;
}

/** What the teacher does to the room under one subquestion is done to those set side by side with it. */
export const chalkLeeArrangedRoomsTransaction = (state: EditorState, room: ChalkLeeRoom, make: (state: EditorState, room: ChalkLeeRoom) => Transaction | null) =>
  chalkLeeRoomsTransaction(state, [room, ...chalkLeeRoomsAlike(state.doc, room)], make);

/** Rows that fit a height, one at least. */
const rowsFitting = (totalPt: number, spacingPt: number) =>
  Math.max(1, Math.min(CHALKLEE_MAX_ANSWER_LINES, Math.floor((totalPt - ANSWER_ROWS_EDGE_PT + .5) / spacingPt)));

/**
 * Where a question's lines go, as an offset in it: after its options, where students work a choice out, or else at the
 * end of its stem. A group has none of its own: its subquestions do.
 */
export function chalkLeeRoomRowsOffset(question: ProseMirrorNode): number | null {
  if (question.type.name !== "question") return null;
  let stemEnd: number | null = null, optionsEnd: number | null = null;
  question.forEach((child, offset) => {
    if (child.type.name === "questionStem") stemEnd = offset + child.nodeSize - 1;
    if (child.type.name === "optionGroup" && child.childCount) optionsEnd = offset + child.nodeSize;
  });
  return optionsEnd ?? stemEnd;
}

/** The spacing of the paper's lines nearest before a place, or else first after it, so new ones match them. */
function nearbySpacing(doc: ProseMirrorNode, position: number): number | null {
  let before: ProseMirrorNode | null = null, after: ProseMirrorNode | null = null;
  doc.descendants((node, pos) => {
    if (after || node.isTextblock) return false;
    if (node.type.name !== "answerLines") return true;
    if (pos < position) before = node; else after = node;
    return false;
  });
  return ((before ?? after) as ProseMirrorNode | null)?.attrs.spacingPt ?? null;
}

/** 画横线: lines over the whole room, or the same rows left blank. The room the paper gives is drawn alike throughout. */
export function chalkLeeRoomRuledTransaction(state: EditorState, room: ChalkLeeRoom, ruled: boolean): Transaction | null {
  const { rows, question } = room;
  if (rows?.auto) return chalkLeeAutoAnswerSpaceStyleTransaction(state, ruled ? "lines" : "blank");
  if (rows) {
    if (rows.ruled === ruled) return null;
    const tr = state.tr;
    setAttribute(tr, rows.pos, "style", ruled ? null : "blank");
    if (!question) return tr;
    setAttribute(tr, rows.pos, "fill", ruled || null);
    if (!ruled) return tr;
    setBlank(tr, room, 0);
    setRowCount(tr, rows, Math.max(rows.written, rowsFitting(room.totalPt, rows.spacingPt)));
    return tr;
  }
  const offset = question && room.view === "room" ? chalkLeeRoomRowsOffset(question.node) : null;
  if (!ruled || !question || offset === null) return null;
  const at = question.pos + 1 + offset, spacingPt = nearbySpacing(state.doc, at);
  const { answerLines, answerLine } = state.schema.nodes;
  const count = rowsFitting(room.totalPt, spacingPt ?? ANSWER_ROW_PT);
  const tr = state.tr;
  setBlank(tr, room, 0);
  return tr.insert(at, answerLines.create({ id: newId(), spacingPt, fill: true }, Array.from({ length: count }, () => answerLine.create({ id: newId() }))));
}

/** One line more or fewer. In a question the room keeps its height while it can: lines taken away leave blank below. */
export function chalkLeeRoomRowsTransaction(state: EditorState, room: ChalkLeeRoom, delta: 1 | -1): Transaction | null {
  const { rows, question } = room;
  if (!rows) return null;
  const count = rows.count + delta;
  if (count > CHALKLEE_MAX_ANSWER_LINES || count < Math.max(1, rows.written)) return null;
  const tr = state.tr;
  if (question) {
    setBlank(tr, room, halfPoints(Math.max(0, room.blankPt - delta * rows.spacingPt)));
  }
  setRowCount(tr, rows, count);
  setAttribute(tr, rows.pos, "fill", null);
  return tr;
}

/** 铺满: as many lines as the room holds, which follow its height again. */
export function chalkLeeRoomFillTransaction(state: EditorState, room: ChalkLeeRoom): Transaction | null {
  const { rows, question } = room;
  if (!rows?.ruled || !question || rows.fill) return null;
  const tr = state.tr;
  setBlank(tr, room, 0);
  setRowCount(tr, rows, Math.max(rows.written, rowsFitting(room.totalPt, rows.spacingPt)));
  setAttribute(tr, rows.pos, "fill", true);
  return tr;
}

export const CHALKLEE_ROW_SPACING = { least: 16, most: 40, step: 4 };

/** Lines nearer or further apart; those that fill the room stay as many as it holds. */
export function chalkLeeRoomSpacingTransaction(state: EditorState, room: ChalkLeeRoom, delta: 1 | -1): Transaction | null {
  const { rows } = room;
  if (!rows) return null;
  const { least, most, step } = CHALKLEE_ROW_SPACING;
  const spacingPt = Math.max(least, Math.min(most, rows.spacingPt + delta * step));
  if (spacingPt === rows.spacingPt) return null;
  const tr = state.tr;
  setRowCount(tr, rows, rows.fill && room.question ? Math.max(rows.written, rowsFitting(room.totalPt, spacingPt)) : rows.count);
  setAttribute(tr, rows.pos, "spacingPt", spacingPt === ANSWER_ROW_PT ? null : spacingPt);
  return tr;
}

/** Takes the room away, its lines with any words on them included. */
export function chalkLeeRoomRemoveTransaction(state: EditorState, room: ChalkLeeRoom): Transaction | null {
  const tr = state.tr;
  setBlank(tr, room, 0);
  if (room.rows) {
    const { pos, node } = room.rows;
    tr.delete(pos, pos + node.nodeSize);
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), -1));
  }
  return tr.docChanged ? tr : null;
}

/** Back to what the paper gives by itself: the blank goes, and rows nobody wrote on where the paper would give its own. */
export function chalkLeeRoomDefaultTransaction(state: EditorState, room: ChalkLeeRoom): Transaction | null {
  const { question, rows } = room;
  if (!question) return null;
  const tr = state.tr;
  setAttribute(tr, question.pos, room.view === "solved" ? "solvedRoomPt" : "roomPt", null);
  if (room.view !== "solved") {
    const bare = state.tr;
    setAttribute(bare, question.pos, "roomPt", null);
    if (rows && !rows.auto && !rows.written) bare.delete(rows.pos, rows.pos + rows.node.nodeSize);
    setAttribute(bare, question.pos, "answerSpace", null);
    if (bare.docChanged && !rows?.auto && !rows?.written && chalkLeeGivesTransientRoom(state, bare.doc, question.node)) {
      setAttribute(tr, question.pos, "answerSpace", null);
      if (rows) tr.delete(rows.pos, rows.pos + rows.node.nodeSize);
      // Not an area the teacher took away: the paper gives its own again.
      tr.setMeta(CHALKLEE_ROOM_GIVEN_AGAIN_META, true);
    }
  }
  return tr.docChanged ? tr : null;
}

/** Asks the paper to show its rooms again, with the one just added to a question pointed at. */
export const CHALKLEE_QUESTION_ROOM_SHOW_EVENT = "chalklee-question-room-show";

/** Height a room added with its button starts with. */
export const CHALKLEE_NEW_ROOM_PT = 96;

/** Whether a question can be given room from its margin: it shows none yet. */
export function chalkLeeQuestionOffersRoom(doc: ProseMirrorNode, id: string, view: QuestionRoomView): boolean {
  const room = chalkLeeRoomAt(doc, { kind: "question", id }, view === "off" ? "room" : view);
  return room !== null && room.totalPt === 0;
}

/**
 * ＋留白: room under a question that has none. Where the paper gives worked questions their own and the teacher had
 * taken it away, that comes back; else it is ruled or blank as the paper's other room is, and blank under options,
 * where students work a choice out.
 */
export function chalkLeeAddRoomTransaction(state: EditorState, id: string, view: QuestionRoomView): Transaction | null {
  const room = chalkLeeRoomAt(state.doc, { kind: "question", id }, view === "off" ? "room" : view);
  if (!room?.question || room.totalPt > 0) return null;
  const alike = chalkLeeRoomsAlike(state.doc, room).filter(other => other.totalPt === 0);
  return chalkLeeRoomsTransaction(state, [room, ...alike], addRoom);
}

function addRoom(state: EditorState, room: ChalkLeeRoom): Transaction | null {
  if (!room.question) return null;
  const { pos, node } = room.question;
  if (node.attrs.answerSpace === "none" && room.view === "room") {
    const tr = state.tr.setNodeAttribute(pos, "answerSpace", null);
    if (chalkLeeGivesTransientRoom(state, tr.doc, node)) return tr;
  }
  const tr = chalkLeeSetRoomHeight(state.tr, room, CHALKLEE_NEW_ROOM_PT);
  const choice = node.children.some(part => part.type.name === "optionGroup" && part.childCount > 0);
  if (room.view !== "room" || choice || chalkLeeAutoAnswerSpaceStyle(state) !== "lines") return tr;
  return chalkLeeRoomRuledTransaction(state, { ...room, blankPt: CHALKLEE_NEW_ROOM_PT, totalPt: CHALKLEE_NEW_ROOM_PT }, true) ?? tr;
}

/** The questions of the section a question is in, up to the headings around it; itself left out. */
export function chalkLeeSectionQuestionIds(doc: ProseMirrorNode, id: string): string[] {
  let section: string[] = [], found = false;
  const add = (node: ProseMirrorNode) => {
    if (isQuestion(node)) { if (node.attrs.id === id) found = true; else section.push(String(node.attrs.id)); }
    else if (node.type.name === "box") node.forEach(add);
  };
  for (const block of doc.children) {
    if (block.type.name === "heading") {
      if (found) break;
      section = [];
    } else add(block);
  }
  return found ? section : [];
}

/** Gives these questions a room as high, each keeping what is written on its lines. */
export function chalkLeeSameRooms(tr: Transaction, ids: readonly string[], totalPt: number, view: QuestionRoomView): Transaction {
  const wanted = new Set(ids), found: { pos: number; id: string }[] = [];
  if (wanted.size) tr.doc.descendants((node, pos) => {
    if (node.isTextblock) return false;
    if (isQuestion(node) && wanted.has(String(node.attrs.id))) found.push({ pos, id: String(node.attrs.id) });
    return true;
  });
  // From the end back, so each place still stands where it was read.
  for (const { id } of found.reverse()) {
    const room = chalkLeeRoomAt(tr.doc, { kind: "question", id }, view);
    if (room) chalkLeeSetRoomHeight(tr, room, totalPt);
  }
  return tr;
}

/** The height of the room of the last question before this one that has any, for lining a drag up with it. */
export function chalkLeePreviousRoomPt(doc: ProseMirrorNode, id: string, view: QuestionRoomView): number | null {
  const section: string[] = [];
  let found = false;
  const add = (node: ProseMirrorNode) => {
    if (found) return;
    if (isQuestion(node)) { if (node.attrs.id === id) found = true; else section.push(String(node.attrs.id)); }
    else if (node.type.name === "box") node.forEach(add);
  };
  for (const block of doc.children) { add(block); if (found) break; }
  if (!found) return null;
  for (const previous of section.slice(-6).reverse()) {
    const total = chalkLeeRoomAt(doc, { kind: "question", id: previous }, view)?.totalPt ?? 0;
    if (total > 0) return total;
  }
  return null;
}
