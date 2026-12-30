import type { Editor } from "@tiptap/core";
import { ChalkLeeObjectEndSelection } from "./selectedObjects";

/** Once a drag leaves a formula the paper owns the selection, even when the pointer
 * returns across the formula. Its whole atom is on the starting end in either direction. */
export function extendFormulaDrag(editor: Editor, at: number, event: MouseEvent) {
  const { doc } = editor.state;
  const formula = doc.nodeAt(at);
  if (!formula || !["mathInline", "blockMath"].includes(formula.type.name)) return;
  const end = at + formula.nodeSize;
  const drag = new AbortController();
  const stop = () => drag.abort();
  const follow = (move: MouseEvent) => {
    if (move.type === "mouseup" || move.type === "pointerup" || !(move.buttons & 1)) stop();
    if (editor.isDestroyed || editor.state.doc !== doc) { stop(); return; }
    const view = editor.view;
    const point = view.posAtCoords({ left: move.clientX, top: move.clientY });
    if (!point) return;
    const anchor = point.pos < end ? end : at;
    const selection = ChalkLeeObjectEndSelection.between(doc.resolve(anchor), doc.resolve(point.pos));
    if (!selection.eq(view.state.selection)) view.dispatch(view.state.tr.setSelection(selection).setMeta("pointer", true));
    if (!view.hasFocus()) view.focus();
    move.preventDefault();
  };
  const options = { capture: true, signal: drag.signal };
  const captured = event instanceof PointerEvent;
  window.addEventListener(captured ? "pointermove" : "mousemove", follow, options);
  window.addEventListener(captured ? "pointerup" : "mouseup", follow, options);
  window.addEventListener("blur", stop, { signal: drag.signal });
  window.addEventListener("pointercancel", stop, options);
  window.addEventListener("pointerdown", stop, options);
  follow(event);
}
