import {
  CHALKLEE_ORDINARY_CATEGORY, chalkLeeCategoryBadgeDeclarations, chalkLeeCategoryNumberDeclarations, chalkLeeCategoryNumbering, chalkLeeCssDeclarations, type ChalkLeeDesign, type ChalkLeeQuestionCategory,
  type ChalkLeeQuestionOwnLook
} from "@chalklee/format";
import type { Editor } from "@tiptap/core";
import { useMemo } from "react";
import { chalkLeeClassStyles } from "../../../shared/document/blockKinds";
import { chalkLeeWithClassLook } from "../../../shared/document/classLooks";
import type { ChalkLeeLayout } from "../../../shared/document/layouts";
import { BoxStylePaper } from "./ChalkLeeBoxProperties";
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import { chalkLeeBoxStylesCss } from "./boxStyles";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeClassStyleName, chalkLeeQuestionKindLookOf, chalkLeeQuestionKindLookTransaction } from "./questionCategories";
import { chalkLeeOneQuestionLookOf, chalkLeeOneQuestionLookTransaction } from "./questionOwnLook";
import { chalkLeeApplyStyle } from "./styleSteps";

const GALLERY = "chalklee-question-kind-styles";

/**
 * 样式: the looks the document's template has for questions — 一类, 二类, 三类 — the one this kind is drawn in among
 * them. Taking one changes all of the kind's look at once: its frame, number, words and answers; with a `question`, that
 * one's alone.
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
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const design = editor.state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const looks = useMemo(() => [CHALKLEE_ORDINARY_CATEGORY, ...chalkLeeClassStyles(template.styles)].map(from => {
    const { table } = chalkLeeWithClassLook({ table: layout?.styles, css: "" }, category, { table: template.styles, css: template.design?.css ?? "" }, from);
    const ref = table?.categories?.[String(category)]?.boxStyleRef;
    return { from, name: chalkLeeClassStyleName(template.styles, from), number: chalkLeeCategoryNumbering(table, category), frame: ref ? template.boxStyles?.[ref] ?? null : null };
  }), [layout?.styles, category, template]);
  const css = useMemo(() => {
    const root = chalkLeeCssDeclarations(design?.css, [":root"]);
    const palette = ["--design-primary", "--design-secondary"].filter(key => root.get(key)).map(key => `${key}: ${root.get(key)}`);
    // A number with no colour of its own is in the paper's.
    const paper = layout?.questionNumbering?.color;
    if (paper) palette.push(`--chalklee-number-color-setting: ${paper}`);
    return [
      chalkLeeBoxStylesCss(Object.fromEntries(looks.flatMap(look => look.frame ? [[`kind-${look.from}`, look.frame]] : [])), `.${GALLERY}`, { keepControls: false }),
      ...looks.flatMap(({ from, number }) => number ? [
        `.${GALLERY} [data-look="${from}"] { ${[...palette, ...chalkLeeCategoryNumberDeclarations(number)].join("; ")}; }`,
        ...number.badge ? [`.${GALLERY} [data-look="${from}"] .chalklee-question-number::before { ${chalkLeeCategoryBadgeDeclarations(number).join("; ")}; }`] : []
      ] : [])
    ].join("\n");
  }, [looks, design?.css, layout?.questionNumbering]);
  const current = question ? chalkLeeOneQuestionLookOf(editor.state.doc, category, question.ownLook, template, name) : chalkLeeQuestionKindLookOf(editor.state.doc, category, template);
  return <div className={`${GALLERY} chalklee-box-style-gallery chalklee-look-choices-host`}>
    <style>{css}</style>
    <ChalkLeeLookChoices title="样式" detail={current === null ? "已改" : null} label={question ? "这道题的样式" : `${name}的样式`} current={current ?? ""}>
      {looks.map(look => {
        const words = <span className="chalklee-number-thumb" data-look={look.from}>
          <span className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 1 } as React.CSSProperties}><span className="chalklee-question-number" /><i /></span>
          <i />
        </span>;
        return <button key={look.from} type="button" className="chalklee-box-style-thumb" aria-pressed={current === look.from} title={look.name}
          onClick={() => chalkLeeApplyStyle(editor, question ? chalkLeeOneQuestionLookTransaction(editor.state, question.id, template, look.from)
            : chalkLeeQuestionKindLookTransaction(editor.state, category, template, look.from))}>
          {look.frame ? <BoxStylePaper styleKey={`kind-${look.from}`} title="" style={look.frame}>{words}</BoxStylePaper>
            : <span className="chalklee-box-style-thumb-paper" aria-hidden="true">{words}</span>}
          <small>{look.name}</small>
        </button>;
      })}
    </ChalkLeeLookChoices>
  </div>;
}
