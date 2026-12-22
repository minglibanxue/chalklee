import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { blockContentKinds, FREE, PAIRED } from "./blockContent";
import { CHALKLEE_REVEAL_QUESTION_EVENT, findChalkLeeQuestionContext } from "./editorContext";
import { chalkLeeFreeRegion } from "./imageFlow";
import { picturePagePosition, pictureVisibility } from "./imageTargets";
import { chalkLeeElementScale } from "./viewport";

/** The frame extends half the question gap above and below the content. A float may start
 * inside it and end outside it even when its text reference is in the stem itself. */
function questionFrame(question: HTMLElement, scale: number) {
  const box = question.getBoundingClientRect();
  const edge = getComputedStyle(question, "::before");
  const inset = (value: string) => (parseFloat(value) || 0) * scale;
  return { top: box.top + inset(edge.top), bottom: box.bottom - inset(edge.bottom),
    left: box.left + inset(edge.left), right: box.right - inset(edge.right) };
}

type Bounds = Pick<DOMRect, "top" | "bottom" | "left" | "right">;
function outsideQuestionFrame(frame: Bounds, image: Bounds) {
  return image.top < frame.top - .5 || image.bottom > frame.bottom + .5
    || image.left < frame.left - .5 || image.right > frame.right + .5;
}

function picturesOf(editor: Editor, questionId: string) {
  const question = findChalkLeeQuestionContext(editor.state.doc, questionId);
  const region = question && chalkLeeFreeRegion(question.node);
  if (!question || !region || !(blockContentKinds(region) & (FREE | PAIRED))) return;
  const images: { id: string; position: number }[] = [];
  region.forEach((node, offset) => {
    if (node.type.name === "image" && (blockContentKinds(node) & (FREE | PAIRED))) {
      images.push({ id: node.attrs.id, position: question.position + 2 + offset });
    }
  });
  return { question, images };
}

/** One query for a single picture. When many questions are ticked, index the mounted
 * elements once, including the case where most of the requested nodes are off screen. */
function lookup(dom: HTMLElement, selector: string, many: boolean) {
  if (!many) return (id: string) => dom.querySelector<HTMLElement>(`${selector}[data-node-id="${CSS.escape(id)}"]`);
  const nodes = new Map<string, HTMLElement>();
  for (const element of dom.querySelectorAll<HTMLElement>(`${selector}[data-node-id]`)) nodes.set(element.dataset.nodeId!, element);
  return (id: string) => nodes.get(id);
}

export function outsideQuestionPictures(editor: Editor, ids: ReadonlySet<string>) {
  const owners = new Map<string, string>();
  const { view } = editor;
  const paper = view.dom.closest<HTMLElement>(".chalklee-paper");
  if (!paper || Number(paper.dataset.columnCount) > 1 || !(blockContentKinds(view.state.doc) & (FREE | PAIRED))) return owners;
  const scale = chalkLeeElementScale(paper);
  const questionElement = lookup(view.dom, ".chalklee-question-object", ids.size > 1);
  const imageElement = lookup(view.dom, "[data-chalklee-image]", ids.size > 1);
  for (const id of ids) {
    const group = picturesOf(editor, id);
    if (!group?.images.length) continue;
    const { question, images } = group;
    const element = questionElement(id);
    const frame = element && questionFrame(element, scale);
    for (const image of images) {
      const surface = imageElement(image.id)?.querySelector(".chalklee-image-surface");
      const box = surface?.getBoundingClientRect();
      if (box?.height) {
        if (!frame || outsideQuestionFrame(frame, box)) owners.set(image.id, id);
      } else if (frame) {
        // The other page might not be mounted. Follow the visible version's reference,
        // including its fallback when the teacher has hidden the solutions.
        const at = picturePagePosition(view.state.doc, image.position, pictureVisibility(paper));
        if (at < question.position || at >= question.position + question.node.nodeSize) owners.set(image.id, id);
      }
    }
  }
  return owners;
}

const none: readonly string[] = [];
const idle = () => () => {};

