import { chalkLeeFamiliesWithLatin, CHALKLEE_STANDARD_APPEARANCE, CHALKLEE_STRONG_SELECTOR, type ChalkLeeTextAppearance } from "@chalklee/format";
import type { Editor } from "@tiptap/core";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import { CHALKLEE_BODY_SPACES_AFTER, chalkLeeBodySpaceLabel, chalkLeeShownBody, type ChalkLeeBodyPatch } from "./bodySettings";
import { ChalkLeeFontSizeSelect, ChalkLeeLineHeightSelect } from "./ChalkLeeMeasureSelects";
import { ChalkLeeBodyParagraph } from "./ChalkLeeParagraphStyles";
import { ChalkLeeFaceRows, ColorRow, ToggleRow } from "./ChalkLeeWordRows";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeLayoutTransaction, chalkLeeStrongTransaction } from "./paragraphStyleEdits";
import { useChalkLeeShownLook } from "./shownLook";
import { chalkLeeApplyStyle } from "./styleSteps";
import { chineseFontOptions, latinFontOptions } from "../settings/fontOptions";
import {
  chalkLeeChineseFamilies, chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, chalkLeeDocumentLatinFont,
  chalkLeeLatinFontLabel, chalkLeeShownLatinLabel, LETTERS_AS_CHINESE_OPTION, useChalkLeeChineseFont
} from "./latinFont";
import { useLocalFontFamilies } from "./localFonts";
import { quoteCssFontFamily } from "../../../shared/document/bodyFonts";

/** The value a face shows by when the document CSS sets the page's faces. */
const CSS = "css";
const STANDARD_COLOR = CHALKLEE_STANDARD_APPEARANCE.body.color;

/** A value the presets do not have, as the document has it, after them. */
const withCurrent = (options: AppSelectOption[], current: string, label: string): AppSelectOption[] =>
  options.some(option => option.value === current) ? options : [...options, { value: current, label }];

/**
 * “正文” in the document properties' “样式”: the Chinese and Latin faces, size, colour, line height and space after of every
 * paragraph that sets none of its own, as one undoable step each. A template keeps them, so a teacher's own template
 * brings its body text too. 文字 and 段落 hold the same rows, in the same order, as every other kind's page. Each face offers what 设置's 文档默认字体 does, with 默认 first: that part then follows
 * the face set there for every document; a face chosen here is this document's and wins over it.
 */
