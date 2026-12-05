import type { ChalkLeeTextAppearance } from "@chalklee/format";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import {
  CHALKLEE_BODY_FONT_SIZES, CHALKLEE_BODY_LINE_HEIGHTS, CHALKLEE_BODY_SPACES_AFTER, chalkLeeBodyFontSizeLabel, chalkLeeBodyLineHeightLabel,
  chalkLeeBodySpaceLabel, chalkLeeShownBody, type ChalkLeeBodyPatch
} from "./bodySettings";
import { CHINESE_FONT_OPTIONS, chalkLeeChineseFamilies, chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, useChalkLeeChineseFont } from "./latinFont";

/** A value the presets do not have, as the document has it, after them. */
const withCurrent = (options: AppSelectOption[], current: string, label: string): AppSelectOption[] =>
  options.some(option => option.value === current) ? options : [...options, { value: current, label }];

/**
 * “正文” in the document properties' “样式”: the Chinese face, size, line height and space after of every paragraph
 * that sets none of its own, as one undoable step each. A template keeps them, so a teacher's own template brings its
 * body text too. 默认 follows the face set for every document in 设置; a face chosen here is this document's, and
 * only the faces every computer has are offered, so a document or template looks the same on another one.
 */
export function ChalkLeeBodyStyles({ body, css, onChange }: { body: ChalkLeeTextAppearance; css: string | undefined; onChange(patch: ChalkLeeBodyPatch): void }) {
  // What the paper shows, the document CSS included; written some other way, it is 自定义 until one is chosen.
  const shown = chalkLeeShownBody(body, css);
  const size = shown.fontSizePt == null ? "custom" : String(shown.fontSizePt), line = shown.lineHeight == null ? "custom" : String(shown.lineHeight);
  const space = String(shown.paragraphSpaceAfterPt);
  const defaultFace = useChalkLeeChineseFont();
  const own = chalkLeeDocumentChineseFont(body.fontFamilies);
  const face = (value: string) => ({ fontFamily: chalkLeeChineseFamilies(value).join(", ") });
  return <div className="chalklee-property-card" role="group" aria-label="正文">
    <div className="chalklee-property-row">
      <span>中文字体</span>
      <AppSelect className="chalklee-property-select" label="正文中文字体" menuWidth="fit" menuAlign="end" value={own ?? "default"}
        options={withCurrent([
          { value: "default", label: "默认", meta: chalkLeeChineseFontLabel(defaultFace), style: face(defaultFace) },
          ...CHINESE_FONT_OPTIONS.map(option => ({ value: option.value, label: option.label, style: face(option.value) }))
        ], own ?? "default", own ? chalkLeeChineseFontLabel(own) : "默认")}
        onChange={value => onChange({ fontFamilies: chalkLeeDocumentFontFamilies(body.fontFamilies, value === "default" ? null : value) })} />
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
