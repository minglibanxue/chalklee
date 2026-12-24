import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { answerRowsHeightPt, questionRoomPt, type QuestionRoomView } from "../../../shared/document/questionRoom";

/** The lines or blank rows a question ends with before its answer, as an offset in the question. */
export function chalkLeeQuestionEndRows(question: ProseMirrorNode): { offset: number; node: ProseMirrorNode } | null {
  if (question.type.name !== "question") return null;
  let found: { offset: number; node: ProseMirrorNode } | null = null, options = false;
  question.forEach((part, offset) => {
    if (part.type.name === "optionGroup" && part.childCount) { options = true; found = null; }
    if (part.type.name === "answerLines") found = { offset, node: part };
    if (part.type.name === "questionStem" && !options && part.lastChild?.type.name === "answerLines")
      found = { offset: offset + part.nodeSize - 1 - part.lastChild.nodeSize, node: part.lastChild };
  });
  return found;
}

/** What the paper leaves under a question, on each kind of paper; null when nothing was left. Read by paper.css. */
export function chalkLeeQuestionRoomStyle(question: ProseMirrorNode): string | null {
  if (question.attrs.roomPt == null && question.attrs.solvedRoomPt == null) return null;
  const rows = chalkLeeQuestionEndRows(question)?.node;
  const rowsPt = rows ? answerRowsHeightPt(rows.childCount, rows.attrs.spacingPt) : 0;
  return `--chalklee-room: ${questionRoomPt(question.attrs, rowsPt, "room")}pt; --chalklee-solved-room: ${questionRoomPt(question.attrs, rowsPt, "solved")}pt`;
}

/** Which room this paper shows, as paper.css decides it. */
export function chalkLeeRoomView(content: Element): QuestionRoomView {
  const shown = content.closest?.(".chalklee-paper")?.classList;
  if (!shown?.contains("hide-answer-space")) return "room";
  return shown.contains("solutions-at-end") || shown.contains("hide-answers") && shown.contains("hide-analysis") ? "off" : "solved";
}

/** A question drawn in a printed frame has its room inside the frame, in an element of its own (QuestionNodeView). */
export const CHALKLEE_FRAMED_ROOM_CLASS = "chalklee-framed-room";

/** The room in a question's own frame, by the question or the element of its node, in screen pixels: down to the frame's padding. */
export function chalkLeeFramedRoom(question: Element, scale: number): { frame: HTMLElement; top: number; bottom: number } | null {
  const room = question.querySelector<HTMLElement>(`:scope > .${CHALKLEE_FRAMED_ROOM_CLASS}, :scope > .chalklee-question-object > .${CHALKLEE_FRAMED_ROOM_CLASS}`);
  if (!room) return null;
  const frame = room.parentElement!, style = getComputedStyle(frame), { top } = room.getBoundingClientRect();
  const edge = (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0);
  return { frame, top, bottom: Math.max(top, frame.getBoundingClientRect().bottom - edge * scale) };
}

/** The blank height this paper leaves under a question. */
export function chalkLeeShownRoomPx(question: ProseMirrorNode, view: QuestionRoomView): number {
  if (question.attrs.roomPt == null && question.attrs.solvedRoomPt == null) return 0;
  const rows = chalkLeeQuestionEndRows(question)?.node;
  return questionRoomPt(question.attrs, rows ? answerRowsHeightPt(rows.childCount, rows.attrs.spacingPt) : 0, view) * 4 / 3;
}

/** Room under the question before a page break that is drawn back, as it runs past the foot of the page. */
export type ChalkLeeRoomOverflow = { from: number; to: number; px: number };

/**
 * What a page break leaves blank at the foot of its page. Where the room under the question before it runs past the
 * foot, that much of it is drawn back, so the next page starts at its head however much room was left. A frame around
 * the room closes on the page; blank without one may reach into the margin, where nothing shows of it.
 */
export function chalkLeeRoomGapFill(doc: ProseMirrorNode, gap: { pos: number; fillPx: number }, marginBottomPx: number, view: QuestionRoomView): { fillPx: number; roomOverflow?: ChalkLeeRoomOverflow } {
  const least = 8 - marginBottomPx;
  if (gap.fillPx >= Math.max(0, least) || view === "off") return { fillPx: Math.max(least, gap.fillPx) };
  let $pos = doc.resolve(Math.min(gap.pos, doc.content.size));
  while ($pos.depth > 0 && $pos.parentOffset === 0) $pos = doc.resolve($pos.before());
  // The room is the block's own, or that of the last question in it.
  let question = $pos.nodeBefore, to = $pos.pos, framed = false;
  while (question) {
    framed ||= question.type.name === "box" || question.attrs.runtimeClassFrame != null;
    if (chalkLeeShownRoomPx(question, view)) break;
    question = question.isTextblock ? null : question.lastChild;
    to--;
  }
  const over = question ? Math.min(chalkLeeShownRoomPx(question, view), (framed ? 0 : least) - gap.fillPx) : 0;
  return { fillPx: Math.max(least, gap.fillPx + over), ...(question && over > 0 ? { roomOverflow: { from: to - question.nodeSize, to, px: over } } : {}) };
}
