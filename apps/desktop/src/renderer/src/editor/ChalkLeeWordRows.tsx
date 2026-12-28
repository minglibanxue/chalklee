import type { ChalkLeeBlockText, ChalkLeeTextAppearance } from "@chalklee/format";
import { chalkLeeFamiliesWithLatin } from "@chalklee/format";
import { Bold, Italic, Underline } from "lucide-react";
import { chalkLeeChineseFaces, quoteCssFontFamily } from "../../../shared/document/bodyFonts";
import { chineseFontOptions, latinFontOptions } from "../settings/fontOptions";
import { SettingsSwitch } from "../settings/settingsControls";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import { chalkLeeBodyFontSizeLabel, chalkLeeBodyLineHeightLabel, chalkLeeShownBody } from "./bodySettings";
import { ChalkLeeFontSizeSelect, ChalkLeeLineHeightSelect } from "./ChalkLeeMeasureSelects";
import { ChalkLeeStyleColor } from "./ChalkLeeStyleColor";
import {
  chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, chalkLeeDocumentLatinFont, chalkLeeLatinFontLabel, chalkLeeShownLatinLabel, LETTERS_AS_CHINESE_OPTION, useChalkLeeChineseFont
} from "./latinFont";
import { useLocalFontFamilies } from "./localFonts";
import type { ChalkLeeShownLook } from "./shownLook";

/** How words are written — a paragraph type's, or those in a framed block — and a change to it, null taking a setting off. */
export type ChalkLeeWordsPatch = { [K in keyof ChalkLeeBlockText]?: ChalkLeeBlockText[K] | null };
type Words = { name: string; look: ChalkLeeBlockText; shown: ChalkLeeShownLook | null; onPatch(patch: ChalkLeeWordsPatch): void };

const CSS = "css";

/** A value the presets do not have, as the document has it, after them. */
const withCurrent = (options: AppSelectOption[], current: string, label: string): AppSelectOption[] =>
  options.some(option => option.value === current) ? options : [...options, { value: current, label }];

/** A color of a style, picked from the same palette as the toolbar's text color; `auto` names taking it off. */
export function ColorRow({ label, value, shown, auto, reset, onChange }: { label: string; value: string | null; shown?: string | null; auto?: string; reset?: string; onChange(color: string | null): void }) {
  return <div className="chalklee-property-row">
    <span>{label}</span>
    <ChalkLeeStyleColor label={label} value={value} shown={shown} auto={auto} {...(reset ? { reset } : {})} onChange={onChange} />
  </div>;
}

export function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange(on: boolean): void }) {
  return <div className="chalklee-property-row">
    <span>{label}</span>
    <SettingsSwitch label={label} checked={checked} onChange={onChange} />
  </div>;
}

/** 中文字体 and 英文字体 of words, each saying what the paper draws now where nothing is set. */
export function ChalkLeeFaceRows({ name, look, shown, body, css, onPatch }: Pick<Words, "name" | "shown"> & {
  look: Pick<ChalkLeeBlockText, "fontFamilies">;
  /** The body text as shown, which words choosing no face of their own follow. */
  body: ChalkLeeTextAppearance;
  /** The template's own CSS, whose page-wide faces words without faces of their own show. */
  css?: string;
  onPatch(patch: { fontFamilies: string[] }): void;
}) {
  const defaultChinese = useChalkLeeChineseFont();
  const { families: localFamilies, load: loadLocalFonts } = useLocalFontFamilies();
  const families = look.fontFamilies ?? body.fontFamilies;
  const chinese = chalkLeeDocumentChineseFont(families), latin = chalkLeeDocumentLatinFont(families);
  // Faces the template sets on the whole page show through a style that names none of its own.
  const pageFaces = look.fontFamilies ? null : chalkLeeShownBody(body, css).cssFontFaces;
  // So do those the document's CSS gives this kind alone, by name: the first Chinese face the paper draws it in.
  const drawnFace = !look.fontFamilies && shown?.facesApart ? chalkLeeDocumentChineseFont(shown.families) : null;
  const cssFaces = drawnFace ? shown!.families : pageFaces;
  const cssLatin = Boolean(cssFaces && chalkLeeFamiliesWithLatin(cssFaces, [CSS])[0] !== CSS);
  const chineseValue = cssFaces ? CSS : chinese ?? "default", latinValue = cssLatin ? CSS : latin ?? "default";
  const face = (which: "chinese" | "latin", value: string) => {
    if (value === CSS) return;
    onPatch({ fontFamilies: chalkLeeDocumentFontFamilies(families, which === "chinese" ? { chinese: value === "default" ? null : value } : { latin: value === "default" ? null : value }) });
  };
  return <>
        <div className="chalklee-property-row">
          <span>中文字体</span>
          <AppSelect className="chalklee-property-select" label={`${name}中文字体`} menuWidth={240} menuAlign="end" value={chineseValue}
            options={withCurrent([
              { value: "default", label: "默认", meta: chalkLeeChineseFontLabel(defaultChinese), style: { fontFamily: quoteCssFontFamily(defaultChinese) } },
              ...chineseFontOptions(localFamilies)
            ], chineseValue, drawnFace ? chalkLeeChineseFontLabel(drawnFace) : cssFaces ? "自定义" : chinese ? chalkLeeChineseFontLabel(chinese) : "默认")}
            onOpen={loadLocalFonts} onChange={value => face("chinese", value)} />
        </div>
        <div className="chalklee-property-row">
          <span>英文字体</span>
          <AppSelect className="chalklee-property-select" label={`${name}英文字体`} menuWidth={240} menuAlign="end" value={latinValue}
            options={withCurrent([
              { value: "default", label: "默认", meta: chalkLeeShownLatinLabel(body.fontFamilies), style: { fontFamily: quoteCssFontFamily(body.fontFamilies[0] ?? "") } },
              { ...LETTERS_AS_CHINESE_OPTION, style: { fontFamily: chalkLeeChineseFaces(families).map(quoteCssFontFamily).join(", ") } },
              ...latinFontOptions(localFamilies).filter(option => option.value !== "auto").map(({ meta: _meta, ...option }) => option)
            ], latinValue, cssLatin ? "自定义" : latin ? chalkLeeLatinFontLabel(latin) : "默认")}
            onOpen={loadLocalFonts} onChange={value => face("latin", value)} />
        </div>
  </>;
}

