import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { useEffect, useId, useMemo, useRef } from "react";
import {
  CHALKLEE_ORDINARY_CATEGORY, chalkLeeCssDeclarations, chalkLeeDrawnNumberDeclarations, chalkLeeOrdinaryNumbering, type ChalkLeeCategoryNumberBadge,
  type ChalkLeeCategoryNumberLook, type ChalkLeeDesign, type ChalkLeeDesignedLook, type ChalkLeeQuestionCategory, type ChalkLeeQuestionNumbering, type ChalkLeeTextAppearance
} from "@chalklee/format";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { CHALKLEE_ANSWER_BRACKET_PLACES, CHALKLEE_ANSWER_BRACKET_WIDTH, CHALKLEE_ANSWER_BRACKET_WIDTHS, isChalkLeeAnswerBracketPlace } from "../../../shared/document/answerBracket";
import { CHALKLEE_QUESTION_NUMBERING_PRESETS, chalkLeeCurrentQuestionNumberingPreset, chalkLeeQuestionNumberingWithPreset } from "../../../shared/document/paperPresets";
import { chalkLeeQuestionNumberPaperAttributes } from "./autoNumbers";
import { CHALKLEE_SOLUTION_LABEL_LIMIT, CHALKLEE_SOLUTION_LABELS, chalkLeeSolutionLabelsSettled, chalkLeeUnsetSolutionLabels, type ChalkLeeSolutionLabelWordsPatch } from "../../../shared/document/solutionLabels";
import { CHALKLEE_NUMBER_COLUMN_MAX_PT, CHALKLEE_NUMBER_COLUMN_MIN_PT } from "@chalklee/format";
import { AppSelect } from "../ui/AppSelect";
import { ChalkLeeFontSizeSelect, ChalkLeePointsSelect } from "./ChalkLeeMeasureSelects";
import { TypeNameRow } from "./ChalkLeeBoxProperties";
import { chalkLeeBodyFontSizeLabel } from "./bodySettings";
import { ChalkLeeFaceRows, ColorRow, ToggleRow } from "./ChalkLeeWordRows";
import { useChalkLeeShownLook } from "./shownLook";

/** Answers printed in the questions are red unless a colour is chosen, as a teacher marks a paper. */
const CHALKLEE_ANSWER_IN_STEM_COLOR = "#E5484D";
import type { PartStyle } from "../../../shared/document/savedPartStyle";
import { classPartTransaction, numberPart, subNumberPart } from "./partStyles";
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeSubNumberChoice, chalkLeeSubNumbering, type SubNumberChoice } from "../../../shared/document/designedLooks";
import { chalkLeeDesignedLooksIn, chalkLeeDesignedSourceOf, chalkLeeNumberColourTransaction, chalkLeeNumberLookTransaction, chalkLeeSubNumberTransaction } from "./documentLooks";
import { chalkLeeQuestionNumberingTransaction } from "./paperElements";
import { chalkLeeCategoryNumberTransaction, chalkLeeLayoutTransaction } from "./paragraphStyleEdits";
import { chalkLeeApplyStyle } from "./styleSteps";
import { chalkLeeAutoAnswerSpaceStyle, chalkLeeAutoAnswerSpaceStyleTransaction } from "./transientAnswerSpace";

const PAPER_NUMBERS = { numberLook: null, color: null, labelColor: null };
/** Every question numbered as `numbering` says, 普通题's numbers being drawn so again where they had a look of their own. */
function paperNumbersTransaction(state: EditorState, numbering: ChalkLeeQuestionNumbering): Transaction | null {
  const first = chalkLeeQuestionNumberingTransaction(state, numbering);
  const second = chalkLeeCategoryNumberTransaction(first ? state.apply(first) : state, CHALKLEE_ORDINARY_CATEGORY, PAPER_NUMBERS);
  if (!first || !second) return first ?? second;
  for (const step of second.steps) first.step(step);
  return first;
}

/**
 * “题号” in the document properties' “样式”: the presets for every question number of the document. Pointing at one
 * shows it on the paper; choosing it is one undoable step.
 */
