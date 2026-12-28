import type { Editor } from "@tiptap/core";
import { chalkLeeStyleTableCss, compileChalkLeeDesign, type ChalkLeeTextAppearance } from "@chalklee/format";
import { useId, useMemo } from "react";
import { chalkLeePaperFontStyle } from "../../../shared/document/bodyFonts";
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeCurrentParagraphPreset, chalkLeeParagraphPresets, chalkLeeParagraphPresetTransaction, type ChalkLeeParagraphPreset } from "./paragraphLooks";
import { chalkLeeApplyStyle } from "./styleSteps";

const SAMPLES: Readonly<Record<string, string>> = { "role.subtitle": "八年级数学", "role.note": "说明：共两课时", "role.quote": "温故而知新" };

/** The paragraph in miniature in one look, over a line of text. */
function ParagraphSheet({ styleKey, look, name, body }: { styleKey: string; look: ChalkLeeParagraphPreset["look"]; name: string; body: ChalkLeeTextAppearance }) {
  const scope = `paragraph-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const compiled = useMemo(() => {
    const css = chalkLeeStyleTableCss({ version: 1, paragraphs: { [styleKey]: { id: styleKey, name, look } } });
    try { return css ? compileChalkLeeDesign(css, scope, { keepControls: false }) : ""; } catch { return ""; }
  }, [styleKey, name, look, scope]);
  return <span className="chalklee-look-sheet-frame chalklee-heading-sheet-frame" data-level="2" aria-hidden="true">
    {compiled ? <style>{compiled}</style> : null}
    <span className="chalklee-look-sheet chalklee-heading-sheet" data-chalklee-design={scope}
      style={{ ...chalkLeePaperFontStyle(body.fontFamilies), fontSize: `${body.fontSizePt}pt`, lineHeight: body.lineHeight, color: body.color }}>
      <span className="chalklee-editor-content chalklee-look-sheet-content">
        <p data-pstyle={styleKey}>{SAMPLES[styleKey] ?? `${name}的样子`}</p>
        <p data-pstyle="body">函数的概念和表示方法</p>
      </span>
    </span>
  </span>;
}

/** The looks a special paragraph (副标题, 说明, 引文) can take whole, on its page before what can be set one by one. */
export function ChalkLeeParagraphLooks({ editor, styleKey, name, body, css }: { editor: Editor; styleKey: string; name: string; body: ChalkLeeTextAppearance; css?: string }) {
  const styles = (editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;
  const presets = useMemo(() => chalkLeeParagraphPresets(styleKey, css, body.fontFamilies), [styleKey, css, body.fontFamilies]);
  const current = chalkLeeCurrentParagraphPreset(styles, styleKey, presets);
  return <ChalkLeeLookChoices title="样式" detail={current ? null : "自定义"} label={`${name}的样式`} shelf={{
    name: current?.name ?? name, style: { for: styleKey, css: "", look: styles?.paragraphs[styleKey]?.look ?? {} },
    draw: saved => <ParagraphSheet styleKey={styleKey} look={saved.look ?? {}} name={name} body={body} />,
    pick: saved => chalkLeeApplyStyle(editor, chalkLeeParagraphPresetTransaction(editor.state, styleKey, saved.look ?? {}))
  }}>
    {presets.map(({ id, name: called, look }) => <button key={id} type="button" className="chalklee-box-style-thumb chalklee-layout-thumb" aria-pressed={current?.id === id} title={called}
      onClick={() => chalkLeeApplyStyle(editor, chalkLeeParagraphPresetTransaction(editor.state, styleKey, look))}>
      <ParagraphSheet styleKey={styleKey} look={look} name={name} body={body} />
      <small>{called}</small>
    </button>)}
  </ChalkLeeLookChoices>;
}
