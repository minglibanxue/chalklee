import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { nearestSections, questionTypeChoices, questionTypeOf } from "../../../shared/questionBank/questionTypes";
import { chalkLeeQuestionTypeInput, readChalkLeeSection } from "./questionTypeMarks";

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

/** The sections before `position`, nearest first, as the question bank reads them. */
export function chalkLeeSectionsBefore(doc: ProseMirrorNode, position: number): string[] {
  const sections: string[] = [];
  doc.forEach((child, offset) => { if (offset < position) readChalkLeeSection(sections, child); });
  return nearestSections(sections);
}

export function chalkLeeQuestionTypeChoice(doc: ProseMirrorNode, position: number, question: ProseMirrorNode, course: string | null): ChalkLeeQuestionTypeChoice {
  const input = chalkLeeQuestionTypeInput(question, doc), sections = chalkLeeSectionsBefore(doc, position);
  // The type it would have without its own. Its own may be a 选择题 the paper tells apart.
  const auto = questionTypeOf({ ...input, typeName: null }, sections, course);
  const own = typeof question.attrs.typeName === "string" && question.attrs.typeName.trim() ? questionTypeOf(input, sections, course) : null;
  const choices = questionTypeChoices(course);
  for (const name of [own, auto]) if (name && !choices.includes(name)) choices.unshift(name);
  return { shown: own ?? auto, auto, own: own != null, choices };
}
