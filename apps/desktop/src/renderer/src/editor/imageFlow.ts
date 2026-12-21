import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { blockContentKinds, FREE } from "./blockContent";
import { chalkLeeRechooseOptionColumns } from "./extensions/optionNodeViews";

const isFree = (node: ProseMirrorNode) => node.type.name === "image" && Boolean(blockContentKinds(node) & FREE);

/** Whether a top-level block holds a picture free to reach past its region: in the body, or in a question's stem. */
export function chalkLeeHoldsFreePicture(block: ProseMirrorNode) {
  if (!(blockContentKinds(block) & FREE)) return false;
  if (isFree(block)) return true;
  if (block.type.name !== "question" || block.firstChild?.type.name !== "questionStem") return false;
  let found = false;
  block.firstChild.forEach(child => { if (isFree(child)) found = true; });
  return found;
}

const decorationsByDocument = new WeakMap<ProseMirrorNode, DecorationSet>();

/**
 * Lays out in the paper's own flow the question holding a free picture and the questions after it, up to the next
 * heading: there the picture's float reaches their stems, options and solutions, whose lines go around it. Only the
 * document decides which: their height is not known here, and a question below the picture lays out as before.
 */
export function chalkLeeImageFlowDecorations(doc: ProseMirrorNode) {
  const cached = decorationsByDocument.get(doc);
  if (cached) return cached;
  const decorations: Decoration[] = [];
  if (blockContentKinds(doc) & FREE) {
    let reach = false;
    doc.forEach((block, pos) => {
      if (block.type.name === "heading" || block.type.name === "pageBreak") reach = false;
      const own = chalkLeeHoldsFreePicture(block);
      if (block.type.name === "question" && (own || reach)) {
        decorations.push(Decoration.node(pos, pos + block.nodeSize, { "data-image-flow": own ? "own" : "beside" }));
      }
      if (own) reach = true;
    });
  }
  const result = decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
  decorationsByDocument.set(doc, result);
  return result;
}

/** The same for a picture about to be placed free at `pos`, as its drag preview shows it. */
export function chalkLeeImageFlowFrom(doc: ProseMirrorNode, pos: number) {
  const index = doc.resolve(pos).index(0);
  const decorations: Decoration[] = [];
  let at = 0;
  for (let i = 0; i < doc.childCount; i++) {
    const block = doc.child(i);
    if (i > index && (block.type.name === "heading" || block.type.name === "pageBreak")) break;
    if (i >= index && block.type.name === "question") decorations.push(Decoration.node(at, at + block.nodeSize, { "data-image-flow": i === index ? "own" : "beside" }));
    at += block.nodeSize;
  }
  return decorations;
}

const placesByDocument = new WeakMap<ProseMirrorNode, string>();

/** Where the free pictures stand and how large they are, to tell when one moved. */
function freePlaces(doc: ProseMirrorNode) {
  let places = placesByDocument.get(doc);
  if (places !== undefined) return places;
  const found: string[] = [];
  if (blockContentKinds(doc) & FREE) doc.forEach(block => {
    if (!chalkLeeHoldsFreePicture(block)) return;
    block.descendants(node => {
      if (!isFree(node)) return true;
      const { id, layout, insetPt, offsetYPt, widthPt, heightPt } = node.attrs;
      found.push([id, layout, insetPt, offsetYPt, widthPt, heightPt].join(" "));
      return false;
    });
  });
  places = found.join("|");
  placesByDocument.set(doc, places);
  return places;
}

export const chalkLeeImageFlowPlugin = () => new Plugin({
  key: new PluginKey("chalkLeeImageFlow"),
  props: { decorations: state => chalkLeeImageFlowDecorations(state.doc) },
  view: () => ({
    update(view, previous) {
      if (view.state.doc === previous.doc || freePlaces(view.state.doc) === freePlaces(previous.doc)) return;
      for (const question of view.dom.querySelectorAll("[data-image-flow]")) chalkLeeRechooseOptionColumns(question);
    }
  })
});
