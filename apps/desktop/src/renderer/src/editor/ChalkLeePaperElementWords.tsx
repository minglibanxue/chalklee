import type { ReactNode } from "react";
import { chalkLeeRunningGapPt, chalkLeeRunningLook, chalkLeeTocLevels, chalkLeeTocLook } from "@chalklee/format";
import type { ChalkLeeHeaderFooter, ChalkLeePageNumberStyle, ChalkLeeRunningLineStyle, ChalkLeeTableOfContents, ChalkLeeTableOfContentsStyle, ChalkLeeTextAppearance } from "@chalklee/format";
import { AppSelect } from "../ui/AppSelect";
import { chalkLeeBodyFontSizeLabel } from "./bodySettings";
import { ChalkLeeFontSizeSelect } from "./ChalkLeeMeasureSelects";
import { NumberRow } from "./ChalkLeeParagraphRows";
import { ChalkLeeStyleParts } from "./ChalkLeeStyleParts";
import { ChalkLeeFaceRows, ColorRow, ToggleRow } from "./ChalkLeeWordRows";

const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));
const settled = <T extends object>(style: T): T => Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined)) as T;
const ignore = () => {};

/** 文字 of a header or footer: its faces, size and weight, and how far it stands from the body. */
export function ChalkLeeRunningWords({ name, headerFooter, place, marginPt, body, onChange }: {
  name: string; headerFooter: ChalkLeeHeaderFooter; place: "header" | "footer";
  /** The page margin it stands in, which its distance from the body follows while none is set. */
  marginPt: number;
  body: ChalkLeeTextAppearance;
  onChange(style: ChalkLeeRunningLineStyle): void;
}) {
  const line = headerFooter[place], style = line?.style ?? {}, look = chalkLeeRunningLook(headerFooter, line);
  // One taken off is passed on as such: a look that says nothing of it keeps what the line had.
  const set = (change: Partial<ChalkLeeRunningLineStyle>) => onChange({ ...style, ...change });
  return <section className="chalklee-inspector-section" aria-label="文字">
    <header><strong>文字</strong></header>
    <div className="chalklee-property-card">
      <ChalkLeeFaceRows name={name} look={{ fontFamilies: style.fontFamilies ?? headerFooter.fontFamilies }} shown={null} body={body} onPatch={({ fontFamilies }) => set({ fontFamilies })} />
      <div className="chalklee-property-row">
        <span>字号</span>
        <ChalkLeeFontSizeSelect label={`${name}字号`} value={look.fontSizePt} unset="" onChange={size => set({ fontSizePt: clamp(size, 6, 24) })} />
      </div>
      <ToggleRow label="加粗" checked={look.fontWeight === "bold"} onChange={on => set({ fontWeight: on ? "bold" : "normal" })} />
      <NumberRow label="与正文距离" name={name} field="" value={style.gapPt} placeholder={String(Math.round(chalkLeeRunningGapPt(marginPt) * 10) / 10)} limit={60} onPatch={ignore}
        onValue={value => set({ gapPt: value === null ? undefined : clamp(value, 0, 60) })} />
    </div>
  </section>;
}

/** The colours of a page number drawn in a badge: the badge's, and its number's. */
export function ChalkLeePageNumberColours({ style, lineColour, onChange }: { style: ChalkLeePageNumberStyle; lineColour: string; onChange(style: ChalkLeePageNumberStyle): void }) {
  const badge = style.color ?? lineColour;
  return <>
    <ColorRow label="底色" value={style.color ?? null} shown={lineColour} auto="同文字" onChange={color => onChange(settled({ ...style, color: color ?? undefined }))} />
    <ColorRow label="数字颜色" value={style.textColor ?? null} shown={style.look === "ring" ? badge : "#ffffff"} auto="自动" onChange={color => onChange(settled({ ...style, textColor: color ?? undefined }))} />
  </>;
}

const TITLE_LOOKS = [["plain", "普通"], ["blocks", "方块"], ["stack", "叠放"]] as const;
const TITLE_PLACES = [["center", "居中"], ["left", "靠左"]] as const;
const LEADERS = [{ value: "dots", label: "点线" }, { value: "line", label: "实线" }, { value: "none", label: "无" }];
const LEVELS = [{ value: "1", label: "只列一级标题" }, { value: "2", label: "列到二级标题" }, { value: "3", label: "列到三级标题" }];

function Segments<T extends string>({ label, choices, value, onChange }: { label: string; choices: readonly (readonly [T, string])[]; value: T; onChange(value: T): void }) {
  return <div className="chalklee-segmented" role="radiogroup" aria-label={label}>
    {choices.map(([choice, name]) => <button key={choice} type="button" role="radio" aria-checked={value === choice} onClick={() => onChange(choice)}>{name}</button>)}
  </div>;
}

