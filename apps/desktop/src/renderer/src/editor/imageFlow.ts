import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { blockContentKinds, FREE } from "./blockContent";
import { chalkLeeRechooseOptionColumns } from "./extensions/optionNodeViews";
import { chalkLeeElementScale } from "./viewport";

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

/** Measure the paper with the block at `pos` taken out. The editor must not take that moment for an edit: it would draw
 * the block again, and with it a selected picture, which would end a drag. */
export function chalkLeeMeasureWithout(view: EditorView, pos: number, measure: () => void) {
  const block = view.nodeDOM(pos) as HTMLElement | null;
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

/** The questions holding free pictures, to tell when one changed. */
function holdingQuestions(doc: ProseMirrorNode) {
  const found: { node: ProseMirrorNode; pos: number }[] = [];
  if (blockContentKinds(doc) & FREE) doc.forEach((block, pos) => { if (chalkLeeFlowingQuestion(block) && chalkLeeHoldsFreePicture(block)) found.push({ node: block, pos }); });
  return found;
}

/**
 * The top of a free picture stays within its question, 12px above its end, as placing it does. When less of the question
 * shows than when it was placed, as on the student's paper without the answers and analyses, or after the question was
 * shortened, the picture comes up as far as needed instead of standing beside the questions after it. A rule for each
 * such picture limits the empty float above it; the copy of the paper for printing keeps to it, as the rules are the page's.
 */
function freePictureLimits(view: EditorView, scope: string, previous: Map<string, number>) {
  const rules: string[] = [], limits = new Map<string, number>();
  for (const { node: question, pos: questionPos } of holdingQuestions(view.state.doc)) {
    chalkLeeFreeRegion(question)?.forEach((node, offset) => {
      const id = node.attrs.id;
      if (!isFree(node) || !node.attrs.offsetYPt || node.attrs.besideQuestionId || !id) return;
      const pos = questionPos + 2 + offset;
      const holder = view.nodeDOM(pos) as HTMLElement | null;
      const picture = holder?.querySelector?.("[data-chalklee-image] img")?.getBoundingClientRect();
      const box = holder?.closest?.<HTMLElement>(".chalklee-question-object");
      if (!holder || !picture?.height || !box) return;
      let bottom = 0;
      chalkLeeMeasureWithout(view, pos, () => { bottom = box.getBoundingClientRect().bottom; });
      const scale = chalkLeeElementScale(holder);
      const drop = parseFloat(getComputedStyle(holder, "::before").height) || 0;
      const measured = Math.max(0, Math.floor(drop + (bottom - 12 * scale - picture.top) / scale));
      // Measured again with the limit in place, it may differ by a fraction: keep it then, or the paper would never settle.
      const before = previous.get(String(id));
      const limit = before !== undefined && Math.abs(before - measured) < 2 ? before : measured;
      if (limit < node.attrs.offsetYPt / .75 - 1.5) {
        limits.set(String(id), limit);
        rules.push(`[data-image-caps="${scope}"] [data-image-holder="${CSS.escape(String(id))}"]::before { max-height: ${limit}px; }`);
      }
    });
  }
  previous.clear();
  for (const [id, limit] of limits) previous.set(id, limit);
  return rules.join("\n");
}

let flowScopes = 0;

export const chalkLeeImageFlowPlugin = () => {
  const scope = String(++flowScopes);
  return new Plugin({
    key: new PluginKey("chalkLeeImageFlow"),
    props: {
      decorations: state => chalkLeeImageFlowDecorations(state.doc),
      attributes: { "data-image-caps": scope }
    },
    view: view => {
      const rechoose = () => { for (const question of view.dom.querySelectorAll("[data-image-flow]")) chalkLeeRechooseOptionColumns(question); };
      // A picture drawn beside the question before its own reaches its place later, through its slot, and says so.
      const placed = () => { if (chalkLeeLiftedPictures(view.state.doc).length) rechoose(); };
      view.dom.addEventListener("chalklee:image-layout-ready", placed);
      // The limits follow the questions holding free pictures: what of them shows, and how long they are.
      const sheet = view.dom.ownerDocument.createElement("style");
      view.dom.ownerDocument.head.append(sheet);
      let frame = 0, watched: ProseMirrorNode[] = [];
      const limits = new Map<string, number>();
      const limit = () => {
        frame = 0;
        if (!view.dom.isConnected) return;
        const css = freePictureLimits(view, scope, limits);
        if (sheet.textContent !== css) sheet.textContent = css;
      };
      const schedule = () => { if (!frame) frame = requestAnimationFrame(limit); };
      const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
      const watch = () => {
        const questions = holdingQuestions(view.state.doc);
        if (questions.length === watched.length && questions.every((question, index) => question.node === watched[index])) return;
        watched = questions.map(question => question.node);
        resize?.disconnect();
        for (const { pos } of questions) {
          const element = view.nodeDOM(pos);
          if (element instanceof Element) resize?.observe(element);
        }
        schedule();
      };
      watch();
      return {
        update(next, previous) {
          if (next.state.doc === previous.doc) return;
          if (freePlaces(next.state.doc) !== freePlaces(previous.doc)) rechoose();
          watch();
        },
        destroy: () => {
          view.dom.removeEventListener("chalklee:image-layout-ready", placed);
          resize?.disconnect();
          cancelAnimationFrame(frame);
          sheet.remove();
        }
      };
    }
  });
};
