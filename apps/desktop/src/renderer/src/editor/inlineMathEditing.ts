import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * A formula being written in the line itself: the math field sits where the formula will be, the text around it
 * flowing as it will, and nothing enters the document until the formula is done.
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
};

export const chalkLeeInlineMathEditingKey = new PluginKey<ChalkLeeInlineMathEditing | null>("chalkLeeInlineMathEditing");

export function chalkLeeInlineMathEditingPlugin() {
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
    props: {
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
        if (node?.type.name === "mathInline") decorations.push(Decoration.node(editing.position, editing.position + node.nodeSize, { class: "chalklee-math-being-edited" }));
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
