import { ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChalkLeeStyleColor } from "./ChalkLeeStyleColor";
import type { ChalkLeeColorScheme } from "./toolbarControls";

/**
 * Looks to choose from in one row that scrolls sideways, as the templates are first in 排版. The one in use (the child
 * pressed) shows when the row opens and when it changes; arrows at the ends move it a row's width less a look, for a
 * mouse with no sideways wheel, and its wheel turned up or down moves the row while there is room, then the panel.
 */
export function ChalkLeeLookStrip({ label, current, children }: {
  /** What the looks are, for the row and its arrows. */
  label: string;
  /** Changes when another look is in use, or the row's looks change before it: the one in use is brought into view. */
  current?: unknown;
  children: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = strip.current, tile = row?.querySelector<HTMLElement>("[aria-pressed='true']");
    if (!row || !tile) return;
    // Measured on screen: a look may sit in a cell of its own, which offsets would count from.
    const left = tile.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft, right = left + tile.offsetWidth;
    if (left < row.scrollLeft || right > row.scrollLeft + row.clientWidth) row.scrollLeft = Math.max(0, left - (row.clientWidth - tile.offsetWidth) / 2);
  }, [current]);
  const [more, setMore] = useState({ left: false, right: false });
  // Compared with what was last drawn, not inside an update: an update from the row's scroll, still waiting behind
  // these, would leave each of them starting from the arrows before it, never the same, and the row measured without end.
  const shownRef = useRef(more);
  shownRef.current = more;
  const measure = () => {
    const row = strip.current;
    if (!row) return;
    const left = row.scrollLeft > 1, right = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
    if (shownRef.current.left === left && shownRef.current.right === right) return;
    shownRef.current = { left, right };
    setMore(shownRef.current);
  };
  const measureRef = useRef(measure);
  measureRef.current = measure;
  // Looks come and go with the document; the arrows follow.
  useLayoutEffect(() => measure());
  useEffect(() => {
    const row = strip.current;
    if (!row) return;
    const remeasure = () => measureRef.current();
    const wheel = (event: WheelEvent) => {
      if (event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      // A trackpad moves the row sideways by itself, and its up and down scroll the panel.
      const legacy = (event as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
      if (event.deltaMode === 0 && legacy !== undefined && legacy !== 0 && Math.abs(legacy + 3 * event.deltaY) < 1) return;
      const step = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? row.clientWidth : 1);
      const next = Math.max(0, Math.min(row.scrollWidth - row.clientWidth, row.scrollLeft + step));
      if (Math.abs(next - row.scrollLeft) < 1) return;
      event.preventDefault();
      row.scrollLeft = next;
    };
    row.addEventListener("scroll", remeasure, { passive: true });
    row.addEventListener("wheel", wheel, { passive: false });
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(remeasure);
    resized?.observe(row);
    return () => { row.removeEventListener("scroll", remeasure); row.removeEventListener("wheel", wheel); resized?.disconnect(); };
  }, []);
  const page = (direction: -1 | 1) => {
    const row = strip.current;
    if (!row) return;
    const tile = row.firstElementChild as HTMLElement | null;
    row.scrollBy({ left: direction * Math.max(row.clientWidth - (tile?.offsetWidth ?? 0), 80), behavior: "smooth" });
  };
  return <div className="chalklee-look-strip-frame" data-more-left={more.left || undefined} data-more-right={more.right || undefined}>
    <div ref={strip} className="chalklee-look-strip" role="group" aria-label={label}>{children}</div>
    {more.left ? <button type="button" className="chalklee-look-strip-arrow" data-side="left" aria-label={`向左滚动${label}`}
      onMouseDown={event => event.preventDefault()} onClick={() => page(-1)}><ChevronLeft size={14} aria-hidden="true" /></button> : null}
    {more.right ? <button type="button" className="chalklee-look-strip-arrow" data-side="right" aria-label={`向右滚动${label}`}
      onMouseDown={event => event.preventDefault()} onClick={() => page(1)}><ChevronRight size={14} aria-hidden="true" /></button> : null}
  </div>;
}

/** The colour of one kind alone, under its looks as 配色 is under the templates. */
export interface ChalkLeeLookColour {
  /** The colour chosen for it; null where it has none of its own. */
  value: string | null;
  /** What it is drawn in, where none is chosen. */
  shown?: string | null;
  /** What having none is called (跟随配色, 自动); null offers no such choice. */
  reset?: string | null;
  /** Several colours offered as one choice, as each difficulty in its own. */
  scheme?: ChalkLeeColorScheme | null;
  onChange(color: string | null): void;
}

/** On a page all about one part of a look (外框): its choices are laid out in full, with no heading to repeat the page's. */
export const ChalkLeePartPage = createContext(false);

/**
 * A kind's looks on its page, right under the line to ChalkLee AI and before the settings to change them by hand: one
 * row of them, the one in use among them, as the templates are first in 排版; 全部 lays them all out, in their groups
 * where they come in groups (本文档、我的样式、预设), and a kind drawn in a colour has the colour under them.
 */
export function ChalkLeeLookChoices({ title, detail, label, current, all, colour, settings, children }: {
  title: string;
  /** Said beside the title, as 自定义 for a look none of these is. */
  detail?: string | null;
  label: string;
  current?: unknown;
  /** Every look in its group, shown by 全部; the looks of the row side by side, without. */
  all?: () => ReactNode;
  colour?: ChalkLeeLookColour | null;
  /** What else is set of the look in use. With its colour it stands before looks in several groups, under which it would be out of sight. */
  settings?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const alone = useContext(ChalkLeePartPage);
  const grid = () => all?.() ?? <div className="chalklee-box-style-thumbs chalklee-look-choices-grid" role="group" aria-label={label}>{children}</div>;
  const colourRow = colour ? <div className="chalklee-property-row chalklee-look-colour">
    <span>颜色</span>
    <ChalkLeeStyleColor label={`${title === "样式" ? label.replace(/的样式$/, "") : title}的颜色`} value={colour.value} shown={colour.shown ?? null}
      auto={colour.reset ?? undefined} reset={colour.reset ?? null} scheme={colour.scheme ?? null} onChange={colour.onChange} />
  </div> : null;
  if (alone) {
    const card = colourRow ? <div className="chalklee-property-card">{colourRow}</div> : null;
    // Under looks in several groups the colour would be out of sight.
    return <section className="chalklee-inspector-section chalklee-look-choices-section chalklee-look-page" aria-label={title}>{all ? <>{card}{settings}</> : null}{grid()}{all ? null : <>{card}{settings}</>}</section>;
  }
  const looks = <section className="chalklee-inspector-section chalklee-look-choices-section" aria-label={title}>
    <header>
      <strong title={title}>{title}</strong>
      {detail ? <span>{detail}</span> : null}
      <button type="button" className="chalklee-property-action chalklee-look-choices-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        {open ? <>收起<ChevronUp size={13} aria-hidden="true" /></> : <>全部<ChevronRight size={13} aria-hidden="true" /></>}
      </button>
    </header>
    {open ? grid() : null}
    {open && !colour ? null : <div className="chalklee-property-card chalklee-look-strip-card">
      {open ? null : <ChalkLeeLookStrip label={label} current={current}>{children}</ChalkLeeLookStrip>}
      {colourRow}
    </div>}
  </section>;
  return settings ? <>{looks}{settings}</> : looks;
}
