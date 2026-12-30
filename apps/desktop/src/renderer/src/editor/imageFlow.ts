import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { blockContentKinds, FREE, LIFTED } from "./blockContent";
import { blockDecorationSet, blockDecorationView } from "./blockDecorations";
import { chalkLeeRechooseOptionColumns } from "./extensions/optionNodeViews";
import { paperRangeOrigin } from "./paperRange";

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
  if (blockContentKinds(doc) & LIFTED) {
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
const flows = new WeakMap<ProseMirrorNode, Uint8Array>();
const BESIDE = 1, OWN = 2;

// A range can start below a picture but still inside its section. Keep the
// section's flow on later questions, even if the range contains no pictures.
export function pictureFlow(doc: ProseMirrorNode) {
  if (!(blockContentKinds(doc) & FREE)) return;
  const cached = flows.get(doc);
  if (cached) return cached;
  const flow = new Uint8Array(doc.childCount);
  const holding = new Set(chalkLeeLiftedPictures(doc).map(lifted => lifted.besidePos));
  let reach = false;
  doc.forEach((block, pos, index) => {
    if (block.type.name === "heading" || block.type.name === "pageBreak") reach = false;
    const own = chalkLeeHoldsFreePicture(block) || holding.has(pos);
    if (own) reach = true;
    if (reach) flow[index] = own ? OWN : BESIDE;
  });
  flows.set(doc, flow);
  return flow;
}

/** For in-place picture edits the question boundaries are unchanged. The
 * run only needs rebuilding if a question starts or stops wrapping text. */
export function reusePictureFlow(before: ProseMirrorNode, after: ProseMirrorNode) {
  if (decorationsByDocument.has(after)) return;
  const cached = decorationsByDocument.get(before);
  if (!cached || (blockContentKinds(before) | blockContentKinds(after)) & LIFTED) return;
  for (let i = 0; i < before.childCount; i++) {
    const a = before.child(i), b = after.child(i);
    if (a !== b && chalkLeeHoldsFreePicture(a) !== chalkLeeHoldsFreePicture(b)) return;
  }
  decorationsByDocument.set(after, cached);
  const flow = flows.get(before);
  if (flow) flows.set(after, flow);
}

/**
 * Lays out in the paper's own flow the question holding a free picture and the questions after it, up to the next
 * heading: there the picture's float reaches their stems, options and solutions, whose lines go around it. Only the
 * document decides which: their height is not known here, and a question below the picture lays out as before.
 */
export function chalkLeeImageFlowDecorations(doc: ProseMirrorNode) {
  const cached = decorationsByDocument.get(doc);
  if (cached) return cached;
  const decorations: Decoration[] = [];
  const origin = doc.attrs.runtimePage?.columnCount > 1 ? paperRangeOrigin(doc) : undefined;
  const flow = pictureFlow(origin?.paper ?? doc);
  if (flow) {
    doc.forEach((block, pos, index) => {
      const mode = flow[(origin?.from ?? 0) + index];
      if (mode && chalkLeeFlowingQuestion(block)) {
        decorations.push(Decoration.node(pos, pos + block.nodeSize, { "data-image-flow": mode === OWN ? "own" : "beside" }));
      }
    });
  }
  const result = decorations.length ? blockDecorationView(doc, blockDecorationSet(doc, decorations)) : DecorationSet.empty;
  decorationsByDocument.set(doc, result);
  return result;
}

/** The same for a picture about to be placed free at `pos`, as its drag preview shows it. */
export function chalkLeeImageFlowFrom(doc: ProseMirrorNode, pos: number, untilIndex = doc.childCount, flowFor?: string) {
  const start = doc.resolve(Math.min(pos, doc.content.size));
  const index = start.index(0);
  const decorations: Decoration[] = [];
  let at = start.depth ? start.before(1) : start.pos;
  const existing = chalkLeeImageFlowDecorations(doc);
  for (let i = index; i < untilIndex; i++) {
    const block = doc.child(i);
    if (i > index && (block.type.name === "heading" || block.type.name === "pageBreak")) break;
    // The existing run already reaches the next section. Do not redraw it on every preview.
    if (existing.find(at, at).some(mark => mark.from === at)) break;
    if (chalkLeeFlowingQuestion(block)) decorations.push(Decoration.node(at, at + block.nodeSize,
      { "data-image-flow": i === index ? "own" : "beside" }, { flowFor }));
    at += block.nodeSize;
  }
  return decorations;
}

/** Shared blocks keep the same floats. Only inspect pictures in edited regions,
 * including a body picture which is itself a top-level block. */
function freePicturesChanged(before: ProseMirrorNode, after: ProseMirrorNode) {
  if (!((blockContentKinds(before) | blockContentKinds(after)) & FREE)) return false;
  if (before.childCount !== after.childCount) return true;
  for (let i = 0; i < before.childCount; i++) {
    const a = before.child(i), b = after.child(i);
    if (a === b || !((blockContentKinds(a) | blockContentKinds(b)) & FREE)) continue;
    if (isFree(a) || isFree(b)) return true;
    const left = chalkLeeFreeRegion(a)?.content.content.filter(isFree) ?? [];
    const right = chalkLeeFreeRegion(b)?.content.content.filter(isFree) ?? [];
    if (left.length !== right.length || left.some((node, j) => node !== right[j])) return true;
  }
  return false;
}

/** Measure the paper with the block at `pos` taken out. The editor must not take that moment for an edit: it would draw
 * the block again, and with it a selected picture, which would end a drag. */
export function chalkLeeMeasureWithout(view: EditorView, pos: number | undefined, measure: () => void) {
  const block = pos == null ? null : view.nodeDOM(pos) as HTMLElement | null;
  const display = block?.style?.display ?? "";
  const { domObserver } = view as unknown as { domObserver?: { stop(): void; start(): void } };
  domObserver?.stop();
  if (block?.style) block.style.display = "none";
  try {
    measure();
  } finally {
    if (block?.style) block.style.display = display;
    domObserver?.start();
  }
}

export const chalkLeeImageFlowPlugin = () => new Plugin({
  key: new PluginKey("chalkLeeImageFlow"),
  props: { decorations: state => chalkLeeImageFlowDecorations(state.doc) },
  view(view) {
    const rechoose = () => { for (const question of view.dom.querySelectorAll("[data-image-flow]")) chalkLeeRechooseOptionColumns(question); };
    const placed = () => { if (blockContentKinds(view.state.doc) & FREE) rechoose(); };
    view.dom.addEventListener("chalklee:image-layout-ready", placed);
    return {
      update(next, previous) {
        if (next.state.doc !== previous.doc && freePicturesChanged(previous.doc, next.state.doc)) rechoose();
      },
      destroy: () => view.dom.removeEventListener("chalklee:image-layout-ready", placed)
    };
  }
});
