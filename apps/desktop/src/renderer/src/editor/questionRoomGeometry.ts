import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { chalkLeeBlockAbove } from "./subquestionColumns";
import { chalkLeeRoomAt, type ChalkLeeRoom, type ChalkLeeRoomTarget } from "./questionRoom";
import { chalkLeeFramedRoom, chalkLeeLastSubquestionRoomPx, chalkLeeQuestionEndRows, chalkLeeRoomView, chalkLeeShownRoomPx } from "./questionRoomStyle";
import { chalkLeeElementScale } from "./viewport";

/** Where a question's room is on the paper, and what is under the pointer there. All in screen pixels. */

export type RoomPage = { heightPx: number; marginBottomPx: number };
export type RoomPiece = { left: number; top: number; right: number; bottom: number };
export type RoomPointed = { target: ChalkLeeRoomTarget; apart: boolean };

/** Least height that can be pointed at, where a question leaves hardly any room. */
const LEAST_PX = 8, FINGER_PX = 24;
const QUESTION_HOSTS = [".node-question", ".node-questionGroup"];
/** The questions a blank place can be under: the paper's own blocks, or any in the box or group it is in. */
const hosts = (container: Element, content: Element) => container === content
  ? Array.from(container.children).filter((child): child is HTMLElement => child.matches(QUESTION_HOSTS.join(", ")))
  : Array.from(container.querySelectorAll<HTMLElement>(QUESTION_HOSTS.join(", ")));
const shown = (element: Element) => element.getClientRects().length > 0;
/** The tools of whatever is being edited, which stand over the paper around it. */
const BARS = [".chalklee-question-bar", ".chalklee-box-bar", ".chalklee-knowledge-bar", ".chalklee-table-tools", ".chalklee-image-tools", ".chalklee-formula-tools"].join(", ");
const CONTROLS = `${BARS}, button:not(.chalklee-question-outside-gap-target), [role="toolbar"], .chalklee-question-add, .chalklee-block-type-tag`;
/** Least height on screen a room keeps clear above such tools to be pointed at. */
const CLEAR_PX = 20;

/** The tools standing over a place on the paper. */
export function chalkLeeBarOver(paper: HTMLElement, place: RoomPiece): DOMRect | null {
  for (const bar of paper.querySelectorAll<HTMLElement>(BARS)) {
    const rect = bar.getBoundingClientRect();
    if (rect.width && rect.left < place.right && rect.right > place.left && rect.top < place.bottom && rect.bottom > place.top
      && bar.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return rect;
  }
  return null;
}

/** The foot of the text area of the page this height is on. */
export function chalkLeePageFootAt(paper: Element, y: number, scale: number, page: RoomPage): number {
  const top = paper.getBoundingClientRect().top, pitch = (page.heightPx + DOCUMENT_PAGE_GAP_PX) * scale;
  return top + Math.max(0, Math.floor((y - top) / pitch)) * pitch + (page.heightPx - page.marginBottomPx) * scale;
}

/** Whether something is printed between a question's lines and the blank under it. */
const partsUnderRows = (host: Element) =>
  Array.from(host.querySelectorAll('[data-chalklee-region="answer"], [data-chalklee-region="analysis"], .chalklee-question-note')).some(shown);

/** A question's room, or lines of their own, from the position of answer lines. */
export function chalkLeeRoomOfLines(editor: Editor, pos: number): RoomPointed | null {
  const { doc } = editor.state, lines = doc.nodeAt(pos);
  if (lines?.type.name !== "answerLines" || !lines.attrs.id) return null;
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    const question = $pos.node(depth);
    if (question.type.name !== "question") continue;
    const start = $pos.before(depth), end = chalkLeeQuestionEndRows(question), host = editor.view.nodeDOM(start);
    if (end && start + 1 + end.offset === pos && question.attrs.id && chalkLeeRoomView(editor.view.dom) === "room"
      && host instanceof HTMLElement && !partsUnderRows(host)) return { target: { kind: "question", id: String(question.attrs.id) }, apart: false };
    break;
  }
  return { target: { kind: "rows", id: String(lines.attrs.id) }, apart: false };
}

function questionOfHost(editor: Editor, host: HTMLElement): RoomPointed | null {
  const id = host.querySelector<HTMLElement>(".chalklee-question-object[data-node-id]")?.dataset.nodeId;
  if (!id) return null;
  return { target: { kind: "question", id }, apart: chalkLeeRoomView(editor.view.dom) === "room" && partsUnderRows(host) };
}

