import type { Editor } from "@tiptap/core";
import type { ChalkLeeParagraphLook, ChalkLeeTextAppearance } from "@chalklee/format";
import { useLayoutEffect, useRef } from "react";
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ChevronDown, Italic, Underline } from "lucide-react";
import { AppSelect } from "../ui/AppSelect";
import { chineseFontOptions } from "../settings/fontOptions";
import { chalkLeeBodyFontSizeLabel, chalkLeeBodyLineHeightLabel, CHALKLEE_BODY_LINE_HEIGHTS } from "./bodySettings";
import { ChalkLeeStyleColor } from "./ChalkLeeStyleColor";
import { chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, useChalkLeeChineseFont } from "./latinFont";
import { useLocalFontFamilies } from "./localFonts";
import { chalkLeeApplyStyle, useChalkLeeStyleRevision } from "./ChalkLeeParagraphStyles";
import { chalkLeeStyleLookIn, chalkLeeStylePatchProblem, chalkLeeStyleTransaction, type ChalkLeeStylePatch } from "./paragraphStyleEdits";
import { ToolbarButton } from "./toolbarControls";
import { useChalkLeeShownLook } from "./shownLook";

const DEFAULT = "default";
const SIZES = [9, 10, 10.5, 11, 12, 14, 15, 16, 18, 20, 22, 24, 26, 28, 36];
const ALIGNS: ReadonlyArray<{ value: NonNullable<ChalkLeeParagraphLook["textAlign"]>; label: string }> = [
  { value: "left", label: "左对齐" }, { value: "center", label: "居中" }, { value: "right", label: "右对齐" }, { value: "justify", label: "两端对齐" }
];
const ALIGN_ICONS = { left: AlignLeft, center: AlignCenter, right: AlignRight, justify: AlignJustify } as const;
const trim = (value: number) => String(Number(value.toFixed(2)));

/**
 * The toolbar's middle while the paper is laid out: the same controls as for words, acting on the kind picked on the
 * paper — every 标题 2 at once — through the document's style sheet, each change one undo step.
 */
