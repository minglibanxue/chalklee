import { anchoredHolder } from "./imageAnchors";
import { alignPictureFloats } from "./imageFloats";
import type { Editor } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { blockDecorationSet, blockDecorationView } from "./blockDecorations";
import { chalkLeeFreeFloat, chalkLeeImageHolderAttributes, imageBoxStyle, ownImageBox } from "./imagePlacement";
import { chalkLeeImageFlowFrom, chalkLeeQuestionBefore } from "./imageFlow";
import { chalkLeeElementScale } from "./viewport";
import type { ChalkLeeImageDrop } from "./imageLayout";

const previewKey = new PluginKey<DecorationSet>("chalkLeeImageDropPreview");

/** Only moving to a different anchor changes the decorations. The widget can reflow
 * the surrounding text without writing to the document, clipboard or undo stack. */
export const imageDropPreviewPlugin = new Plugin<DecorationSet>({
  key: previewKey,
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, previous) => tr.docChanged ? DecorationSet.empty : tr.getMeta(previewKey) ?? previous
  },
  props: { decorations: state => previewKey.getState(state) }
});

type Place = Extract<ChalkLeeImageDrop, { kind: "place" }>;

export function createImageDropPreview(editor: Editor, source: HTMLElement, picture: HTMLImageElement, singleLine: boolean) {
  const doc = source.ownerDocument;
  const wrapper = doc.createElement("div");
  wrapper.className = "react-renderer node-image chalklee-image-preview";
  wrapper.setAttribute("aria-hidden", "true");
  const figure = doc.createElement("figure");
  figure.dataset.chalkleeImage = "";
  const surface = doc.createElement("span");
  surface.className = "chalklee-image-surface";
  surface.append(picture.cloneNode());
  figure.append(surface);
  const caption = source.querySelector(".chalklee-image-caption");
  if (caption) figure.append(caption.cloneNode(true));
  wrapper.append(figure);
  let position: number | undefined, free = false, order = 0;
  let origin = 0, previewScale = 1, desiredTop = 0, floatsChanged = false;
  const move = (point: Pick<NonNullable<Place["placement"]["anchor"]>, "side" | "insetPt">, top: number) => {
    desiredTop = top;
    floatsChanged = true;
    if (figure.dataset.imageAlign !== point.side) {
      figure.dataset.imageAlign = point.side;
      figure.dataset.imageLayout = point.side === "left" ? "wrap-left" : "wrap-right";
    }
    anchoredHolder(wrapper, point, (top - origin) / previewScale);
  };
  // Options may return to four columns after the pointer stops. The preview stays under the pointer.
  const settle = () => {
    if (!wrapper.isConnected || wrapper.style.display || !wrapper.dataset.pictureSide) return;
    const top = wrapper.getBoundingClientRect().top;
    if (Math.abs(top - origin) > .1) {
      origin = top;
      wrapper.style.setProperty("--chalklee-image-drop", Math.max(0, (desiredTop - origin) / previewScale) + "px");
      floatsChanged = true;
    }
    if (floatsChanged) floatsChanged = alignPictureFloats(editor.view.dom, previewScale);
  };
  let tentative: { state: Editor["state"]; pos: number } | undefined;
  const decorate = (set: DecorationSet, select?: number) => {
    if (editor.isDestroyed) return;
    const state = editor.state;
    const tr = state.tr.setMeta(previewKey, set).setMeta("addToHistory", false);
    // Select with the first preview so a direct drag has the same undo target
    // as a preselected picture without opening its tools during the drop.
    if (select != null) {
      if (!(state.selection instanceof NodeSelection && state.selection.from === select)) {
        if (set !== DecorationSet.empty) tentative = { state, pos: select };
        tr.setSelection(NodeSelection.create(tr.doc, select));
      }
    } else if (set === DecorationSet.empty && tentative?.state.doc === state.doc &&
      state.selection instanceof NodeSelection && state.selection.from === tentative.pos) {
      tr.setSelection(tentative.state.selection).setStoredMarks(tentative.state.storedMarks);
    }
    if (set === DecorationSet.empty) tentative = undefined;
    editor.view.dispatch(tr);
  };
  // Hit testing always sees the undisturbed paper, even if the preview made a
  // paragraph taller or moved the next question under the pointer.
  const hide = (restore = false) => {
    wrapper.style.display = "none";
    if (restore || !source.parentElement?.hasAttribute("data-picture-side")) {
      source.classList.remove("is-drag-previewing", "is-drag-single-line");
    }
  };
  // Returning to the original page can replace the source element and
  // release its old URL. Keep the decoded preview throughout the gesture.
  const mount = (next: HTMLElement) => {
    source = next;
    if (position == null || wrapper.style.display) return;
    source.classList.add("is-drag-previewing");
    if (singleLine) source.classList.add("is-drag-single-line");
  };
  const finish = (select?: number) => {
    // A document change already clears the preview. Keep it in place until
    // then so there is no intermediate layout without either float.
    if (select != null && position !== undefined && wrapper.isConnected && !editor.isDestroyed) {
      const { state } = editor;
      if (!(state.selection instanceof NodeSelection && state.selection.from === select)) {
        editor.view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, select)).setMeta("addToHistory", false));
      }
      source.classList.remove("is-drag-previewing", "is-drag-single-line");
      return parseFloat(wrapper.style.getPropertyValue("--chalklee-image-drop"));
    }
    hide(true);
    if (position === undefined) return;
    position = undefined;
    decorate(DecorationSet.empty, select);
    if (!editor.isDestroyed && wrapper.hasAttribute("data-picture-together")) alignPictureFloats(editor.view.dom, previewScale);
  };
  const show = (drop: Place, attrs: Record<string, unknown>, targetTop: number, select?: number): Place | null => {
    const { layout, textAlign, offsetYPt } = drop.placement;
    figure.dataset.imageLayout = layout;
    const apply = (placement: Place["placement"]) => {
      const dimensions = { ...attrs, ...placement, layout, freeFloat: placement.free ?? null };
      figure.toggleAttribute("data-image-offset", placement.offsetYPt > 0);
      figure.toggleAttribute("data-image-free", chalkLeeFreeFloat(dimensions));
      figure.style.cssText = "";
      // Held down as the placed picture will be: see chalkLeeImageHolderAttributes.
      const holder = chalkLeeImageHolderAttributes(dimensions);
      wrapper.dataset.imageFree = holder["data-image-free"];
      const drop = /--chalklee-image-drop: (.*)/.exec(holder.style)?.[1];
      if (drop) wrapper.style.setProperty("--chalklee-image-drop", drop); else wrapper.style.removeProperty("--chalklee-image-drop");
      const box = imageBoxStyle(dimensions, layout, textAlign);
      Object.assign(figure.style, box);
      figure.dataset.imageAlign = textAlign;
      for (const [name, value] of Object.entries(ownImageBox(box))) figure.style.setProperty(name, value);
    };
    apply(drop.placement);
    // Beside the question before its own, the picture starts at that question's top.
    const before = drop.placement.besideQuestionId ? chalkLeeQuestionBefore(editor.state.doc, drop.pos) : null;
    const at = drop.placement.slot ?? (before ? before.pos + 1 : drop.pos);
    const side = drop.placement.anchor ? drop.placement.slotOrder ?? 0 : -1;
    if (position !== at || order !== side || free !== Boolean(drop.placement.free) || !wrapper.isConnected) {
      position = at;
      order = side;
      free = Boolean(drop.placement.free);
      const widget = Decoration.widget(position, wrapper, { side, ignoreSelection: true, stopEvent: () => true });
      // On a first drag the owning question also switches to flowing layout.
      // Include both runs, without decorating any intervening questions twice.
      const { doc } = editor.state;
      const marks = [widget];
      if (free) {
        const owner = drop.placement.anchor && !chalkLeeFreeFloat(attrs) ? doc.resolve(drop.pos) : null;
        if (owner?.depth) {
          const first = Math.min(drop.pos, position), last = Math.max(drop.pos, position);
          marks.push(...chalkLeeImageFlowFrom(doc, first, doc.resolve(last).index(0)), ...chalkLeeImageFlowFrom(doc, last));
        } else marks.push(...chalkLeeImageFlowFrom(doc, position));
      }
      decorate(blockDecorationView(doc, blockDecorationSet(doc, marks)), drop.placement.anchor ? select : undefined);
    }
    if (!wrapper.isConnected) return null;
    wrapper.style.display = "";
    mount(source);
    if (drop.placement.anchor) {
      origin = wrapper.getBoundingClientRect().top;
      previewScale = chalkLeeElementScale(wrapper);
      move(drop.placement.anchor, targetTop);
      return drop;
    }
    delete wrapper.dataset.pictureSide;
    // Taking a picture out of an earlier paragraph can lift the target. Measure the
    // actual anchor after removal, keeping the grab point under the pointer.
    const rect = surface.getBoundingClientRect();
    const scale = chalkLeeElementScale(wrapper);
    const delta = (targetTop - rect.top) / scale;
    if (Math.abs(delta) < .5) return drop;
    const pageHeight = parseFloat(getComputedStyle(wrapper).getPropertyValue("--chalklee-page-content-height")) || Infinity;
    const room = (pageHeight - rect.height / scale - 16) * .75;
    const adjusted = Math.max(0, Math.min(room, offsetYPt + delta * .75));
    const placement = { ...drop.placement, offsetYPt: Math.round(adjusted * 100) / 100 };
    apply(placement);
    return { ...drop, placement };
  };
  return {
    hide, mount, clear: () => finish(), finish, show, move, settle,
    get visible() { return wrapper.isConnected && !wrapper.style.display; }
  };
}
