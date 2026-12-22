import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { isPickModifier } from "../questionBank/questionPicks";
import { chalkLeeQuestionNames } from "./questionNames";

/**
 * The questions a teacher can tick on a paper, in paper order: whole questions and groups on the page or in a box, as
 * the basket takes them; a group's subquestions go with it. Each is named as the teacher reads it (第 3 题、例1、题组).
 */
export function chalkLeePickableQuestions(doc: ProseMirrorNode): Array<{ id: string; label: string }> {
  const names = chalkLeeQuestionNames(doc);
  const questions: Array<{ id: string; label: string }> = [];
  const visit = (parent: ProseMirrorNode) => parent.forEach(child => {
    if (child.type.name === "box") visit(child);
    else if ((child.type.name === "question" || child.type.name === "questionGroup") && child.attrs.id) {
      const id = String(child.attrs.id);
      questions.push({ id, label: names.get(id) ?? (child.type.name === "questionGroup" ? "题组" : "题目") });
    }
  });
  visit(doc);
  return questions;
}

/** Just the ids of chalkLeePickableQuestions, cheap enough to compare on every change. */
export function chalkLeePickableQuestionIds(doc: ProseMirrorNode): Set<string> {
  const ids = new Set<string>();
  const visit = (parent: ProseMirrorNode) => parent.forEach(child => {
    if (child.type.name === "box") visit(child);
    else if ((child.type.name === "question" || child.type.name === "questionGroup") && child.attrs.id) ids.add(String(child.attrs.id));
  });
  visit(doc);
  return ids;
}

/** Pictures may be in another question's text or in a shared row. Resolve their original
 * location before deciding whether to take the subquestion or its whole group. A picture
 * in the body has no question, even when placed beside one. */
export function chalkLeeQuestionAt(target: Element, content: Element, whole = false): string | null {
  const slot = target.closest<HTMLElement>("[data-chalklee-image-slot]");
  if (slot?.dataset.pictureOwner) return slot.dataset.pictureOwner;
  const source = slot ? content.querySelector(`[data-image-source="${CSS.escape(slot.dataset.chalkleeImageSlot!)}"]`) : target;
  let found: string | null = null;
  for (let element = source?.closest<HTMLElement>(".chalklee-question-object[data-node-id]"); element && content.contains(element);
    element = element.parentElement?.closest<HTMLElement>(".chalklee-question-object[data-node-id]") ?? null) {
    found = element.dataset.nodeId ?? found;
    if (!whole) break;
  }
  return found;
}

/** The question a ⌘-click (Ctrl-click) on the paper ticks: anywhere in a whole question but its margin controls. */
export function chalkLeePickClickQuestion(event: MouseEvent, content: Element, doc: ProseMirrorNode): string | null {
  if (event.button !== 0 || !isPickModifier(event) || event.altKey) return null;
  const target = event.target instanceof Element ? event.target : null;
  if (!target || !content.contains(target) || target.closest(".chalklee-question-object-head, button, input, textarea, select")) return null;
  const id = chalkLeeQuestionAt(target, content, true);
  return id && chalkLeePickableQuestionIds(doc).has(id) ? id : null;
}

/** A press that ticks or unticks rather than pointing at a question: it leaves the question being edited as it is. */
export function chalkLeeIsPickPress(event: MouseEvent, content: Element, doc: ProseMirrorNode, picking: boolean): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if (!target || !content.contains(target)) return false;
  if (target.closest(".chalklee-question-pick")) return true;
  if (target.closest(".chalklee-question-grip")) return isPickModifier(event) || picking && event.shiftKey;
  return chalkLeePickClickQuestion(event, content, doc) !== null;
}
