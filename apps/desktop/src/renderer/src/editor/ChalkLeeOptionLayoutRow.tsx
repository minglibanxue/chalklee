import type { Editor } from "@tiptap/core";
import { AppSelect } from "../ui/AppSelect";
import { CHALKLEE_OPTION_LAYOUTS, chalkLeeOptionLayoutIn, chalkLeeOptionLayoutTransaction, type ChalkLeeOptionScope } from "./optionLayouts";
import { chalkLeeApplyStyle } from "./styleSteps";

/** 选项排列 for every question, for one kind's or for one question; each keeps it as its own, to be changed alone after. */
export function ChalkLeeOptionLayoutRow({ editor, scope }: { editor: Editor; scope: ChalkLeeOptionScope }) {
  const layout = chalkLeeOptionLayoutIn(editor.state.doc, scope);
  return layout === null && scope.id !== undefined ? null : <div className={`chalklee-property-row${layout === null ? " chalklee-property-count" : ""}`} data-none={layout === null ? "true" : undefined}>
    <span>选项排列</span>
    {layout === null ? <small>暂无</small> : <AppSelect className="chalklee-property-select" label="选项排列" menuWidth="fit" menuAlign="end" value={layout} valueLabel={layout === "mixed" ? "不统一" : undefined}
      options={CHALKLEE_OPTION_LAYOUTS} onChange={value => chalkLeeApplyStyle(editor, chalkLeeOptionLayoutTransaction(editor.state, scope, value))} />}
  </div>;
}
