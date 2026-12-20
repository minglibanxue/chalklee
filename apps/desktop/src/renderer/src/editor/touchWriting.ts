import type { Editor } from "@tiptap/core";
import { useEffect } from "react";
import { isTouchBrowser } from "../app/touchScreen";
import { isFinger } from "./press";
import { chalkLeePressOnQuestionNumber } from "./questionDrag";

const TAP_MS = 500, TAP_SLOP_PX = 10;
/** Taken by a tap as they are, never written in. */
const NOT_WORDS = "[contenteditable='false'], button, input, textarea, select, img, svg";

/** Whether the place tapped is the one picked already: the question with the frame, or the line with the caret. */
export function holdsTap(editor: Editor, target: Element | null, placed: boolean, x: number, y: number) {
  const dom = editor.view.dom as HTMLElement;
  if (!target || !dom.contains(target) || !editor.isEditable) return false;
  const apart = target.closest(NOT_WORDS);
  if (apart && dom.contains(apart)) return false;
  const question = target.closest<HTMLElement>(".chalklee-question-object");
  // Its number and its margin take the whole question.
  if (question && dom.contains(question)) return target !== question && question.matches(".is-editing, .selected") && !chalkLeePressOnQuestionNumber(question, target, x, y);
  const { $from } = editor.state.selection;
  const line = placed && $from.depth ? editor.view.nodeDOM($from.before()) : null;
  return Boolean(line?.contains(target));
}

/**
 * On a touch screen a tap picks: the question takes its frame and buttons and the caret goes in, with no keyboard over
 * half the paper. A tap on what is already picked is to write there and brings the keyboard, which stays, wherever the
 * caret goes, until it is put away. A keyboard attached to the tablet types at once either way.
 */
export function touchWriting(editor: Editor, scroller: HTMLElement): () => void {
  const dom = editor.view.dom as HTMLElement;
  let writing = false, placed = false;
  let press: { id: number; x: number; y: number; at: number; held: boolean } | null = null;
  const write = (on: boolean) => {
    writing = on;
    if (on) dom.removeAttribute("inputmode");
    else dom.setAttribute("inputmode", "none");
  };
  const down = (event: PointerEvent) => {
    press = null;
    if (!isFinger(event)) { write(true); return; }
    if (event.isPrimary) press = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, held: holdsTap(editor, event.target as Element | null, placed, event.clientX, event.clientY) };
  };
  const up = (event: PointerEvent) => {
    const from = press;
    press = null;
    if (!from?.held || from.id !== event.pointerId || event.timeStamp - from.at > TAP_MS || Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP_SLOP_PX) return;
    write(true);
  };
  const cancel = () => { press = null; };
  const focus = () => { placed = true; };
  const blur = () => write(false);
  // The paper ends above the keyboard once it is open; the line being written moves up with it.
  const visible = window.visualViewport;
  const reveal = () => requestAnimationFrame(() => {
    if (!writing || editor.isDestroyed || !editor.view.hasFocus()) return;
    const caret = editor.view.coordsAtPos(editor.state.selection.head), pane = scroller.getBoundingClientRect();
    const below = caret.bottom + 56 - pane.bottom;
    if (below > 0) scroller.scrollTop += below;
  });
  write(false);
  dom.addEventListener("pointerdown", down, true);
  dom.addEventListener("pointerup", up, true);
  dom.addEventListener("pointercancel", cancel, true);
  dom.addEventListener("focus", focus);
  dom.addEventListener("blur", blur);
  visible?.addEventListener("resize", reveal);
  return () => {
    dom.removeAttribute("inputmode");
    dom.removeEventListener("pointerdown", down, true);
    dom.removeEventListener("pointerup", up, true);
    dom.removeEventListener("pointercancel", cancel, true);
    dom.removeEventListener("focus", focus);
    dom.removeEventListener("blur", blur);
    visible?.removeEventListener("resize", reveal);
  };
}

export function useTouchWriting(editor: Editor | null, scroller: () => HTMLElement | null) {
  useEffect(() => {
    const pane = scroller();
    if (!editor || editor.isDestroyed || !pane || !isTouchBrowser()) return;
    return touchWriting(editor, pane);
  }, [editor]);
}