/** What the contents lists and how its pages are set out, then its title, the top entries and the rest, each on a page of its own. */
export function ChalkLeeContentsSettings({ toc, body, mainColour, marginPt, onLevels, onChange }: {
  toc: ChalkLeeTableOfContents;
  body: ChalkLeeTextAppearance;
  mainColour: string;
  /** The page's own side margin, the contents' while it sets none. */
  marginPt: number;
  onLevels(levels: 1 | 2 | 3): void;
  onChange(style: ChalkLeeTableOfContentsStyle): void;
}) {
  const style = toc.style ?? {}, look = chalkLeeTocLook(style, mainColour);
  const set = (change: Partial<ChalkLeeTableOfContentsStyle>) => onChange(settled({ ...style, ...change }));
  const card = (rows: ReactNode) => <section className="chalklee-inspector-section" aria-label="设置"><div className="chalklee-property-card">{rows}</div></section>;
  return <>
    <section className="chalklee-inspector-section" aria-label="显示">
      <div className="chalklee-property-card">
        <div className="chalklee-property-row">
          <span>列出标题</span>
          <AppSelect className="chalklee-property-select" label="目录列出的标题" menuWidth="fit" menuAlign="end" value={String(chalkLeeTocLevels(toc))} options={LEVELS} onChange={value => onLevels(Number(value) as 1 | 2 | 3)} />
        </div>
        <div className="chalklee-property-row">
          <span>引线</span>
          <AppSelect className="chalklee-property-select" label="目录引线" menuWidth="fit" menuAlign="end" value={look.leader} options={LEADERS} onChange={value => set({ leader: value as typeof look.leader })} />
        </div>
        <NumberRow label="行高" name="目录" field="" value={look.rowHeightPt} limit={40} onPatch={ignore} onValue={value => (value === null || value >= 13) && set({ rowHeightPt: value === null ? undefined : clamp(value, 13, 40) })} />
        <NumberRow label="左右边距" name="目录" field="" value={style.sideMarginPt} placeholder={String(Math.round(marginPt * 10) / 10)} limit={160} onPatch={ignore}
          onValue={value => (value === null || value >= 20) && set({ sideMarginPt: value === null ? undefined : clamp(value, 20, 160) })} />
      </div>
    </section>
    <ChalkLeeStyleParts label="分项调整" ask={false} parts={[
      { key: "title", name: "目录标题", value: TITLE_LOOKS.find(([value]) => value === look.titleLook)![1], page: { title: "目录标题", content: () => card(<>
        <div className="chalklee-property-row"><span>样子</span><Segments label="目录标题的样子" choices={TITLE_LOOKS} value={look.titleLook} onChange={titleLook => set({ titleLook })} /></div>
        <div className="chalklee-property-row"><span>位置</span><Segments label="目录标题的位置" choices={TITLE_PLACES} value={look.titleAlign} onChange={titleAlign => set({ titleAlign })} /></div>
        <ToggleRow label="每页都显示" checked={look.titleOnEveryPage} onChange={on => set({ titleOnEveryPage: on || undefined })} />
      </>) } },
      { key: "first", name: "一级条目", value: look.firstLevelLook === "box" ? "加框" : undefined, page: { title: "一级条目", content: () => card(<>
        <ChalkLeeFaceRows name="一级条目" look={{ fontFamilies: look.firstLevelFontFamilies }} shown={null} body={body} onPatch={({ fontFamilies }) => set({ firstLevelFontFamilies: fontFamilies })} />
        <ToggleRow label="加粗" checked={look.firstLevelBold} onChange={on => set({ firstLevelBold: on })} />
        <ColorRow label="字色" value={style.firstLevelColor ?? null} shown={look.firstLevelColor} auto="同标题" onChange={color => set({ firstLevelColor: color ?? undefined })} />
        <ToggleRow label="加框" checked={look.firstLevelLook === "box"} onChange={on => set({ firstLevelLook: on ? "box" : undefined })} />
        <NumberRow label="上方留空" name="一级条目" field="" value={look.groupSpacePt} limit={40} onPatch={ignore} onValue={value => set({ groupSpacePt: value ? clamp(value, 0, 40) : undefined })} />
      </>) } },
      { key: "entries", name: "条目文字", value: style.fontSizePt ? chalkLeeBodyFontSizeLabel(style.fontSizePt) : undefined, page: { title: "条目文字", content: () => card(<>
        <ChalkLeeFaceRows name="目录条目" look={{ fontFamilies: style.fontFamilies }} shown={null} body={body}
          onPatch={({ fontFamilies }) => set({ fontFamilies })} />
        <div className="chalklee-property-row">
          <span>字号</span>
          <ChalkLeeFontSizeSelect label="目录条目字号" value={style.fontSizePt ?? null} unset="逐级变小" onChange={size => set({ fontSizePt: clamp(size, 8, 18) })} />
        </div>
        <ColorRow label="字色" value={style.color ?? null} shown={look.color} auto="自动" onChange={color => set({ color: color ?? undefined })} />
        <ToggleRow label="下级缩进" checked={look.indent} onChange={on => set({ indent: on ? undefined : false })} />
      </>) } }
    ]} />
  </>;
}