/** The faces, size, weight and colour of words, each saying what the paper draws now where nothing is set. */
export function ChalkLeeWordRows({ name, look, shown, body, css, kind, onPatch }: Words & {
  /** For one heading by itself, its kind's own look: what is slanted or underlined by it cannot be made plain alone. */
  kind?: ChalkLeeBlockText;
  /** The body text as shown, which words choosing no face of their own follow. */
  body: ChalkLeeTextAppearance;
  /** The template's own CSS, whose page-wide faces words without faces of their own show. */
  css?: string;
}) {
  const bold = look.fontWeight ? look.fontWeight === "bold" : Boolean(shown?.bold);
  const italic = look.italic ?? Boolean(shown?.italic);
  const underline = look.underline ?? Boolean(shown?.underline);
  return <>
        <ChalkLeeFaceRows name={name} look={look} shown={shown} body={body} css={css} onPatch={onPatch} />
        <div className="chalklee-property-row">
          <span>字号</span>
          <ChalkLeeFontSizeSelect label={`${name}字号`} value={look.fontSizePt ?? null} unset={shown ? chalkLeeBodyFontSizeLabel(shown.sizePt) : "默认"} onChange={fontSizePt => onPatch({ fontSizePt })} />
        </div>
        <div className="chalklee-property-row">
          <span>格式</span>
          <div className="chalklee-word-format">
            {/* Write an explicit off value when overriding a format inherited from the template. */}
            <button type="button" title="加粗" aria-label={name + "加粗"} aria-pressed={bold}
              onClick={() => onPatch({ fontWeight: bold ? "normal" : "bold" })}>
              <Bold size={15} strokeWidth={3} aria-hidden="true" />
            </button>
            {kind?.italic ? null : <button type="button" title="斜体" aria-label={name + "斜体"} aria-pressed={italic}
              onClick={() => onPatch({ italic: !italic })}>
              <Italic size={15} aria-hidden="true" />
            </button>}
            {kind?.underline ? null : <button type="button" title="下划线" aria-label={name + "下划线"} aria-pressed={underline}
              onClick={() => onPatch({ underline: !underline })}>
              <Underline size={15} aria-hidden="true" />
            </button>}
            <ChalkLeeStyleColor label="字色" value={look.color ?? null} shown={shown?.color} auto="自动" onChange={color => onPatch({ color })} />
          </div>
        </div>
  </>;
}

/** `body` is the body text, whose size words showing none of their own are in. */
export function ChalkLeeLineHeightRow({ name, look, shown, body, onPatch }: Words & { body: ChalkLeeTextAppearance }) {
  return <div className="chalklee-property-row">
    <span>行距</span>
    <ChalkLeeLineHeightSelect label={`${name}行距`} value={look.lineHeight ?? null} unset={shown?.lineHeight ? chalkLeeBodyLineHeightLabel(shown.lineHeight) : "默认"}
      fontSizePt={look.fontSizePt ?? shown?.sizePt ?? body.fontSizePt} onChange={lineHeight => onPatch({ lineHeight })} />
  </div>;
}
