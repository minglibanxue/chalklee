import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { useEffect, useMemo, useRef } from "react";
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
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeDesignedLooksIn, chalkLeeNumberColourTransaction, chalkLeeNumberLookTransaction } from "./documentLooks";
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
  const thumbs = CHALKLEE_QUESTION_NUMBERING_PRESETS.map(preset => ({ ...preset, numbering: chalkLeeQuestionNumberingWithPreset(preset, numbering, css) })).map(preset => (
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
  return row ? <ChalkLeeLookChoices title="题号" detail={current ? null : "自定义"} label="题号样式" current={current ?? ""} colour={colour}>
    <DesignedNumberThumbs looks={designed} category={CHALKLEE_ORDINARY_CATEGORY} look={PLAIN_NUMBER} ordinary={numbering} css={css} onPick={look => apply(chalkLeeNumberLookTransaction(editor.state, CHALKLEE_ORDINARY_CATEGORY, look))} />
    {thumbs}
    <ClassNumberThumbs look={inUse || !own ? PLAIN_NUMBER : own} category={CHALKLEE_ORDINARY_CATEGORY} ordinary={numbering} css={css} current={inUse ? undefined : own?.badge} pieces
      onPick={badge => apply(chalkLeeNumberLookTransaction(editor.state, CHALKLEE_ORDINARY_CATEGORY, badge))} />
  </ChalkLeeLookChoices>
    : <div className="chalklee-box-style-thumbs chalklee-question-numbering-styles" role="group" aria-label="题号样式">{thumbs}</div>;
}

const SUB_NUMBERS: ReadonlyArray<{ value: NonNullable<ChalkLeeQuestionNumbering["subStyle"]>; label: string }> = [{ value: "paren", label: "(1)" }, { value: "circle", label: "①" }, { value: "dot", label: "1." }];

/** 小题号: how the parts of every question are numbered, whichever way its own number is drawn. */
export function ChalkLeeSubNumberRow({ editor, numbering }: { editor: Editor; numbering: ChalkLeeQuestionNumbering | undefined }) {
  return <div className="chalklee-property-row">
    <span>小题号</span>
    <AppSelect className="chalklee-property-select" label="小题号" menuWidth="fit" menuAlign="end" value={numbering?.subStyle ?? "paren"} options={SUB_NUMBERS}
      onChange={value => {
        const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
        if (!layout) return;
        // (1) is what a paper has unless it says otherwise: back to it leaves nothing written.
        const { questionNumbering, ...rest } = layout, { subStyle: _before, ...own } = questionNumbering ?? {};
        const next = value === "paren" ? own : { ...own, subStyle: value as typeof SUB_NUMBERS[number]["value"] };
        chalkLeeApplyStyle(editor, editor.state.tr.setDocAttribute("runtimeLayout", Object.keys(next).length ? { ...rest, questionNumbering: next } : rest));
      }} />
  </div>;
}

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

/** 小题号加粗: (1) as bold as the questions' numbers unless it says otherwise. */
export function ChalkLeeSubNumberWeightRow({ editor, numbering }: { editor: Editor; numbering: ChalkLeeQuestionNumbering | undefined }) {
  const own = numbering?.fontWeight ?? "bold";
  return <ToggleRow label="小题号加粗" checked={(numbering?.subFontWeight ?? own) === "bold"}
    onChange={on => chalkLeeApplyStyle(editor, numberingWith(editor.state, { subFontWeight: on === (own === "bold") ? undefined : on ? "bold" : "normal" }))} />;
}

/** 小题位置: whether subquestions start under the number or under the words of the question they are in. */
export function ChalkLeeSubIndentRow({ editor, numbering }: { editor: Editor; numbering: ChalkLeeQuestionNumbering | undefined }) {
  return <div className="chalklee-property-row">
    <span>小题位置</span>
    <AppSelect className="chalklee-property-select" label="小题位置" menuWidth="fit" menuAlign="end" value={numbering?.subIndent ? "stem" : "number"}
      options={[{ value: "number", label: "与题号对齐" }, { value: "stem", label: "与题干对齐" }]}
      onChange={value => chalkLeeApplyStyle(editor, numberingWith(editor.state, { subIndent: value === "stem" ? true : undefined }))} />
  </div>;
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
            options={[{ value: "words", label: "与题干对齐" }, { value: "number", label: "题号下方" }]} onChange={value => set({ place: value === "number" ? "number" : null })} />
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

/** The ways a class's number can be drawn, small; `pieces`, only those drawing it as one piece. */
function ClassNumberThumbs({ category, look, ordinary, css, current, pieces = false, onPick }: ClassNumberLooks & { current: ChalkLeeCategoryNumberBadge | null | undefined; pieces?: boolean }) {
  // 双色 sets the words apart from the number: with no words it is 描边.
  const looks = CLASS_NUMBER_LOOKS.filter(([badge]) => !(pieces && badge === null) && !(category === CHALKLEE_ORDINARY_CATEGORY && badge === "duo" && current !== "duo"));
  const sheet = useMemo(() => {
    const root = chalkLeeCssDeclarations(css, [":root"]);
    const palette = ["--design-primary", "--design-secondary"].filter(name => root.get(name)).map(name => `${name}: ${root.get(name)}`);
    const { color } = ordinary ?? {};
    if (color) palette.push(`--chalklee-number-color-setting: ${color}`);
    return CLASS_NUMBER_LOOKS.map(([badge]) => {
      const { number, badge: piece, words } = chalkLeeDrawnNumberDeclarations(category, { ...look, badge, brackets: !badge && look.brackets });
      const scope = `.${CLASS_NUMBER_THUMB}[data-look="${badge ?? "text"}"]`;
      return `${scope} { ${[...palette, ...number].join("; ")}; }` + (piece.length ? ` ${scope} .chalklee-question-number::before { ${piece.join("; ")}; }` : "")
        + (words.length ? ` ${scope} .chalklee-question-number::before::marker { ${words.join("; ")}; }` : "");
    }).join("\n");
  }, [look, ordinary, css, category]);
  const paper = category === CHALKLEE_ORDINARY_CATEGORY ? chalkLeeQuestionNumberPaperAttributes(ordinary) : null;
  return <>
    {looks.map(([badge, name]) => (
    <button key={badge ?? "text"} type="button" className="chalklee-box-style-thumb" aria-pressed={current === badge} title={name} onClick={() => onPick(badge)}>
      <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
        <span className={`chalklee-number-thumb ${CLASS_NUMBER_THUMB}`} data-look={badge ?? "text"} {...paper?.attributes} style={paper?.style as React.CSSProperties | undefined}>
          <span className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 1 } as React.CSSProperties}>
            <span className="chalklee-question-number" /><i />
          </span>
          <i />
        </span>
      </span>
      <small>{name}</small>
    </button>
    ))}
    <style>{sheet}</style>
  </>;
}

