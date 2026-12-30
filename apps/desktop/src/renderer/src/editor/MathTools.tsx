import { hideManualPopover, showManualPopover } from "../ui/manualPopover";
import { Braces, Check, ChevronDown, Omega, Parentheses, Radical, Redo2, Sigma, Star, Superscript, Undo2, X } from "lucide-react";
import { convertLatexToMarkup } from "mathlive";
import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { keepMathFavorite, readMathFavorites, writeMathFavorites } from "./mathFavorites";
import { chalkLeeMathTypingHint } from "./mathSuggestions";
import {
  CHALKLEE_MATH_STRUCTURE_GROUPS, CHALKLEE_MATH_SYMBOL_GROUPS, frequentMathSymbols, readMathRecent, withMathRecent, writeMathRecent,
  type MathStructureGroup, type MathToolEntry, type MathToolGroup
} from "./mathToolEntries";

const markups = new Map<string, string>();
/** A formula drawn as it will read on the paper, for a button. */
export function mathToolMarkup(latex: string) {
  let markup = markups.get(latex);
  if (markup === undefined) {
    try { markup = convertLatexToMarkup(latex.replace(/#[0?@]/g, "\\placeholder{}"), { defaultMode: "inline-math" }); } catch { markup = latex; }
    markups.set(latex, markup);
  }
  return markup;
}

/** Formulas taller or wider than their buttons are drawn smaller to fit, as a whole, once the math faces are in. */
function fitGlyphs(root: HTMLElement | null) {
  const fit = () => {
    for (const glyph of root?.querySelectorAll<HTMLElement>(".chalklee-formula-tool-glyph") ?? []) {
      const formula = glyph.firstElementChild;
      if (!formula) continue;
      glyph.style.fontSize = "";
      const style = getComputedStyle(glyph), box = formula.getBoundingClientRect();
      const width = (glyph.parentElement?.clientWidth ?? Infinity) - 6;
      const ratio = Math.min(1, parseFloat(style.maxHeight) / box.height || 1, width / box.width || 1);
      if (ratio < .98) glyph.style.fontSize = `${Math.max(7, parseFloat(style.fontSize) * ratio)}px`;
    }
  };
  fit();
  void document.fonts?.ready.then(() => { if (root?.isConnected) fit(); });
}

/** How to type what a button writes without it: on the keyboard, by the letters that turn into it, or by its name. */
const hintOf = (entry: MathToolEntry) => entry.typed ?? chalkLeeMathTypingHint(entry.latex, entry.label);

const STRUCTURE_ICONS: Record<MathStructureGroup["id"], ReactNode> = {
  "frac-root": <Radical size={15} aria-hidden="true" />,
  "script-mark": <Superscript size={15} aria-hidden="true" />,
  "bracket-system": <Parentheses size={15} aria-hidden="true" />,
  "operator-science": <Sigma size={15} aria-hidden="true" />
};

/** Which list is open under the tools. */
export type MathToolsList = MathStructureGroup["id"] | "structure" | "symbol" | "favorites";

const isStructureGroupId = (value: MathToolsList | null): value is MathStructureGroup["id"] =>
  CHALKLEE_MATH_STRUCTURE_GROUPS.some(group => group.id === value);

export interface MathToolsProps {
  /** In the editor's toolbar, or floating over the formula where there is none. */
  placement: "toolbar" | "floating";
  /** The formula being written, to keep among the teacher's own. */
  formula: string;
  /** The formula's own undo and redo, where the document's stand in the toolbar. */
  history?: { canUndo: boolean; canRedo: boolean; undo(): void; redo(): void };
  /** The LaTeX source, opened under its button. */
  source: { open: boolean; toggle(): void; editor: ReactNode };
  list: MathToolsList | null;
  onList(list: MathToolsList | null): void;
  onWrite(entry: MathToolEntry): void;
  onDone(): void;
}

/**
 * The formula tools: peer category menus in one quiet style across the whole toolbar. Structures stand as four peer
 * groups while the toolbar has room, and collapse together into one 结构 menu on narrow toolbars and floating bars.
 * Moving across sibling menus while one is open switches lists at once. Nothing here takes the focus from the formula.
 */
export function MathTools({ placement, formula, history, source, list, onList, onWrite, onDone }: MathToolsProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const groupsRef = useRef<HTMLSpanElement>(null);
  const compactRef = useRef<HTMLButtonElement>(null);
  const [roomy, setRoomy] = useState(true);
  const expandedWidth = useRef(0);
  const listRef = useRef(list);
  listRef.current = list;
  const onListRef = useRef(onList);
  onListRef.current = onList;
  const expanded = placement === "toolbar" && roomy;

  // The four structure groups stand in the toolbar together or collapse into one 结构 menu together.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || placement !== "toolbar") return;
    const fit = () => {
      const gap = row.querySelector<HTMLElement>(".chalklee-formula-tools-gap");
      if (groupsRef.current) {
        expandedWidth.current = groupsRef.current.offsetWidth;
        if (row.scrollWidth > row.clientWidth + 1) {
          if (isStructureGroupId(listRef.current)) onListRef.current(null);
          setRoomy(false);
        }
      } else if (gap && compactRef.current) {
        const extra = Math.max(0, expandedWidth.current - compactRef.current.offsetWidth) + 12;
        if (gap.offsetWidth - 16 >= extra) {
          if (listRef.current === "structure") onListRef.current(null);
          setRoomy(true);
        }
      }
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(row);
    return () => resize.disconnect();
  }, [placement, roomy]);

  const groupRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const symbolRef = useRef<HTMLButtonElement>(null);
  const favoritesRef = useRef<HTMLButtonElement>(null);
  const sourceRef = useRef<HTMLButtonElement>(null);

  const open = (next: MathToolsList) => { onList(list === next ? null : next); if (source.open) source.toggle(); };
  const hoverSwitch = (next: MathToolsList) => { if (list && list !== next) onList(next); };
  const write = (entry: MathToolEntry) => { onWrite(entry); onList(null); };

  const menu = (kind: MathToolsList, ref: Ref<HTMLButtonElement>, icon: ReactNode, label: string) =>
    <button key={kind} ref={ref} type="button"
      className={`chalklee-formula-tools-menu${list === kind ? " active" : ""}`} aria-haspopup="dialog" aria-expanded={list === kind}
      onClick={() => open(kind)} onPointerEnter={() => hoverSwitch(kind)}>
      {icon}<span>{label}</span><ChevronDown size={13} aria-hidden="true" />
    </button>;

  const activeGroup = expanded ? CHALKLEE_MATH_STRUCTURE_GROUPS.find(group => group.id === list) ?? null : null;

  return <div ref={rowRef} className={`chalklee-formula-tools is-${placement}`} role="toolbar" aria-label="公式工具"
    onMouseDown={event => { if (!(event.target instanceof HTMLTextAreaElement)) event.preventDefault(); }}>
    {history ? <>
      <button type="button" className="chalklee-formula-tool-icon" aria-label="撤销" title="撤销（⌘/Ctrl + Z）" disabled={!history.canUndo} onClick={history.undo}><Undo2 size={15} /></button>
      <button type="button" className="chalklee-formula-tool-icon" aria-label="重做" title="重做（⌘/Ctrl + Shift + Z）" disabled={!history.canRedo} onClick={history.redo}><Redo2 size={15} /></button>
      <i className="chalklee-toolbar-separator" aria-hidden="true" />
    </> : null}
    {expanded ? <>
      <span ref={groupsRef} className="chalklee-formula-tools-groups">
        {CHALKLEE_MATH_STRUCTURE_GROUPS.map(group =>
          menu(group.id, node => { groupRefs.current[group.id] = node; }, STRUCTURE_ICONS[group.id], group.label)
        )}
      </span>
      <i className="chalklee-toolbar-separator" aria-hidden="true" />
    </> : menu("structure", compactRef, <Radical size={15} aria-hidden="true" />, "结构")}
    {menu("symbol", symbolRef, <Omega size={15} aria-hidden="true" />, "符号")}
    {menu("favorites", favoritesRef, <Star size={15} aria-hidden="true" />, "我的公式")}
    <i className="chalklee-toolbar-separator" aria-hidden="true" />
    <button ref={sourceRef} type="button" className={`chalklee-formula-tools-source${source.open ? " active" : ""}`} aria-pressed={source.open}
      onClick={() => { onList(null); source.toggle(); }}><Braces size={15} aria-hidden="true" /><span>LaTeX</span></button>
    <span className="chalklee-formula-tools-gap" aria-hidden="true" />
    <button type="button" className="chalklee-formula-tools-done" title="完成（Enter）" onClick={onDone}><Check size={15} aria-hidden="true" /><span>完成</span></button>
    {activeGroup ? <StructureGroupList key={activeGroup.id} anchor={() => groupRefs.current[activeGroup.id] ?? null} placement={placement} group={activeGroup} onWrite={write} /> : null}
    {!expanded && list === "structure" ? <AllStructuresList anchor={() => compactRef.current} placement={placement} onWrite={write} /> : null}
    {list === "symbol" ? <SymbolList anchor={() => symbolRef.current} placement={placement} onWrite={write} /> : null}
    {list === "favorites" ? <FavoritesList anchor={() => favoritesRef.current} placement={placement} formula={formula} onWrite={write} /> : null}
    {source.open ? <MathToolsPopover anchor={() => sourceRef.current} placement={placement} className="chalklee-formula-tools-source-panel">{source.editor}</MathToolsPopover> : null}
  </div>;
}

/**
 * Below its button, kept in the window and, in the toolbar, within the toolbar's width; floating, it opens above the
 * tools where there is more room there, and it is never taller than the room it has.
 */
function MathToolsPopover({ anchor, placement, align = "start", className, label, children }: {
  anchor: () => HTMLElement | null; placement: MathToolsProps["placement"]; align?: "start" | "end"; className: string; label?: string; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  useLayoutEffect(() => {
    const panel = ref.current, button = anchorRef.current();
    if (!panel || !button) return;
    showManualPopover(panel);
    const wanted = { width: panel.offsetWidth, height: panel.offsetHeight };
    const field = label && placement === "toolbar" && document.activeElement?.matches("math-field") ? document.activeElement : null;
    const place = () => {
      const currentButton = anchorRef.current();
      if (!currentButton) return;
      const at = currentButton.getBoundingClientRect(), margin = 8, gap = placement === "toolbar" ? 4 : 6;
      const bounds = placement === "toolbar" ? currentButton.closest(".chalklee-editor-toolbar")?.getBoundingClientRect() : null;
      const min = Math.max(margin, (bounds?.left ?? 0) + margin), max = Math.min(window.innerWidth, bounds?.right ?? window.innerWidth) - margin;
      const width = Math.min(wanted.width, max - min);
      let left = Math.max(min, Math.min(align === "end" ? at.right - width : at.left, max - width));
      const below = (bounds?.bottom ?? at.bottom) + gap, under = window.innerHeight - margin - below, over = at.top - gap - margin;
      const up = !bounds && wanted.height > under && over > under;
      const height = Math.min(wanted.height, up ? over : under);
      let top = up ? at.top - gap - height : below;
      // A formula near the top of the paper can be directly under the open palette.
      const editing = field?.getBoundingClientRect();
      if (editing && editing.left < left + width && editing.right > left && editing.top < top + height && editing.bottom > top) {
        if (editing.right + margin + width <= max) left = editing.right + margin;
        else if (editing.left - margin - width >= min) left = editing.left - margin - width;
        else if (editing.bottom + margin + height <= window.innerHeight - margin) top = editing.bottom + margin;
      }
      Object.assign(panel.style, { left: `${left}px`, top: `${top}px`, maxWidth: `${max - min}px`, maxHeight: `${Math.max(120, height)}px` });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      hideManualPopover(panel);
    };
  }, [placement, align]);
  return <div ref={ref} className={`chalklee-formula-tools-popover ${className}`} role={label ? "dialog" : undefined} aria-label={label}>{children}</div>;
}

/** One thing to write: drawn as it reads, named under it when it is a structure, and named with how to type it below. */
function useEntryCells(onWrite: (entry: MathToolEntry) => void) {
  const [pointed, setPointed] = useState<MathToolEntry | null>(null);
  const cell = (entry: MathToolEntry, look: MathToolGroup["look"]) => {
    const hint = hintOf(entry);
    return <button key={entry.latex + entry.label} type="button" className={`chalklee-formula-panel-cell is-${look}`}
      aria-label={entry.label} aria-description={hint ? `打 ${hint}` : undefined} onClick={() => onWrite(entry)}
      onPointerEnter={() => setPointed(entry)} onPointerLeave={() => setPointed(null)} onFocus={() => setPointed(entry)} onBlur={() => setPointed(null)}>
      <span className="chalklee-formula-tool-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mathToolMarkup(entry.preview ?? entry.latex) }} />
      {look === "structure" ? <span className="chalklee-formula-panel-name">{entry.label}</span> : null}
    </button>;
  };
  const hint = pointed ? hintOf(pointed) : null;
  const status = (end?: ReactNode) => <div className="chalklee-formula-panel-status">
    <p aria-hidden="true">{pointed ? <><span>{pointed.label}</span>{hint ? <span>打 <kbd>{hint}</kbd></span> : null}</> : null}</p>
    {end}
  </div>;
  return { cell, status };
}

/** One peer group of structures in its own compact popover. */
function StructureGroupList({ anchor, placement, group, onWrite }: {
  anchor: () => HTMLElement | null; placement: MathToolsProps["placement"]; group: MathStructureGroup; onWrite(entry: MathToolEntry): void;
}) {
  const { cell, status } = useEntryCells(onWrite);
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fitGlyphs(bodyRef.current), [group.id]);
  return <MathToolsPopover anchor={anchor} placement={placement} className={`chalklee-formula-panel is-structure-group is-cols-${group.columns}`} label={group.label}>
    <div className="chalklee-formula-panel-main">
      <div ref={bodyRef} className="chalklee-formula-panel-body">
        {group.sections.map((section, index) => <section key={section.label ?? index}>
          {section.label ? <h3 className="chalklee-formula-panel-heading">{section.label}</h3> : null}
          <div className={`chalklee-formula-panel-grid is-structure is-cols-${group.columns}`}>
            {section.entries.map(entry => cell(entry, "structure"))}
          </div>
        </section>)}
      </div>
      {status()}
    </div>
  </MathToolsPopover>;
}

/** All structures combined when the toolbar is too narrow for four peer menus, or in a floating bar. */
function AllStructuresList({ anchor, placement, onWrite }: {
  anchor: () => HTMLElement | null; placement: MathToolsProps["placement"]; onWrite(entry: MathToolEntry): void;
}) {
  const { cell, status } = useEntryCells(onWrite);
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fitGlyphs(bodyRef.current));
  return <MathToolsPopover anchor={anchor} placement={placement} className="chalklee-formula-panel is-structure" label="结构">
    <div className="chalklee-formula-panel-main">
      <div ref={bodyRef} className="chalklee-formula-panel-body">
        {CHALKLEE_MATH_STRUCTURE_GROUPS.map(group => <section key={group.id}>
          <h3 className="chalklee-formula-panel-heading">{group.label}</h3>
          <div className="chalklee-formula-panel-grid is-structure">
            {group.sections.flatMap(section => section.entries).map(entry => cell(entry, "structure"))}
          </div>
        </section>)}
      </div>
      {status()}
    </div>
  </MathToolsPopover>;
}

/** The teacher's own saved formulas, shared across documents on this computer. */
function FavoritesList({ anchor, placement, formula, onWrite }: {
  anchor: () => HTMLElement | null; placement: MathToolsProps["placement"]; formula: string; onWrite(entry: MathToolEntry): void;
}) {
  const [kept, setKept] = useState(() => readMathFavorites());
  const keep = (next: string[]) => { setKept(next); writeMathFavorites(next); };
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fitGlyphs(bodyRef.current), [kept]);
  const value = formula.trim(), already = kept.includes(value);
  return <MathToolsPopover anchor={anchor} placement={placement} className="chalklee-formula-panel is-favorites" label="我的公式">
    <div className="chalklee-formula-panel-main">
      <div ref={bodyRef} className="chalklee-formula-panel-body">
        {kept.length ? <div className="chalklee-formula-panel-kept">
          {kept.map(latex => <span key={latex} className="chalklee-formula-panel-formula">
            <button type="button" aria-label={`写入 ${latex}`} title={latex} onClick={() => onWrite({ label: latex, latex })}>
              <span className="chalklee-formula-tool-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mathToolMarkup(latex) }} />
            </button>
            <button type="button" className="chalklee-formula-panel-forget" aria-label="从我的公式中去掉" title="去掉" onClick={() => keep(kept.filter(item => item !== latex))}><X size={11} strokeWidth={2.2} /></button>
          </span>)}
        </div> : <p className="chalklee-formula-panel-empty">把常用公式存在这里，点一下就能写入</p>}
      </div>
      <div className="chalklee-formula-panel-status">
        <p aria-hidden="true">{kept.length ? <span>共 {kept.length} 个</span> : null}</p>
        <button type="button" className="chalklee-formula-panel-keep" disabled={!value || already} title={already ? "已在我的公式中" : undefined}
          onClick={() => keep(keepMathFavorite(kept, value))}><Star size={14} aria-hidden="true" />存为我的公式</button>
      </div>
    </div>
  </MathToolsPopover>;
}