export function ChalkLeeBodyStyles({ editor, body, defaultFonts, css, onChange }: {
  editor: Editor;
  body: ChalkLeeTextAppearance;
  /** The fonts a body choosing none of its own is shown in here, to say what 默认 is now, also once a face is chosen. */
  defaultFonts: readonly string[];
  css: string | undefined;
  onChange(patch: ChalkLeeBodyPatch): void;
}) {
  // What the paper shows, the document CSS included; written some other way, it is 自定义 until one is chosen.
  const shown = chalkLeeShownBody(body, css);
  const space = String(shown.paragraphSpaceAfterPt), layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const defaultChinese = useChalkLeeChineseFont();
  // The system lists its fonts only in answer to a click, so they are read when a list is first opened.
  const { families: localFamilies, load: loadLocalFonts } = useLocalFontFamilies();
  const chinese = chalkLeeDocumentChineseFont(body.fontFamilies), latin = chalkLeeDocumentLatinFont(body.fontFamilies);
  // Faces the document CSS sets on the whole page win over these: 自定义 until one is chosen, which takes them off.
  // Letters keep the document's Latin face where those faces are Chinese ones only.
  const cssFaces = shown.cssFontFaces;
  const cssLatin = Boolean(cssFaces && chalkLeeFamiliesWithLatin(cssFaces, [CSS])[0] !== CSS);
  const chineseValue = cssFaces ? CSS : chinese ?? "default", latinValue = cssLatin ? CSS : latin ?? "default";
  const chineseOptions = withCurrent([
    { value: "default", label: "默认", meta: chalkLeeChineseFontLabel(defaultChinese), style: { fontFamily: chalkLeeChineseFamilies(defaultChinese).map(quoteCssFontFamily).join(", ") } },
    ...chineseFontOptions(localFamilies)
  ], chineseValue, cssFaces ? "自定义" : chinese ? chalkLeeChineseFontLabel(chinese) : "默认");
  // 自动 is a default's choice, by whether the document has formulas; a document picks a face, or 默认 for that.
  const latinOptions = withCurrent([
    { value: "default", label: "默认", meta: chalkLeeShownLatinLabel(defaultFonts), style: { fontFamily: quoteCssFontFamily(defaultFonts[0] ?? "") } },
    { ...LETTERS_AS_CHINESE_OPTION, style: { fontFamily: chalkLeeChineseFamilies(chinese ?? defaultChinese).map(quoteCssFontFamily).join(", ") } },
    ...latinFontOptions(localFamilies).filter(option => option.value !== "auto").map(({ meta: _meta, ...option }) => option)
  ], latinValue, cssLatin ? "自定义" : latin ? chalkLeeLatinFontLabel(latin) : "默认");
  return <>
    <section className="chalklee-inspector-section" aria-label="文字">
      <header><strong>文字</strong></header>
      <div className="chalklee-property-card">
        <div className="chalklee-property-row">
          <span>中文字体</span>
          <AppSelect className="chalklee-property-select" label="正文中文字体" menuWidth={240} menuAlign="end" value={chineseValue}
            options={chineseOptions} onOpen={loadLocalFonts}
            onChange={value => value !== CSS && onChange({ fontFamilies: chalkLeeDocumentFontFamilies(body.fontFamilies, { chinese: value === "default" ? null : value }) })} />
        </div>
        <div className="chalklee-property-row">
          <span>英文字体</span>
          <AppSelect className="chalklee-property-select" label="正文英文字体" menuWidth={240} menuAlign="end" value={latinValue}
            options={latinOptions} onOpen={loadLocalFonts}
            onChange={value => value !== CSS && onChange({ fontFamilies: chalkLeeDocumentFontFamilies(body.fontFamilies, { latin: value === "default" ? null : value }) })} />
        </div>
        <div className="chalklee-property-row">
          <span>字号</span>
          <ChalkLeeFontSizeSelect label="正文字号" value={shown.fontSizePt} unset="自定义" onChange={fontSizePt => onChange({ fontSizePt })} />
        </div>
        <ColorRow label="字色" value={shown.color.toLowerCase() === STANDARD_COLOR.toLowerCase() ? null : shown.color} shown={STANDARD_COLOR} auto="自动" onChange={color => onChange({ color: color ?? STANDARD_COLOR })} />
        <div className="chalklee-property-row">
          <span>公式字体</span>
          <AppSelect className="chalklee-property-select" label="公式字体" menuWidth="fit" menuAlign="end" value={layout?.mathFont ?? "own"}
            options={[{ value: "own", label: "默认" }, { value: "text", label: "同英文字体" }]}
            onChange={value => chalkLeeApplyStyle(editor, chalkLeeLayoutTransaction(editor.state, { mathFont: value === "text" ? "text" : undefined }))} />
        </div>
        <div className="chalklee-property-row">
          <span>公式行距</span>
          <AppSelect className="chalklee-property-select" label="公式行距" menuWidth="fit" menuAlign="end" value={layout?.mathLine ?? "roomy"}
            options={[{ value: "roomy", label: "稍宽" }, { value: "text", label: "同文字" }]}
            onChange={value => chalkLeeApplyStyle(editor, chalkLeeLayoutTransaction(editor.state, { mathLine: value === "text" ? "text" : undefined }))} />
        </div>
      </div>
    </section>
    <ChalkLeeBodyParagraph editor={editor} css={css} sizePt={shown.fontSizePt ?? body.fontSizePt} lineHeight={<div className="chalklee-property-row">
      <span>行距</span>
      <ChalkLeeLineHeightSelect label="正文行距" value={shown.lineHeight} unset="自定义" fontSizePt={shown.fontSizePt ?? body.fontSizePt} onChange={lineHeight => onChange({ lineHeight })} />
    </div>} spaceAfter={<div className="chalklee-property-row">
      <span>段后</span>
      <AppSelect className="chalklee-property-select" label="段后间距" menuWidth="fit" menuAlign="end" value={space}
        options={withCurrent(CHALKLEE_BODY_SPACES_AFTER.map(value => ({ value: String(value), label: chalkLeeBodySpaceLabel(value) })), space, chalkLeeBodySpaceLabel(Number(space)))}
        onChange={value => onChange({ paragraphSpaceAfterPt: Number(value) })} />
    </div>} />
    <StrongWords editor={editor} body={body} css={css} />
  </>;
}

/** 加粗的字: how words set bold in the text and the questions look, so the ones that matter are told apart alike all through. */
function StrongWords({ editor, body, css }: { editor: Editor; body: ChalkLeeTextAppearance; css?: string }) {
  const look = (editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles?.strong ?? {};
  const shown = useChalkLeeShownLook(editor, CHALKLEE_STRONG_SELECTOR);
  const patch = (next: Parameters<typeof chalkLeeStrongTransaction>[1]) => chalkLeeApplyStyle(editor, chalkLeeStrongTransaction(editor.state, next));
  return <section className="chalklee-inspector-section" aria-label="加粗的字">
    <header>
      <strong>加粗的字</strong>
      {Object.keys(look).length ? <button type="button" className="chalklee-property-action" title="加粗的字只是加粗" onClick={() => patch(null)}>恢复默认</button> : null}
    </header>
    <div className="chalklee-property-card">
      <ChalkLeeFaceRows name="加粗的字" look={look} shown={shown} body={body} css={css} onPatch={patch} />
      <ColorRow label="字色" value={look.color ?? null} shown={shown?.color} auto="自动" onChange={color => patch({ color })} />
      <ColorRow label="底色" value={look.background ?? null} shown={shown?.background} auto="无" onChange={background => patch({ background })} />
      <ToggleRow label="加粗" checked={look.fontWeight !== "normal"} onChange={on => patch({ fontWeight: on ? null : "normal" })} />
    </div>
  </section>;
}
