import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { questionTypeChoices, questionTypeOf } from "../../../shared/questionBank/questionTypes";

/** What the type row of a question's properties shows and offers. */
export interface ChalkLeeQuestionTypeChoice {
  /** The type shown: the one set on the question, else the automatic one. */
  shown: string;
  /** From the section heading, else from how the question is answered. */
  auto: string;
  /** Whether the teacher set it. */
  own: boolean;
  choices: string[];
}

/** The section headings before `position`, nearest level first, as the question bank reads them. */
export function chalkLeeHeadingsBefore(doc: ProseMirrorNode, position: number): string[] {
  const headings: string[] = [];
  doc.forEach((child, offset) => {
    if (offset >= position || child.type.name !== "heading") return;
    const level = Math.max(1, Math.min(6, Number(child.attrs.level) || 1));
    headings.length = level;
    headings[level - 1] = child.textContent.replace(/\s+/g, " ").trim();
  });
  return headings.filter(Boolean).reverse();
}

export function chalkLeeQuestionTypeChoice(doc: ProseMirrorNode, position: number, question: ProseMirrorNode, course: string | null): ChalkLeeQuestionTypeChoice {
  let blanks = false;
  question.descendants(child => { if (child.type.name === "blank") blanks = true; return !blanks; });
  const structure = {
    kind: question.attrs.kind,
    group: question.type.name === "questionGroup",
    options: question.content.content.some(child => child.type.name === "optionGroup" && child.childCount > 0),
    blanks
  };
  const auto = questionTypeOf(structure, chalkLeeHeadingsBefore(doc, position), course);
  const own = typeof question.attrs.typeName === "string" && question.attrs.typeName.trim() ? question.attrs.typeName.trim() : null;
  const choices = questionTypeChoices(course);
  for (const name of [own, auto]) if (name && !choices.includes(name)) choices.unshift(name);
  return { shown: own ?? auto, auto, own: own != null, choices };
}
