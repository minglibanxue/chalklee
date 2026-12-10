import { Extension, type Editor } from "@tiptap/core";
import { Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { AttrStep, ReplaceStep } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";

/**
 * Room the paper gives worked questions while it prints no solutions under them, as the student's paper does: blank
 * rows at the end of the stem, laid out, paginated, printed and exported as the paper shows them. They are the
 * editor's alone, as the summaries of a group's solutions are: never saved, copied or undone, and gone once the paper
 * shows the solutions again. Rows the teacher adjusts or writes in become the question's own room, saved with it;
 * taking the room away tells the question it has none, and the paper gives it none again.
 */

/** Marks a transaction that puts in or takes away the paper's room: not an edit of the document. */
export const CHALKLEE_TRANSIENT_ROOMS_META = "chalkLeeTransientRooms";

/** Where the paper gives room, by stem, in a document as the editor holds it. */
export type ChalkLeeTransientRooms = (doc: ProseMirrorNode) => readonly { stemId: string; rows: number }[];
type TransientRoomsState = { rooms: ChalkLeeTransientRooms | null; leftover: boolean };
const transientRoomsKey = new PluginKey<TransientRoomsState>("chalkLeeTransientRooms");

/** Room the paper gave and the teacher has not taken as the question's own. */
export const isChalkLeeTransientRoom = (node: ProseMirrorNode) => node.type.name === "answerLines" && node.attrs.runtimeAuto != null;

const autoRoomStyle = (doc: ProseMirrorNode): "blank" | null =>
  (doc.attrs.runtimeLayout as { answerSpaceStyle?: string } | null)?.answerSpaceStyle === "lines" ? null : "blank";

const untouched = (node: ProseMirrorNode, doc: ProseMirrorNode) => node.childCount === node.attrs.runtimeAuto && !node.textContent
  && node.attrs.style === autoRoomStyle(doc) && node.attrs.spacingPt == null;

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

function createRoom(state: EditorState, rows: number) {
  const { answerLines, answerLine } = state.schema.nodes;
  const id = () => `node_answer_space_${crypto.randomUUID()}`;
  const style = autoRoomStyle(state.doc);
  return answerLines.create({ id: id(), ...(style ? { style } : {}), runtimeAuto: rows }, Array.from({ length: rows }, () => answerLine.create({ id: id() })));
}

/** Puts in and takes away the room the paper wants now, in one step that is no edit of the document; null if it is in. */
export function chalkLeeTransientRoomsTransaction(state: EditorState): Transaction | null {
  const wanted = transientRoomsKey.getState(state)?.rooms;
  const stems = stemsWithRooms(state.doc);
  const desired = new Map<string, number>();
  const style = autoRoomStyle(state.doc);
  if (wanted) for (const { stemId, rows } of wanted(state.doc)) if (stems.has(stemId)) desired.set(stemId, rows);
  const changes: { from: number; to: number; rows: number | null }[] = [];
  for (const [stemId, { pos, node, room }] of stems) {
    const rows = desired.get(stemId);
    if (room) {
      if (rows !== room.node.attrs.runtimeAuto || room.node.attrs.style !== style) changes.push({ from: room.pos, to: room.pos + room.node.nodeSize, rows: rows ?? null });
    } else if (rows !== undefined) {
      const end = pos + node.nodeSize - 1;
      changes.push({ from: end, to: end, rows });
    }
  }
  if (!changes.length) return null;
  const transaction = state.tr;
  // From the end of the paper back, so each place still stands where it was read.
  for (const { from, to, rows } of changes.sort((a, b) => b.from - a.from)) {
    if (rows == null) transaction.delete(from, to);
    else transaction.replaceWith(from, to, createRoom(state, rows));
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
  if (!transactions.some(isEdit)) return null;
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
      if (!rooms || !(step instanceof ReplaceStep) || step.slice.size) return;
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
  const transaction = state.tr, doc = state.doc;
  for (const [from, to] of ranges) {
    if (to < from || from < 0 || to > doc.content.size) continue;
    doc.nodesBetween(from, to, (node, pos) => {
      if (isChalkLeeTransientRoom(node) && !untouched(node, doc)) transaction.setNodeAttribute(pos, "runtimeAuto", null);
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
        init: () => ({ rooms: null, leftover: false }),
        apply(transaction, value) {
          const asked = transaction.getMeta(transientRoomsKey) as { rooms: ChalkLeeTransientRooms | null } | undefined;
          const rooms = asked ? asked.rooms : value.rooms;
          // Room an undo or a paste brought back while the paper gives none.
          const leftover = !rooms && transaction.docChanged && !transaction.getMeta(CHALKLEE_TRANSIENT_ROOMS_META)
            && transaction.steps.some(step => step instanceof ReplaceStep && holdsTransientRoom(step.slice.content));
          return rooms === value.rooms && leftover === value.leftover ? value : { rooms, leftover };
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
        if (transientRoomsKey.getState(view.state)?.rooms || stemsHoldRooms(view.state.doc)) soon();
        return {
          update(current, previous) {
            const now = transientRoomsKey.getState(current.state), before = transientRoomsKey.getState(previous);
            // Turned on/off or default style changed: at once, so the pages and what is put out show it. Edits: once typing pauses.
            if (now?.rooms !== before?.rooms || (now?.rooms && autoRoomStyle(current.state.doc) !== autoRoomStyle(previous.doc))) soon();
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

/** A transaction that tells the paper where it gives room from now on. */
export const chalkLeeTransientRoomsChoice = (transaction: Transaction, rooms: ChalkLeeTransientRooms | null) =>
  transaction.setMeta(transientRoomsKey, { rooms }).setMeta("addToHistory", false);

/** Puts in the room still waiting for typing to pause, before the pages are printed or put out. True if it changed. */
export function flushChalkLeeTransientRooms(editor: Editor): boolean {
  return editor.isDestroyed ? false : flushers.get(editor.view)?.() ?? false;
}
