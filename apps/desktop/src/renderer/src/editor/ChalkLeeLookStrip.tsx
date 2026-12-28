import { BookmarkPlus, ChevronDown, ChevronUp } from "lucide-react";
import { Children, cloneElement, createContext, isValidElement, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { usePartShelf, type PartShelf } from "./ChalkLeeSavedLooks";
import { ChalkLeeStyleColor } from "./ChalkLeeStyleColor";
import type { ChalkLeeColorScheme } from "./toolbarControls";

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

/** A tab already names the part. */
export const ChalkLeePartPage = createContext(false);

type Tile = { "aria-pressed"?: boolean; current?: boolean; thumb?: { current: boolean } };
function selected(item: ReactNode) {
  return isValidElement<Tile>(item) && (item.props["aria-pressed"] || item.props.current || item.props.thumb?.current);
}

/** Keep the current choice in sight without moving it every time a neighbouring tile is picked. */
function firstRows(items: ReactNode[], limit: number) {
  const shown = items.slice(0, limit);
  const active = items.find(selected);
  if (active && !shown.includes(active)) shown[limit - 1] = active;
  return shown;
}

export function ChalkLeeLookChoices({ title, detail, label, all, firstGroup, colour, settings, shelf, documentLooks, onSave, saved, children }: {
  title: string;
  detail?: string | null;
  label: string;
  onSave?(): void;
  saved?: boolean;
  all?: () => ReactNode;
  firstGroup?: string;
  colour?: ChalkLeeLookColour | null;
  settings?: ReactNode;
  shelf?: PartShelf;
  documentLooks?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const tab = useContext(ChalkLeePartPage);
  const section = useRef<HTMLElement>(null);
  const [columns, setColumns] = useState(3);
  useLayoutEffect(() => {
    const host = section.current;
    if (!host || typeof ResizeObserver === "undefined") return;
    // Match the grid's 88px minimum and 6px column gap, even while the groups are expanded.
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setColumns(Math.max(1, Math.floor((entry.contentRect.width + 6) / 94)));
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const { tiles, current, error, save = onSave } = usePartShelf(shelf);
  const choices = (nodes: ReactNode, fromDocument = false) => Children.toArray(nodes).flatMap<ReactNode>(item => {
    if (!current || !isValidElement<Tile>(item) || !item.props["aria-pressed"]) return [item];
    // A document drawing copied to the library is already visible there. A preset remains available for resetting changes.
    return fromDocument ? [] : [cloneElement(item, { "aria-pressed": false })];
  });
  const groups = [
    { name: "我的样式", items: tiles },
    { name: "本文档", items: choices(documentLooks, true) },
    { name: "预设样式", items: choices(children) }
  ].filter(group => group.items.length);
  const items = groups.flatMap<ReactNode>(group => group.items);
  const more = items.length > columns * 2, expanded = more && open;
  const caption = expanded ? firstGroup ?? (groups.length > 1 ? groups[0].name : undefined) : undefined;
  const grid = (looks: ReactNode[], name = label) => <div className="chalklee-box-style-thumbs chalklee-look-choices-grid" role="group" aria-label={name}>{looks}</div>;
  const full = () => all?.() ?? (groups.length === 1 ? grid(items) : <div className="chalklee-look-choices-all">
    {groups.map((group, index) => <section key={group.name} className="chalklee-inspector-section" aria-label={group.name}>
      {index > 0 ? <header><strong>{group.name}</strong></header> : null}
      {grid(group.items, group.name)}
    </section>)}
  </div>);
  return <section ref={section} className="chalklee-inspector-section chalklee-look-choices-section" aria-label={title}>
    {!tab || more || save || saved || current ? <header>
      <strong title={caption ?? title}>{caption ?? (tab ? "样式" : title)}</strong>
      {current || saved ? <span>已保存</span> : detail ? <span>{detail}</span> : null}
      {save ? <button type="button" className="chalklee-property-action chalklee-look-save" title="保存到我的样式，可在其他文档中使用" onClick={save}>
        <BookmarkPlus size={13} aria-hidden="true" />保存当前
      </button> : null}
      {more ? <button type="button" className="chalklee-property-action chalklee-look-choices-toggle" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
        {expanded ? <>收起<ChevronUp size={13} aria-hidden="true" /></> : <>全部<ChevronDown size={13} aria-hidden="true" /></>}
      </button> : null}
    </header> : null}
    {expanded ? full() : grid(firstRows(items, columns * 2))}
    {error ? <span role="alert">{error}</span> : null}
    {colour ? <div className="chalklee-property-card"><div className="chalklee-property-row chalklee-look-colour">
      <span>颜色</span>
      <ChalkLeeStyleColor label={`${title === "样式" ? label.replace(/的样式$/, "") : title}的颜色`} value={colour.value} shown={colour.shown ?? null}
        auto={colour.reset ?? undefined} reset={colour.reset ?? null} scheme={colour.scheme ?? null} onChange={colour.onChange} />
    </div></div> : null}
    {settings}
  </section>;
}