/** The room under the pointer: answer lines, or the space below a question, which a finger finds from further off. */
export function chalkLeeRoomUnder(editor: Editor, element: Element, x: number, y: number, paper: HTMLElement, scale: number, page: RoomPage, finger = false): RoomPointed | null {
  const least = finger ? FINGER_PX : LEAST_PX;
  const content = editor.view.dom;
  // The tools of a question stand over the room of the one before it, and are not it.
  if (!content.contains(element) || element.closest(CONTROLS)) return null;
  const lines = element.closest("[data-chalklee-answer-lines]");
  if (lines) {
    try { return chalkLeeRoomOfLines(editor, editor.view.posAtDOM(lines, 0) - 1); } catch { return null; }
  }
  if (chalkLeeRoomView(content) === "off") return null;
  const beside = element.closest(".chalklee-question-outside-gap-target")?.closest<HTMLElement>(QUESTION_HOSTS.join(", "));
  let host: HTMLElement | null = beside ?? null, bottom = -Infinity;
  // Where blocks stand close together, the edge between them is pointed at from either side.
  for (let block: Element | null = element; !host && block && block !== content; block = block.parentElement) {
    const above = chalkLeeBlockAbove(block);
    if (block.matches(QUESTION_HOSTS.join(", ")) && y >= edgeOf(block, scale, least).top) host = block as HTMLElement;
    // At the head of a column the block above ends in the column before it.
    else if (above?.matches(QUESTION_HOSTS.join(", ")) && shown(above) && x <= Array.from(above.getClientRects()).at(-1)!.right + 4 * scale && y <= edgeOf(above, scale, least).bottom) host = above as HTMLElement;
  }
  // Between two blocks the pointer is on what holds them: the paper, a box or a group's subquestions.
  if (!host) for (const candidate of hosts(element, content)) {
    // Beside another subquestion, a place between the two belongs to the nearer.
    const rect = candidate.getBoundingClientRect(), aside = candidate.parentElement?.matches("[data-sub-columns]") ? 11 * scale : 24;
    if (rect.height > 0 && rect.bottom <= y + 2 && rect.bottom > bottom && x >= rect.left - aside && x <= rect.right + aside) { host = candidate; bottom = rect.bottom; }
  }
  if (!host) return null;
  const blank = blankUnder(host, paper, scale, page);
  if (y > Math.max(blank.bottom, edgeOf(host, scale, least).bottom)) return null;
  const bar = chalkLeeBarOver(paper, blank);
  return bar && bar.top - blank.top < CLEAR_PX ? null : questionOfHost(editor, host);
}

/** The frame of the group a subquestion is in, whose foot ends the room under the last of them. */
const frameAround = (host: Element, scale: number) => {
  const group = host.parentElement?.closest(".node-questionGroup");
  return group ? chalkLeeFramedRoom(group, scale) : null;
};

/** Where the space below a question is pointed at: all of it, and a little to either side where it is hardly any. */
function edgeOf(host: Element, scale: number, least = LEAST_PX) {
  const { bottom } = host.getBoundingClientRect(), framed = chalkLeeFramedRoom(host, scale);
  // In a frame it is the room there with the frame's lower edge, which moves with it.
  if (framed) return { top: Math.min(framed.top, bottom - least * scale), bottom: bottom + LEAST_PX / 2 * scale };
  const around = frameAround(host, scale), full = parseFloat(getComputedStyle(host).marginBottom) || 0;
  const margin = around && around.bottom > bottom ? Math.min(full, (around.bottom - bottom) / scale) : full;
  const slack = Math.max(0, least - margin) / 2;
  return { top: bottom - slack * scale, bottom: bottom + (margin + slack) * scale };
}

/** The space below a question to the next block or the foot of its page. */
function blankUnder(host: HTMLElement, paper: HTMLElement, scale: number, page: RoomPage): RoomPiece {
  const rect = host.getBoundingClientRect(), edge = edgeOf(host, scale);
  if (chalkLeeFramedRoom(host, scale)) return { left: rect.left, right: rect.right, ...edge };
  const foot = chalkLeePageFootAt(paper, rect.bottom - 1, scale, page);
  return { left: rect.left, right: rect.right, top: edge.top, bottom: Math.max(rect.bottom + LEAST_PX / 2 * scale, Math.min(foot, edge.bottom)) };
}

