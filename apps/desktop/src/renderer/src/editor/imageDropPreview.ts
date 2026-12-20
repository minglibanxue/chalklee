import type { Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { imageBoxStyle, ownImageBox } from "./imagePlacement";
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
  let position: number | undefined;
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
      figure.toggleAttribute("data-image-offset", placement.offsetYPt > 0);
      figure.style.cssText = "";
      const box = imageBoxStyle({ ...attrs, ...placement }, layout, textAlign);
      Object.assign(figure.style, box);
      figure.dataset.imageAlign = textAlign;
      for (const [name, value] of Object.entries(ownImageBox(box))) figure.style.setProperty(name, value);
    };
    apply(drop.placement);
    if (position !== drop.pos || !wrapper.isConnected) {
      position = drop.pos;
      const widget = Decoration.widget(position, wrapper, { side: -1, ignoreSelection: true, stopEvent: () => true });
      decorate(DecorationSet.create(editor.state.doc, [widget]));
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
