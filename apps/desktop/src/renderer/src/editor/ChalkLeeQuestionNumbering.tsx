import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { useEffect, useMemo, useRef } from "react";
import {
  chalkLeeCategoryBadgeDeclarations, chalkLeeCategoryNumberDeclarations, chalkLeeCssDeclarations, type ChalkLeeCategoryNumberBadge,
  type ChalkLeeCategoryNumberLook, type ChalkLeeQuestionNumbering
} from "@chalklee/format";
import { CHALKLEE_QUESTION_NUMBERING_PRESETS, chalkLeeCurrentQuestionNumberingPreset } from "../../../shared/document/paperPresets";
import { chalkLeeQuestionNumberPaperAttributes } from "./autoNumbers";
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import { chalkLeeQuestionNumberingTransaction } from "./paperElements";

/**
 * “题号” in the document properties' “样式”: the presets for every question number of the document. Pointing at one
 * shows it on the paper; choosing it is one undoable step.
 */
export function ChalkLeeQuestionNumberingStyles({ editor, numbering, css, onPreview, row = false }: {
  editor: Editor;
  /** In a row titled 题号, as on 普通题's page, after its frame and before its other settings. */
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
  const current = chalkLeeCurrentQuestionNumberingPreset(numbering, css)?.id;
  const pick = (next: ChalkLeeQuestionNumbering) => {
    const transaction = chalkLeeQuestionNumberingTransaction(editor.state, next);
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  const thumbs = CHALKLEE_QUESTION_NUMBERING_PRESETS.map(preset => (
        <button key={preset.id} type="button" className="chalklee-box-style-thumb" aria-pressed={current === preset.id} title={preset.name}
          onMouseEnter={() => onPreview(preset.numbering)} onMouseLeave={() => onPreview(null)}
          onFocus={() => onPreview(preset.numbering)} onBlur={() => onPreview(null)}
          onClick={() => { onPreview(null); pick(preset.numbering); }}>
          <span className="chalklee-box-style-thumb-paper" aria-hidden="true"><NumberingThumb numbering={preset.numbering} /></span>
          <small>{preset.name}</small>
        </button>
      ));
  // The numbers' colour alone, whichever look they are in.
  const colour = { value: numbering?.color ?? null, reset: "自动", onChange: (color: string | null) => {
    const { color: _color, ...rest } = numbering ?? {};
    pick(color ? { ...rest, color } : rest);
  } };
  return row ? <ChalkLeeLookChoices title="题号" detail={current ? null : "自定义"} label="题号样式" current={current ?? ""} colour={colour}>{thumbs}</ChalkLeeLookChoices>
    : <div className="chalklee-box-style-thumbs chalklee-question-numbering-styles" role="group" aria-label="题号样式">{thumbs}</div>;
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
const CLASS_NUMBER_THUMB = "chalklee-class-number-thumb";

/**
 * 例题 and after: how their numbers are drawn before the stem, as words or as one piece (色块、双色、斜标…). Each
 * thumbnail is the class's own number (例1, 练习一) in its colours, or the template's where it has none.
 */
export function ChalkLeeCategoryNumberLooks({ look, ordinary, css, onPick, onColour }: {
  look: ChalkLeeCategoryNumberLook;
  /** How the paper numbers its questions, whose colour a number in words without its own takes. */
  ordinary: ChalkLeeQuestionNumbering | undefined;
  /** The document CSS, whose main and second colours a number without its own takes. */
  css: string | undefined;
  onPick(badge: ChalkLeeCategoryNumberBadge | null): void;
  onColour(color: string | null): void;
}) {
  const sheet = useMemo(() => {
    const root = chalkLeeCssDeclarations(css, [":root"]);
    const palette = ["--design-primary", "--design-secondary"].filter(name => root.get(name)).map(name => `${name}: ${root.get(name)}`);
    const { color } = ordinary ?? {};
    if (color) palette.push(`--chalklee-number-color-setting: ${color}`);
    return CLASS_NUMBER_LOOKS.map(([badge]) => {
      const drawn = { ...look, badge, brackets: !badge && look.brackets };
      const scope = `.${CLASS_NUMBER_THUMB}[data-look="${badge ?? "text"}"]`;
      return `${scope} { ${[...palette, ...chalkLeeCategoryNumberDeclarations(drawn)].join("; ")}; }`
        + (badge ? ` ${scope} .chalklee-question-number::before { ${chalkLeeCategoryBadgeDeclarations(drawn).join("; ")}; }` : "");
    }).join("\n");
  }, [look, ordinary, css]);
  const thumbs = CLASS_NUMBER_LOOKS.map(([badge, name]) => (
    <button key={badge ?? "text"} type="button" className="chalklee-box-style-thumb" aria-pressed={look.badge === badge} title={name} onClick={() => onPick(badge)}>
      <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
        <span className={`chalklee-number-thumb ${CLASS_NUMBER_THUMB}`} data-look={badge ?? "text"}>
          <span className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 1 } as React.CSSProperties}>
            <span className="chalklee-question-number" /><i />
          </span>
          <i />
        </span>
      </span>
      <small>{name}</small>
    </button>
  ));
  return <>
    <style>{sheet}</style>
    <ChalkLeeLookChoices title="题号" label="题号样式" current={look.badge ?? "text"}
      colour={{ value: look.color, reset: "自动", onChange: onColour }}>{thumbs}</ChalkLeeLookChoices>
  </>;
}
