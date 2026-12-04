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

/** The whole question or group a point on the paper belongs to, not the subquestion inside a group. */
export function chalkLeeOutermostQuestionId(target: Element, content: Element): string | null {
  let found: string | null = null;
  for (let element = target.closest<HTMLElement>(".chalklee-question-object[data-node-id]"); element && content.contains(element);
    element = element.parentElement?.closest<HTMLElement>(".chalklee-question-object[data-node-id]") ?? null) {
    found = element.dataset.nodeId ?? found;
  }
  return found;
}

/** The question a ⌘-click (Ctrl-click) on the paper ticks: anywhere in a whole question but its margin controls. */
export function chalkLeePickClickQuestion(event: MouseEvent, content: Element, doc: ProseMirrorNode): string | null {
  if (event.button !== 0 || !isPickModifier(event) || event.altKey) return null;
  const target = event.target instanceof Element ? event.target : null;
  if (!target || !content.contains(target) || target.closest(".chalklee-question-object-head, button, input, textarea, select")) return null;
  const id = chalkLeeOutermostQuestionId(target, content);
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
