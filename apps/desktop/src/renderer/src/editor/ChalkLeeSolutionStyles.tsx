import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { EditorState } from "@tiptap/pm/state";
import { useEffect, useReducer, useRef } from "react";
import { CHALKLEE_ORDINARY_QUESTION, chalkLeeCssDeclarations, isChalkLeeNumberedCategory, isChalkLeeOrdinaryApart, type ChalkLeeDesign, type ChalkLeeDesignedLook } from "@chalklee/format";
import {
  CHALKLEE_SOLUTION_PRESETS, chalkLeeClassSolutionPreset, chalkLeeCurrentSolutionPreset, type ChalkLeeSolutionPreset
} from "../../../shared/document/solutionPresets";
import { classPartTransaction, solutionPart } from "./partStyles";
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import { chalkLeeDesignedLooksIn, chalkLeeDesignedSolutionTransaction, chalkLeeSolutionPresetTransaction } from "./documentLooks";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeApplyStyle } from "./styleSteps";

/** The first choice of a class's labels: the document's, which are 普通题's unless those have their own. */
const FOLLOW = { id: "follow", name: "同普通题", variables: {} } as const satisfies ChalkLeeSolutionPreset;

/** An answer and an analysis in miniature, marked with a look's variables. */
const SolutionThumb = ({ variables }: { variables: Readonly<Record<string, string>> }) => <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
  <span className="chalklee-solution-thumb" style={variables as React.CSSProperties}>
    <span><b>答案</b><i /></span>
    <span><b>解析</b><i /></span>
  </span>
</span>;

/** What a kind's answers and analyses are marked with now, by its name in the choices. */
export function chalkLeeSolutionStyleName(state: EditorState, category?: number): string {
  const css = (state.doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css;
  const own = category === undefined ? "document" : chalkLeeClassSolutionPreset(css, category);
  if (own === null) return "自定义";
  if (own !== "document") return own.name;
  // 普通题 with no labels of its own has the document's, whatever else of it is set apart.
  if (category === undefined || !isChalkLeeNumberedCategory(category)) return chalkLeeCurrentSolutionPreset(css)?.name ?? chalkLeeDesignedLooksIn(state, "solutions").find(look => look.current)?.name ?? "自定义";
  return isChalkLeeOrdinaryApart((state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles) ? "默认" : FOLLOW.name;
}

/**
 * How answers and analyses are marked (标签, 红字), on a class's page under 答案 and 解析: 普通题's are the document's,
 * which every class takes; 例题 and the rest may have their own, or follow 普通题. Pointing at one shows it on the
 * paper; choosing it is one undoable step.
 */
export function ChalkLeeSolutionStyles({ editor, category, row = false }: {
  editor: Editor;
  category?: number;
  /** In a row titled 答案解析, on a class's page beside its 框 and 题号. */
  row?: boolean;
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
    : [...editor.view.dom.querySelectorAll<HTMLElement>(isChalkLeeNumberedCategory(category) ? `[data-chalklee-category="${category}"]` : CHALKLEE_ORDINARY_QUESTION)];
  const previewedOn = useRef<HTMLElement[]>([]);
  const preview = (preset: ChalkLeeSolutionPreset | null) => {
    for (const element of previewedOn.current) for (const name of previewed.current) element.style.removeProperty(name);
    previewed.current = [];
    previewedOn.current = [];
    // 同普通题 shows the document's, when that is one of the presets.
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
  // 普通题 marked its own way is none the rest follow.
  const apart = isChalkLeeOrdinaryApart((editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles);
  const nameOf = (preset: ChalkLeeSolutionPreset) => preset === FOLLOW && apart ? "默认" : preset.name;
  // The document's own look, there to go back to once another is chosen; a class's page has it as 同普通题.
  const designed = category === undefined ? chalkLeeDesignedLooksIn(editor.state, "solutions") : [];
  const putBack = (look: ChalkLeeDesignedLook) => {
    preview(null);
    chalkLeeApplyStyle(editor, chalkLeeDesignedSolutionTransaction(editor.state, look));
  };
  const ownThumbs = designed.map(({ id, name, look, current: inUse }) => (
        <button key={id} type="button" className="chalklee-box-style-thumb" aria-pressed={inUse} title={name} onClick={() => putBack(look)}>
          <SolutionThumb variables={Object.fromEntries([...chalkLeeCssDeclarations(look.css, [":root"])].filter(([key]) => key.startsWith("--design-")))} />
          <small>{name}</small>
        </button>
      ));
  const thumbs = choices.map(preset => (
        <button key={preset.id} type="button" className="chalklee-box-style-thumb" aria-pressed={current === preset.id} title={nameOf(preset)}
          onMouseEnter={() => preview(preset)} onMouseLeave={() => preview(null)}
          onFocus={() => preview(preset)} onBlur={() => preview(null)}
          onClick={() => pick(preset)}>
          <SolutionThumb variables={preset === FOLLOW ? documentPreset?.variables ?? {} : preset.variables} />
          <small>{nameOf(preset)}</small>
        </button>
      ));
  const part = solutionPart(editor.state, category);
  return <ChalkLeeLookChoices title={row ? "答案解析" : "样式"} label="答案解析标签" documentLooks={ownThumbs} shelf={part && {
    name: CHALKLEE_SOLUTION_PRESETS.find(item => item.id === part.preset)?.name ?? "答案解析", style: part,
    accepts: saved => !saved.css || category === undefined,
    draw: saved => <SolutionThumb variables={{
      ...(CHALKLEE_SOLUTION_PRESETS.find(item => item.id === saved.preset)?.variables ?? Object.fromEntries(chalkLeeCssDeclarations(saved.css, [":root"]))),
      ...saved.category?.solutionFill ? { "--design-solution-background": saved.category.solutionFill } : {}
    }} />,
    pick: saved => { preview(null); chalkLeeApplyStyle(editor, classPartTransaction(editor.state, saved, category)); }
  }}>{thumbs}</ChalkLeeLookChoices>;
}
