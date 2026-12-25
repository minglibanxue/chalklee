import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Minus, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { CHALKLEE_MAX_ANSWER_LINES } from "./answerLineKeys";
import { chalkLeeCaretBesideRoom } from "./blankRoomCaret";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { isFinger } from "./press";
import {
  CHALKLEE_ROW_SPACING, chalkLeeArrangedRoomsTransaction, chalkLeePreviousRoomPt, chalkLeeRoomAt, chalkLeeRoomDefaultTransaction, chalkLeeRoomFillTransaction, chalkLeeRoomOfHeight, chalkLeeRoomPreviewTransaction,
  chalkLeeRoomRemoveTransaction, chalkLeeRoomRowsTransaction, chalkLeeRoomRuledTransaction, chalkLeeRoomsAlike, chalkLeeRoomsBackTransaction, chalkLeeRoomsBefore, chalkLeeRoomSpacingTransaction, chalkLeeRoomsTransaction, chalkLeeSameRooms,
  chalkLeeSectionQuestionIds, chalkLeeSetRoomHeight, CHALKLEE_QUESTION_ROOM_SHOW_EVENT, type ChalkLeeRoom, type ChalkLeeRoomsBefore
} from "./questionRoom";
import { chalkLeeSubquestionRowElements, chalkLeeSubquestionRowsAbove, subquestionLines } from "./subquestionColumns";
import { chalkLeeBarOver, chalkLeePageFootAt, chalkLeePointedRoom, chalkLeeRoomOfLines, chalkLeeRoomShape, chalkLeeRoomUnder, type RoomPage, type RoomPiece, type RoomPointed } from "./questionRoomGeometry";
import { afterPaperScroll, bindPaperToolScale, chalkLeeElementScale } from "./viewport";

type Box = { left: number; top: number; width: number; height: number; clipPath?: string };
type RoomTools = { left: number; top: number; inside: boolean; together: boolean; row?: HTMLElement };
type Drawn = { pieces: Box[]; written: Box[]; grip: { left: number; top: number }; toFoot: boolean; tools: RoomTools; room: ChalkLeeRoom };
type Drag = {
  startY: number; startScroll: number; lastY: number; startPt: number; maxPt: number; previousPt: number | null;
  room: ChalkLeeRoom; moved: boolean; totalPt: number; frame: number; stop(): void;
  /** The rooms of the subquestions set side by side with it, dragged with it. */
  alike: ChalkLeeRoom[];
  before: ChalkLeeRoomsBefore;
};

/** Before the pointer resting on a room shows it, and before leaving it takes that away. */
const SHOW_AFTER_MS = 80, HIDE_AFTER_MS = 160;
/** How far the pointer moves before a press is a drag, and how near a height draws it in. */
const DRAG_FROM_PX = 3, SNAP_PX = 5;
/** Least height on screen of a room that holds its own tools. */
const TOOLS_ROOM_PX = 46;
/** Half the width of the handle on screen, and how far it stands from tools it would be under. */
const GRIP_HALF_PX = 28, GRIP_APART_PX = 8;
const centimetres = (pt: number) => (pt / 72 * 2.54).toFixed(1);
const samePointed = (a: RoomPointed | null, b: RoomPointed | null) => a?.target.id === b?.target.id && a?.target.kind === b?.target.kind && a?.apart === b?.apart;

/**
 * 留白 on the paper: pointing at the room under a question shows how far it goes and lets it be dragged higher or lower
 * from anywhere in it, the questions after it moving along. Beside it, tools draw lines over it, set how many, and take
 * it away. Lines standing elsewhere, as a composition's, have the same. Never printed.
 */
