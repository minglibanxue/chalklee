import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

const plainSpace = (event: KeyboardEvent) => event.key === " " && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;

/**
 * Where Space just left a formula ending in a number, and whether the formula, from `formula`, was opened again to
 * go on with it.
 */
export type ChalkLeeMathLeft = { at: number; reopened: false } | { at: number; reopened: true; formula: number } | null;

export const chalkLeeMathLeftKey = new PluginKey<ChalkLeeMathLeft>("chalkLeeMathLeft");

/** What goes on with a formula typed after it, rather than with the text: numbers, operators and closing brackets. */
const GOES_ON_WITH_FORMULA = /^[0-9+\-=<>*/^_.,)\]|!']$/;

/**
 * Right after Space has left a formula that ends in a number, as x², a₁ or ½, the caret beside it (set by a
 * transaction's meta) may still be meant for it: a writer used to Space ending one box at a time presses it again,
 * which is taken without a space typed, or goes on with an operator or a number, which `reopen` writes at the
 * formula's end; what is typed until the formula is open again goes there too (`typeAhead`). Anything else, or the
 * caret moving, is the text again.
 *
 * Space still held from leaving any formula types nothing in the text: only a Space pressed in the text repeats there.
 */
export function chalkLeeMathLeftPlugin({ reopen, typeAhead }: { reopen(formula: number, text: string): boolean; typeAhead(text: string): void }) {
  const clear = (view: EditorView) => view.dispatch(view.state.tr.setMeta(chalkLeeMathLeftKey, null));
  let spacePressedInText = false;
  return new Plugin<ChalkLeeMathLeft>({
    key: chalkLeeMathLeftKey,
    state: {
      init: () => null,
      apply(tr, left) {
        const meta = tr.getMeta(chalkLeeMathLeftKey) as ChalkLeeMathLeft | undefined;
        if (meta !== undefined) return meta;
        return !left || tr.docChanged || !tr.selection.empty || tr.selection.from !== left.at ? null : left;
      }
    },
    props: {
      handleDOMEvents: {
        keydown(_view, event) {
          if (event.key !== " " && event.code !== "Space") return false;
          if (!event.repeat) spacePressedInText = true;
          else if (!spacePressedInText) { event.preventDefault(); return true; }
          return false;
        },
        keyup(_view, event) { if (event.key === " " || event.code === "Space") spacePressedInText = false; return false; },
        blur() { spacePressedInText = false; return false; }
      },
      handleKeyDown(view, event) {
        const left = chalkLeeMathLeftKey.getState(view.state);
        if (!left || event.isComposing || event.keyCode === 229) return false;
        // Taken for the formula, as the Space that left it was: held on, it types nothing either.
        if (plainSpace(event)) { spacePressedInText = false; if (!left.reopened) clear(view); return true; }
        if (!left.reopened && !["Shift", "CapsLock"].includes(event.key) && event.key.length !== 1) clear(view);
        return false;
      },
      handleTextInput(view, from, to, text) {
        const left = chalkLeeMathLeftKey.getState(view.state);
        if (!left) return false;
        // The formula opening again stands where it was: typing reaches the text around it, on either side.
        if (left.reopened) { if (from < left.formula || to > left.at) return false; typeAhead(text); return true; }
        if (from !== left.at || to !== left.at) return false;
        clear(view);
        const formula = view.state.doc.resolve(left.at).nodeBefore;
        if (formula?.type.name !== "mathInline" || !GOES_ON_WITH_FORMULA.test(text) || !reopen(left.at - formula.nodeSize, text)) return false;
        view.dispatch(view.state.tr.setMeta(chalkLeeMathLeftKey, { at: left.at, reopened: true, formula: left.at - formula.nodeSize }));
        return true;
      }
    }
  });
}
