import {
  CHALKLEE_ORDINARY_CATEGORY, chalkLeeCssDeclarations, chalkLeeDrawnNumberDeclarations, chalkLeeDrawnNumbering, type ChalkLeeDesign, type ChalkLeeQuestionCategory,
  type ChalkLeeQuestionOwnLook
} from "@chalklee/format";
import type { Editor } from "@tiptap/core";
import { useMemo, type CSSProperties } from "react";
import { chalkLeeClassStyles, chalkLeeClassWords } from "../../../shared/document/blockKinds";
import { chalkLeeWithClassLook } from "../../../shared/document/classLooks";
import { chalkLeeTemplateCalled, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeeQuestionNumberPaperAttributes } from "./autoNumbers";
import { BoxStylePaper } from "./ChalkLeeBoxProperties";
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import { chalkLeeBoxStylesCss } from "./boxStyles";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeClassStyleName, chalkLeeQuestionKindLookTransaction, chalkLeeQuestionKindStyleOf } from "./questionCategories";
import { chalkLeeOneQuestionLookOf, chalkLeeOneQuestionLookTransaction } from "./questionOwnLook";
import { chalkLeeApplyStyle } from "./styleSteps";

const GALLERY = "chalklee-question-kind-styles";

/**
 * The looks a template has for questions — 一类, 二类, 三类 — as this kind would be in each, drawn small: a number and
 * two lines of words in the look's frame; `own`, as the kind is now. `css` draws them, and is for this kind alone, so
 * several kinds' show at once.
 */
export function useChalkLeeQuestionKindLooks(editor: Editor, category: ChalkLeeQuestionCategory, template: ChalkLeeLayout) {
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const design = editor.state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const scope = `${GALLERY}-${category}`;
  const looks = useMemo(() => [CHALKLEE_ORDINARY_CATEGORY, ...chalkLeeClassStyles(template.styles)].map(from => {
    const { table } = chalkLeeWithClassLook({ table: layout?.styles, css: "" }, category, { table: template.styles, css: template.design?.css ?? "" }, from);
    const ref = table?.categories?.[String(category)]?.boxStyleRef;
    return { from, name: chalkLeeClassStyleName(template.styles, from), number: chalkLeeDrawnNumbering(table, category), frame: ref ? template.boxStyles?.[ref] ?? null : null,
      // The names the template has the look for, so a teacher sees why 跟踪训练 came out as 三类.
      fits: from === CHALKLEE_ORDINARY_CATEGORY ? "其他题目" : chalkLeeClassWords(template.styles, from).words.join("、") };
  }), [layout?.styles, category, template]);
  const own = useMemo(() => {
    const ref = layout?.styles?.categories?.[String(category)]?.boxStyleRef;
    return { from: "own" as const, number: chalkLeeDrawnNumbering(layout?.styles, category), frame: ref ? layout?.boxStyles?.[ref] ?? null : null };
  }, [layout?.styles, layout?.boxStyles, category]);
  const css = useMemo(() => {
    const drawn = [...looks, own];
    const root = chalkLeeCssDeclarations(design?.css, [":root"]);
    const palette = ["--design-primary", "--design-secondary"].filter(key => root.get(key)).map(key => `${key}: ${root.get(key)}`);
    // A number with no colour of its own is in the paper's.
    const paper = layout?.questionNumbering?.color;
    if (paper) palette.push(`--chalklee-number-color-setting: ${paper}`);
    return [
      chalkLeeBoxStylesCss(Object.fromEntries(drawn.flatMap(look => look.frame ? [[`kind-${look.from}`, look.frame]] : [])), `.${scope}`, { keepControls: false }),
      ...drawn.flatMap(({ from, number }) => {
        if (!number) return [];
        const declared = chalkLeeDrawnNumberDeclarations(category, number);
        return [`.${scope} [data-look="${from}"] { ${[...palette, ...declared.number].join("; ")}; }`,
          ...declared.badge.length ? [`.${scope} [data-look="${from}"] .chalklee-question-number::before { ${declared.badge.join("; ")}; }`] : [],
          ...declared.words.length ? [`.${scope} [data-look="${from}"] .chalklee-question-number::before::marker { ${declared.words.join("; ")}; }`] : []];
      })
    ].join("\n");
  }, [looks, own, design?.css, layout?.questionNumbering, scope, category]);
  // 普通题 is numbered as the paper is.
  const paper = category === CHALKLEE_ORDINARY_CATEGORY ? chalkLeeQuestionNumberPaperAttributes(layout?.questionNumbering) : null;
  const draw = (look: (typeof looks)[number] | typeof own) => {
    const words = <span className="chalklee-number-thumb" data-look={look.from} {...paper?.attributes} style={paper?.style as CSSProperties | undefined}>
      <span className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 1 } as CSSProperties}><span className="chalklee-question-number" /><i /></span>
      <i />
    </span>;
    return look.frame ? <BoxStylePaper styleKey={`kind-${look.from}`} title="" style={look.frame}>{words}</BoxStylePaper>
      : <span className="chalklee-box-style-thumb-paper" aria-hidden="true">{words}</span>;
  };
  return { looks, own, css, scope: `${GALLERY} ${scope}`, draw };
}