const FREQUENT = "frequent";
const TAB_KEY = "chalklee.math.tab";
let lastTab: string | null = null;
function firstTab() {
  if (lastTab === null) try { lastTab = localStorage.getItem(TAB_KEY); } catch { /* “常用” then. */ }
  return lastTab && CHALKLEE_MATH_SYMBOL_GROUPS.some(group => group.id === lastTab) ? lastTab : FREQUENT;
}

/** The symbols by kind: “常用” holds those used lately, then those written most in papers. */
function SymbolList({ anchor, placement, onWrite }: { anchor: () => HTMLElement | null; placement: MathToolsProps["placement"]; onWrite(entry: MathToolEntry): void }) {
  const [tab, setTab] = useState(firstTab);
  const [recent, setRecent] = useState(() => readMathRecent());
  const choose = (next: string) => {
    lastTab = next;
    setTab(next);
    try { localStorage.setItem(TAB_KEY, next); } catch { /* Remembered for this session only. */ }
  };
  const write = (entry: MathToolEntry) => {
    const next = withMathRecent(recent, entry);
    setRecent(next);
    writeMathRecent(next);
    onWrite(entry);
  };
  const { cell, status } = useEntryCells(write);
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fitGlyphs(bodyRef.current));
  const group = CHALKLEE_MATH_SYMBOL_GROUPS.find(item => item.id === tab);
  const entries = group?.entries ?? frequentMathSymbols(recent);
  const look = group?.look ?? "symbol";
  return <MathToolsPopover anchor={anchor} placement={placement} className="chalklee-formula-panel is-symbol" label="符号">
    <nav className="chalklee-formula-panel-kinds" aria-label="分类">
      {[{ id: FREQUENT, label: "常用" }, ...CHALKLEE_MATH_SYMBOL_GROUPS].map(item => <button key={item.id} type="button"
        className={item.id === tab || (!group && item.id === FREQUENT) ? "active" : undefined} aria-current={item.id === tab ? "true" : undefined}
        onClick={() => choose(item.id)}>{item.label}</button>)}
    </nav>
    <div className="chalklee-formula-panel-main">
      <div ref={bodyRef} className="chalklee-formula-panel-body">
        <div className={`chalklee-formula-panel-grid is-${look}`}>{entries.map(entry => cell(entry, look))}</div>
      </div>
      {status()}
    </div>
  </MathToolsPopover>;
}
