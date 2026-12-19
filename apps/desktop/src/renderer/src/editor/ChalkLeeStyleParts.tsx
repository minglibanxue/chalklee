import { ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChalkLeeStyleAsk } from "./ChalkLeeBoxProperties";
import { ChalkLeePartPage } from "./ChalkLeeLookStrip";
import { useChalkLeeInspector, type ChalkLeeInspectorPage } from "./inspectorContext";
import { arriveAtSubpage, InspectorSubpage } from "./InspectorSubpage";

/** One part of how a kind looks: 外框, 题号, 文字. */
export interface ChalkLeeStylePart {
  key: string;
  name: string;
  /** What it is set to now, 斜标. */
  value?: ReactNode;
  /** Not as the template's style has it. */
  changed?: boolean;
  /** Its choices, on a page of their own. */
  page: { title: string; content(): ReactNode };
}

/**
 * 分项调整: what a kind's look is made of, under the template's styles for it, each part a row saying what it is now that
 * opens its choices, as the first page of 排版 lists the kinds. So the page shows one row of looks, those taken whole.
 * Of a template's style, `restore` takes every part changed back as the style has it.
 */
export function ChalkLeeStyleParts({ parts, label, page = "document", opened, restore, ask = true, onLeave, children }: {
  parts: readonly ChalkLeeStylePart[];
  /** Null where the kind is in no template's style, so they are parts of nothing. */
  label: string | null;
  /** The panel's page these rows are on, which a part's choices are laid over. */
  page?: ChalkLeeInspectorPage;
  /** Which part's page shows and setting it, kept by a caller that a page opened from there comes back to. */
  opened?: readonly [string | null, (open: string | null) => void];
  restore?: { name: string; onRestore(): void } | null;
  /** Whether a part can be described to ChalkLee AI. */
  ask?: boolean;
  /** A part's page closed: nothing pointed at there stays previewed. */
  onLeave?(): void;
  /** Settings short enough for a row of their own, after the parts. */
  children?: ReactNode;
}) {
  const { askAssistant } = useChalkLeeInspector();
  const own = useState<string | null>(null);
  const [open, setOpen] = opened ?? own;
  const rows = useRef<Record<string, HTMLButtonElement | null>>({});
  const subpage = useRef<HTMLDivElement>(null);
  const moved = useRef<"in" | string | null>(null);
  useLayoutEffect(() => {
    const to = moved.current;
    moved.current = null;
    if (to === "in") arriveAtSubpage(subpage.current);
    else if (to) rows.current[to]?.focus({ preventScroll: true });
  }, [open]);
  const shown = parts.find(part => part.key === open)?.page;
  return <section className="chalklee-inspector-section" aria-label={label ?? "样式"}>
    {label ? <header>
      <strong>{label}</strong>
      {restore ? <button type="button" className="chalklee-property-action" onClick={restore.onRestore}>恢复成{restore.name}</button> : null}
    </header> : null}
    <div className="chalklee-property-card">
      {parts.map(part => <button key={part.key} ref={element => { rows.current[part.key] = element; }} type="button" className="chalklee-property-row chalklee-property-link"
        onClick={() => { moved.current = "in"; setOpen(part.key); }}>
        <span>{part.name}</span>
        {part.value || part.changed ? <small>{part.value}{part.changed ? part.value ? "，已改" : "已改" : null}</small> : null}
        <ChevronRight size={14} aria-hidden="true" />
      </button>)}
      {children}
    </div>
    {shown ? <InspectorSubpage ref={subpage} page={page} title={shown.title}
      onBack={() => { if (subpage.current?.contains(document.activeElement)) moved.current = open; onLeave?.(); setOpen(null); }}>
      {ask && askAssistant ? <div className="chalklee-style-detail-ask">
        <ChalkLeeStyleAsk onAsk={wish => askAssistant(`给${shown.title}设计样式：${wish}`)} />
      </div> : null}
      <ChalkLeePartPage.Provider value={true}>{shown.content()}</ChalkLeePartPage.Provider>
    </InspectorSubpage> : null}
  </section>;
}