export function ChalkLeeQuestionNumberingStyles({ editor, numbering, css, onPreview, row = false }: {
  editor: Editor;
  /**
   * In a row titled 题号, as on 普通题's page, after its frame and before its other settings: with the ways the number
   * can be drawn as one piece, which are 普通题's alone.
   */
  row?: boolean;
  numbering: ChalkLeeQuestionNumbering | undefined;
  /** The document CSS: numbers ChalkLee AI decorated in it are none of the presets. */
  css: string | undefined;
  onPreview(numbering: ChalkLeeQuestionNumbering | null): void;
}) {
  // Nothing stays previewed once the properties are gone.
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => () => previewRef.current(null), []);
  const own = chalkLeeOrdinaryNumbering((editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles);
  const designed = chalkLeeDesignedLooksIn(editor.state, "number.1"), inUse = designed.find(look => look.current);
  const current = inUse ? inUse.id : row && own?.badge ? own.badge : chalkLeeCurrentQuestionNumberingPreset(numbering, css)?.id;
  const apply = (transaction: Transaction | null) => {
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  const pick = (next: ChalkLeeQuestionNumbering) => apply(paperNumbersTransaction(editor.state, next));
  const thumbs = CHALKLEE_QUESTION_NUMBERING_PRESETS.map(preset => ({ ...preset, numbering: chalkLeeQuestionNumberingWithPreset(preset, numbering) })).map(preset => (
        <button key={preset.id} type="button" className="chalklee-box-style-thumb" aria-pressed={current === preset.id} title={preset.name}
          onMouseEnter={() => onPreview(preset.numbering)} onMouseLeave={() => onPreview(null)}
          onFocus={() => onPreview(preset.numbering)} onBlur={() => onPreview(null)}
          onClick={() => { onPreview(null); pick(preset.numbering); }}>
          <span className="chalklee-box-style-thumb-paper" aria-hidden="true"><NumberingThumb numbering={preset.numbering} /></span>
          <small>{preset.name}</small>
        </button>
      ));
  // The numbers' colour alone, whichever look they are in: 普通题's own where they are drawn their own way.
  const colour = own || inUse ? { value: own?.color ?? numbering?.color ?? null, reset: "自动", onChange: (color: string | null) => apply(chalkLeeNumberColourTransaction(editor.state, CHALKLEE_ORDINARY_CATEGORY, color)) } : { value: numbering?.color ?? null, reset: "自动", onChange: (color: string | null) => {
    const { color: _color, ...rest } = numbering ?? {};
    pick(color ? { ...rest, color } : rest);
  } };
  const props = { category: CHALKLEE_ORDINARY_CATEGORY, ordinary: numbering, css, look: PLAIN_NUMBER };
  return <ChalkLeeLookChoices title={row ? "题号" : "样式"} detail={current ? null : "自定义"} label="题号样式" colour={colour}
    shelf={{
      name: chalkLeeNumberLookName(own?.badge) ?? CHALKLEE_QUESTION_NUMBERING_PRESETS.find(item => item.id === current)?.name ?? "题号",
      style: numberPart(editor.state, 1),
      draw: style => <NumberPaper {...props} style={style} />,
      pick: style => { onPreview(null); apply(classPartTransaction(editor.state, style, 1)); }
    }}
    documentLooks={designedNumberThumbs(props, designed, look => apply(chalkLeeNumberLookTransaction(editor.state, 1, look)))}>
    {thumbs}
    {row && classNumberThumbs({ ...props, look: inUse || !own ? PLAIN_NUMBER : own,
      onPick: badge => apply(chalkLeeNumberLookTransaction(editor.state, 1, badge)) }, inUse ? undefined : own?.badge, true)}
  </ChalkLeeLookChoices>;
}

const SUB_NUMBERS: ReadonlyArray<{ value: NonNullable<ChalkLeeQuestionNumbering["subStyle"]>; label: string }> = [{ value: "paren", label: "(1)" }, { value: "circle", label: "①" }, { value: "dot", label: "1." }];

/** The widths the numbers' column is offered in; any other the format takes can be typed. */
const NUMBER_COLUMNS_PT = [18, 24, 30, 36, 42, 48];

/** 题号宽度: how far the words of every question stand from the margin, which a number drawn as one piece fills. */
export function ChalkLeeNumberColumnRow({ editor, numbering }: { editor: Editor; numbering: ChalkLeeQuestionNumbering | undefined }) {
  return <div className="chalklee-property-row">
    <span>题号宽度</span>
    <ChalkLeePointsSelect label="题号宽度" value={numbering?.slotPt ?? null} unset="自动" sizes={NUMBER_COLUMNS_PT} min={CHALKLEE_NUMBER_COLUMN_MIN_PT} max={CHALKLEE_NUMBER_COLUMN_MAX_PT}
      onChange={slotPt => chalkLeeApplyStyle(editor, numberingWith(editor.state, { slotPt: slotPt ?? undefined }))} />
  </div>;
}

const SUB_FRAMES = [
  { value: "template", label: "跟随模板" }, { value: "none", label: "无框" },
  { value: "line", label: "线框" }, { value: "tint", label: "浅底" }
] as const;

const SUB_NUMBER_LOOKS = [
  { id: "text", name: "文字" }, { id: "disc", name: "圆形" }, { id: "rounded", name: "圆角方框" }, { id: "outline", name: "描边" }
] as const;

export const chalkLeeSubNumbersName = (numbering: ChalkLeeQuestionNumbering | undefined): string => [
  numbering?.subLook && numbering.subLook !== "text" ? SUB_NUMBER_LOOKS.find(item => item.id === numbering.subLook)?.name
    : SUB_NUMBERS.find(({ value }) => value === (numbering?.subStyle ?? "paren"))!.label,
  SUB_FRAMES.find(({ value }) => value === numbering?.subFrame)?.label,
  numbering?.subGapPt != null ? `间距 ${numbering.subGapPt} 磅` : null
].filter(Boolean).join(" ");

/** 小题号: how the parts of every question are numbered, whichever way its own number is drawn, and where they start. */
export function ChalkLeeSubNumberSettings({ editor, numbering, templateNumbering, onPreview }: {
  editor: Editor;
  numbering: ChalkLeeQuestionNumbering | undefined;
  templateNumbering?: ChalkLeeQuestionNumbering;
  onPreview?(preview: { css: string; layout: ChalkLeeEditorLayout } | null): void;
}) {
  const designed = chalkLeeDesignedLooksIn(editor.state, "subNumbers");
  const current = designed.find(item => item.current)?.id ?? numbering?.subLook ?? "text";
  const css = (editor.state.doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css;
  const palette = useMemo(() => Object.fromEntries([...chalkLeeCssDeclarations(css, [":root"])].filter(([name]) => name.startsWith("--design-"))), [css]);
  useEffect(() => () => onPreview?.(null), [onPreview]);
  const draw = (choice: SubNumberChoice) => {
    const paper = chalkLeeQuestionNumberPaperAttributes(chalkLeeSubNumbering(numbering, choice));
    const variables = typeof choice === "string" ? {} : Object.fromEntries([...chalkLeeCssDeclarations(choice.css, ["[data-chalklee-subquestions]"])].filter(([key]) => key.startsWith("--design-number-")));
    return <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
        <span className="chalklee-number-thumb chalklee-sub-number-thumb" {...paper.attributes} style={{ ...palette, ...paper.style } as React.CSSProperties}>
          <span data-chalklee-subquestions="" style={variables as React.CSSProperties}>
            {[1, 2].map(n => <span key={n} className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": n } as React.CSSProperties}>
              <span className="chalklee-question-number" /><i />
            </span>)}
          </span>
        </span>
      </span>;
  };
  const thumb = (id: string, name: string, choice: SubNumberChoice) => {
    const active = id === current;
    const preview = () => {
      if (active || !onPreview) return;
      const next = chalkLeeSubNumberChoice(chalkLeeDesignedSourceOf(editor.state), choice);
      onPreview({ css: next.css, layout: { ...editor.state.doc.attrs.runtimeLayout, questionNumbering: next.questionNumbering } });
    };
    const clear = () => onPreview?.(null);
    return <button key={id} type="button" className="chalklee-box-style-thumb chalklee-sub-number-choice" aria-pressed={active} title={name}
      onMouseEnter={preview} onMouseLeave={clear} onFocus={preview} onBlur={clear}
      onClick={() => { clear(); if (!active) chalkLeeApplyStyle(editor, chalkLeeSubNumberTransaction(editor.state, choice)); }}>
      {draw(choice)}
      <small>{name}</small>
    </button>;
  };
  const drawn = useMemo(() => chalkLeeCssDeclarations(css, ["[data-chalklee-subquestions]"]), [css]);
  const ink = drawn.get("--design-number-color"), weight = drawn.get("--design-number-weight");
  const own = weight ? (weight === "bold" || Number(weight) >= 600 ? "bold" : "normal") : numbering?.fontWeight ?? "bold";
  // Applying a template copies its settings. A missing value still uses the paper's design,
  // so keep 跟随模板 selectable when the template supplies a specific frame or gap.
  const frame = numbering?.subFrame ?? (templateNumbering?.subFrame ? "" : "template");
  const set = (patch: Partial<ChalkLeeQuestionNumbering>) => chalkLeeApplyStyle(editor, numberingWith(editor.state, patch));
  return <>
    <ChalkLeeLookChoices title="小题号" label="小题号样式" documentLooks={designed.map(item => thumb(item.id, item.name, item.look))}
      shelf={{ name: SUB_NUMBER_LOOKS.find(item => item.id === current)?.name ?? "小题号", style: subNumberPart(editor.state), draw,
        pick: style => { onPreview?.(null); chalkLeeApplyStyle(editor, chalkLeeSubNumberTransaction(editor.state, style)); } }}>
      {SUB_NUMBER_LOOKS.map(item => thumb(item.id, item.name, item.id))}
    </ChalkLeeLookChoices>
    <section className="chalklee-inspector-section" aria-label="小题">
      <div className="chalklee-property-card">
        {(!numbering?.subLook || numbering.subLook === "text") && <div className="chalklee-property-row">
          <span>写法</span>
          {/* (1) is what a paper has unless it says otherwise: back to it leaves nothing written. */}
          <AppSelect className="chalklee-property-select" label="小题号写法" menuWidth="fit" menuAlign="end" value={numbering?.subStyle ?? "paren"} options={SUB_NUMBERS}
            onChange={value => set({ subStyle: value === "paren" ? undefined : value as typeof SUB_NUMBERS[number]["value"] })} />
        </div>}
        <ToggleRow label="加粗" checked={(numbering?.subFontWeight ?? own) === "bold"} onChange={on => set({ subFontWeight: on === (own === "bold") ? undefined : on ? "bold" : "normal" })} />
        <ColorRow label="颜色" value={numbering?.subColor ?? null} shown={ink} auto={ink ? "同样式" : "同题号"} onChange={color => set({ subColor: color ?? undefined })} />
      </div>
      <header><strong>外观与间距</strong></header>
      <div className="chalklee-property-card">
        <div className="chalklee-property-row">
          <span>外框</span>
          <AppSelect className="chalklee-property-select" label="小题外框" menuWidth="fit" menuAlign="end" value={frame} placeholder="默认" options={SUB_FRAMES}
            onChange={value => set({ subFrame: value === "template" ? templateNumbering?.subFrame : value as ChalkLeeQuestionNumbering["subFrame"] })} />
        </div>
        <div className="chalklee-property-row">
          <span>小题间距</span>
          <ChalkLeePointsSelect label="小题间距" value={numbering?.subGapPt ?? null} unset="跟随模板" sizes={[0, 3, 6, 9, 12, 18, 24]} min={0} max={72}
            placeholder={templateNumbering?.subGapPt != null ? "默认" : undefined} onChange={value => set({ subGapPt: value ?? templateNumbering?.subGapPt })} />
        </div>
        <div className="chalklee-property-row">
          <span>位置</span>
          <AppSelect className="chalklee-property-select" label="小题位置" menuWidth="fit" menuAlign="end" value={numbering?.subIndent ? "stem" : "number"}
            options={[{ value: "number", label: "与题号对齐" }, { value: "stem", label: "与题干对齐" }]}
            onChange={value => set({ subIndent: value === "stem" ? true : undefined })} />
        </div>
      </div>
    </section>
  </>;
}

/** The paper's numbering with settings written, `undefined` taking one off. */
function numberingWith(state: EditorState, patch: Partial<ChalkLeeQuestionNumbering>): Transaction | null {
  const next = Object.fromEntries(Object.entries({ ...(state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.questionNumbering, ...patch }).filter(([, value]) => value !== undefined));
  return chalkLeeLayoutTransaction(state, { questionNumbering: Object.keys(next).length ? next : undefined });
}

/** 作答括号 and 括号宽度: where the bracket choice and 判断 questions are answered in is printed and the room inside it, the whole paper alike. */
export function ChalkLeeAnswerBracketRows({ editor, place, width }: { editor: Editor; place: ChalkLeeEditorLayout["answerBracket"]; width: number | undefined }) {
  const set = (change: Pick<ChalkLeeEditorLayout, "answerBracket" | "answerBracketWidth">) => chalkLeeApplyStyle(editor, chalkLeeLayoutTransaction(editor.state, change));
  const widths = [...new Set<number>([...CHALKLEE_ANSWER_BRACKET_WIDTHS, ...(width ? [width] : [])])].sort((a, b) => a - b).map(value => ({ value: String(value), label: `${value} 字` }));
  return <>
    <div className="chalklee-property-row">
      <span>作答括号</span>
      <AppSelect className="chalklee-property-select" label="作答括号" menuWidth="fit" menuAlign="end" value={place ?? "stem"}
        options={CHALKLEE_ANSWER_BRACKET_PLACES.map(({ id, name }) => ({ value: id, label: name }))}
        onChange={value => set({ answerBracket: isChalkLeeAnswerBracketPlace(value) ? value : undefined })} />
    </div>
    <div className="chalklee-property-row">
      <span>括号宽度</span>
      {/* Before the number the bracket is not the one typed, so it has no spaces of its own to follow. */}
      <AppSelect className="chalklee-property-select" label="括号宽度" menuWidth="fit" menuAlign="end" value={width ? String(width) : place === "beforeNumber" ? String(CHALKLEE_ANSWER_BRACKET_WIDTH) : "typed"}
        options={place === "beforeNumber" ? widths : [{ value: "typed", label: "按空格" }, ...widths]}
        onChange={value => set({ answerBracketWidth: value === "typed" ? undefined : Number(value) })} />
    </div>
  </>;
}

/** 选择填空答案: the answers of choices and blanks under their questions, or printed in the brackets and on the lines, and in what colour. */
export function ChalkLeeAnswersInStemRows({ editor, inStem }: { editor: Editor; inStem: ChalkLeeEditorLayout["answersInStem"] }) {
  const set = (answersInStem: ChalkLeeEditorLayout["answersInStem"]) => chalkLeeApplyStyle(editor, chalkLeeLayoutTransaction(editor.state, { answersInStem }));
  return <>
    <div className="chalklee-property-row">
      <span>选择填空答案</span>
      {/* The teacher's paper alone shows them: the student's has no answers to print. */}
      <AppSelect className="chalklee-property-select" label="选择填空答案" menuWidth="fit" menuAlign="end" value={inStem ? "stem" : "under"}
        options={[{ value: "under", label: "题目下方" }, { value: "stem", label: "填进括号和横线" }]}
        onChange={value => set(value === "stem" ? inStem ?? {} : undefined)} />
    </div>
    {inStem ? <ColorRow label="答案颜色" value={inStem.color ?? null} shown={CHALKLEE_ANSWER_IN_STEM_COLOR} reset="默认"
      onChange={color => set(color ? { ...inStem, color } : (({ color: _color, ...rest }) => rest)(inStem))} /> : null}
    {inStem ? <ToggleRow label="答案加粗" checked={inStem.fontWeight !== "normal"}
      onChange={on => set(on ? (({ fontWeight: _weight, ...rest }) => rest)(inStem) : { ...inStem, fontWeight: "normal" })} /> : null}
  </>;
}

/** The labels as printed, for the row that opens their page. */
export function chalkLeeSolutionLabelsName(labels: ChalkLeeEditorLayout["solutionLabels"], css: string | undefined): string {
  const unset = chalkLeeUnsetSolutionLabels(css);
  return `${labels?.answer ?? unset.answer}　${labels?.analysis ?? unset.analysis}`;
}

/**
 * 答案解析标签: what answers and analyses are marked with, as 解：, where the labels stand and how they are written, the
 * whole paper alike.
 */
export function ChalkLeeSolutionLabelSettings({ editor, labels, body, css }: { editor: Editor; labels: ChalkLeeEditorLayout["solutionLabels"]; body: ChalkLeeTextAppearance; css?: string }) {
  const unset = chalkLeeUnsetSolutionLabels((editor.state.doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css);
  const set = (change: Parameters<typeof chalkLeeSolutionLabelsSettled>[0]) => {
    const now = (editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.solutionLabels;
    chalkLeeApplyStyle(editor, chalkLeeLayoutTransaction(editor.state, { solutionLabels: chalkLeeSolutionLabelsSettled({ ...now, ...change }, unset) }));
  };
  const words = labels?.words ?? {};
  const setWords = (next: ChalkLeeSolutionLabelWordsPatch) => set({ words: { ...(editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.solutionLabels?.words, ...next } });
  const shown = useChalkLeeShownLook(editor, ':is([data-chalklee-region="analysis"], [data-chalklee-region="answer"], .chalklee-group-solution):not([data-label=""], [data-heading=""], .chalklee-group-solution *)', "::before");
  return <>
    <section className="chalklee-inspector-section" aria-label="标签">
      <div className="chalklee-property-card">
        {(["answer", "analysis"] as const).map(part => <TypeNameRow key={part} label={`${CHALKLEE_SOLUTION_LABELS[part]}标签`} maxLength={CHALKLEE_SOLUTION_LABEL_LIMIT}
          value={labels?.[part] ?? unset[part]} placeholder={unset[part]}
          onChange={text => set({ [part]: text })} />)}
        <div className="chalklee-property-row">
          <span>标签位置</span>
          <AppSelect className="chalklee-property-select" label="标签位置" menuWidth="fit" menuAlign="end" value={labels?.place ?? "words"}
            options={[{ value: "words", label: "与题干对齐" }, { value: "number", label: "题号下方" }, { value: "close", label: "题号下方，文字紧跟" }]} onChange={value => set({ place: value === "words" ? null : value as "number" | "close" })} />
        </div>
      </div>
    </section>
    <section className="chalklee-inspector-section" aria-label="标签文字">
      <header>
        <strong>文字</strong>
        {Object.keys(words).length ? <button type="button" className="chalklee-property-action" title="标签恢复所选样式的字体、字号和颜色" onClick={() => set({ words: null })}>恢复默认</button> : null}
      </header>
      <div className="chalklee-property-card">
        <ChalkLeeFaceRows name="标签" look={words} shown={shown} body={body} css={css} onPatch={setWords} />
        <div className="chalklee-property-row">
          <span>字号</span>
          <ChalkLeeFontSizeSelect label="标签字号" value={words.fontSizePt ?? null} unset={shown ? chalkLeeBodyFontSizeLabel(shown.sizePt) : "默认"} onChange={fontSizePt => setWords({ fontSizePt })} />
        </div>
        <ToggleRow label="加粗" checked={words.fontWeight ? words.fontWeight === "bold" : shown?.bold ?? true} onChange={on => setWords({ fontWeight: on ? "bold" : "normal" })} />
        <ColorRow label="字色" value={words.color ?? null} shown={shown?.color} auto="自动" onChange={color => setWords({ color })} />
      </div>
    </section>
  </>;
}

/** 小题答案解析: where a group's answers and analyses are printed, the whole paper alike. */
export function ChalkLeeSubquestionSolutionsRow({ editor, place }: { editor: Editor; place: ChalkLeeEditorLayout["subquestionSolutions"] }) {
  return <div className="chalklee-property-row">
    <span>小题答案解析</span>
    <AppSelect className="chalklee-property-select" label="小题答案解析" menuWidth="fit" menuAlign="end" value={place ?? "together"}
      options={[{ value: "together", label: "大题末尾" }, { value: "each", label: "各小题下方" }]}
      onChange={value => {
        const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
        if (!layout) return;
        const { subquestionSolutions: _before, ...rest } = layout;
        chalkLeeApplyStyle(editor, editor.state.tr.setDocAttribute("runtimeLayout", value === "each" ? { ...rest, subquestionSolutions: "each" as const } : rest));
      }} />
  </div>;
}

const ANSWER_SPACE_STYLES = [{ value: "blank", label: "空白" }, { value: "lines", label: "画横线" }] as const;
const ANSWER_SPACE_AMOUNTS = [{ value: "less", label: "少" }, { value: "normal", label: "适中" }, { value: "more", label: "多" }] as const;

/**
 * The room a student's paper gives worked questions, for the whole document: ruled lines or blank room, as chosen on
 * any of it on the paper, and how much, less or more than the paper reckons for each question. Named 自动 for what it
 * sets: room a question was given or printed with keeps its own.
 */
export function ChalkLeeAnswerSpaceRows({ editor, amount }: { editor: Editor; amount: ChalkLeeEditorLayout["answerSpaceAmount"] }) {
  const setAmount = (value: string) => {
    const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
    if (!layout) return;
    const { answerSpaceAmount: _was, ...rest } = layout;
    chalkLeeApplyStyle(editor, editor.state.tr.setDocAttribute("runtimeLayout", value === "less" || value === "more" ? { ...rest, answerSpaceAmount: value } : rest));
  };
  return <>
    <div className="chalklee-property-row">
      <span>自动留白</span>
      <AppSelect className="chalklee-property-select" label="自动留白" menuWidth="fit" menuAlign="end" value={chalkLeeAutoAnswerSpaceStyle(editor.state)}
        options={ANSWER_SPACE_STYLES} onChange={value => chalkLeeApplyStyle(editor, chalkLeeAutoAnswerSpaceStyleTransaction(editor.state, value === "lines" ? "lines" : "blank"))} />
    </div>
    <div className="chalklee-property-row">
      <span>自动留白多少</span>
      <AppSelect className="chalklee-property-select" label="自动留白多少" menuWidth="fit" menuAlign="end" value={amount ?? "normal"} options={ANSWER_SPACE_AMOUNTS} onChange={setAmount} />
    </div>
  </>;
}

/** The start of a question drawn with the paper's own number styles: its number, the stem as grey lines, a subquestion. */
function NumberingThumb({ numbering }: { numbering: ChalkLeeQuestionNumbering }) {
  const paper = chalkLeeQuestionNumberPaperAttributes(numbering);
  return (
    <span className="chalklee-number-thumb" {...paper.attributes} style={paper.style as React.CSSProperties}>
      <span className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 1 } as React.CSSProperties}>
        <span className="chalklee-question-number" /><i />
      </span>
      <i />
      <span data-chalklee-subquestions="">
        <span className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 1 } as React.CSSProperties}>
          <span className="chalklee-question-number" /><i />
        </span>
      </span>
    </span>
  );
}

/** How a class's numbers can be drawn: as words, or as one piece. */
const CLASS_NUMBER_LOOKS: ReadonlyArray<readonly [ChalkLeeCategoryNumberBadge | null, string]> = [
  [null, "文字"], ["filled", "色块"], ["duo", "双色"], ["slash", "斜标"], ["pill", "胶囊"], ["outline", "描边"]
];
/** What a number drawn as one piece is drawn as: 斜标; none for one in words. */
export const chalkLeeNumberLookName = (badge: ChalkLeeCategoryNumberBadge | null | undefined) => badge ? CLASS_NUMBER_LOOKS.find(([look]) => look === badge)?.[1] : undefined;
const CLASS_NUMBER_THUMB = "chalklee-class-number-thumb";
/** 普通题's number where nothing says how it is drawn: the paper's. */
const PLAIN_NUMBER: ChalkLeeCategoryNumberLook = { label: "", numberStyle: "plain", color: null, labelColor: null, brackets: false, badge: null };

interface ClassNumberLooks {
  /** The kind whose number it is, 1 (普通题) having no word before it and the paper's way of writing it. */
  category: ChalkLeeQuestionCategory;
  look: ChalkLeeCategoryNumberLook;
  /** How the paper numbers its questions, whose colour a number in words without its own takes. */
  ordinary: ChalkLeeQuestionNumbering | undefined;
  /** The document CSS, whose main and second colours a number without its own takes. */
  css: string | undefined;
  onPick(badge: ChalkLeeCategoryNumberBadge | null): void;
}

type NumberPicture = Omit<ClassNumberLooks, "onPick">;

/** Render the same sample for document, saved and preset styles, using the destination class's label. */
function NumberPaper({ category, look, ordinary, css, style }: NumberPicture & { style: PartStyle }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const paper = category === 1 ? chalkLeeQuestionNumberPaperAttributes(style.questionNumbering ?? ordinary) : null;
  const { numberLook, color, labelColor } = style.numbering ?? {};
  const root = chalkLeeCssDeclarations(css, [":root"]);
  const palette = ["--design-primary", "--design-secondary"].filter(name => root.get(name)).map(name => `${name}: ${root.get(name)}`);
  if (ordinary?.color) palette.push(`--chalklee-number-color-setting: ${ordinary.color}`);
  const { number, badge, words } = chalkLeeDrawnNumberDeclarations(category, {
    ...look, numberStyle: style.category?.numberStyle ?? look.numberStyle, words: style.category?.words ?? look.words, badge: numberLook ?? null, color: color ?? null, labelColor: labelColor ?? null,
    brackets: !numberLook && (style.category?.brackets ?? false)
  });
  const variables = [...style.css.matchAll(/(--design-number-[\w-]+)\s*:\s*([^;{}<]+)/g)].map(([, name, value]) => `${name}: ${value.trim()}`);
  const letters = [...style.css.matchAll(/::before\s*\{([^}]*)\}/g)].flatMap(([, body]) => body.match(/font-(?:family|style)\s*:[^;]+/g) ?? []);
  const scope = `.${CLASS_NUMBER_THUMB}[data-look="${id}"]`;
  const sheet = `${scope} { ${[...palette, ...number, ...variables].join("; ")}; }`
    + ` ${scope} .chalklee-question-number::before { ${[...badge, ...letters].join("; ")}; }`
    + (words.length ? ` ${scope} .chalklee-question-number::before::marker { ${words.join("; ")}; }` : "");
  return <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
    <style>{sheet}</style>
    <span className={`chalklee-number-thumb ${CLASS_NUMBER_THUMB}`} data-look={id} {...paper?.attributes} style={paper?.style as React.CSSProperties | undefined}>
      <span className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 1 } as React.CSSProperties}>
        <span className="chalklee-question-number" /><i />
      </span>
      <i />
    </span>
  </span>;
}

