import { Extension, type Editor } from "@tiptap/core";
import { Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, EditorState, type Transaction } from "@tiptap/pm/state";
import { AttrStep, ReplaceStep } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { answerSpaceStyleOfCount, autoAnswerSpaceStyle, type AnswerSpaceStyle } from "../../../shared/document/answerSpace";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { paperRangeOrigin } from "./paperRange";
import { changesOnlyPictures } from "./blockContent";
import { placedPictureLine } from "./paragraphEdits";

/**
 * Room the paper gives worked questions while it prints no solutions under them, as the student's paper does: blank
 * rows at the end of the stem, laid out, paginated, printed and exported as the paper shows them. They are the
 * editor's alone, as the summaries of a group's solutions are: never saved, copied or undone, and gone once the paper
 * shows the solutions again. Rows the teacher adjusts or writes in become the question's own room, saved with it;
 * taking the room away tells the question it has none, and the paper gives it none again.
 */

/** Marks a transaction that puts in or takes away the paper's room: not an edit of the document. */
export const CHALKLEE_TRANSIENT_ROOMS_META = "chalkLeeTransientRooms";

/** Marks rows the teacher gave up for the paper's own: the question does not say it has no room. */
export const CHALKLEE_ROOM_GIVEN_AGAIN_META = "chalkLeeRoomGivenAgain";

/** Where the paper gives room, by stem, in a document as the editor holds it. */
export type ChalkLeeTransientRooms = (doc: ProseMirrorNode) => readonly { stemId: string; rows: number }[];
type TransientRoomsState = { rooms: ChalkLeeTransientRooms | null; leftover: boolean; subject: string | null };
const transientRoomsKey = new PluginKey<TransientRoomsState>("chalkLeeTransientRooms");

/** Room the paper gave and the teacher has not taken as the question's own. */
export const isChalkLeeTransientRoom = (node: ProseMirrorNode) => node.type.name === "answerLines" && node.attrs.runtimeAuto != null;

type Tally = { lines: number; blank: number };
const NO_ROOM: Tally = { lines: 0, blank: 0 };
// Kept by node, so a keystroke counts again only the blocks it changed, not the whole paper.
const tallies = new WeakMap<ProseMirrorNode, Tally>();

/** The paper's own answer areas, ruled and blank; not the room it gives. */
function ownRoom(node: ProseMirrorNode): Tally {
  if (node.type.name === "answerLines") return isChalkLeeTransientRoom(node) ? NO_ROOM : node.attrs.style === "blank" ? { lines: 0, blank: 1 } : { lines: 1, blank: 0 };
  if (node.isTextblock || node.isLeaf) return NO_ROOM;
  let tally = tallies.get(node);
  if (!tally) {
    let lines = 0, blank = 0;
    node.forEach(child => { const own = ownRoom(child); lines += own.lines; blank += own.blank; });
    tallies.set(node, tally = lines || blank ? { lines, blank } : NO_ROOM);
  }
  return tally;
}

/** The whole paper's own answer areas, also where the editor holds only part of it. */
function paperOwnRoom(doc: ProseMirrorNode): Tally {
  const own = ownRoom(doc), origin = paperRangeOrigin(doc);
  if (!origin) return own;
  const paper = ownRoom(origin.paper), shown = ownRoom(origin.initial);
  return { lines: paper.lines - shown.lines + own.lines, blank: paper.blank - shown.blank + own.blank };
}

/**
 * The style of the room the paper gives, as `autoAnswerSpaceStyle` decides it: chosen on such room, else that of the
 * paper's own areas, else by its subject.
 */
export function chalkLeeAutoAnswerSpaceStyle(state: EditorState): AnswerSpaceStyle {
  return roomStyle(state.doc, transientRoomsKey.getState(state)?.subject ?? null);
}

