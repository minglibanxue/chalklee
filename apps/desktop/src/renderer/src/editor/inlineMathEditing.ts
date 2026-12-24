import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { CHALKLEE_MATH_EDIT_REQUEST_EVENT, blockFormulaSpace, writeBesideBlockFormula, type ChalkLeeMathEditRequest } from "./mathEditing";

/**
 * A formula being written on the paper itself: the math field sits where the formula will be, in the line or on a line
 * of its own, the text around it flowing as it will, and nothing enters the document until the formula is done.
 */
export type ChalkLeeInlineMathEditing = {
  key: string;
  /** Where the field sits: the formula being edited, or the caret it is written at. */
  position: number;
  /** The formula at `position` is being edited and is hidden while the field takes its place. */
  editing: boolean;
  /** Text the new formula will replace, hidden while the field shows it as a formula. */
  replaced: { from: number; to: number } | null;
  element: HTMLElement;
  /**
   * The field has drawn the formula and takes its place. Until then it is laid out out of sight and what it is to
   * replace stays, so that the two change places at once and nothing on the paper moves.
   */
  shown?: boolean;
};

const isFormula = (name: string) => name === "mathInline" || name === "blockMath";

export const chalkLeeInlineMathEditingKey = new PluginKey<ChalkLeeInlineMathEditing | null>("chalkLeeInlineMathEditing");

/**
 * Which side of a formula on a line of its own a click falls beside, in the blank of its line rather than on the
 * formula itself, and the space it has above and below; null on the formula.
 */
function besideBlockFormula(view: EditorView, position: number, x: number) {
  const formula = (view.nodeDOM(position) as HTMLElement | null)?.querySelector<HTMLElement>("[data-chalklee-block-math]");
  const box = formula?.querySelector(".chalklee-math-render .ML__latex")?.getBoundingClientRect();
  if (!formula || !box?.width) return null;
  // A few pixels off the glyphs still mean the formula.
  const side = x < box.left - 4 ? "before" : x > box.right + 4 ? "after" : null;
  return side ? { side, space: blockFormulaSpace(formula) } as const : null;
}

/**
 * `canEdit` says whether formulas can be written now. A formula is then written where it is clicked: one click puts
 * the caret at that place in it, as in the text around it. Shift extends the selection instead, and a
 * formula is still selected whole by dragging across it. A click in the blank beside a formula on a line of its own
 * puts the text caret on that side of it, to write words before or after it: the formula becomes a line holding it,
 * set where it was.
 */
export function chalkLeeInlineMathEditingPlugin(canEdit: () => boolean = () => true) {
  let selectingText = false;
  return new Plugin<ChalkLeeInlineMathEditing | null>({
    key: chalkLeeInlineMathEditingKey,
    state: {
      init: () => null,
      apply(transaction, value) {
        const meta = transaction.getMeta(chalkLeeInlineMathEditingKey) as ChalkLeeInlineMathEditing | null | undefined;
        if (meta !== undefined) return meta;
        if (!value || !transaction.docChanged) return value;
        const mapped = transaction.mapping.mapResult(value.position, value.editing ? 1 : -1);
        if (value.editing && mapped.deleted) return null;
        const replaced = value.replaced
          ? { from: transaction.mapping.map(value.replaced.from, 1), to: transaction.mapping.map(value.replaced.to, -1) } : null;
        return { ...value, position: mapped.pos, replaced: replaced && replaced.to > replaced.from ? replaced : null };
      }
    },
    // When a drag starts right beside an atom and stops on it, the view selects the node alone.
    // Keep the text anchor on the side the drag came from, just as Shift+Arrow does.
    appendTransaction(transactions, before, state) {
      const { selection } = state;
      if (!selectingText || !(selection instanceof NodeSelection) || selection.node.type.name !== "mathInline"
        || !(before.selection instanceof TextSelection) || before.doc !== state.doc || !transactions.some(tr => tr.getMeta("pointer"))) return null;
      const { anchor } = before.selection;
      if (anchor !== selection.from && anchor !== selection.to) return null;
      return state.tr.setSelection(TextSelection.create(state.doc, anchor, anchor === selection.from ? selection.to : selection.from));
    },
    props: {
      handleDOMEvents: {
        mousedown(_view, event) {
          selectingText = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey
            && (event.shiftKey || !(event.target instanceof Element && event.target.closest(".node-mathInline")));
          return false;
        },
        mouseup() { selectingText = false; return false; }
      },
      handleClickOn(view, _position, node, nodePosition, event, direct) {
        if (!direct || !isFormula(node.type.name) || !view.editable || !canEdit()) return false;
        if (event.button !== 0 || event.detail > 1 || event.metaKey || event.ctrlKey || event.altKey) return false;
        // Shift already extended the range on press. The default click would replace it with the formula alone.
        if (event.shiftKey) return node.type.name === "mathInline";
        const beside = node.type.name === "blockMath" ? besideBlockFormula(view, nodePosition, event.clientX) : null;
        if (beside) {
          view.dispatch(writeBesideBlockFormula(view.state.tr, nodePosition, beside.side, beside.space).scrollIntoView());
          view.focus();
          return true;
        }
        const detail: ChalkLeeMathEditRequest = { kind: "edit", position: nodePosition, caret: { x: event.clientX, y: event.clientY } };
        view.dom.dispatchEvent(new CustomEvent(CHALKLEE_MATH_EDIT_REQUEST_EVENT, { detail }));
        return true;
      },
      decorations(state) {
        const editing = chalkLeeInlineMathEditingKey.getState(state);
        if (!editing) return null;
        const node = editing.editing ? state.doc.nodeAt(editing.position) : null;
        // In the formula's own marks, or the text's where one is typed, so the field takes their face and size even
        // where the formula starts a span: a widget before a position would otherwise sit outside it.
        const marks = node?.type.name === "mathInline" ? node.marks : state.doc.resolve(editing.position).marks();
        const decorations = [Decoration.widget(editing.position, () => editing.element, {
          key: editing.key, side: -1, marks, ignoreSelection: true, stopEvent: () => true
        })];
        if (node && isFormula(node.type.name)) {
          // Until the field takes its place the formula shows as it is, though not as selected: the click that opens it
          // selects it on the way, and its outline and buttons would flash meanwhile.
          decorations.push(Decoration.node(editing.position, editing.position + node.nodeSize, { class: editing.shown ? "chalklee-math-being-edited" : "chalklee-math-opening" }));
        }
        if (!editing.shown) return DecorationSet.create(state.doc, decorations);
        if (editing.replaced) decorations.push(Decoration.inline(editing.replaced.from, editing.replaced.to, { class: "chalklee-math-being-replaced" }));
        return DecorationSet.create(state.doc, decorations);
      }
    }
  });
}

/** Text selected in one paragraph becomes the new formula's starting source, as when a formula is typed as plain text first. */
export function chalkLeeInlineMathSelectedSource(state: EditorState): { from: number; to: number; text: string } | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || selection.empty || !selection.$from.sameParent(selection.$to)) return null;
  const text = state.doc.textBetween(selection.from, selection.to, "", "");
  if (!text.trim() || text.length > 200 || text.includes("\n")) return null;
  let plain = true;
  state.doc.nodesBetween(selection.from, selection.to, node => { if (node.isInline && !node.isText) plain = false; });
  return plain ? { from: selection.from, to: selection.to, text: text.trim() } : null;
}