function classNumberThumbs({ onPick, ...props }: ClassNumberLooks, current: ChalkLeeCategoryNumberBadge | null | undefined, pieces = false) {
  const { category, look } = props;
  const looks = CLASS_NUMBER_LOOKS.filter(([badge]) => !(pieces && badge === null) && !(category === 1 && badge === "duo" && current !== "duo"));
  return looks.map(([badge, name]) => (
    <button key={badge ?? "text"} type="button" className="chalklee-box-style-thumb" aria-pressed={current === badge} title={name} onClick={() => onPick(badge)}>
      <NumberPaper {...props} style={{ for: `number.${category}`, css: "", category: { brackets: look.brackets },
        numbering: { numberLook: badge ?? undefined, color: look.color ?? undefined, labelColor: look.labelColor ?? undefined } }} />
      <small>{name}</small>
    </button>
  ));
}

function designedNumberThumbs(props: NumberPicture, looks: ReturnType<typeof chalkLeeDesignedLooksIn>, onPick: (look: ChalkLeeDesignedLook) => void) {
  return looks.map(({ id, name, look, current }) => (
    <button key={id} type="button" className="chalklee-box-style-thumb" aria-pressed={current} title={name} onClick={() => onPick(look)}>
      <NumberPaper {...props} style={look} />
      <small>{name}</small>
    </button>
  ));
}

