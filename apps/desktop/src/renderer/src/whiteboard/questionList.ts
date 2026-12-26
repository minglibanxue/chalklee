import type { ChalkLeeDocument } from "@chalklee/format";
import { NodeSelection, type Selection } from "@tiptap/pm/state";
import { chalkLeeQuestionNumbers } from "../../../shared/document/numbering";
import { printedQuestionNumber } from "../../../shared/questionBank/search";
import { WHITEBOARD_BLANK } from "../../../shared/whiteboard/types";
import type { WhiteboardQuestionDescriptor } from "./WhiteboardOverlay";

type Node = { type?: string; attrs?: { id?: unknown }; content?: Node[] };

/** The questions and groups of a paper in order, those in boxes with the rest, under the numbers the paper prints. */
export function whiteboardQuestionList(document: ChalkLeeDocument): WhiteboardQuestionDescriptor[] {
  const content = (document.content.content ?? []) as Node[], numbers = chalkLeeQuestionNumbers(content, document.appearance);
  const visit = (nodes: Node[]): WhiteboardQuestionDescriptor[] => nodes.flatMap(node => {
    if (node.type === "box") return visit(node.content ?? []);
    if (node.type !== "question" && node.type !== "questionGroup" || typeof node.attrs?.id !== "string") return [];
    return [{ questionId: node.attrs.id, number: printedQuestionNumber(node, numbers) || undefined }];
  });
  return visit(content);
}

/** What a document's board goes through: a blank one for what no question is about, then the questions. */
export const whiteboardStops = (document: ChalkLeeDocument): WhiteboardQuestionDescriptor[] => [{ questionId: WHITEBOARD_BLANK }, ...whiteboardQuestionList(document)];

/** The question the caret or selection is in, whole: the group for a question of a passage. */
export function whiteboardQuestionAt(selection: Selection): string | null {
  const { $from } = selection;
  const around = Array.from({ length: $from.depth }, (_, index) => $from.node(index + 1));
  if (selection instanceof NodeSelection) around.push(selection.node);
  const question = around.find(node => node.type.name === "question" || node.type.name === "questionGroup");
  return typeof question?.attrs.id === "string" ? question.attrs.id : null;
}

/** The question being read, of those on the paper in order: the caret's while it shows, else the first in view. Null
 * where none shows more than an edge of itself, as over a page of notes. */
export function whiteboardQuestionInView(questions: readonly { id: string; top: number; bottom: number }[], view: { top: number; bottom: number }, caretId: string | null): string | null {
  const height = view.bottom - view.top;
  const showing = questions.map(({ id, top, bottom }) => ({ id, height: bottom - top, shown: Math.min(bottom, view.bottom) - Math.max(top, view.top) }))
    .filter(({ height: whole, shown }) => shown > 0 && shown >= Math.min(whole / 2, height / 4));
  const chosen = showing.find(question => question.id === caretId)
    // One mostly scrolled past gives way to the next.
    ?? showing.find(question => question.shown >= Math.min(question.height, height) / 2)
    ?? showing.sort((a, b) => b.shown - a.shown)[0];
  return chosen?.id ?? null;
}
