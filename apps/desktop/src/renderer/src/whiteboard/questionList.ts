import type { ChalkLeeDocument } from "@chalklee/format";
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
