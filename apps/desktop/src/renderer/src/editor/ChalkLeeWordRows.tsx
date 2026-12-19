import type { ChalkLeeBlockText, ChalkLeeTextAppearance } from "@chalklee/format";
import { chalkLeeFamiliesWithLatin } from "@chalklee/format";
import { quoteCssFontFamily } from "../../../shared/document/bodyFonts";
import { chineseFontOptions, latinFontOptions } from "../settings/fontOptions";
import { SettingsSwitch } from "../settings/settingsControls";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import { CHALKLEE_BODY_FONT_SIZES, CHALKLEE_BODY_LINE_HEIGHTS, chalkLeeBodyFontSizeLabel, chalkLeeBodyLineHeightLabel, chalkLeeShownBody } from "./bodySettings";
import { ChalkLeeStyleColor } from "./ChalkLeeStyleColor";
import {
  chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, chalkLeeDocumentLatinFont, chalkLeeLatinFontLabel, chalkLeeShownLatinLabel, useChalkLeeChineseFont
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

/** The faces, size, weight and colour of words, each saying what the paper draws now where nothing is set. */
export function ChalkLeeWordRows({ name, look, shown, body, css, kind, onPatch }: Words & {
  /** For one heading by itself, its kind's own look: what is slanted or underlined by it cannot be made plain alone. */
  kind?: ChalkLeeBlockText;
  /** The body text as shown, which words choosing no face of their own follow. */
  body: ChalkLeeTextAppearance;
  /** The template's own CSS, whose page-wide faces words without faces of their own show. */
  css?: string;
}) {
  const defaultChinese = useChalkLeeChineseFont();
  const { families: localFamilies, load: loadLocalFonts } = useLocalFontFamilies();
  const families = look.fontFamilies ?? body.fontFamilies;
  const chinese = chalkLeeDocumentChineseFont(families), latin = chalkLeeDocumentLatinFont(families);
  // Faces the template sets on the whole page show through a style that names none of its own.
  const cssFaces = look.fontFamilies ? null : chalkLeeShownBody(body, css).cssFontFaces;
  const cssLatin = Boolean(cssFaces && chalkLeeFamiliesWithLatin(cssFaces, [CSS])[0] !== CSS);
  const chineseValue = cssFaces ? CSS : chinese ?? "default", latinValue = cssLatin ? CSS : latin ?? "default";
  const face = (which: "chinese" | "latin", value: string) => {
    if (value === CSS) return;
    onPatch({ fontFamilies: chalkLeeDocumentFontFamilies(families, which === "chinese" ? { chinese: value === "default" ? null : value } : { latin: value === "default" ? null : value }) });
  };
  const size = look.fontSizePt == null ? "custom" : String(look.fontSizePt);
  return <>
        <div className="chalklee-property-row">
          <span>中文字体</span>
          <AppSelect className="chalklee-property-select" label={`${name}中文字体`} menuWidth={240} menuAlign="end" value={chineseValue}
            options={withCurrent([
              { value: "default", label: "默认", meta: chalkLeeChineseFontLabel(defaultChinese), style: { fontFamily: quoteCssFontFamily(defaultChinese) } },
              ...chineseFontOptions(localFamilies)
            ], chineseValue, cssFaces ? "自定义" : chinese ? chalkLeeChineseFontLabel(chinese) : "默认")}
            onOpen={loadLocalFonts} onChange={value => face("chinese", value)} />
        </div>
        <div className="chalklee-property-row">
          <span>英文字体</span>
          <AppSelect className="chalklee-property-select" label={`${name}英文字体`} menuWidth={240} menuAlign="end" value={latinValue}
            options={withCurrent([
              { value: "default", label: "默认", meta: chalkLeeShownLatinLabel(body.fontFamilies), style: { fontFamily: quoteCssFontFamily(body.fontFamilies[0] ?? "") } },
              ...latinFontOptions(localFamilies).filter(option => option.value !== "auto").map(({ meta: _meta, ...option }) => option)
            ], latinValue, cssLatin ? "自定义" : latin ? chalkLeeLatinFontLabel(latin) : "默认")}
            onOpen={loadLocalFonts} onChange={value => face("latin", value)} />
        </div>
        <div className="chalklee-property-row">
          <span>字号</span>
          <AppSelect className="chalklee-property-select" label={`${name}字号`} menuWidth="fit" menuAlign="end" value={size}
            options={withCurrent(CHALKLEE_BODY_FONT_SIZES.map(item => ({ value: String(item.pt), label: chalkLeeBodyFontSizeLabel(item.pt), ...(item.name ? { meta: `${item.pt} 磅` } : {}) })), size,
              look.fontSizePt == null ? shown ? chalkLeeBodyFontSizeLabel(shown.sizePt) : "默认" : chalkLeeBodyFontSizeLabel(look.fontSizePt))}
            onChange={value => onPatch({ fontSizePt: Number(value) })} />
        </div>
        {/* Off is written as off, so a kind bold by the template or the application can be made plain. */}
        <ToggleRow label="加粗" checked={look.fontWeight ? look.fontWeight === "bold" : Boolean(shown?.bold)} onChange={on => onPatch({ fontWeight: on ? "bold" : "normal" })} />
        {kind?.italic ? null : <ToggleRow label="斜体" checked={look.italic ?? Boolean(shown?.italic)} onChange={on => onPatch({ italic: on })} />}
        {kind?.underline ? null : <ToggleRow label="下划线" checked={look.underline ?? Boolean(shown?.underline)} onChange={on => onPatch({ underline: on })} />}
        <ColorRow label="字色" value={look.color ?? null} shown={shown?.color} auto="自动" onChange={color => onPatch({ color })} />
  </>;
}

export function ChalkLeeLineHeightRow({ name, look, shown, onPatch }: Words) {
  const line = look.lineHeight == null ? "custom" : String(look.lineHeight);
  return <div className="chalklee-property-row">
          <span>行距</span>
          <AppSelect className="chalklee-property-select" label={`${name}行距`} menuWidth="fit" menuAlign="end" value={line}
            options={withCurrent(CHALKLEE_BODY_LINE_HEIGHTS.map(value => ({ value: String(value), label: chalkLeeBodyLineHeightLabel(value) })), line,
              look.lineHeight == null ? shown?.lineHeight ? chalkLeeBodyLineHeightLabel(shown.lineHeight) : "默认" : chalkLeeBodyLineHeightLabel(look.lineHeight))}
            onChange={value => onPatch({ lineHeight: Number(value) })} />
        </div>;
}
