import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Group } from "lucide-react";
import { useRef } from "react";
import { useChalkLeeSelectionMarginPlace } from "./selectionMarginPlace";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { chalkLeeMergeQuestionsPlan, chalkLeeQuestionMergeRange } from "./questionMerging";

type Place = { left: number; top: number; reason: string | null };

/**
 * 合成一道题: with material and the questions on it selected on the paper, a button in the right margin beside the
 * selection makes them one question, as a word processor shows a comment button beside selected text. It waits
 * while the selection is being dragged, and stays in view beside a selection taller than the window. Where one of
 * the questions has parts of its own the button is shown disabled, saying why.
 */
export function ChalkLeeQuestionMergeButton({ editor, active }: { editor: Editor; active: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const place = useChalkLeeSelectionMarginPlace<Place>(editor, active, rootRef, state => {
    const range = chalkLeeQuestionMergeRange(state);
    const lastNode = range?.blocks[range.blocks.length - 1];
    if (!range?.meaningful || !lastNode) return null;
    const plan = chalkLeeMergeQuestionsPlan(state);
    return { from: range.from, lastFrom: range.to - lastNode.nodeSize, extra: { reason: plan && "reason" in plan ? plan.reason : null } };
  });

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
