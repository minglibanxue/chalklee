import { useEffect, useRef, useState } from "react";
import type { ChalkLeeColumnRule, ChalkLeePageAppearance } from "@chalklee/format";
import { chalkLeeColumnLayout, chalkLeePageSizePt } from "./pagination";
import { CHALKLEE_CUSTOM_PAPER, CHALKLEE_PAPERS, CHALKLEE_PAPER_SIDE_MM, chalkLeeMarginPreset, chalkLeeMarginPresets, chalkLeePaperOf, chalkLeePaperPatch, chalkLeePaperSidePatch, type ChalkLeePagePatch } from "./pageSettings";
import { AppSelect } from "../ui/AppSelect";
import { SettingsSwitch } from "../settings/settingsControls";

const mm = (pt: number) => Math.round(pt * 254 / 72) / 10;
const columnLabels = ["单栏", "双栏", "三栏", "四栏", "五栏", "六栏", "七栏", "八栏", "九栏", "十栏", "十一栏", "十二栏"];

export function ChalkLeePaperProperties({ page, onChange }: { page: ChalkLeePageAppearance; onChange?(patch: ChalkLeePagePatch): void }) {
  const [customMargins, setCustomMargins] = useState(false);
  // A paper with a name shows no sizes to type until 自定义 is chosen.
  const [customPaper, setCustomPaper] = useState(false);
  const marginInputsRef = useRef<HTMLDivElement>(null), paperInputsRef = useRef<HTMLDivElement>(null);
  const paper = customPaper ? null : chalkLeePaperOf(page);
  const { width, height } = chalkLeePageSizePt(page);
  const columns = chalkLeeColumnLayout(page);
  const preset = chalkLeeMarginPreset(page);
  const showCustomMargins = customMargins || preset === "custom";
  const color = page.background.type === "solid" ? page.background.color : page.background.fallbackColor;
  function editInputs(ref: React.RefObject<HTMLDivElement | null>) {
    requestAnimationFrame(() => {
      const inputs = ref.current;
      inputs?.scrollIntoView({ block: "nearest" });
      inputs?.querySelector("input")?.focus({ preventScroll: true });
    });
  }
  return <fieldset className="chalklee-property-card chalklee-paper-settings" aria-label="纸张属性" disabled={!onChange}>
    <div className="chalklee-paper-overview">
      <div className="chalklee-paper-miniature" aria-hidden="true" style={{ width: Math.min(28, 40 * width / height), aspectRatio: `${width} / ${height}`, background: color }}>
        <span style={{ inset: `${page.marginsPt.top / height * 100}% ${page.marginsPt.right / width * 100}% ${page.marginsPt.bottom / height * 100}% ${page.marginsPt.left / width * 100}%`, display: "flex", gap: `${columns.gapPt / width * 100}%` }}>
          {Array.from({ length: columns.count }, (_, index) => <i key={index} />)}
        </span>
      </div>
      <div className="chalklee-paper-size-details">
        <AppSelect className="chalklee-property-select" label="纸张大小" menuWidth="fit" value={paper?.id ?? CHALKLEE_CUSTOM_PAPER} disabled={!onChange}
          options={[...CHALKLEE_PAPERS.map(({ id, label, mm: sides }) => ({ value: id, label, ...(sides ? { meta: `${sides[0]} × ${sides[1]} mm` } : {}) })), { value: CHALKLEE_CUSTOM_PAPER, label: "自定义" }]}
          onChange={value => {
            setCustomPaper(value === CHALKLEE_CUSTOM_PAPER);
            const patch = chalkLeePaperPatch(page, value);
            if (patch) onChange?.(patch); else editInputs(paperInputsRef);
          }} />
        <small title={`${mm(width)} × ${mm(height)} mm`}>{mm(width)} × {mm(height)} mm</small>
      </div>
      <div className="chalklee-paper-layout-controls">
        <AppSelect className="chalklee-property-select" label="纸张方向" menuWidth="fit" menuAlign="end" value={page.orientation} disabled={!onChange}
          options={[{ value: "portrait", label: "纵向" }, { value: "landscape", label: "横向" }]}
          onChange={value => onChange?.({ orientation: value as ChalkLeePageAppearance["orientation"] })} />
        <AppSelect className="chalklee-property-select" label="栏数" menuWidth="fit" menuAlign="end" value={String(columns.count)} disabled={!onChange}
          options={Array.from({ length: Math.max(3, columns.maxCount) }, (_, index) => ({ value: String(index + 1), label: columnLabels[index], disabled: index >= columns.maxCount }))}
          onChange={value => onChange?.({ columnCount: Number(value) })} />
      </div>
    </div>
    {paper ? null : <div ref={paperInputsRef} className="chalklee-margin-inputs">
      {([["width", "宽", width], ["height", "高", height]] as const).map(([side, label, value]) => <PageMillimetreInput key={side} label={label} ariaLabel={`纸张${label}（毫米）`} value={value}
        min={CHALKLEE_PAPER_SIDE_MM[0]} max={CHALKLEE_PAPER_SIDE_MM[1]} onChange={value => { const patch = chalkLeePaperSidePatch(page, side, mm(value)); if (patch) onChange?.(patch); }} />)}
    </div>}
    {columns.count > 1 ? <div className="chalklee-property-row" title={`每栏 ${mm(columns.widthPt)} mm`}>
      <span>栏间距</span>
      <PageMillimetreInput ariaLabel="栏间距（毫米）" value={columns.gapPt} max={Math.floor(columns.maxGapPt * 25.4 / 72 * 10) / 10} onChange={value => onChange?.({ columnGapPt: value })} />
    </div> : null}
    {columns.count > 1 ? <div className="chalklee-property-row">
      <span>分隔线</span>
      <AppSelect className="chalklee-property-select" label="分隔线" menuWidth="fit" menuAlign="end" value={page.columnRule?.style ?? "none"} disabled={!onChange}
        options={[{ value: "none", label: "无" }, { value: "solid", label: "实线" }, { value: "dashed", label: "虚线" }, { value: "dotted", label: "点线" }]}
        onChange={value => onChange?.({ columnRule: value === "none" ? undefined : { ...page.columnRule, style: value as ChalkLeeColumnRule["style"] } })} />
    </div> : null}
    <div className="chalklee-margin-settings">
      <div className="chalklee-property-row">
        <span>页边距</span>
        <AppSelect className="chalklee-property-select" label="页边距" menuWidth="fit" menuAlign="end" disabled={!onChange}
          value={showCustomMargins ? "custom" : preset}
          options={[...chalkLeeMarginPresets.map(item => ({ value: item.id, label: item.label, meta: `${mm(item.pt)} mm` })), { value: "custom", label: "自定义" }]}
          onChange={value => {
            const item = chalkLeeMarginPresets.find(candidate => candidate.id === value);
            if (!item) { setCustomMargins(true); return editInputs(marginInputsRef); }
            onChange?.({ marginsPt: { top: item.pt, right: item.pt, bottom: item.pt, left: item.pt } });
            setCustomMargins(false);
          }} />
      </div>
      {showCustomMargins ? <div ref={marginInputsRef} className="chalklee-margin-inputs">
        {/* A book's even pages have them the other way round: left and right are the spine's side and the outer one. */}
        {([['top', '上', '上'], ['bottom', '下', '下'], ['left', '左', '内侧'], ['right', '右', '外侧']] as const).map(([side, label, bound]) => {
          const name = page.differentOddEven ? bound : label;
          return <PageMillimetreInput key={side} label={name.slice(0, 1)} ariaLabel={`${name}页边距（毫米）`} value={page.marginsPt[side]}
            max={mm((side === "top" || side === "bottom" ? height - page.marginsPt[side === "top" ? "bottom" : "top"] : width - page.marginsPt[side === "left" ? "right" : "left"]) - 36)}
            onChange={value => onChange?.({ marginsPt: { [side]: value } })} />;
        })}
      </div> : null}
      {/* A book's even pages the other way round: its margins, header, footer and decorations, one setting. */}
      <div className="chalklee-property-row">
        <span>奇偶页不同</span>
        <SettingsSwitch label="奇偶页不同" checked={Boolean(page.differentOddEven)} disabled={!onChange} onChange={on => onChange?.({ differentOddEven: on || undefined })} />
      </div>
    </div>
  </fieldset>;
}

export function PageMillimetreInput({ label, ariaLabel, value, min = 0, max, onChange }: { label?: string; ariaLabel?: string; value: number; min?: number; max: number; onChange(value: number): void }) {
  const [draft, setDraft] = useState(String(mm(value)));
  const cancel = useRef(false);
  useEffect(() => setDraft(String(mm(value))), [value]);
  return <label>{label ? <span>{label}</span> : null}<span className="chalklee-paper-number-input" data-unit="mm"><input data-chalklee-page-draft="" aria-label={ariaLabel ?? `${label}页边距（毫米）`} type="number" min={min} max={max} step="0.1" value={draft}
    onFocus={() => { cancel.current = false; }} onChange={event => setDraft(event.target.value)}
    onBlur={event => {
      // Enter and manual save commit exactly the value visible in the input.
      const entered = event.currentTarget.value;
      const number = Number(entered);
      if (!cancel.current && entered.trim() && Number.isFinite(number) && number >= min && number <= max && Math.abs(number - mm(value)) > .001) onChange(number * 72 / 25.4);
      setDraft(String(mm(value)));
    }}
    onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel.current = true; event.currentTarget.blur(); }
      if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
    }} /><small aria-hidden="true">mm</small></span></label>;
}