/** The frames a table's classes are drawn in, under the names of the classes, so a frame is called 二类 as the style it is of. */
export function chalkLeeClassFrames({ styles, boxStyles }: Pick<ChalkLeeLayout, "styles" | "boxStyles">) {
  return [CHALKLEE_ORDINARY_CATEGORY, ...chalkLeeClassStyles(styles)].flatMap(category => {
    const ref = styles?.categories?.[String(category)]?.boxStyleRef, style = ref ? boxStyles?.[ref] : undefined;
    return style ? [{ name: chalkLeeClassStyleName(styles, category), style }] : [];
  });
}

/**
 * 线框模板的样式: the looks the document's template has for questions, the one this kind is drawn in among them. Taking one changes
 * all of the kind's look at once: its frame, number, words and answers; with a `question`, that one's alone.
 */
export function ChalkLeeQuestionKindStyles({ editor, category, name, template, question }: {
  editor: Editor;
  category: ChalkLeeQuestionCategory;
  /** The kind: 例题. */
  name: string;
  /** The template the document is in, in the document's colours. */
  template: ChalkLeeLayout;
  question?: { id: string; ownLook: ChalkLeeQuestionOwnLook | null };
}) {
  const { looks, css, scope, draw } = useChalkLeeQuestionKindLooks(editor, category, template);
  // A kind changed since stays at the style it is of, which taken again has it back whole.
  const kind = chalkLeeQuestionKindStyleOf(editor.state.doc, category, template);
  const alike = question ? chalkLeeOneQuestionLookOf(editor.state.doc, category, question.ownLook, template, name) : null;
  // One with no look of its own is at its kind's style, changed or not.
  const current = question?.ownLook ? alike : alike ?? kind.from;
  const changed = question ? alike === null : kind.changed;
  return <div className={`${scope} chalklee-box-style-gallery chalklee-look-choices-host`}>
    <style>{css}</style>
    <ChalkLeeLookChoices title={`${chalkLeeTemplateCalled(template.name)}的样式`} detail={changed ? "已改" : null} label={question ? "这道题的样式" : `${name}的样式`} current={current ?? ""}>
      {looks.map(look => <button key={look.from} type="button" className="chalklee-box-style-thumb" aria-pressed={current === look.from}
        title={look.fits ? `${look.name}，适用于${look.fits}` : look.name}
        onClick={() => chalkLeeApplyStyle(editor, question ? chalkLeeOneQuestionLookTransaction(editor.state, question.id, template, look.from)
          : chalkLeeQuestionKindLookTransaction(editor.state, category, template, look.from))}>
        {draw(look)}
        <small>{look.name}</small>
      </button>)}
    </ChalkLeeLookChoices>
  </div>;
}