/** The space between a framed question and what follows it, where their margins run together. */
function spaceAfterFrame(host: HTMLElement): number {
  let next = host.nextElementSibling;
  while (next?.matches(".chalklee-page-gap")) next = next.nextElementSibling;
  const margin = (element: Element | null | undefined, side: "marginTop" | "marginBottom") => element ? parseFloat(getComputedStyle(element)[side]) || 0 : 0;
  return Math.max(margin(host, "marginBottom"), margin(host.querySelector(":scope > .chalklee-question-object"), "marginBottom"),
    margin(next, "marginTop"), next?.matches(".react-renderer") ? margin(next.firstElementChild, "marginTop") : 0);
}

export type RoomShape = {
  /** Where the room can be taken hold of, one piece per page it is on. */
  pieces: RoomPiece[];
  /** Its lines, and rows written on: not taken hold of, but part of it. */
  written: RoomPiece[];
  /** Where its tools stand: at the top of the whole room, its lines included. */
  top: number;
  right: number;
  /** Blank height that still fits under the question on its page, in pt. */
  blankMaxPt: number;
};

export function chalkLeeRoomShape(editor: Editor, room: ChalkLeeRoom, paper: HTMLElement, scale: number, page: RoomPage): RoomShape | null {
  const host = room.question ? editor.view.nodeDOM(room.question.pos) : null;
  const lines = room.rows ? editor.view.nodeDOM(room.rows.pos) : null;
  if (room.question && !(host instanceof HTMLElement) || room.rows && !(lines instanceof HTMLElement)) return null;
  const pieces: RoomPiece[] = [], written: RoomPiece[] = [];
  const add = (piece: RoomPiece, to = pieces) => {
    const last = to.at(-1);
    if (last && piece.top - last.bottom < 10 * scale) last.bottom = Math.max(last.bottom, piece.bottom);
    else to.push({ ...piece });
  };
  let top = Infinity, right = 0;
  if (room.rows && lines instanceof HTMLElement) {
    const rect = lines.getBoundingClientRect();
    top = rect.top; right = rect.right;
    const kept = room.rows.ruled ? room.rows.count : room.rows.written;
    Array.from(lines.querySelectorAll<HTMLElement>(".chalklee-answer-line")).forEach((row, index) => {
      const at = row.getBoundingClientRect();
      if (at.height > 0) add({ left: rect.left, right: rect.right, top: at.top, bottom: at.bottom }, index < kept ? written : pieces);
    });
    // Lines are written on: only their lower edge is taken hold of.
    if (!room.question && !pieces.length) add({ left: rect.left, right: rect.right, top: rect.bottom - 3 * scale, bottom: rect.bottom + 5 * scale });
  }
  let blankMaxPt = Infinity;
  if (host instanceof HTMLElement) {
    const framed = chalkLeeFramedRoom(host, scale), under = host.getBoundingClientRect().bottom;
    // A frame keeps its lower edge and the space after it on the page below the room, also under a group's last subquestion.
    const around = framed ? null : frameAround(host, scale), ends = around && Math.abs(around.contentEnd - under) < 1.5 * scale;
    const bottom = framed ? framed.top + under - framed.bottom + spaceAfterFrame(host) * scale
      : ends ? under + around.edge + spaceAfterFrame(host.parentElement!.closest<HTMLElement>(".node-questionGroup")!) * scale : under;
    const blank = blankUnder(host, paper, scale, page), foot = chalkLeePageFootAt(paper, (framed ? framed.top : under) - 1, scale, page);
    if (pieces.length) blank.left = Math.max(blank.left, pieces[0].left);
    add(blank);
    top = Math.min(top, blank.top);
    right ||= blank.right;
    blankMaxPt = Math.max(0, (foot - bottom) / scale * .75);
  }
  return pieces.length ? { pieces, written, top, right, blankMaxPt } : null;
}

/**
 * How far the frame of a question being worked on goes down around the blank left under it, in the paper's own px: to
 * the foot of the page at most. Rows are in the question already. A group's frame takes in what its last question leaves.
 */