export function ChalkLeeQuestionRoomLayer({ editor, active, paperRef, page, ticked, onNotice }: {
  editor: Editor;
  active: boolean;
  paperRef: RefObject<HTMLElement | null>;
  page: RoomPage;
  /** The other questions ticked with this one (多选), which take the same height. */
  ticked(questionId: string): readonly string[];
  onNotice(message: string): void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const entry = useRef<{ row: HTMLElement; pointer: typeof pointer.current } | null>(null);
  const [pointed, setPointed] = useState<RoomPointed | null>(null);
  const [caret, setCaret] = useState<RoomPointed | null>(null);
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [deletePreview, setDeletePreview] = useState(false);
  /** The question whose room was just dragged: its height can be given to the whole section. */
  const [settledId, setSettledId] = useState<string | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const clickRef = useRef({ at: 0, id: "" });
  const pageRef = useRef(page);
  pageRef.current = page;
  const tickedRef = useRef(ticked);
  tickedRef.current = ticked;
  const showing = active ? pointed ?? caret : null;
  const showingRef = useRef(showing);
  showingRef.current = showing;

  const draw = useCallback(() => {
    const paper = paperRef.current, at = showingRef.current;
    if (!paper || !at || editor.isDestroyed) { setDrawn(null); return; }
    const room = chalkLeePointedRoom(editor, at), scale = chalkLeeElementScale(paper);
    const shape = room && chalkLeeRoomShape(editor, room, paper, scale, pageRef.current);
    if (!room || !shape) { setDrawn(null); return; }
    const origin = paper.getBoundingClientRect();
    // All subquestions share these controls. Crossing a column on the way to a button must not shift it.
    const host = room.question ? editor.view.nodeDOM(room.question.pos) : null;
    const list = host instanceof HTMLElement && host.parentElement?.matches("[data-sub-columns]") ? host.parentElement : null;
    const row = list && host instanceof HTMLElement ? chalkLeeSubquestionRowElements(list).find(parts => parts.includes(host)) : null;
    let top = shape.top, right = shape.right;
    if (row) {
      right = row.at(-1)!.getBoundingClientRect().right;
      top = Math.max(...row.map(part => {
        const lines = !room.apart && room.view === "room" ? subquestionLines(part)?.getBoundingClientRect() : null;
        return lines?.height ? lines.top : part.getBoundingClientRect().bottom;
      }));
    } else if (!room.rows && host instanceof HTMLElement) {
      const add = host.querySelector(".chalklee-question-add")?.getBoundingClientRect();
      if (add?.width) right = Math.min(right, add.left - 8);
    }
    const box = (piece: RoomPiece): Box => ({ left: (piece.left - origin.left) / scale, top: (piece.top - origin.top) / scale,
      width: (piece.right - piece.left) / scale, height: (piece.bottom - piece.top) / scale });
    // Tools standing over the room are neither covered nor pressed through it.
    const clear = (piece: RoomPiece): Box => {
      const over = chalkLeeBarOver(paper, piece);
      if (!over) return box(piece);
      const [left, right] = [over.left, over.right].map(x => `${(x - piece.left) / scale}px`), [top, bottom] = [over.top, over.bottom].map(y => `${(y - piece.top) / scale}px`);
      return { ...box(piece), clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left} ${top}, ${right} ${top}, ${right} ${bottom}, ${left} ${bottom}, ${left} ${top})` };
    };
    // The handle is in the middle of the lower edge, or beside the tools of the next question where they stand over it.
    const edge = shape.pieces.at(-1)!, middle = (edge.left + edge.right) / 2, reach = GRIP_HALF_PX + GRIP_APART_PX;
    const bar = chalkLeeBarOver(paper, { left: middle - GRIP_HALF_PX, right: middle + GRIP_HALF_PX, top: edge.bottom - 6, bottom: edge.bottom + 6 });
    const grip = !bar ? middle : bar.right + reach <= edge.right ? bar.right + reach : Math.max(edge.left, bar.left - reach);
    setDrawn({
      room, grip: { left: (grip - origin.left) / scale, top: (edge.bottom - origin.top) / scale }, pieces: shape.pieces.map(clear), written: shape.written.map(box), toFoot: room.blankPt > shape.blankMaxPt + 1,
      tools: { left: (right - origin.left) / scale, top: (top - origin.top) / scale, together: !!list, row: row?.[0],
        inside: !!row || shape.pieces.concat(shape.written).some(piece => piece.top <= shape.top + 6 * scale && piece.bottom - piece.top >= TOOLS_ROOM_PX) }
    });
  }, [editor, paperRef]);

  // Drawn after the paper is laid out, and again as it changes under it.
  useLayoutEffect(() => {
    const paper = paperRef.current;
    if (!showing || !paper) { setDrawn(null); setDeletePreview(false); return; }
    let frame = 0;
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; draw(); }); };
    draw();
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    resize?.observe(editor.view.dom);
    editor.on("transaction", schedule);
    paper.addEventListener("chalklee:pagination-change", draw);
    paper.addEventListener("chalklee:viewport-change", schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      resize?.disconnect();
      editor.off("transaction", schedule);
      paper.removeEventListener("chalklee:pagination-change", draw);
      paper.removeEventListener("chalklee:viewport-change", schedule);
    };
  }, [editor, showing?.target.id, showing?.target.kind, showing?.apart, paperRef, draw]);

  useLayoutEffect(() => rootRef.current ? bindPaperToolScale(rootRef.current, editor) : undefined, [editor, active]);

  // Measure the whole toolbar at its screen size, including optional actions. Keep it inside the editor when zoomed or panned.
  useLayoutEffect(() => {
    const tools = toolsRef.current, scroller = tools?.closest<HTMLElement>(".chalklee-editor-scroll");
    if (!tools || !scroller || !drawn) { entry.current = null; return; }
    const row = drawn.tools.row;
    if (!row) entry.current = null;
    else if (row !== entry.current?.row) entry.current = { row, pointer: pointer.current };
    // Leave the spot where the teacher first paused free for a drag, even on the last short blank.
    const avoid = entry.current?.pointer;
    const place = () => {
      const bounds = scroller.getBoundingClientRect(), scale = chalkLeeElementScale(tools);
      tools.style.maxWidth = `${Math.max(0, scroller.clientWidth - 16)}px`;
      const rect = tools.getBoundingClientRect();
      const origin = rect.left - (parseFloat(tools.style.marginLeft) || 0) * scale;
      const start = bounds.left + 8, end = bounds.left + scroller.clientWidth - 8 - rect.width;
      let left = Math.max(start, Math.min(end, origin));
      if (avoid && avoid.y >= rect.top - 6 && avoid.y <= rect.bottom + 6 && avoid.x >= left - 8 && avoid.x <= left + rect.width + 8) {
        const before = avoid.x - rect.width - GRIP_HALF_PX, after = avoid.x + GRIP_HALF_PX;
        left = before >= start ? before : Math.min(end, after);
      }
      tools.style.marginLeft = `${(left - origin) / scale}px`;
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(scroller);
    resize.observe(tools);
    scroller.addEventListener("scroll", place);
    return () => { resize.disconnect(); scroller.removeEventListener("scroll", place); };
  }, [drawn, label, settledId]);

  // The caret on answer lines keeps their tools up without the pointer.
  useEffect(() => {
    if (!active) { setCaret(null); setPointed(null); return; }
    const sync = () => {
      const { $from, to } = editor.state.selection;
      let next: RoomPointed | null = null;
      if (editor.view.hasFocus()) for (let depth = $from.depth; depth > 0; depth--) {
        if ($from.node(depth).type.name !== "answerLines") continue;
        if (to <= $from.end(depth)) next = chalkLeeRoomOfLines(editor, $from.before(depth));
        break;
      }
      setCaret(current => samePointed(current, next) ? current : next);
    };
    sync();
    editor.on("selectionUpdate", sync);
    editor.on("focus", sync);
    editor.on("blur", sync);
    return () => { editor.off("selectionUpdate", sync); editor.off("focus", sync); editor.off("blur", sync); };
  }, [editor, active]);

  useEffect(() => {
    const paper = paperRef.current;
    if (!active || !paper) return;
    let frame = 0, show: number | undefined, hide: number | undefined, waiting: RoomPointed | null = null, stopWaiting: (() => void) | undefined;
    let last: { x: number; y: number; element: Element } | null = null;
    const forget = () => { window.clearTimeout(show); stopWaiting?.(); show = undefined; stopWaiting = undefined; waiting = null; };
    /** Room just added stays pointed at until the pointer has been to it, or presses elsewhere. */
    let held = false;
    const leave = () => {
      forget();
      if (held) return;
      hide ??= window.setTimeout(() => { hide = undefined; if (!dragRef.current) setPointed(null); }, HIDE_AFTER_MS);
    };
    const stay = () => { window.clearTimeout(hide); hide = undefined; };
    const look = () => {
      frame = 0;
      if (!last || dragRef.current || editor.isDestroyed) return;
      if (rootRef.current?.contains(last.element)) { held = false; forget(); stay(); return; }
      const found = chalkLeeRoomUnder(editor, last.element, last.x, last.y, paper, chalkLeeElementScale(paper), pageRef.current);
      if (!found) { leave(); return; }
      stay();
      if (samePointed(found, waiting)) return;
      forget();
      waiting = found;
      // Not while the paper scrolls under a still pointer, nor as the pointer only crosses the room.
      show = window.setTimeout(() => { stopWaiting = afterPaperScroll(paper, () => { waiting = null; setPointed(current => samePointed(current, found) ? current : found); }); }, SHOW_AFTER_MS);
    };
    const move = (event: PointerEvent) => {
      if (isFinger(event) || dragRef.current) return;
      pointer.current = { x: event.clientX, y: event.clientY };
      if (event.buttons) { leave(); return; }
      if (!(event.target instanceof Element)) return;
      last = { x: event.clientX, y: event.clientY, element: event.target };
      if (!frame) frame = window.requestAnimationFrame(look);
    };
    // A finger has nothing to rest on: a tap on the room shows what a resting pointer does.
    const tap = (event: MouseEvent) => {
      if (!isFinger(event as PointerEvent) || !(event.target instanceof Element) || rootRef.current?.contains(event.target)) return;
      pointer.current = { x: event.clientX, y: event.clientY };
      stay();
      setPointed(chalkLeeRoomUnder(editor, event.target, event.clientX, event.clientY, paper, chalkLeeElementScale(paper), pageRef.current, true));
    };
    const added = (event: Event) => {
      const id = (event as CustomEvent<{ questionId?: string }>).detail?.questionId;
      if (!id) return;
      forget(); stay();
      held = true;
      setPointed({ target: { kind: "question", id }, apart: false });
    };
    const release = (event: PointerEvent) => {
      if (!held || event.target instanceof Element && rootRef.current?.contains(event.target)) return;
      held = false;
      setPointed(null);
    };
    const { dom } = editor.view;
    paper.addEventListener("pointermove", move);
    // A finger leaves the paper each time it is lifted.
    const left = (event: PointerEvent) => { if (!isFinger(event)) leave(); };
    paper.addEventListener("pointerleave", left);
    paper.addEventListener("click", tap, true);
    dom.addEventListener(CHALKLEE_QUESTION_ROOM_SHOW_EVENT, added);
    window.addEventListener("pointerdown", release, true);
    return () => {
      dom.removeEventListener(CHALKLEE_QUESTION_ROOM_SHOW_EVENT, added);
      window.removeEventListener("pointerdown", release, true);
      paper.removeEventListener("pointermove", move);
      paper.removeEventListener("pointerleave", left);
      paper.removeEventListener("click", tap, true);
      window.cancelAnimationFrame(frame);
      forget();
      window.clearTimeout(hide);
    };
  }, [editor, active, paperRef]);

  useEffect(() => { setSettledId(current => current === pointed?.target.id ? current : null); }, [pointed?.target.id]);
  useEffect(() => () => dragRef.current?.stop(), [editor, active]);

  const dispatch = (transaction: Transaction | null) => {
    if (!transaction) return false;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
    return true;
  };
  const change = (make: (state: EditorState, room: ChalkLeeRoom) => Transaction | null) => {
    const at = showingRef.current, room = at && chalkLeePointedRoom(editor, at);
    return room ? dispatch(chalkLeeArrangedRoomsTransaction(editor.state, room, make)) : false;
  };

  /** A press that moved nothing places the caret, on the line pressed or beside blank room; twice, the room goes back to its own height. */
  const press = (room: ChalkLeeRoom, y: number) => {
    const now = performance.now(), again = clickRef.current.id === room.target.id && now - clickRef.current.at < 400;
    clickRef.current = again ? { at: 0, id: "" } : { at: now, id: room.target.id };
    if (again) { change(chalkLeeRoomDefaultTransaction); return; }
    const { view, state } = editor;
    const lines = room.rows ? view.nodeDOM(room.rows.pos) : null;
    if (room.rows && lines instanceof HTMLElement && y < lines.getBoundingClientRect().bottom) {
      const rows = Array.from(lines.querySelectorAll(".chalklee-answer-line")), index = Math.max(0, rows.findIndex(row => row.getBoundingClientRect().bottom >= y));
      let at = room.rows.pos + 1;
      for (let row = 0; row < index; row++) at += room.rows.node.child(row).nodeSize;
      if (room.rows.ruled || room.rows.node.maybeChild(index)?.content.size) {
        view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, at + 1)));
        view.focus();
        return;
      }
    }
    chalkLeeCaretBesideRoom(editor, room);
  };

  const nameHeight = (room: ChalkLeeRoom, totalPt: number, foot: boolean, previous: boolean) => {
    const height = chalkLeeRoomOfHeight(room, totalPt);
    if (room.rows?.ruled && !height.blankPt && height.count) return `${height.count} 行`;
    if (!height.count && !height.blankPt) return "不留白";
    return foot ? "到页底" : `${centimetres(totalPt)} 厘米${previous ? "，同上一题" : ""}`;
  };

  const startDrag = (event: ReactPointerEvent<HTMLElement>, fromGrip = false) => {
    const paper = paperRef.current, at = showingRef.current;
    if (event.button !== 0 || !paper || !at || dragRef.current || editor.view.composing) return;
    // On the room itself a finger scrolls the paper; it drags by the handle.
    if (isFinger(event.nativeEvent) && !fromGrip) return;
    const room = chalkLeePointedRoom(editor, at), scale = chalkLeeElementScale(paper);
    const shape = room && chalkLeeRoomShape(editor, room, paper, scale, pageRef.current);
    if (!room || !shape) return;
    event.preventDefault();
    event.stopPropagation();
    const scroller = paper.closest<HTMLElement>(".chalklee-editor-scroll");
    const rowsPt = room.totalPt - room.blankPt;
    // Room past the foot of the page is not on the paper: the drag begins from what shows.
    // Rows of subquestions above this one on the page grow with it, so its foot moves by as many times the height.
    const host = room.question ? editor.view.nodeDOM(room.question.pos) : null;
    const steps = host instanceof HTMLElement ? chalkLeeSubquestionRowsAbove(host, chalkLeePageFootAt(paper, host.getBoundingClientRect().bottom - 1, scale, pageRef.current) - pageRef.current.heightPx * scale) : 1;
    const maxPt = !room.question || room.rows?.fill ? Infinity : rowsPt + Math.floor((steps === 1 ? shape.blankMaxPt : room.blankPt + Math.max(0, shape.blankMaxPt - room.blankPt) / steps) * 2) / 2;
    const totalPt = Math.min(room.totalPt, maxPt);
    const alike = chalkLeeRoomsAlike(editor.state.doc, room);
    const drag: Drag = {
      startY: event.clientY, startScroll: scroller?.scrollTop ?? 0, lastY: event.clientY, startPt: totalPt, maxPt,
      previousPt: room.question ? chalkLeePreviousRoomPt(editor.state.doc, room.target.id, room.view) : null,
      room, alike, before: chalkLeeRoomsBefore(editor.state, [room, ...alike]), moved: false, totalPt: room.totalPt, frame: 0, stop: () => finish(false)
    };
    dragRef.current = drag;
    const step = () => {
      drag.frame = 0;
      if (dragRef.current !== drag || editor.isDestroyed) return;
      if (scroller) {
        const view = scroller.getBoundingClientRect(), over = drag.lastY > view.bottom - 28 ? 1 : drag.lastY < view.top + 28 ? -1 : 0;
        if (over) { scroller.scrollTop += over * 9; drag.frame = window.requestAnimationFrame(step); }
      }
      const scale = chalkLeeElementScale(paper), near = SNAP_PX / scale * .75;
      const moved = (drag.lastY - drag.startY + (scroller?.scrollTop ?? 0) - drag.startScroll) / steps;
      let total = Math.max(0, drag.startPt + moved / scale * .75);
      const foot = total >= drag.maxPt - near;
      const previous = !foot && drag.previousPt !== null && Math.abs(total - drag.previousPt) <= near;
      total = foot ? drag.maxPt : previous ? drag.previousPt! : total <= near ? 0 : Math.round(total * 2) / 2;
      setLabel(nameHeight(room, total, foot, previous));
      drag.totalPt = total;
      const preview = chalkLeeRoomsTransaction(editor.state, [room, ...drag.alike], (state, before) => chalkLeeRoomPreviewTransaction(state, before, total));
      if (preview) editor.view.dispatch(preview);
    };
    const move = (next: PointerEvent) => {
      drag.lastY = next.clientY;
      if (!drag.moved && Math.abs(next.clientY - drag.startY) < DRAG_FROM_PX) return;
      if (!drag.moved) { drag.moved = true; setPointed(at); }
      if (!drag.frame) drag.frame = window.requestAnimationFrame(step);
    };
    const up = (next: PointerEvent) => {
      if (drag.moved) { window.cancelAnimationFrame(drag.frame); drag.lastY = next.clientY; step(); }
      finish(true);
      if (!drag.moved) press(room, next.clientY);
    };
    const cancel = () => finish(false);
    const key = (next: KeyboardEvent) => { if (next.key === "Escape") { next.preventDefault(); next.stopPropagation(); finish(false); } };
    function finish(keep: boolean) {
      if (dragRef.current !== drag) return;
      dragRef.current = null;
      window.cancelAnimationFrame(drag.frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      setLabel(null);
      if (!drag.moved || editor.isDestroyed) return;
      // The previews were no edits: the room goes back as it was, and the height it has now is one step to undo.
      const { room, alike } = drag, restore = chalkLeeRoomsBackTransaction(editor.state, drag.before);
      if (restore) editor.view.dispatch(restore);
      const now = keep && chalkLeeRoomAt(editor.state.doc, room.target, room.view, room.apart);
      if (!now) return;
      const transaction = chalkLeeSetRoomHeight(editor.state.tr, now, drag.totalPt);
      const others = room.question ? tickedRef.current(room.target.id) : [];
      chalkLeeSameRooms(transaction, [...others, ...alike.map(other => other.target.id)], drag.totalPt, room.view);
      if (transaction.docChanged && dispatch(transaction)) {
        if (others.length) onNotice(`选中的 ${others.length + 1} 道题留白已设成一样；可撤销`);
        else if (room.question) setSettledId(room.target.id);
      }
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    setPointed(at);
  };

  const keep = (event: ReactMouseEvent) => event.preventDefault();
  const room = drawn?.room, rows = room?.rows ?? null, dragging = label !== null;
  const edge = drawn?.pieces.at(-1);
  const least = CHALKLEE_ROW_SPACING.least, most = CHALKLEE_ROW_SPACING.most;
  const sectionIds = room?.question && settledId === room.target.id ? chalkLeeSectionQuestionIds(editor.state.doc, room.target.id) : [];
  const canRule = Boolean(rows || room?.view === "room" && room.question?.node.type.name === "question" && !room.apart);
  const tools = drawn && room && !dragging && room.totalPt > 0;
  const bare = !dragging && !room?.blankPt && (!rows || rows.ruled);
  return <div ref={rootRef} className="chalklee-question-room" data-removing={deletePreview || undefined}>
    {drawn && room ? <>
      {drawn.written.map((piece, index) => <div key={`written-${index}`} className="chalklee-question-room-area" data-written="" style={piece} />)}
      {drawn.pieces.map((piece, index) => <div key={index} className="chalklee-question-room-area" data-bare={bare || undefined} style={piece} onPointerDown={event => startDrag(event)} />)}
      {edge ? <div className="chalklee-question-room-grip" style={drawn.grip} role="separator" aria-orientation="horizontal"
        aria-label="拖动调整留白" title={dragging ? undefined : "拖动调整留白，双击恢复默认"} onPointerDown={event => startDrag(event, true)}><i /></div> : null}
      {edge && dragging ? <div className="chalklee-question-room-label" style={drawn.grip} role="status">{label}</div> : null}
      {tools ? <div ref={toolsRef} className="chalklee-question-room-tools" data-inside={drawn.tools.inside || undefined} style={{ left: drawn.tools.left, top: drawn.tools.top }} role="toolbar" aria-label="留白" onMouseDown={keep}>
        {drawn.tools.together ? <span title="本题的所有小题一起调整">全部小题</span> : null}
        {rows?.ruled ? null : <span>{drawn.toFoot ? "到页底" : `${centimetres(room.totalPt)} 厘米`}</span>}
        {canRule ? <button type="button" className="chalklee-question-room-word" aria-pressed={Boolean(rows?.ruled)}
          onClick={() => {
            const auto = rows?.auto, ruled = !rows?.ruled;
            if (change((state, current) => chalkLeeRoomRuledTransaction(state, current, ruled)) && auto) dispatchChalkLeeFreeAuthoringStatus(editor.view, "answer-space-styled", ruled ? "画横线" : "不画横线");
          }}>画横线</button> : null}
        {rows?.ruled || rows && !room.question ? <>
          <i aria-hidden="true" />
          <button type="button" aria-label="减少一行" title="减少一行" disabled={rows.count <= Math.max(1, rows.written)} onClick={() => change((state, current) => chalkLeeRoomRowsTransaction(state, current, -1))}><Minus size={15} strokeWidth={1.9} /></button>
          <span>{rows.count} 行</span>
          <button type="button" aria-label="增加一行" title="增加一行" disabled={rows.count >= CHALKLEE_MAX_ANSWER_LINES} onClick={() => change((state, current) => chalkLeeRoomRowsTransaction(state, current, 1))}><Plus size={15} strokeWidth={1.9} /></button>
          {rows.ruled && room.question && !rows.fill && room.blankPt >= rows.spacingPt ? <button type="button" className="chalklee-question-room-word" title="横线画满整块留白" onClick={() => change(chalkLeeRoomFillTransaction)}>铺满</button> : null}
          <i aria-hidden="true" />
          <button type="button" aria-label="缩小行距" title="缩小行距" disabled={rows.spacingPt <= least} onClick={() => change((state, current) => chalkLeeRoomSpacingTransaction(state, current, -1))}><Minus size={15} strokeWidth={1.9} /></button>
          <span title={`行距 ${rows.spacingPt} 磅`}>行距 {rows.spacingPt}</span>
          <button type="button" aria-label="加大行距" title="加大行距" disabled={rows.spacingPt >= most} onClick={() => change((state, current) => chalkLeeRoomSpacingTransaction(state, current, 1))}><Plus size={15} strokeWidth={1.9} /></button>
        </> : null}
        {sectionIds.length ? <>
          <i aria-hidden="true" />
          <button type="button" className="chalklee-question-room-word" title="本大题的题都留这么高" onClick={() => {
            if (!change((state, current) => { const tr = chalkLeeSameRooms(state.tr, sectionIds, current.totalPt, current.view); return tr.docChanged ? tr : null; })) { setSettledId(null); return; }
            setSettledId(null);
            onNotice(`本大题 ${sectionIds.length + 1} 道题留白已设成一样；可撤销`);
          }}>本大题都这样</button>
        </> : null}
        <i aria-hidden="true" />
        <button type="button" className="chalklee-question-room-delete" aria-label="删除留白" title={drawn.tools.together ? "删除全部小题的留白（可撤销）" : "删除留白（可撤销）"}
          onMouseEnter={() => setDeletePreview(true)} onMouseLeave={() => setDeletePreview(false)}
          onFocus={() => setDeletePreview(true)} onBlur={() => setDeletePreview(false)}
          onClick={() => {
            setDeletePreview(false);
            if (change(chalkLeeRoomRemoveTransaction)) dispatchChalkLeeFreeAuthoringStatus(editor.view, "part-deleted", "留白");
          }}><Trash2 size={15} strokeWidth={1.9} /></button>
      </div> : null}
    </> : null}
    {dragging ? createPortal(<div className="chalklee-question-room-dragging" aria-hidden="true" />, document.body) : null}
  </div>;
}
