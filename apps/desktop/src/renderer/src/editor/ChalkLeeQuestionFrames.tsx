import { ChevronDown, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { SettingsSwitch } from "../settings/settingsControls";
import type { ChalkLeeQuestionFrameChoice } from "./questionFrameStyles";
import { chalkLeeQuestionAppearance } from "./questionAppearance";
import { revealOpenedChoices } from "./revealOpened";

/** A question drawn small with the paper's frame markup and CSS: its frame and title, the stem as grey lines. */
function FramePaper({ choice }: { choice: ChalkLeeQuestionFrameChoice }) {
  const framed = Boolean(choice.style.frame || choice.style.border || choice.style.backgroundColor);
  const { runtimeStyle, runtimeFrame } = chalkLeeQuestionAppearance(framed ? choice.style : undefined);
  return (
    <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
      <section className="chalklee-box chalklee-question-frame-thumb" data-chalklee-box="" data-frame-plain={framed ? undefined : ""}
        data-question-frame={runtimeFrame ? runtimeFrame.labelPosition ?? "top-left" : undefined} data-frame-design={runtimeFrame?.design}
        style={runtimeStyle ?? undefined}>
        {runtimeFrame ? <>
          <span className="chalklee-frame-decoration" data-chalklee-frame-decoration="" />
          <span className="chalklee-question-frame-label" data-chalklee-frame-label="" data-label-style={runtimeFrame.labelStyle ?? "plain"}>
            <span className="chalklee-question-frame-label-text">{runtimeFrame.label || choice.name}</span>
          </span>
        </> : null}
        <div className="chalklee-box-content"><i /><i /><i /></div>
      </section>
    </span>
  );
}

/**
 * “题框” in the question properties: a row naming this question's frame that opens the choices in place — the frames
 * this document has (例题、变式训练 from its layout), no frame, and the preset shapes. Choosing one frames this
 * question in one undoable step; its own title stays.
 */
export function ChalkLeeQuestionFrames({ gallery, onPick, numbering, open, onOpenChange }: {
  gallery: { own: ChalkLeeQuestionFrameChoice[]; none: ChalkLeeQuestionFrameChoice; presets: ChalkLeeQuestionFrameChoice[] };
  onPick(choice: ChalkLeeQuestionFrameChoice): void;
  /** For a framed question: whether its frame numbers its questions (例1, 例2), and turning that on or off. */
  numbering?: { on: boolean; onChange(on: boolean): void };
  /** Whether the choices show, kept by the editor so they stay open from one question to the next. */
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const choices = [...gallery.own, gallery.none, ...gallery.presets];
  // A frame ChalkLee AI made for this question alone is none of the choices.
  const current = choices.find(choice => choice.selected)?.name ?? "自定义";
  const row = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (opened.current && open) revealOpenedChoices(row.current);
    opened.current = false;
  }, [open]);
  const thumb = (choice: ChalkLeeQuestionFrameChoice) => (
    <button key={choice.id} type="button" className="chalklee-box-style-thumb" aria-pressed={choice.selected} title={choice.name}
      onClick={() => onPick(choice)}>
      <FramePaper choice={choice} />
      <small>{choice.name}</small>
    </button>
  );
  return (
    <section className="chalklee-property-group chalklee-question-frames" aria-label="题框">
      <header>题框</header>
      <div className="chalklee-property-card">
        <button ref={row} type="button" className="chalklee-property-row chalklee-property-link" aria-expanded={open}
          onClick={() => { opened.current = !open; onOpenChange(!open); }}>
          <span>样式</span><small>{current}</small>
          {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        </button>
        {open ? <div className="chalklee-style-choices" role="group" aria-label="题框样式">
          <div className="chalklee-box-style-thumbs">{choices.map(thumb)}</div>
        </div> : null}
        {/* Below the frames, so it appears without moving the one just chosen. */}
        {numbering ? <div className="chalklee-property-row chalklee-question-frame-numbering" data-on={numbering.on ? "true" : undefined}
          title="这种题框的题从 1 起自己编号，如例1、例2，不占正文的题号">
          <span>单独编号</span>
          <SettingsSwitch label="单独编号" checked={numbering.on} onChange={numbering.onChange} />
        </div> : null}
      </div>
    </section>
  );
}