export function chalkLeeFrameRoomPx(editor: Editor, question: ProseMirrorNode, host: HTMLElement): number {
  const view = chalkLeeRoomView(editor.view.dom), paper = host.closest<HTMLElement>(".chalklee-paper");
  if (view === "off" || !paper || chalkLeeFramedRoom(host, 1)) return 0;
  const { bottom } = host.getBoundingClientRect();
  let room = chalkLeeShownRoomPx(question, view);
  if (question.type.name === "questionGroup") {
    const last = question.children.find(part => part.type.name === "subQuestionList")?.lastChild, lastRoom = last ? chalkLeeShownRoomPx(last, view) : 0;
    const at = lastRoom ? host.querySelector(`[data-node-id="${CSS.escape(String(last!.attrs.id))}"]`)?.closest(".react-renderer") : null;
    // At the very end of the group its blank runs together with the group's own and the space to the next question.
    if (at && Math.abs(at.getBoundingClientRect().bottom - bottom) < 1) room = Math.max(room, lastRoom - ((parseFloat(getComputedStyle(host).marginBottom) || 0) - room));
  }
  if (!(room > 0)) return 0;
  const scale = chalkLeeElementScale(paper), page = pageOf(paper), around = frameAround(host, scale);
  if (around && around.bottom >= bottom) room = Math.min(room, (around.bottom - bottom) / scale);
  return page ? Math.max(0, Math.min(room, (chalkLeePageFootAt(paper, bottom - 1, scale, page) - bottom) / scale)) : room;
}

/** The page as the paper's own style has it. */
function pageOf(paper: HTMLElement): RoomPage & { marginTopPx: number } | null {
  const style = getComputedStyle(paper), size = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
  const heightPx = size("--chalklee-page-height"), marginTopPx = size("--chalklee-page-top-margin"), marginBottomPx = heightPx - marginTopPx - size("--chalklee-page-content-height");
  return heightPx ? { heightPx, marginTopPx, marginBottomPx } : null;
}

/**
 * The most room a question's frame has on its page, where it would run past the foot, in the paper's own px. A page
 * break after the question draws it back; at the end of the paper none does. In columns a question kept whole goes to
 * the next one, which is as much as its frame has; a group stays where it starts. Null where all of it fits.
 *
 * `own` is what is left of it for the question's own room: less than none where a group's last subquestion leaves more
 * already, whose blank the frame then closes over. A column would go on with that blank in the next one, so there it is
 * `last` that is the most the subquestion leaves.
 */
export function chalkLeeFramedRoomMaxPx(question: ProseMirrorNode, host: HTMLElement): { own: number; last?: number } | null {
  const paper = host.closest<HTMLElement>(".chalklee-paper"), page = paper && pageOf(paper);
  const scale = paper ? chalkLeeElementScale(paper) : 1, framed = chalkLeeFramedRoom(host, scale);
  if (!paper || !framed || !page) return null;
  const { frame, contentEnd, bottom, edge } = framed, around = frame.getBoundingClientRect();
  const inColumns = (paper.dataset.columnCount ?? "1") !== "1", columns = inColumns && question.type.name !== "questionGroup";
  if (columns && frame.getClientRects().length > 1) return null;
  const px = (element: Element, ...sides: ("paddingTop" | "marginTop" | "marginBottom")[]) => { const style = getComputedStyle(element); return sides.reduce((sum, side) => sum + (parseFloat(style[side]) || 0), 0); };
  const most = Math.max(0, columns
    ? page.heightPx - page.marginTopPx - page.marginBottomPx - px(host, "paddingTop") - px(frame, "marginTop", "marginBottom") - (around.height - bottom + contentEnd) / scale - 1
    : (chalkLeePageFootAt(paper, contentEnd - 1, scale, page) - contentEnd - edge) / scale);
  const view = chalkLeeRoomView(host), inside = chalkLeeLastSubquestionRoomPx(question, view);
  if (chalkLeeShownRoomPx(question, view) + inside <= most + .5) return null;
  return inColumns && inside ? { own: Math.max(0, most - inside), last: most } : { own: most - inside };
}

/** The room pointed at as it is now, with its place; null once it is gone. */
export function chalkLeePointedRoom(editor: Editor, pointed: RoomPointed): ChalkLeeRoom | null {
  const view = chalkLeeRoomView(editor.view.dom);
  if (view === "off" && pointed.target.kind === "question") return null;
  return chalkLeeRoomAt(editor.state.doc, pointed.target, view, pointed.apart);
}
