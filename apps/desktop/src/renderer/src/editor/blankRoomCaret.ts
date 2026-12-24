import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { questionOutsideGapPosition, selectQuestionOutsideGap } from "./extensions/questionCommands";
import type { ChalkLeeRoom } from "./questionRoom";
import { chalkLeePointedRoom, chalkLeeRoomOfLines } from "./questionRoomGeometry";

/**
 * Room without lines is only height, whether it was dragged or is kept as rows: nothing is written in it. Words go on
 * lines, or in the text above. Rows that already have words stay as they are, to be read and changed.
 */

const onBlankRows = ($pos: ResolvedPos) => $pos.parent.type.name === "answerLine" && $pos.node(-1).attrs.style === "blank";
export const chalkLeeOnEmptyBlankRow = ($pos: ResolvedPos) => onBlankRows($pos) && !$pos.parent.content.size;

/** The nearest text before (-1) or after (1) a place between blocks, blank rows and what the paper does not show left out. */
export function chalkLeeTextBesideRoom(doc: ProseMirrorNode, from: number, direction: 1 | -1, shown: ($pos: ResolvedPos) => boolean = () => true): Selection | null {
  for (let at = from; ;) {
    const found = Selection.findFrom(doc.resolve(at), direction, true);
    if (!found) return null;
    if (!chalkLeeOnEmptyBlankRow(found.$from) && shown(found.$from)) return found;
    at = direction > 0 ? found.$from.after() : found.$from.before();
  }
}

/**
 * Takes the caret off an empty blank row it came to: past the rows for a key that moves on, else to the text above.
 * It stays where the row is being written on, as after Enter on a row with words or once those are deleted.
 */
export function chalkLeeBlankRowCaretTransaction(transactions: readonly Transaction[], before: EditorState, state: EditorState, onward: boolean, shown?: ($pos: ResolvedPos) => boolean): Transaction | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty || !chalkLeeOnEmptyBlankRow(selection.$from)) return null;
  const changed = transactions.some(transaction => transaction.docChanged), was = before.selection;
  if (changed ? onBlankRows(was.$from) : was.eq(selection)) return null;
  const { $from } = selection, visible = changed ? undefined : shown;
  const above = () => chalkLeeTextBesideRoom(state.doc, $from.before(), -1, visible), below = () => chalkLeeTextBesideRoom(state.doc, $from.after(), 1, visible);
  const caret = onward && $from.pos > was.from ? below() ?? above() : above() ?? below();
  return caret && state.tr.setSelection(caret);
}

const shownIn = (editor: Editor) => ($pos: ResolvedPos) => {
  const block = editor.view.nodeDOM($pos.before());
  return !(block instanceof HTMLElement) || block.getClientRects().length > 0;
};

/** A press on blank room places the caret after its question, between it and the next; where none can stand there, in the text above. */
export function chalkLeeCaretBesideRoom(editor: Editor, room: ChalkLeeRoom) {
  const { view, state } = editor, block = room.question ?? room.rows;
  if (!block) return;
  const end = block.pos + block.node.nodeSize, gap = room.question && questionOutsideGapPosition(editor, block.pos, block.node.nodeSize);
  if (typeof gap === "number") { selectQuestionOutsideGap(editor, gap); return; }
  const $end = state.doc.resolve(end);
  const caret = room.question && $end.depth === 0 && $end.nodeAfter?.isTextblock ? TextSelection.create(state.doc, end + 1)
    : chalkLeeTextBesideRoom(state.doc, end, -1, shownIn(editor));
  if (caret) view.dispatch(state.tr.setSelection(caret));
  view.focus();
}

export const ChalkLeeBlankRoomCaretExtension = Extension.create({
  name: "chalkLeeBlankRoomCaret",
  priority: 1_310,
  addProseMirrorPlugins() {
    const { editor } = this;
    let onward = false;
    return [new Plugin({
      key: new PluginKey("chalkLeeBlankRoomCaret"),
      appendTransaction: (transactions, before, state) => chalkLeeBlankRowCaretTransaction(transactions, before, state, onward, shownIn(editor)),
      props: {
        handleKeyDown(_view, event) {
          onward = event.key === "ArrowDown" || event.key === "ArrowRight";
          return false;
        },
        handleDOMEvents: {
          mousedown(view, event) {
            onward = false;
            const row = event.button === 0 && !event.shiftKey && view.editable && event.target instanceof Element ? event.target.closest(".chalklee-answer-line") : null;
            if (!row || !view.dom.contains(row)) return false;
            const $row = view.state.doc.resolve(view.posAtDOM(row, 0));
            if (!chalkLeeOnEmptyBlankRow($row)) return false;
            const pointed = chalkLeeRoomOfLines(editor, $row.before(-1)), room = pointed && chalkLeePointedRoom(editor, pointed);
            if (!room) return false;
            event.preventDefault();
            chalkLeeCaretBesideRoom(editor, room);
            return true;
          }
        }
      }
    })];
  }
});
