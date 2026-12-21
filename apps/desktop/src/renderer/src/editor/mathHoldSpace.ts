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