/** Only the affected figures and the open question bar redraw. The editor keeps a single
 * selection, so a linked picture never acquires its own resize handles or delete command. */
class PaperPictureLinks {
  private readonly listeners = new Set<() => void>();
  private owners = new Map<string, string>();
  private active: string | null = null;
  private images: readonly string[] = none;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  owner(id: string) { return this.owners.get(id); }
  outside(id: string) { return this.active === id ? this.images : none; }
  show(active: string | null, owners: Map<string, string>) {
    if (owners.size === 0 && this.owners.size === 0) return;
    const images = [...owners.keys()].filter(id => owners.get(id) === active);
    if (active === this.active && owners.size === this.owners.size && [...owners].every(([id, owner]) => this.owners.get(id) === owner)
      && images.every((id, index) => this.images[index] === id)) return;
    this.active = active;
    this.owners = owners;
    this.images = images.length ? images : none;
    for (const listener of this.listeners) listener();
  }
}

export const PictureLinksContext = createContext<PaperPictureLinks | null>(null);

export function usePictureQuestion(id: string, eligible: boolean) {
  const links = useContext(PictureLinksContext);
  return useSyncExternalStore(eligible && links ? links.subscribe : idle, () => eligible ? links?.owner(id) : undefined, () => undefined);
}

export function useQuestionPictures(id: string, active: boolean) {
  const links = useContext(PictureLinksContext);
  return useSyncExternalStore(active && links ? links.subscribe : idle, () => active && links ? links.outside(id) : none, () => none);
}

export function usePaperPictureLinks(editor: Editor | null, active: string | null, picked?: ReadonlySet<string>) {
  const [links] = useState(() => new PaperPictureLinks());
  useLayoutEffect(() => {
    const paper = editor && !editor.isDestroyed && editor.view.dom.closest(".chalklee-paper");
    if (!editor || !paper || (!active && !picked?.size)) {
      links.show(null, new Map());
      return;
    }
    const ids = new Set(picked);
    if (active) ids.add(active);
    let frame = 0;
    const update = () => {
      frame = 0;
      if (!editor.isDestroyed) links.show(active, outsideQuestionPictures(editor, ids));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const controller = new AbortController();
    const options = { signal: controller.signal };
    for (const event of ["chalklee:image-layout", "chalklee:image-layout-ready", "chalklee:image-load"]) {
      editor.view.dom.addEventListener(event, schedule, options);
    }
    for (const event of ["chalklee:pagination-change", "chalklee:viewport-change"]) paper.addEventListener(event, schedule, options);
    update();
    return () => { controller.abort(); cancelAnimationFrame(frame); };
  }, [editor, active, picked, links]);
  return links;
}

/** Only an explicit jump changes the selection or scroll position. Resolve positions anew
 * in case a paragraph moved while the menu was open. */
export function goToQuestionPicture(editor: Editor, questionId: string, imageId?: string) {
  if (editor.isDestroyed) return;
  const group = picturesOf(editor, questionId);
  if (!group) return;
  const at = imageId ? group.images.find(image => image.id === imageId)?.position : group.question.position;
  if (at === undefined) return;
  const { view } = editor;
  const selection = NodeSelection.create(view.state.doc, at);
  view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
  view.focus();
  view.dom.dispatchEvent(new CustomEvent(CHALKLEE_REVEAL_QUESTION_EVENT, { detail: { id: questionId } }));
  requestAnimationFrame(() => {
    if (view.isDestroyed || !view.state.selection.eq(selection)) return;
    const selector = imageId ? `[data-chalklee-image][data-node-id="${CSS.escape(imageId)}"]`
      : `.chalklee-question-object[data-node-id="${CSS.escape(questionId)}"]`;
    const element = view.dom.querySelector(selector);
    const bounds = view.dom.closest(".chalklee-editor-scroll")?.getBoundingClientRect();
    if (!element || !bounds) return;
    const rect = element.getBoundingClientRect();
    if (rect.top < bounds.top + 36 || (imageId ? rect.bottom : rect.top + 36) > bounds.bottom) {
      element.scrollIntoView({ block: imageId ? "center" : "start" });
    }
  });
}
