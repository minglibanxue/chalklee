import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { blockContentKinds, FREE } from "./blockContent";
import { chalkLeeRechooseOptionColumns } from "./extensions/optionNodeViews";

const isFree = (node: ProseMirrorNode) => node.type.name === "image" && Boolean(blockContentKinds(node) & FREE);

/** Questions and groups whose pictures and parts may reach one another. */
export const chalkLeeFlowingQuestion = (node: ProseMirrorNode) => node.type.name === "question" || node.type.name === "questionGroup";

/** The region of a top-level question whose pictures may reach past it: a question's stem, a group's material. */
export function chalkLeeFreeRegion(question: ProseMirrorNode) {
  const first = question.firstChild;
  return question.type.name === "question" && first?.type.name === "questionStem"
    || question.type.name === "questionGroup" && first?.type.name === "questionMaterial" ? first : null;
}

/** The question or group right before the top-level block holding `pos`, beside which a picture of that block may stand. */
export function chalkLeeQuestionBefore(doc: ProseMirrorNode, pos: number) {
  const index = doc.resolve(Math.min(pos, doc.content.size)).index(0);
  if (index < 1) return null;
  const node = doc.child(index - 1);
  if (!chalkLeeFlowingQuestion(node)) return null;
  let at = 0;
  for (let i = 0; i < index - 1; i++) at += doc.child(i).nodeSize;
  return { node, pos: at };
}

/** Whether a top-level block holds a picture free to reach past its region: in the body, or in a question's stem or a group's material. */
export function chalkLeeHoldsFreePicture(block: ProseMirrorNode) {
  if (!(blockContentKinds(block) & FREE)) return false;
  if (isFree(block)) return true;
  const region = chalkLeeFreeRegion(block);
  let found = false;
  region?.forEach(child => { if (isFree(child)) found = true; });
  return found;
}

/** A free picture drawn beside the question before its own (`besideQuestionId`): `besidePos` is where that question starts. */
export type ChalkLeeLiftedPicture = { node: ProseMirrorNode; pos: number; questionPos: number; besidePos: number; beside: ProseMirrorNode };

const liftedByDocument = new WeakMap<ProseMirrorNode, ChalkLeeLiftedPicture[]>();

/** The pictures standing beside the question just before their own, as long as nothing came between the two. */
export function chalkLeeLiftedPictures(doc: ProseMirrorNode) {
  const cached = liftedByDocument.get(doc);
  if (cached) return cached;
  const found: ChalkLeeLiftedPicture[] = [];
  if (blockContentKinds(doc) & FREE) {
    let previous: { node: ProseMirrorNode; pos: number } | null = null;
    doc.forEach((block, pos) => {
      const region = previous && chalkLeeFlowingQuestion(previous.node) && chalkLeeHoldsFreePicture(block) ? chalkLeeFreeRegion(block) : null;
      region?.forEach((child, offset) => {
        if (isFree(child) && child.attrs.besideQuestionId && child.attrs.besideQuestionId === previous!.node.attrs.id) {
          found.push({ node: child, pos: pos + 2 + offset, questionPos: pos, besidePos: previous!.pos, beside: previous!.node });
        }
      });
      previous = { node: block, pos };
    });
  }
  liftedByDocument.set(doc, found);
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
    // A question with a picture of the next one beside it holds that picture too.
    const holding = new Set(chalkLeeLiftedPictures(doc).map(lifted => lifted.besidePos));
    doc.forEach((block, pos) => {
      if (block.type.name === "heading" || block.type.name === "pageBreak") reach = false;
      const own = chalkLeeHoldsFreePicture(block) || holding.has(pos);
      if (chalkLeeFlowingQuestion(block) && (own || reach)) {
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
  const index = doc.resolve(Math.min(pos, doc.content.size)).index(0);
  const decorations: Decoration[] = [];
  let at = 0;
  for (let i = 0; i < doc.childCount; i++) {
    const block = doc.child(i);
    if (i > index && (block.type.name === "heading" || block.type.name === "pageBreak")) break;
    if (i >= index && chalkLeeFlowingQuestion(block)) decorations.push(Decoration.node(at, at + block.nodeSize, { "data-image-flow": i === index ? "own" : "beside" }));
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
      const { id, layout, insetPt, offsetYPt, widthPt, heightPt, besideQuestionId } = node.attrs;
      found.push([id, layout, insetPt, offsetYPt, widthPt, heightPt, besideQuestionId].join(" "));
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
  view: view => {
    const rechoose = () => { for (const question of view.dom.querySelectorAll("[data-image-flow]")) chalkLeeRechooseOptionColumns(question); };
    // A picture drawn beside the question before its own reaches its place later, through its slot, and says so.
    const placed = () => { if (chalkLeeLiftedPictures(view.state.doc).length) rechoose(); };
    view.dom.addEventListener("chalklee:image-layout-ready", placed);
    return {
      update(next, previous) {
        if (next.state.doc !== previous.doc && freePlaces(next.state.doc) !== freePlaces(previous.doc)) rechoose();
      },
      destroy: () => view.dom.removeEventListener("chalklee:image-layout-ready", placed)
    };
  }
});
