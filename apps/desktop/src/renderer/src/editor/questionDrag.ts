import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { useEffect, useRef, type PointerEvent } from "react";
import { chalkLeePaperQuestions } from "./extensions/questionCommands";

type QuestionDragRect = { left: number; right: number; top: number; bottom: number };

/** Distance to a real insertion edge, including the first/last fragment of a
 * long question. A union bounding box covers unrelated columns and pages. */
export function chalkLeeQuestionDropTarget<T>(items: { value: T; rects: QuestionDragRect[] }[], x: number, y: number) {
  let target: { value: T; after: boolean } | null = null;
  let bestDistance = Infinity;
  for (const item of items) {
    for (const after of [false, true]) {
      const rect = after ? item.rects.at(-1) : item.rects[0];
      if (!rect) continue;
      const dx = Math.max(rect.left - x, 0, x - rect.right);
      const distance = Math.hypot(dx, y - (after ? rect.bottom : rect.top));
      if (distance >= bestDistance) continue;
      bestDistance = distance;
      target = { value: item.value, after };
    }
  }
  return target;
}

type DragCandidate = { node: ProseMirrorNode; position: number };
type DragItem = { id: string; element: HTMLElement };

function questionDragCandidates(doc: ProseMirrorNode, position: number): DragCandidate[] {
  const resolved = doc.resolve(position);
  // Questions on the paper and in its boxes share one set of destinations.
  if (!resolved.depth || resolved.parent.type.name === "box" && resolved.depth === 1) return chalkLeePaperQuestions(doc);
  // A subquestion stays within this uninterrupted run in its group.
  let first = resolved.index(), last = first;
  const isQuestion = (index: number) => ["question", "questionGroup"].includes(resolved.parent.child(index).type.name);
  while (first > 0 && isQuestion(first - 1)) first -= 1;
  while (last + 1 < resolved.parent.childCount && isQuestion(last + 1)) last += 1;
  const candidates: DragCandidate[] = [];
  resolved.parent.forEach((node, offset, index) => {
    if (index >= first && index <= last) candidates.push({ node, position: resolved.start() + offset });
  });
  return candidates;
}

function renderedDragItems(editor: Editor, candidates: DragCandidate[]) {
  // Resolving each model position separately walks the editor's view tree.
  // A large paper can instead match all mounted questions in one pass.
  const byId = new Map<string, HTMLElement | null>();
  if (candidates.length > 32) {
    for (const element of editor.view.dom.querySelectorAll<HTMLElement>(".chalklee-question-object[data-node-id]")) {
      const id = element.dataset.nodeId!;
      byId.set(id, byId.has(id) ? null : element);
    }
  }
  const items: DragItem[] = [];
  for (const { node, position } of candidates) {
    const id = String(node.attrs.id);
    const element = byId.get(id) ?? (editor.view.nodeDOM(position) as HTMLElement | null)?.querySelector<HTMLElement>(".chalklee-question-object");
    if (element) items.push({ id, element });
  }
  return items;
}

