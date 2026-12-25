import { ALargeSmall, Copy, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { WhiteboardInkSwatch } from "../palette";
import { WHITEBOARD_PEN_WIDTHS } from "../palette";

const GAP = 12, EDGE = 12;

/** What the bar sets, where all that is selected has the same; undefined where it differs, null where it has none. */
export interface SelectionLook { color: string | null | undefined; width: number | null | undefined; dashed: boolean | null | undefined; /** Letters at the corners of the one figure selected; null when they do not apply. */ names: string | null }

/**
 * Beside what is selected: its color, lines and letters. `around` is the selection on the screen, and `right` the room the
 * toolbar takes there.
 */
export function SelectionBar({ look, swatches, around, right, onColor, onWidth, onDashed, onNames, onCopy, onDelete }: {
  look: SelectionLook; swatches: readonly WhiteboardInkSwatch[]; around: { left: number; top: number; right: number; bottom: number }; right: number;
  onColor(color: string): void; onWidth(width: number): void; onDashed(dashed: boolean): void;
  /** Null gives the figure its usual letters, an empty text takes them away. */
  onNames(names: string | null): void;
  onCopy(): void; onDelete(): void;
}) {
  const bar = useRef<HTMLDivElement>(null), [open, setOpen] = useState<"color" | "width" | null>(null), [draft, setDraft] = useState<string | null>(null);
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    const { offsetWidth: width, offsetHeight: height } = element, above = around.top - GAP - height, below = around.bottom + GAP;
    const left = Math.max(EDGE, Math.min(window.innerWidth - right - width, (around.left + around.right) / 2 - width / 2));
    // Above, or below where there is no room, and by the upper edge when what is selected fills the board.
    const top = above >= EDGE ? above : below + height <= window.innerHeight - 76 ? below : Math.max(EDGE, around.top + GAP);
    Object.assign(element.style, { left: `${left}px`, top: `${top}px`, visibility: "" });
  });
  const named = look.names !== null && look.names !== "";
  return (
    <div ref={bar} className="wb-selection-bar" role="toolbar" aria-label="选中的图形" style={{ visibility: "hidden" }}>
      {look.color !== null ? (
        <button type="button" className={open === "color" ? "active" : ""} title="颜色" aria-label="颜色" aria-expanded={open === "color"} onClick={() => setOpen(open === "color" ? null : "color")}>
          <span className="wb-bar-color" style={look.color ? { backgroundColor: look.color } : { backgroundImage: "conic-gradient(var(--wb-chrome-muted), var(--wb-chrome-border), var(--wb-chrome-muted))" }} />
        </button>
      ) : null}
      {look.width !== null ? (
        <button type="button" className={open === "width" ? "active" : ""} title="粗细" aria-label="粗细" aria-expanded={open === "width"} onClick={() => setOpen(open === "width" ? null : "width")}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true"><path d="M2 3.5h12" strokeWidth="1" /><path d="M2 7.5h12" strokeWidth="2" /><path d="M2 12.5h12" strokeWidth="3.2" /></svg>
        </button>
      ) : null}
      {look.dashed !== null ? (
        <button type="button" className={look.dashed ? "active" : ""} title={look.dashed ? "改为实线" : "改为虚线"} aria-label="虚线" aria-pressed={Boolean(look.dashed)} onClick={() => onDashed(!look.dashed)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><path d="M1.5 8h2.5M6.75 8h2.5M12 8h2.5" /></svg>
        </button>
      ) : null}
      {look.names !== null ? (
        <>
          <span className="wb-selection-sep" />
          <button type="button" className={`wb-selection-text${named ? " active" : ""}`} title={named ? "去掉字母" : "给顶点标上字母"} aria-pressed={named} onClick={() => { setDraft(null); onNames(named ? "" : null); }}><ALargeSmall size={16} /><span>标字母</span></button>
          {named ? <input className="wb-names-input" aria-label="字母" title="改字母，按顶点顺序写，如 ABC、A1、A'" value={draft ?? look.names} style={{ width: `${Math.min(14, Math.max(3.2, (draft ?? look.names).length * 0.78 + 1.6))}em` }}
            onChange={event => { setDraft(event.target.value); if (event.target.value.trim()) onNames(event.target.value); }}
            onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} onBlur={() => { if (draft !== null && !draft.trim()) onNames(""); setDraft(null); }} /> : null}
        </>
      ) : null}
      <span className="wb-selection-sep" />
      <button type="button" title="复制一个" aria-label="复制一个" onClick={onCopy}><Copy size={15} /></button>
      <button type="button" className="danger" title="删除" aria-label="删除" onClick={onDelete}><Trash2 size={15} /></button>
      {open ? (
        <div className="wb-selection-more">
          {open === "color" ? swatches.map(({ id, label, color }) => <button key={id} type="button" className={`wb-swatch-btn${look.color === color ? " active" : ""}`} style={{ backgroundColor: color }} title={label} aria-label={label} onClick={() => { onColor(color); setOpen(null); }} />)
            : WHITEBOARD_PEN_WIDTHS.map(width => <button key={width} type="button" className={`wb-width-btn${look.width === width ? " active" : ""}`} aria-label={`粗细 ${width}`} onClick={() => { onWidth(width); setOpen(null); }}><span style={{ width: `${width + 3}px`, height: `${width + 3}px` }} /></button>)}
        </div>
      ) : null}
    </div>
  );
}