function roomStyle(doc: ProseMirrorNode, subject: string | null) {
  const own = paperOwnRoom(doc);
  return autoAnswerSpaceStyle((doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.answerSpaceStyle,
    answerSpaceStyleOfCount(own.lines, own.blank), subject);
}

/** Whether the paper would give this question room in a document as it would be. */
export function chalkLeeGivesTransientRoom(state: EditorState, doc: ProseMirrorNode, question: ProseMirrorNode): boolean {
  const stem = question.firstChild, rooms = transientRoomsKey.getState(state)?.rooms;
  return stem?.type.name === "questionStem" && Boolean(rooms?.(doc).some(room => room.stemId === stem.attrs.id));
}

/** The node's `style` for a style. */
const styleAttr = (style: AnswerSpaceStyle) => style === "blank" ? "blank" : null;

const untouched = (node: ProseMirrorNode, style: AnswerSpaceStyle) => node.childCount === node.attrs.runtimeAuto && !node.textContent
  && node.attrs.style === styleAttr(style) && node.attrs.spacingPt == null;

const holdsTransientRoom = (fragment: Fragment) => {
  let found = false;
  fragment.descendants(node => {
    if (found) return false;
    if (isChalkLeeTransientRoom(node)) found = true;
    return !found && !node.isTextblock;
  });
  return found;
};

/** Content without the room the paper gave: what is copied holds only the questions' own. */
export function withoutChalkLeeTransientRooms(fragment: Fragment): Fragment {
  if (!holdsTransientRoom(fragment)) return fragment;
  const nodes: ProseMirrorNode[] = [];
  fragment.forEach(node => {
    if (isChalkLeeTransientRoom(node)) return;
    nodes.push(node.isLeaf || node.isTextblock ? node : node.copy(withoutChalkLeeTransientRooms(node.content)));
  });
  return Fragment.fromArray(nodes);
}

type Stem = { pos: number; node: ProseMirrorNode; room?: { pos: number; node: ProseMirrorNode } };

const stemsHoldRooms = (doc: ProseMirrorNode) => holdsTransientRoom(doc.content);

/** Every stem by id, with the room the paper gave it. */
function stemsWithRooms(doc: ProseMirrorNode) {
  const stems = new Map<string, Stem>();
  doc.descendants((node, pos) => {
    if (node.type.name !== "questionStem") return !node.isTextblock;
    const stem: Stem = { pos, node };
    node.forEach((child, offset) => { if (!stem.room && isChalkLeeTransientRoom(child)) stem.room = { pos: pos + 1 + offset, node: child }; });
    stems.set(String(node.attrs.id), stem);
    return false;
  });
  return stems;
}

// The paper can create tens of thousands of lines at once. Give them a common
// unique prefix and distinct suffixes, including when a teacher keeps a line.
let roomPrefix: string | undefined, roomSerial = 0;
function roomId() {
  roomPrefix ??= "node_answer_space_" + crypto.randomUUID();
  return roomPrefix + "_" + (roomSerial++).toString(36);
}

function createRoom(doc: ProseMirrorNode, rows: number, style: AnswerSpaceStyle) {
  const { answerLines, answerLine } = doc.type.schema.nodes;
  return answerLines.create({ id: roomId(), style: styleAttr(style), runtimeAuto: rows }, Array.from({ length: rows }, () => answerLine.create({ id: roomId() })));
}

const preparedRooms = new WeakSet<EditorState>();

/** Before the first selection and history exist, build the initial paper in one pass.
 * Thousands of separate insertions would map every plugin through every preceding room. */
export function initialPaperWithRooms(doc: ProseMirrorNode, plugins: readonly Plugin[], rooms: ChalkLeeTransientRooms, subject: string | null) {
  const wanted = new Map(rooms(doc).map(({ stemId, rows }) => [stemId, rows]));
  const style = roomStyle(doc, subject);
  function visit(node: ProseMirrorNode): ProseMirrorNode {
    if (node.isLeaf || node.isTextblock) return node;
    if (node.type.name === "questionStem") {
      const rows = wanted.get(String(node.attrs.id));
      return rows ? node.copy(node.content.append(Fragment.from(createRoom(doc, rows, style)))) : node;
    }
    let changed = false;
    const children = node.content.content.map(child => {
      const next = visit(child);
      if (next !== child) changed = true;
      return next;
    });
    return changed ? node.copy(Fragment.fromArray(children)) : node;
  }
  const state = EditorState.create({ doc: wanted.size ? visit(doc) : doc, plugins });
  const ready = state.apply(state.tr.setMeta(transientRoomsKey, { rooms, subject }).setMeta("addToHistory", false));
  preparedRooms.add(ready);
  return ready;
}

/** Puts in and takes away the room the paper wants now, in one step that is no edit of the document; null if it is in. */
export function chalkLeeTransientRoomsTransaction(state: EditorState): Transaction | null {
  const wanted = transientRoomsKey.getState(state)?.rooms;
  const stems = stemsWithRooms(state.doc);
  const desired = new Map<string, number>();
  const style = chalkLeeAutoAnswerSpaceStyle(state);
  if (wanted) for (const { stemId, rows } of wanted(state.doc)) if (stems.has(stemId)) desired.set(stemId, rows);
  const changes: { from: number; to: number; rows: number | null }[] = [];
  const restyled: number[] = [];
  for (const [stemId, { pos, node, room }] of stems) {
    const rows = desired.get(stemId);
    if (room) {
      if (rows !== room.node.attrs.runtimeAuto) changes.push({ from: room.pos, to: room.pos + room.node.nodeSize, rows: rows ?? null });
      // Only its look changes: the caret stays in it.
      else if (room.node.attrs.style !== styleAttr(style)) restyled.push(room.pos);
    } else if (rows !== undefined) {
      const end = pos + node.nodeSize - 1;
      changes.push({ from: end, to: end, rows });
    }
  }
  if (!changes.length && !restyled.length) return null;
  const transaction = state.tr;
  for (const pos of restyled) transaction.setNodeAttribute(pos, "style", styleAttr(style));
  // From the end of the paper back, so each place still stands where it was read.
  for (const { from, to, rows } of changes.sort((a, b) => b.from - a.from)) {
    if (rows == null) transaction.delete(from, to);
    else transaction.replaceWith(from, to, createRoom(state.doc, rows, style));
  }
  return transaction.setMeta(CHALKLEE_TRANSIENT_ROOMS_META, true).setMeta("addToHistory", false);
}

function syncRooms(view: EditorView): boolean {
  const transaction = chalkLeeTransientRoomsTransaction(view.state);
  if (transaction) view.dispatch(transaction);
  return transaction !== null;
}

/** The question a stem belongs to. */
function questionOfStem(doc: ProseMirrorNode, stemPos: number) {
  const $stem = doc.resolve(stemPos);
  for (let depth = $stem.depth; depth > 0; depth--) if ($stem.node(depth).type.name === "question") return $stem.node(depth);
  return null;
}

/**
 * After the teacher's edits: room the paper gave that was changed becomes the question's own. While the paper gives
 * room, room deleted on its own within a stem (not with its question, nor replaced by something) tells the question
 * it has none, so the paper does not give it back.
 */
function settleTeacherEdits(transactions: readonly Transaction[], _old: EditorState, state: EditorState): Transaction | null {
  const isEdit = (transaction: Transaction) => transaction.docChanged && !transaction.getMeta(CHALKLEE_TRANSIENT_ROOMS_META);
  if (!transactions.some(isEdit) || transactions.every(tr => changesOnlyPictures(tr) || placedPictureLine(tr)?.depth)) return null;
  const rooms = transientRoomsKey.getState(state)?.rooms ?? null;
  const taken = new Set<string>();
  // Where the edits changed the paper, as places in the paper now.
  const ranges: [number, number][] = [];
  transactions.forEach((transaction, index) => {
    if (!isEdit(transaction)) return;
    const later = (pos: number, bias: number) => transactions.slice(index + 1).reduce((at, next) => next.mapping.map(at, bias), pos);
    transaction.steps.forEach((step, stepIndex) => {
      const rest = transaction.mapping.slice(stepIndex + 1);
      const changed = (from: number, to: number) => ranges.push([later(rest.map(from, -1), -1), later(rest.map(to, 1), 1)]);
      if (step instanceof AttrStep) changed(step.pos, step.pos + 1);
      else step.getMap().forEach((_oldStart, _oldEnd, newStart, newEnd) => changed(newStart, newEnd));
      if (!rooms || !(step instanceof ReplaceStep) || step.slice.size || transaction.getMeta(CHALKLEE_ROOM_GIVEN_AGAIN_META)) return;
      const before = transaction.docs[stepIndex];
      before.nodesBetween(step.from, step.to, (node, pos) => {
        if (node.type.name !== "questionStem") return !node.isTextblock;
        const contentFrom = pos + 1, contentTo = pos + node.nodeSize - 1;
        if (step.from >= contentFrom && step.to <= contentTo) node.forEach((child, offset) => {
          const at = contentFrom + offset;
          if (child.type.name !== "answerLines" || step.from > at || step.to < at + child.nodeSize) return;
          const question = questionOfStem(before, pos);
          if (question) taken.add(String(question.attrs.id));
        });
        return false;
      });
    });
  });
  const transaction = state.tr, doc = state.doc, style = chalkLeeAutoAnswerSpaceStyle(state);
  for (const [from, to] of ranges) {
    if (to < from || from < 0 || to > doc.content.size) continue;
    doc.nodesBetween(from, to, (node, pos) => {
      if (isChalkLeeTransientRoom(node) && !untouched(node, style)) transaction.setNodeAttribute(pos, "runtimeAuto", null);
      return !node.isTextblock;
    });
  }
  if (rooms && taken.size) {
    // Only where the paper would give the room back.
    const given = new Set(rooms(doc).map(room => room.stemId));
    doc.descendants((node, pos) => {
      if (node.type.name !== "question" || !taken.has(String(node.attrs.id))) return !node.isTextblock;
      const stem = node.firstChild;
      if (stem?.type.name === "questionStem" && given.has(String(stem.attrs.id)) && node.attrs.answerSpace !== "none") {
        transaction.setNodeAttribute(pos, "answerSpace", "none");
      }
      return true;
    });
  }
  return transaction.docChanged ? transaction : null;
}

const flushers = new WeakMap<EditorView, () => boolean>();

export const ChalkLeeTransientAnswerSpaceExtension = Extension.create({
  name: "chalkLeeTransientAnswerSpace",
  addProseMirrorPlugins() {
    return [new Plugin<TransientRoomsState>({
      key: transientRoomsKey,
      state: {
        init: () => ({ rooms: null, leftover: false, subject: null }),
        apply(transaction, value) {
          const asked = transaction.getMeta(transientRoomsKey) as { rooms: ChalkLeeTransientRooms | null } | { subject: string | null } | undefined;
          const rooms = asked && "rooms" in asked ? asked.rooms : value.rooms;
          const subject = asked && "subject" in asked ? asked.subject : value.subject;
          // Room an undo or a paste brought back while the paper gives none.
          const leftover = !rooms && transaction.docChanged && !transaction.getMeta(CHALKLEE_TRANSIENT_ROOMS_META)
            && transaction.steps.some(step => step instanceof ReplaceStep && holdsTransientRoom(step.slice.content));
          return rooms === value.rooms && leftover === value.leftover && subject === value.subject ? value : { rooms, leftover, subject };
        }
      },
      appendTransaction: settleTeacherEdits,
      props: {
        // What is copied or dragged holds only the questions' own room.
        transformCopied(slice) {
          const content = withoutChalkLeeTransientRooms(slice.content);
          return content === slice.content ? slice : new Slice(content, slice.openStart, slice.openEnd);
        }
      },
      view(view) {
        let timer: number | undefined, queued = false;
        let synced: ProseMirrorNode | null = null;
        const sync = () => {
          window.clearTimeout(timer);
          timer = undefined;
          queued = false;
          if (view.isDestroyed) return false;
          const changed = syncRooms(view);
          synced = view.state.doc;
          return changed;
        };
        // Not within the view's own update: just after it.
        const soon = () => {
          window.clearTimeout(timer);
          timer = undefined;
          if (queued) return;
          queued = true;
          queueMicrotask(() => { if (queued) sync(); });
        };
        // Before printing or putting out: whatever waits, and whatever a view made again since did not see.
        flushers.set(view, sync);
        // The editor makes its plugins' views again as it changes its plugins: the room still follows the paper.
        if (preparedRooms.delete(view.state)) synced = view.state.doc;
        else if (transientRoomsKey.getState(view.state)?.rooms || stemsHoldRooms(view.state.doc)) soon();
        return {
          update(current, previous) {
            const now = transientRoomsKey.getState(current.state), before = transientRoomsKey.getState(previous);
            // Turned on/off or its style changed: at once, so the pages and what is put out show it. Edits: once typing pauses.
            if (now?.rooms !== before?.rooms || (now?.rooms && chalkLeeAutoAnswerSpaceStyle(current.state) !== chalkLeeAutoAnswerSpaceStyle(previous))) soon();
            else if ((now?.rooms || now?.leftover) && current.state.doc !== previous.doc && current.state.doc !== synced && !queued) {
              window.clearTimeout(timer);
              timer = window.setTimeout(sync, 250);
            }
          },
          destroy() {
            window.clearTimeout(timer);
            queued = false;
            flushers.delete(view);
          }
        };
      }
    })];
  }
});

/** Where the paper gives worked questions room, or null when it gives none. Asked again as the paper changes. */
export function setChalkLeeTransientRooms(editor: Editor, rooms: ChalkLeeTransientRooms | null) {
  if (editor.isDestroyed || transientRoomsKey.getState(editor.state)?.rooms === rooms) return;
  editor.view.dispatch(chalkLeeTransientRoomsChoice(editor.state.tr, rooms));
}

/** The subject the paper is of, as document properties name it: room the paper gives is ruled for subjects answered in sentences. */
export function setChalkLeeAnswerSpaceSubject(editor: Editor, subject: string | null) {
  if (editor.isDestroyed || (transientRoomsKey.getState(editor.state)?.subject ?? null) === subject) return;
  editor.view.dispatch(editor.state.tr.setMeta(transientRoomsKey, { subject }).setMeta("addToHistory", false));
}

/**
 * One undoable step that draws all the room the paper gives as ruled lines or blank room, chosen on any of it. Room
 * that became a question's own keeps its style; the paper's own areas are changed one by one.
 */
export function chalkLeeAutoAnswerSpaceStyleTransaction(state: EditorState, style: AnswerSpaceStyle): Transaction | null {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout || chalkLeeAutoAnswerSpaceStyle(state) === style) return null;
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, answerSpaceStyle: style });
}

/** A transaction that tells the paper where it gives room from now on. */
export const chalkLeeTransientRoomsChoice = (transaction: Transaction, rooms: ChalkLeeTransientRooms | null) =>
  transaction.setMeta(transientRoomsKey, { rooms }).setMeta("addToHistory", false);

/** Puts in the room still waiting for typing to pause, before the pages are printed or put out. True if it changed. */
export function flushChalkLeeTransientRooms(editor: Editor): boolean {
  return editor.isDestroyed ? false : flushers.get(editor.view)?.() ?? false;
}
