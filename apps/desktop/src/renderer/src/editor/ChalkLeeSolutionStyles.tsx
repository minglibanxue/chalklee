import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { useEffect, useReducer, useRef } from "react";
import type { ChalkLeeDesign } from "@chalklee/format";
import {
  CHALKLEE_SOLUTION_PRESETS, chalkLeeClassSolutionPreset, chalkLeeCurrentSolutionPreset, type ChalkLeeSolutionPreset
} from "../../../shared/document/solutionPresets";
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import { chalkLeeSolutionPresetTransaction } from "./documentLooks";

/** The first choice of a class's labels: as 一类题's, the document's. */
const FOLLOW = { id: "follow", name: "跟一类题", variables: {} } as const satisfies ChalkLeeSolutionPreset;

/**
 * How answers and analyses are marked (标签, 红字), on a class's page under 答案 and 解析: 一类题's are the document's,
 * which every class takes; 二类题 and the rest may have their own, or follow 一类题. Pointing at one shows it on the
 * paper; choosing it is one undoable step.
 */
export function ChalkLeeSolutionStyles({ editor, category, row = false, title }: {
  editor: Editor;
  category?: number;
  /** In a row titled 标签, as on the page of a class's answers, where they come before the part's other settings. */
  row?: boolean;
  /** The row's title, for a class's page: 答案解析, beside its 框 and 题号. */
  title?: string;
}) {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    editor.on("transaction", refresh);
    return () => { editor.off("transaction", refresh); };
  }, [editor]);
  const previewed = useRef<string[]>([]);
  const paper = () => editor.view.dom.closest<HTMLElement>(".chalklee-paper");
  const design = editor.state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const documentPreset = chalkLeeCurrentSolutionPreset(design?.css);
  // A class's questions, or the paper for the document's.
  const targets = () => category === undefined ? [paper()].filter(Boolean) as HTMLElement[]
    : [...editor.view.dom.querySelectorAll<HTMLElement>(`[data-chalklee-category="${category}"]`)];
  const previewedOn = useRef<HTMLElement[]>([]);
  const preview = (preset: ChalkLeeSolutionPreset | null) => {
    for (const element of previewedOn.current) for (const name of previewed.current) element.style.removeProperty(name);
    previewed.current = [];
    previewedOn.current = [];
    // 跟一类题 shows the document's, when that is one of the presets.
    const shown = preset === FOLLOW ? documentPreset : preset;
    if (!shown) return;
    // Every variable a preset can set, so a preview of 标准 also clears the document's own.
    const names = [...new Set(CHALKLEE_SOLUTION_PRESETS.flatMap(item => Object.keys(item.variables)))];
    previewedOn.current = targets();
    for (const element of previewedOn.current) for (const name of names) element.style.setProperty(name, shown.variables[name] ?? "initial");
    previewed.current = names;
  };
  // Nothing stays previewed once the properties are gone.
  const previewRef = useRef(preview);
  previewRef.current = preview;
  useEffect(() => () => previewRef.current(null), []);
  const own = category === undefined ? null : chalkLeeClassSolutionPreset(design?.css, category);
  const current = own === null ? documentPreset?.id : own === "document" ? FOLLOW.id : own.id;
  const choices: readonly ChalkLeeSolutionPreset[] = category === undefined ? CHALKLEE_SOLUTION_PRESETS : [FOLLOW, ...CHALKLEE_SOLUTION_PRESETS];
  const pick = (preset: ChalkLeeSolutionPreset) => {
    preview(null);
    const transaction = chalkLeeSolutionPresetTransaction(editor.state, preset === FOLLOW ? null : preset, category);
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  const thumbs = choices.map(preset => (
        <button key={preset.id} type="button" className="chalklee-box-style-thumb" aria-pressed={current === preset.id} title={preset.name}
          onMouseEnter={() => preview(preset)} onMouseLeave={() => preview(null)}
          onFocus={() => preview(preset)} onBlur={() => preview(null)}
          onClick={() => pick(preset)}>
          <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
            <span className="chalklee-solution-thumb" style={(preset === FOLLOW ? documentPreset?.variables ?? {} : preset.variables) as React.CSSProperties}>
              <span><b>答案</b><i /></span>
              <span><b>解析</b><i /></span>
            </span>
          </span>
          <small>{preset.name}</small>
        </button>
      ));
  return row ? <ChalkLeeLookChoices title={title ?? "标签"} detail={title ? null : "答案、解析一起"} label="答案解析标签" current={current ?? ""}>{thumbs}</ChalkLeeLookChoices>
    : <div className="chalklee-box-style-thumbs chalklee-solution-styles" role="group" aria-label="答案解析标签">{thumbs}</div>;
}
