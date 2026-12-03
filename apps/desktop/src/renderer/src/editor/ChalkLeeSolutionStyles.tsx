import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { useEffect, useReducer, useRef } from "react";
import type { ChalkLeeDesign } from "@chalklee/format";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeCurrentSolutionPreset, type ChalkLeeSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeSolutionPresetTransaction } from "./documentLooks";

/**
 * “答案解析” in the document properties' “样式”: the look of every answer and analysis of the document. Pointing at
 * one shows it on the paper; choosing it is one undoable step.
 */
export function ChalkLeeSolutionStyles({ editor }: { editor: Editor }) {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    editor.on("transaction", refresh);
    return () => { editor.off("transaction", refresh); };
  }, [editor]);
  const previewed = useRef<string[]>([]);
  const paper = () => editor.view.dom.closest<HTMLElement>(".chalklee-paper");
  const preview = (preset: ChalkLeeSolutionPreset | null) => {
    const element = paper();
    for (const name of previewed.current) element?.style.removeProperty(name);
    previewed.current = [];
    if (!preset || !element) return;
    // Every variable a preset can set, so a preview of 标准 also clears the document's own.
    const names = new Set(CHALKLEE_SOLUTION_PRESETS.flatMap(item => Object.keys(item.variables)));
    for (const name of names) element.style.setProperty(name, preset.variables[name] ?? "initial");
    previewed.current = [...names];
  };
  // Nothing stays previewed once the properties are gone.
  const previewRef = useRef(preview);
  previewRef.current = preview;
  useEffect(() => () => previewRef.current(null), []);
  const current = chalkLeeCurrentSolutionPreset((editor.state.doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css)?.id;
  const pick = (preset: ChalkLeeSolutionPreset) => {
    preview(null);
    const transaction = chalkLeeSolutionPresetTransaction(editor.state, preset);
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  return (
    <div className="chalklee-box-style-thumbs chalklee-solution-styles" role="group" aria-label="答案解析样式">
      {CHALKLEE_SOLUTION_PRESETS.map(preset => (
        <button key={preset.id} type="button" className="chalklee-box-style-thumb" aria-pressed={current === preset.id} title={preset.name}
          onMouseEnter={() => preview(preset)} onMouseLeave={() => preview(null)}
          onFocus={() => preview(preset)} onBlur={() => preview(null)}
          onClick={() => pick(preset)}>
          <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
            <span className="chalklee-solution-thumb" style={preset.variables as React.CSSProperties}>
              <span><b>答案</b><i /></span>
              <span><b>解析</b><i /></span>
            </span>
          </span>
          <small>{preset.name}</small>
        </button>
      ))}
    </div>
  );
}