/** The document's own ways of drawing a class's number, small, each with the variables its CSS sets. */
function DesignedNumberThumbs({ looks, category, look, ordinary, css, onPick }: Omit<ClassNumberLooks, "onPick"> & { looks: ReturnType<typeof chalkLeeDesignedLooksIn>; onPick(look: ChalkLeeDesignedLook): void }) {
  const sheet = useMemo(() => looks.map(({ id, look: { css: own, numbering } }) => {
    const root = chalkLeeCssDeclarations(css, [":root"]), scope = `.${CLASS_NUMBER_THUMB}[data-look="${id}"]`;
    const variables = [...own.matchAll(/(--design-number-[\w-]+)\s*:\s*([^;{}<]+)/g)].map(([, name, value]) => `${name}: ${value.trim()}`);
    const { number, words } = chalkLeeDrawnNumberDeclarations(category, { ...look, badge: null, color: numbering?.color ?? null, labelColor: numbering?.labelColor ?? null });
    // The letters it is written in; how far it stands from the stem says nothing this small.
    const letters = [...own.matchAll(/::before\s*\{([^}]*)\}/g)].flatMap(([, body]) => body.match(/font-(?:family|style)\s*:[^;]+/g) ?? []);
    return `${scope} { ${["--design-primary", "--design-secondary"].filter(name => root.get(name)).map(name => `${name}: ${root.get(name)}`).concat(number, variables).join("; ")}; }`
      + (letters.length ? ` ${scope} .chalklee-question-number::before { ${letters.join("; ")}; }` : "") + (words.length ? ` ${scope} .chalklee-question-number::before::marker { ${words.join("; ")}; }` : "");
  }).join("\n"), [looks, category, look, css]);
  if (!looks.length) return null;
  return <>
    {looks.map(({ id, name, look: own, current }) => {
      const paper = category === CHALKLEE_ORDINARY_CATEGORY ? chalkLeeQuestionNumberPaperAttributes(own.questionNumbering ?? ordinary) : null;
      return <button key={id} type="button" className="chalklee-box-style-thumb" aria-pressed={current} title={name} onClick={() => onPick(own)}>
        <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
          <span className={`chalklee-number-thumb ${CLASS_NUMBER_THUMB}`} data-look={id} {...paper?.attributes} style={paper?.style as React.CSSProperties | undefined}>
            <span className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 1 } as React.CSSProperties}><span className="chalklee-question-number" /><i /></span>
            <i />
          </span>
        </span>
        <small>{name}</small>
      </button>;
    })}
    <style>{sheet}</style>
  </>;
}

/**
 * How a kind's numbers are drawn before the stem, as words or as one piece (色块、双色、斜标…). Each thumbnail is the
 * kind's own number (例1, 练习一; 1 for 普通题) in its colours, or the template's where it has none.
 */
export function ChalkLeeCategoryNumberLooks({ onColour, designed = [], onDesigned, ...looks }: Omit<ClassNumberLooks, "look"> & {
  /** The document's own ways of drawing them, for a whole kind. */
  designed?: ReturnType<typeof chalkLeeDesignedLooksIn>;
  onDesigned?(look: ChalkLeeDesignedLook): void;
  /** None where a 普通题's number is the paper's throughout. */
  look: ChalkLeeCategoryNumberLook | null;
  onColour(color: string | null): void;
}) {
  const look = looks.look ?? PLAIN_NUMBER, inUse = designed.find(item => item.current);
  // The colours of the document's own look are part of it: the others are shown in theirs.
  return <ChalkLeeLookChoices title="题号" label="题号样式" current={inUse?.id ?? look.badge ?? "text"} colour={{ value: look.color, reset: "自动", onChange: onColour }}>
    {onDesigned ? <DesignedNumberThumbs {...looks} looks={designed} look={look} onPick={onDesigned} /> : null}
    <ClassNumberThumbs {...looks} look={inUse ? { ...look, color: null, labelColor: null } : look} current={inUse ? undefined : look.badge} />
  </ChalkLeeLookChoices>;
}