/** Pointer sorting avoids native HTML drag stealing focus from an editable document. */
export function useChalkLeeQuestionDrag(editor: Editor, id: string, currentPosition: () => number | null, onDrop: (targetId: string, after: boolean) => void) {
  const cleanup = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => () => cleanup.current?.(), []);

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !editor.isEditable) return;
    cleanup.current?.();
    suppressClick.current = false;
    const position = currentPosition();
    if (position === null) return;
    const doc = editor.state.doc;
    const candidates = questionDragCandidates(doc, position);
    if (candidates.length < 2) return;
    event.preventDefault();
    const handle = event.currentTarget;
    // The basket of a short neighboring question can overlap this grip as hover changes.
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX, startY = event.clientY;
    const controller = new AbortController();
    let siblings: DragItem[] | undefined;
    let target: { id: string; element: HTMLElement; after: boolean } | null = null;
    const clearTarget = () => {
      target?.element.removeAttribute("data-question-drop");
      target = null;
    };
    const finish = () => {
      controller.abort();
      clearTarget();
      handle.removeAttribute("data-dragging");
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      cleanup.current = null;
    };
    cleanup.current = finish;
    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      if (editor.state.doc !== doc) { finish(); return; }
      if (!siblings) {
        if (Math.hypot(next.clientX - startX, next.clientY - startY) < 5) return;
        siblings = renderedDragItems(editor, candidates);
        if (siblings.length < 2) { finish(); return; }
        suppressClick.current = true;
        handle.dataset.dragging = "true";
      }
      next.preventDefault();
      const bounds = editor.view.dom.getBoundingClientRect();
      if (next.clientX < bounds.left - 40 || next.clientX > bounds.right + 40) { clearTarget(); return; }
      const destination = chalkLeeQuestionDropTarget(siblings.map(item => ({ value: item, rects: Array.from(item.element.getClientRects()) })), next.clientX, next.clientY);
      if (!destination || destination.value.id === id) { clearTarget(); return; }
      if (target?.element === destination.value.element && target.after === destination.after) return;
      clearTarget();
      target = { ...destination.value, after: destination.after };
      target.element.dataset.questionDrop = target.after ? "after" : "before";
    };
    window.addEventListener("pointermove", move, { signal: controller.signal, passive: false });
    window.addEventListener("pointerup", next => {
      if (next.pointerId !== event.pointerId) return;
      const destination = target;
      finish();
      if (destination && editor.state.doc === doc) onDrop(destination.id, destination.after);
      if (siblings) window.setTimeout(() => { suppressClick.current = false; }, 0);
    }, { signal: controller.signal });
    window.addEventListener("pointercancel", finish, { signal: controller.signal });
    window.addEventListener("keydown", next => {
      if (next.key === "Escape") { next.preventDefault(); finish(); suppressClick.current = false; }
    }, { signal: controller.signal });
  };

  return { onPointerDown, suppressClick };
}

/** The first line of a question's stem, or of a group's material, which carries its printed number in its left room. */
function numberedParagraph(question: HTMLElement): HTMLElement | null {
  if (question.dataset.stemEmpty === "true" && !question.classList.contains("group")) return null;
  const opening = question.classList.contains("group") ? '[data-chalklee-region="material"] > p:first-of-type' : '[data-chalklee-region="stem"] > p:first-child';
  const first = question.querySelector<HTMLElement>(`:scope > .chalklee-question-object-content > [data-node-view-content-react] > ${opening}`);
  if (!first) return null;
  const content = getComputedStyle(first, "::before").content;
  return content && content !== "none" && content !== "normal" ? first : null;
}

/**
 * Whether a press lands on the question's own printed number, as 3. or 例1 or a group's 1.: the number is the
 * question's handle, so a click there takes the whole question and a drag moves it. The number is drawn in the room
 * its first line leaves on the left, or in the head when no text line opens the stem.
 */
export function chalkLeePressOnQuestionNumber(question: HTMLElement, target: EventTarget | null, x: number, y: number) {
  if (!(target instanceof Element) || target.closest(".chalklee-question-object") !== question) return false;
  const head = target.closest(".chalklee-question-number");
  if (head) return head.closest(".chalklee-question-object") === question;
  const paragraph = numberedParagraph(question);
  if (!paragraph || target !== paragraph) return false;
  const box = paragraph.getBoundingClientRect();
  const style = getComputedStyle(paragraph);
  // Computed lengths are the paper's own; the zoomed paper draws them larger or smaller on screen.
  const scale = paragraph.offsetWidth ? box.width / paragraph.offsetWidth : 1;
  const width = scale * Math.max(parseFloat(style.paddingLeft) || 0, parseFloat(getComputedStyle(paragraph, "::before").width) || 0);
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  const firstLine = Array.from(range.getClientRects()).find(rect => rect.height > 0);
  const lineBottom = Math.max(firstLine?.bottom ?? 0, box.top + scale * (parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5 || 0));
  return x >= box.left && x <= box.left + width && y >= box.top && y <= lineBottom;
}
