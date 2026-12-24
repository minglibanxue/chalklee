import { chalkLeeAnswerLineRows } from "@chalklee/format";
import type { DocumentOutputOptions } from "./output";

/**
 * The room under a question: blank height the teacher leaves there, below the lines to write on it may have. A paper
 * that prints answers under its questions has its own, so room for students does not part each answer from the next
 * question; what the teacher leaves there is kept at least on the students' paper too.
 */

/** Most room a question keeps: more than any page holds. */
export const QUESTION_ROOM_MAX_PT = 1500;
/** Spacing between answer lines, unless the teacher changed it. */
export const ANSWER_ROW_PT = 24;
/** What a block of answer lines takes above its first row and below its last. */
export const ANSWER_ROWS_EDGE_PT = 4;

/** Which room a paper shows: the one for writing in, the one under printed answers, or none. */
export type QuestionRoomView = "room" | "solved" | "off";

export const answerRowsHeightPt = (count: number, spacingPt: unknown) =>
  count > 0 ? count * (Number(spacingPt) || ANSWER_ROW_PT) + ANSWER_ROWS_EDGE_PT : 0;

const roomValue = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(QUESTION_ROOM_MAX_PT, value)) : null;

/** The blank room a question shows below its lines, whose height is `rowsPt`. */
export function questionRoomPt(attrs: { roomPt?: unknown; solvedRoomPt?: unknown } | null | undefined, rowsPt: number, view: QuestionRoomView): number {
  if (view === "off") return 0;
  const solved = roomValue(attrs?.solvedRoomPt) ?? 0;
  if (view === "solved") return solved;
  return roomValue(attrs?.roomPt) ?? Math.max(0, solved - rowsPt);
}

/** The room shown on a paper put out with these options. `solved`: some question has answers or analysis it prints. */
export function outputQuestionRoomView(options: DocumentOutputOptions): QuestionRoomView {
  if (options.answerSpace !== false) return "room";
  return options.solutionPlacement === "end" || options.answers === false && options.analysis === false ? "off" : "solved";
}

type SavedNode = { type: string; attrs?: Record<string, any>; content?: readonly any[] };

/** The answer lines a saved question ends with, before its answer: under its options, or else at the end of its stem. */
export function questionEndRows(question: SavedNode): SavedNode | null {
  if (question.type !== "question") return null;
  const parts = question.content ?? [];
  const under = parts.find(part => part.type === "answerLines");
  if (under) return under;
  if (parts.some(part => part.type === "optionGroup" && part.content?.length)) return null;
  const last = parts.find(part => part.type === "questionStem")?.content?.at(-1);
  return last?.type === "answerLines" ? last : null;
}

/** The blank room under a saved question on a paper of this view. */
export function savedQuestionRoomPt(question: SavedNode, view: QuestionRoomView): number {
  if (question.attrs?.roomPt == null && question.attrs?.solvedRoomPt == null) return 0;
  const rows = questionEndRows(question);
  const count = rows ? chalkLeeAnswerLineRows<SavedNode>(rows).content?.length ?? 0 : 0;
  return questionRoomPt(question.attrs, answerRowsHeightPt(count, rows?.attrs?.spacingPt), view);
}

const rowWritten = (row: SavedNode) => (row.content?.length ?? 0) > 0;

/**
 * Leaves a room this high under a saved question, its lines included; null goes back to what the paper gives by itself.
 * Lines with words on them stay, and lines drawn over the whole room follow its height.
 */
export function setSavedQuestionRoom(question: SavedNode, totalPt: number | null) {
  const attrs = question.attrs ??= {};
  if (totalPt === null) {
    delete attrs.roomPt; delete attrs.solvedRoomPt; delete attrs.answerSpace;
    return;
  }
  const total = Math.max(0, Math.min(QUESTION_ROOM_MAX_PT, totalPt)), saved = questionEndRows(question);
  const rows = saved && chalkLeeAnswerLineRows<SavedNode>(saved), spacingPt = Number(saved?.attrs?.spacingPt) || ANSWER_ROW_PT;
  let count = rows?.content?.length ?? 0, blankPt = total;
  if (saved && rows?.content) {
    const written = rows.content.reduce((kept, row, index) => rowWritten(row) ? index + 1 : kept, 0);
    const fitting = Math.floor((total - ANSWER_ROWS_EDGE_PT + .5) / spacingPt);
    const fill = saved.attrs?.fill === true, wanted = Math.min(40, Math.max(written, fill ? fitting : Math.min(count, fitting)));
    const row = rows.content.at(-1)!;
    saved.content = wanted <= count ? rows.content.slice(0, wanted) : [...rows.content, ...Array.from({ length: wanted - count }, () => ({ type: row.type }))];
    delete saved.attrs?.count;
    count = wanted;
    blankPt = fill && count ? 0 : Math.max(0, total - answerRowsHeightPt(count, spacingPt));
    if (!count) {
      const holder = (question.content ?? []).includes(saved) ? question : question.content!.find(part => part.content?.includes(saved));
      holder.content = holder.content.filter((part: unknown) => part !== saved);
    }
  }
  if (blankPt > 0 || attrs.solvedRoomPt != null) attrs.roomPt = Math.round(blankPt * 2) / 2;
  else delete attrs.roomPt;
  // Without lines of its own the paper would give a worked question some, over this room.
  if (!count && question.type === "question") attrs.answerSpace = "none";
  else delete attrs.answerSpace;
}
