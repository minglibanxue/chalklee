import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

/** How long Space is held down to start a formula: longer than a typed space, short enough not to wait for. */
export const CHALKLEE_HOLD_SPACE_MS = 450;

const plainSpace = (event: KeyboardEvent) => event.key === " " && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;

export const chalkLeeHoldSpaceKey = new PluginKey("chalkLeeHoldSpace");

/**
 * Holding Space in the text starts a formula where the caret is; a tap is a space as always, typed as it is pressed.
 * The space a held key typed is taken back, and text selected becomes the formula's start, so a formula typed as
 * plain text is made one the same way. `canStart` says whether a formula can be written now; `start` opens one at
 * the selection.
 */
export function chalkLeeHoldSpacePlugin(canStart: () => boolean, start: (view: EditorView) => void) {
  /** The Space being held: when it was pressed, and where it typed its space, or the text it was held over. */
  let press: { timer: number; at: number; selected: boolean } | null = null;
  const release = () => { if (press) window.clearTimeout(press.timer); press = null; };
  return new Plugin({
    key: chalkLeeHoldSpaceKey,
    view: () => ({ destroy: release }),
    props: {
      handleKeyDown(view, event) {
        if (!plainSpace(event)) { if (event.key !== "Shift") release(); return false; }
        if (event.isComposing || event.keyCode === 229 || view.composing || !canStart()) return false;
        // The key held on repeats: no row of spaces, here or once a formula it ended has given the caret back.
        if (event.repeat) return true;
        release();
        const { selection } = view.state;
        if (!(selection instanceof TextSelection) || !selection.$from.parent.inlineContent || !selection.$from.sameParent(selection.$to)) return false;
        const selected = !selection.empty;
        press = {
          at: selection.from, selected,
          timer: window.setTimeout(() => {
            const held = press;
            press = null;
            if (!held || view.isDestroyed) return;
            const { state } = view;
            if (!held.selected && state.selection.empty && state.selection.from === held.at + 1 && state.doc.textBetween(held.at, held.at + 1) === " ") {
              view.dispatch(state.tr.delete(held.at, held.at + 1));
            }
            start(view);
          }, CHALKLEE_HOLD_SPACE_MS)
        };
        // Over selected text the space waits for the key to come up: held, the text becomes the formula instead.
        return selected;
      },
      handleDOMEvents: {
        keyup(view, event) {
          if (event.key !== " " || !press) return false;
          const { selected } = press;
          release();
          if (selected) {
            const { from, to } = view.state.selection;
            const typed = () => view.state.tr.insertText(" ", from, to);
            if (!view.someProp("handleTextInput", handle => handle(view, from, to, " ", typed))) view.dispatch(typed());
          }
          return false;
        },
        blur() { release(); return false; }
      }
    }
  });
}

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
 */
export function chalkLeeMathLeftPlugin({ reopen, typeAhead }: { reopen(formula: number, text: string): boolean; typeAhead(text: string): void }) {
  const clear = (view: EditorView) => view.dispatch(view.state.tr.setMeta(chalkLeeMathLeftKey, null));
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
      handleKeyDown(view, event) {
        const left = chalkLeeMathLeftKey.getState(view.state);
        if (!left || event.isComposing || event.keyCode === 229) return false;
        if (plainSpace(event)) { if (!left.reopened) clear(view); return true; }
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
