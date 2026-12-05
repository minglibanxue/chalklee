import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Group } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { chalkLeeMergeQuestionsPlan, chalkLeeQuestionMergeRange } from "./questionMerging";

type Place = { left: number; top: number; reason: string | null };

/** Room kept between the button and the edge of the visible paper, and the button's own height. */
const INSET = 8, HEIGHT = 32;

/**
 * 合成一道题: with material and the questions on it selected on the paper, a button in the right margin beside the
 * selection makes them one question, as a word processor shows a comment button beside selected text. It waits
 * while the selection is being dragged, and stays in view beside a selection taller than the window. Where one of
 * the questions has parts of its own the button is shown disabled, saying why.
 */
export function ChalkLeeQuestionMergeButton({ editor, active }: { editor: Editor; active: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);

  useEffect(() => {
    const root = rootRef.current, shell = root?.parentElement;
    if (!root || !shell || !active) { setPlace(null); return; }
    const scroller = shell.querySelector<HTMLElement>(".chalklee-editor-scroll");
    let frame = 0, dragging = false;
    const measure = () => {
      frame = 0;
      const range = !dragging && editor.isEditable && !editor.isDestroyed ? chalkLeeQuestionMergeRange(editor.state) : null;
      const first = range?.meaningful ? editor.view.nodeDOM(range.from) : null;
      const lastNode = range?.blocks[range.blocks.length - 1];
      const last = range && lastNode ? editor.view.nodeDOM(range.to - lastNode.nodeSize) : null;
      if (!range || !(first instanceof HTMLElement) || !(last instanceof HTMLElement)) { setPlace(current => current && null); return; }
      const bounds = shell.getBoundingClientRect(), view = (scroller ?? shell).getBoundingClientRect();
      const top = first.getBoundingClientRect().top, bottom = last.getBoundingClientRect().bottom;
      const lowest = Math.min(bottom, view.bottom - INSET) - HEIGHT;
      const shown = Math.min(Math.max(top, view.top + INSET), lowest);
      if (bottom < view.top + INSET || top > view.bottom - INSET) { setPlace(current => current && null); return; }
      const plan = chalkLeeMergeQuestionsPlan(editor.state);
      // In the margin beside the text, or as far right as the pane lets it be seen whole.
      const width = root.offsetWidth || 120;
      const next = {
        left: Math.round(Math.min(editor.view.dom.getBoundingClientRect().right - bounds.left + 14, shell.clientWidth - width - INSET)),
        top: Math.round(shown - bounds.top),
        reason: plan && "reason" in plan ? plan.reason : null
      };
      setPlace(current => current && current.left === next.left && current.top === next.top && current.reason === next.reason ? current : next);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    const down = (event: MouseEvent) => { if (event.button === 0) { dragging = true; setPlace(current => current && null); } };
    const up = () => { if (dragging) { dragging = false; schedule(); } };
    const dom = editor.view.dom;
    dom.addEventListener("mousedown", down);
    window.addEventListener("mouseup", up, true);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    editor.on("selectionUpdate", schedule);
    editor.on("transaction", schedule);
    schedule();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      dom.removeEventListener("mousedown", down);
      window.removeEventListener("mouseup", up, true);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      editor.off("selectionUpdate", schedule);
      editor.off("transaction", schedule);
    };
  }, [editor, active]);

  const merge = () => {
    const plan = chalkLeeMergeQuestionsPlan(editor.state);
    if (!plan || !("transaction" in plan)) return;
    editor.view.dispatch(closeHistory(plan.transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.view.focus();
    dispatchChalkLeeFreeAuthoringStatus(editor.view, "questions-merged");
  };

  return <div ref={rootRef} className="chalklee-question-add chalklee-question-merge" role="group" aria-label="题目范围"
    style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden", pointerEvents: "none" }} aria-hidden={place ? undefined : true}>
    <button type="button" disabled={Boolean(place?.reason)}
      title={place?.reason ?? "把选中的材料和题目合成一道题，题号不变，可撤销"}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => { event.preventDefault(); merge(); }}>
      <Group size={13} strokeWidth={2.2} /><span>合成一道题</span>
    </button>
  </div>;
}
