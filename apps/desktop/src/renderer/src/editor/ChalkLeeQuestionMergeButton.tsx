import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { convertSelectedFormulas, selectedFormulaPlace } from "./formulaSource";
import { Group, Sigma } from "lucide-react";
import { useRef } from "react";
import { useChalkLeeSelectionMarginPlace } from "./selectionMarginPlace";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { chalkLeeMergeQuestionsPlan, chalkLeeQuestionMergeRange } from "./questionMerging";

type Place = { left: number; top: number; reason: string | null; formulas: boolean };

/**
 * One action fits in this margin. A range of questions keeps its merge action (or
 * the reason it cannot be merged). Otherwise offer to convert selected TeX.
 */
export function ChalkLeeQuestionMergeButton({ editor, active, onNotice }: { editor: Editor; active: boolean; onNotice(message: string): void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const place = useChalkLeeSelectionMarginPlace<Place>(editor, active, rootRef, state => {
    const range = chalkLeeQuestionMergeRange(state);
    const lastNode = range?.blocks[range.blocks.length - 1];
    if (!range?.meaningful || !lastNode) {
      const at = selectedFormulaPlace(state);
      return at === null ? null : { from: at, lastFrom: at, extra: { reason: null, formulas: true } };
    }
    const plan = chalkLeeMergeQuestionsPlan(state);
    return { from: range.from, lastFrom: range.to - lastNode.nodeSize, extra: { formulas: false, reason: plan && "reason" in plan ? plan.reason : null } };
  });

  const convert = () => {
    const result = convertSelectedFormulas(editor.state);
    if (!result) return;
    editor.view.dispatch(closeHistory(result.transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.view.focus();
    onNotice(`已转换 ${result.count} 个公式，可撤销`);
  };

  const merge = () => {
    const plan = chalkLeeMergeQuestionsPlan(editor.state);
    if (!plan || !("transaction" in plan)) return;
    editor.view.dispatch(closeHistory(plan.transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.view.focus();
    dispatchChalkLeeFreeAuthoringStatus(editor.view, "questions-merged");
  };

  return <div ref={rootRef} className="chalklee-question-add chalklee-question-merge" role="group" aria-label={place?.formulas ? "公式转换" : "题目范围"}
    style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden", pointerEvents: "none" }} aria-hidden={place ? undefined : true}>
    {place?.formulas ? <button type="button" onMouseDown={event => event.preventDefault()} onClick={convert}>
      <Sigma size={15} strokeWidth={1.9} /><span>转换公式</span>
    </button> : <button type="button" disabled={Boolean(place?.reason)}
      title={place?.reason ?? "把选中的材料和题目合成一道题，题号不变，可撤销"}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => { event.preventDefault(); merge(); }}>
      <Group size={15} strokeWidth={1.9} /><span>合成一道题</span>
    </button>}
  </div>;
}