/**
 * How a kind's numbers are drawn before the stem, as words or as one piece (色块、双色、斜标…). Each thumbnail is the
 * kind's own number (例1, 练习一; 1 for 普通题) in its colours, or the template's where it has none.
 */
export function ChalkLeeCategoryNumberLooks({ editor, onColour, designed = [], onDesigned, onSingle, ...looks }: Omit<ClassNumberLooks, "look"> & {
  editor: Editor;
  onSingle?(style: PartStyle): void;
  /** The document's own ways of drawing them, for a whole kind. */
  designed?: ReturnType<typeof chalkLeeDesignedLooksIn>;
  onDesigned?(look: ChalkLeeDesignedLook): void;
  /** None where a 普通题's number is the paper's throughout. */
  look: ChalkLeeCategoryNumberLook | null;
  onColour(color: string | null): void;
}) {
  const look = looks.look ?? PLAIN_NUMBER, inUse = designed.find(item => item.current);
  const part = numberPart(editor.state, looks.category);
  if (onSingle) {
    part.css = "";
    part.numbering = { numberLook: look.badge ?? undefined, color: look.color ?? undefined, labelColor: look.labelColor ?? undefined };
    part.category = { ...part.category, brackets: look.brackets || undefined };
  }
  return <ChalkLeeLookChoices title="题号" label="题号样式" colour={{ value: look.color, reset: "自动", onChange: onColour }}
    shelf={{
      name: chalkLeeNumberLookName(look.badge) ?? "题号", style: part,
      accepts: style => !style.css || (!onSingle && style.for === `number.${looks.category}`),
      draw: style => <NumberPaper {...looks} look={look} style={style} />,
      pick: onSingle ?? (style => chalkLeeApplyStyle(editor, classPartTransaction(editor.state, style, looks.category)))
    }}
    documentLooks={onDesigned && designedNumberThumbs({ ...looks, look }, designed, onDesigned)}>
    {classNumberThumbs({ ...looks, look: inUse ? { ...look, color: null, labelColor: null } : look }, inUse ? undefined : look.badge)}
  </ChalkLeeLookChoices>;
}
