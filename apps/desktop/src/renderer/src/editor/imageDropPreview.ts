import type { Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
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
  let position: number | undefined, free = false;
  const decorate = (set: DecorationSet) => {
    if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(previewKey, set).setMeta("addToHistory", false));
  };
  // Hit testing always sees the undisturbed paper, even if the preview made a
  // paragraph taller or moved the next question under the pointer.
  const hide = () => {
    wrapper.style.display = "none";
    source.classList.remove("is-drag-previewing", "is-drag-single-line");
  };
  const clear = () => {
    hide();
    if (position === undefined) return;
    position = undefined;
    decorate(DecorationSet.empty);
  };
  const show = (drop: Place, attrs: Record<string, unknown>, targetTop: number): Place | null => {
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
    const at = before ? before.pos + 1 : drop.pos;
    if (position !== at || free !== Boolean(drop.placement.free) || !wrapper.isConnected) {
      position = at;
      free = Boolean(drop.placement.free);
      const widget = Decoration.widget(position, wrapper, { side: -1, ignoreSelection: true, stopEvent: () => true });
      // A free picture reaches the questions after its own, as it will once placed.
      decorate(DecorationSet.create(editor.state.doc, [widget, ...(free ? chalkLeeImageFlowFrom(editor.state.doc, position) : [])]));
    }
    if (!wrapper.isConnected) return null;
    wrapper.style.display = "";
    source.classList.add("is-drag-previewing");
    if (singleLine) source.classList.add("is-drag-single-line");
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
  return { hide, clear, show };
}
