import { chalkLeeFamiliesWithLatin, type ChalkLeeTextAppearance } from "@chalklee/format";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import {
  CHALKLEE_BODY_FONT_SIZES, CHALKLEE_BODY_LINE_HEIGHTS, CHALKLEE_BODY_SPACES_AFTER, chalkLeeBodyFontSizeLabel, chalkLeeBodyLineHeightLabel,
  chalkLeeBodySpaceLabel, chalkLeeShownBody, type ChalkLeeBodyPatch
} from "./bodySettings";
import { chineseFontOptions, latinFontOptions } from "../settings/fontOptions";
import {
  chalkLeeChineseFamilies, chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, chalkLeeDocumentLatinFont,
  chalkLeeLatinFontLabel, chalkLeeShownLatinLabel, useChalkLeeChineseFont
} from "./latinFont";
import { useLocalFontFamilies } from "./localFonts";
import { quoteCssFontFamily } from "../../../shared/document/bodyFonts";

/** The value a face shows by when the document CSS sets the page's faces. */
const CSS = "css";

/** A value the presets do not have, as the document has it, after them. */
const withCurrent = (options: AppSelectOption[], current: string, label: string): AppSelectOption[] =>
  options.some(option => option.value === current) ? options : [...options, { value: current, label }];

/**
 * “正文” in the document properties' “样式”: the Chinese and Latin faces, size, line height and space after of every
 * paragraph that sets none of its own, as one undoable step each. A template keeps them, so a teacher's own template
 * brings its body text too. Each face offers what 设置's 文档默认字体 does, with 默认 first: that part then follows
 * the face set there for every document; a face chosen here is this document's and wins over it.
 */
export function ChalkLeeBodyStyles({ body, defaultFonts, css, onChange }: {
  body: ChalkLeeTextAppearance;
  /** The fonts a body choosing none of its own is shown in here, to say what 默认 is now, also once a face is chosen. */
  defaultFonts: readonly string[];
  css: string | undefined;
  onChange(patch: ChalkLeeBodyPatch): void;
}) {
  // What the paper shows, the document CSS included; written some other way, it is 自定义 until one is chosen.
  const shown = chalkLeeShownBody(body, css);
  const size = shown.fontSizePt == null ? "custom" : String(shown.fontSizePt), line = shown.lineHeight == null ? "custom" : String(shown.lineHeight);
  const space = String(shown.paragraphSpaceAfterPt);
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
    ...latinFontOptions(localFamilies).filter(option => option.value !== "auto").map(({ meta: _meta, ...option }) => option)
  ], latinValue, cssLatin ? "自定义" : latin ? chalkLeeLatinFontLabel(latin) : "默认");
  return <div className="chalklee-property-card" role="group" aria-label="正文">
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
      <AppSelect className="chalklee-property-select" label="正文字号" menuWidth="fit" menuAlign="end" value={size}
        options={withCurrent(CHALKLEE_BODY_FONT_SIZES.map(item => ({ value: String(item.pt), label: chalkLeeBodyFontSizeLabel(item.pt), ...(item.name ? { meta: `${item.pt} 磅` } : {}) })), size, shown.fontSizePt == null ? "自定义" : chalkLeeBodyFontSizeLabel(shown.fontSizePt))}
        onChange={value => onChange({ fontSizePt: Number(value) })} />
    </div>
    <div className="chalklee-property-row">
      <span>行距</span>
      <AppSelect className="chalklee-property-select" label="正文行距" menuWidth="fit" menuAlign="end" value={line}
        options={withCurrent(CHALKLEE_BODY_LINE_HEIGHTS.map(value => ({ value: String(value), label: chalkLeeBodyLineHeightLabel(value) })), line, shown.lineHeight == null ? "自定义" : chalkLeeBodyLineHeightLabel(shown.lineHeight))}
        onChange={value => onChange({ lineHeight: Number(value) })} />
    </div>
    <div className="chalklee-property-row">
      <span>段后</span>
      <AppSelect className="chalklee-property-select" label="段后间距" menuWidth="fit" menuAlign="end" value={space}
        options={withCurrent(CHALKLEE_BODY_SPACES_AFTER.map(value => ({ value: String(value), label: chalkLeeBodySpaceLabel(value) })), space, chalkLeeBodySpaceLabel(Number(space)))}
        onChange={value => onChange({ paragraphSpaceAfterPt: Number(value) })} />
    </div>
  </div>;
}