export function ChalkLeeTypesetStrip({ editor, styleKey, label, count, selector, body }: {
  editor: Editor;
  /** The style the controls change; null while nothing is picked, or for a kind whose look has a page of its own. */
  styleKey: string | null;
  label: string | null;
  count: number;
  selector: string | null;
  body: ChalkLeeTextAppearance;
}) {
  useChalkLeeStyleRevision(editor);
  const { families: localFamilies, load: loadLocalFonts } = useLocalFontFamilies();
  const defaultChinese = useChalkLeeChineseFont();
  const shown = useChalkLeeShownLook(editor, selector);
  const look = styleKey ? chalkLeeStyleLookIn(editor.state, styleKey) : {};
  const off = !styleKey;
  const patch = (next: ChalkLeeStylePatch) => {
    if (styleKey && !chalkLeeStylePatchProblem(next)) chalkLeeApplyStyle(editor, chalkLeeStyleTransaction(editor.state, styleKey, next));
  };
  const families = look.fontFamilies ?? body.fontFamilies;
  const chinese = look.fontFamilies ? chalkLeeDocumentChineseFont(look.fontFamilies) : null;
  const shownChinese = chinese ?? (shown ? chalkLeeDocumentChineseFont(shown.families) : null) ?? chalkLeeDocumentChineseFont(body.fontFamilies) ?? defaultChinese;
  const size = look.fontSizePt ?? shown?.sizePt ?? null;
  const bold = look.fontWeight ? look.fontWeight === "bold" : Boolean(shown?.bold);
  const italic = look.italic ?? Boolean(shown?.italic);
  const underline = look.underline ?? Boolean(shown?.underline);
  const align = (look.textAlign ?? shown?.align ?? "left") as keyof typeof ALIGN_ICONS;
  const AlignIcon = ALIGN_ICONS[align] ?? AlignLeft;
  const line = look.lineHeight ?? shown?.lineHeight ?? null;
  const scope = useRef<HTMLSpanElement>(null);
  // What a narrow window wraps out of sight leaves the tab order with it.
  useLayoutEffect(() => {
    const row = scope.current?.parentElement;
    if (!row) return;
    const fit = () => {
      const bottom = row.getBoundingClientRect().bottom;
      for (const item of row.querySelectorAll<HTMLElement>(":scope > *")) item.style.visibility = item.getBoundingClientRect().top >= bottom - 1 ? "hidden" : "";
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    return () => observer.disconnect();
  }, [off, label, count]);
  return <>
    <span ref={scope} className="chalklee-typeset-scope" data-empty={label ? undefined : ""}>
      {label ? <><b>{label}</b><span>{count} 处</span></> : "点卷面选一类"}
    </span>
    {off ? null : <>
    <AppSelect className="chalklee-typeset-select is-font" label="中文字体" title="中文字体" menuWidth={240} disabled={off}
      value={chinese ?? DEFAULT} valueLabel={off ? "字体" : shownChinese ? chalkLeeChineseFontLabel(shownChinese) : "默认"}
      options={[{ value: DEFAULT, label: "默认" }, ...chineseFontOptions(localFamilies)]}
      onOpen={loadLocalFonts}
      onChange={value => patch({ fontFamilies: chalkLeeDocumentFontFamilies(families, { chinese: value === DEFAULT ? null : value }) })} />
    <AppSelect className="chalklee-typeset-select is-size" label="字号" title="字号" menuWidth="fit" disabled={off}
      value={look.fontSizePt != null ? String(look.fontSizePt) : DEFAULT} valueLabel={off || size == null ? "字号" : trim(size)}
      options={[{ value: DEFAULT, label: "默认" }, ...SIZES.map(pt => {
        const name = chalkLeeBodyFontSizeLabel(pt);
        return { value: String(pt), label: trim(pt), ...(name.endsWith("磅") ? {} : { meta: name }) };
      })]}
      onChange={value => patch({ fontSizePt: value === DEFAULT ? null : Number(value) })} />
    <ToolbarButton label="加粗" active={!off && bold} disabled={off} onClick={() => patch({ fontWeight: bold ? "normal" : "bold" })}><Bold size={15} /></ToolbarButton>
    <ToolbarButton label="斜体" active={!off && italic} disabled={off} onClick={() => patch({ italic: !italic })}><Italic size={15} /></ToolbarButton>
    <ToolbarButton label="下划线" active={!off && underline} disabled={off} onClick={() => patch({ underline: !underline })}><Underline size={15} /></ToolbarButton>
    {/* The letter with its colour under it, as the toolbar shows the text colour while writing. */}
    <span className="chalklee-typeset-color" data-disabled={off ? "" : undefined}>
      <ChalkLeeStyleColor label="字色" value={look.color ?? null} auto="自动" disabled={off}
        prefix={<span className="chalklee-typeset-color-mark" style={{ "--chalklee-text-color": look.color ?? shown?.color ?? "currentColor" } as React.CSSProperties} aria-hidden="true">A</span>}
        onChange={color => patch({ color })} />
    </span>
    <AppSelect className="chalklee-typeset-select is-align" label="对齐" title={off ? "对齐" : ALIGNS.find(item => item.value === align)?.label ?? "对齐"} menuWidth="fit" disabled={off}
      value={look.textAlign ?? DEFAULT} triggerIcon={<><AlignIcon size={15} aria-hidden="true" /><ChevronDown size={12} aria-hidden="true" /></>}
      options={[{ value: DEFAULT, label: "默认" }, ...ALIGNS]}
      onChange={value => patch({ textAlign: value === DEFAULT ? null : value as NonNullable<ChalkLeeParagraphLook["textAlign"]> })} />
    <AppSelect className="chalklee-typeset-select is-line" label="行距" title="行距" menuWidth="fit" disabled={off}
      value={look.lineHeight != null ? String(look.lineHeight) : DEFAULT} valueLabel={off || line == null ? "行距" : chalkLeeBodyLineHeightLabel(line)}
      options={[{ value: DEFAULT, label: "默认" }, ...CHALKLEE_BODY_LINE_HEIGHTS.map(value => ({ value: String(value), label: chalkLeeBodyLineHeightLabel(value) }))]}
      onChange={value => patch({ lineHeight: value === DEFAULT ? null : Number(value) })} />
    </>}
  </>;
}
