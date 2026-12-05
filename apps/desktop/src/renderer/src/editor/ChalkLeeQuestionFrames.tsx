import { ChevronRight, ListOrdered, RectangleHorizontal } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { SettingsSwitch } from "../settings/settingsControls";
import type { ChalkLeeQuestionFrameChoice } from "./questionFrameStyles";
import { chalkLeeQuestionAppearance } from "./questionAppearance";
import { arriveAtSubpage, InspectorSubpage } from "./InspectorSubpage";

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
 * “题框” in the question properties, rows of their card “题号与题框”: one naming this question's frame that opens the
 * choices on a page of their own over the question's — the frames this document has (例题、变式训练 from its layout),
 * no frame, and the preset shapes. Choosing one frames this question in one undoable step; its own title stays.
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
  const subpage = useRef<HTMLDivElement>(null);
  // Where keyboard focus goes once the page has changed; nowhere when it only shows again for the next question.
  const moved = useRef<"in" | "back" | null>(null);
  useLayoutEffect(() => {
    const to = moved.current;
    moved.current = null;
    if (to === "in") arriveAtSubpage(subpage.current);
    else if (to === "back") row.current?.focus({ preventScroll: true });
  }, [open]);
  const back = () => {
    if (subpage.current?.contains(document.activeElement)) moved.current = "back";
    onOpenChange(false);
  };
  const thumb = (choice: ChalkLeeQuestionFrameChoice) => (
    <button key={choice.id} type="button" className="chalklee-box-style-thumb" aria-pressed={choice.selected} title={choice.name}
      onClick={() => onPick(choice)}>
      <FramePaper choice={choice} />
      <small>{choice.name}</small>
    </button>
  );
  return (
    <>
      <button ref={row} type="button" className="chalklee-property-row chalklee-property-link" onClick={() => { moved.current = "in"; onOpenChange(true); }}>
        <RectangleHorizontal size={16} strokeWidth={1.75} aria-hidden="true" /><span>题框</span><small>{current}</small><ChevronRight size={14} aria-hidden="true" />
      </button>
      {numbering ? <div className="chalklee-property-row chalklee-question-frame-numbering" data-on={numbering.on ? "true" : undefined}
        title="这种题框的题从 1 起自己编号，如例1、例2，不占正文的题号">
        <ListOrdered size={16} strokeWidth={1.75} aria-hidden="true" /><span>单独编号</span>
        <SettingsSwitch label="单独编号" checked={numbering.on} onChange={numbering.onChange} />
      </div> : null}
      {/* In sections like the box styles: the document's own frames, then no frame and the preset shapes. */}
      {open ? <InspectorSubpage ref={subpage} page="selection" title="题框" onBack={back}>
        <div className="chalklee-box-style-gallery">
          {([["本文档", gallery.own], ["预设样式", [gallery.none, ...gallery.presets]]] as const).filter(([, items]) => items.length).map(([title, items]) => (
            <section key={title} className="chalklee-inspector-section" aria-label={title}>
              <header><strong>{title}</strong></header>
              <div className="chalklee-box-style-thumbs">{items.map(thumb)}</div>
            </section>
          ))}
        </div>
      </InspectorSubpage> : null}
    </>
  );
}
