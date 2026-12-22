import { Braces, Check, ChevronDown, Omega, Radical, Redo2, Star, Undo2, X } from "lucide-react";
import { convertLatexToMarkup } from "mathlive";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { keepMathFavorite, readMathFavorites, writeMathFavorites } from "./mathFavorites";
import { chalkLeeMathTypingHint } from "./mathSuggestions";
import {
  CHALKLEE_MATH_QUICK_STRUCTURES, CHALKLEE_MATH_STRUCTURE_GROUPS, CHALKLEE_MATH_SYMBOL_GROUPS, frequentMathSymbols, readMathRecent, withMathRecent, writeMathRecent,
  type MathToolEntry, type MathToolGroup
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

/** Which list is open under the tools. */
export type MathToolsList = "structure" | "symbol";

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
 * The formula tools: a few quiet buttons, as the rest of the toolbar. In the toolbar the structures written most come
 * first, one click each, while there is room for all of them; all structures and the symbols open in lists under their
 * buttons, drawn as they will read and named, with how to type each. Typing is the quick way, and the tools teach it.
 * Nothing here takes the focus from the formula.
 */
export function MathTools({ placement, formula, history, source, list, onList, onWrite, onDone }: MathToolsProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const quickRef = useRef<HTMLSpanElement>(null);
  const [roomy, setRoomy] = useState(true);
  const quickWidth = useRef(0);
  const quick = placement === "toolbar" && roomy;
  useLayoutEffect(() => fitGlyphs(quickRef.current), [quick]);
  // The structures written most stand in the toolbar together or not at all: they go when the toolbar is too narrow
  // for them, and come back once it has their room again.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || placement !== "toolbar") return;
    const fit = () => {
      const gap = row.querySelector<HTMLElement>(".chalklee-formula-tools-gap");
      if (quickRef.current) {
        quickWidth.current = quickRef.current.offsetWidth;
        if (row.scrollWidth > row.clientWidth + 1) setRoomy(false);
      } else if (gap && gap.offsetWidth - 16 >= quickWidth.current) setRoomy(true);
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(row);
    return () => resize.disconnect();
  }, [placement, roomy]);
  const structureRef = useRef<HTMLButtonElement>(null);
  const symbolRef = useRef<HTMLButtonElement>(null);
  const sourceRef = useRef<HTMLButtonElement>(null);
  const open = (next: MathToolsList) => { onList(list === next ? null : next); if (source.open) source.toggle(); };
  const write = (entry: MathToolEntry) => { onWrite(entry); onList(null); };
  const menu = (kind: MathToolsList, ref: RefObject<HTMLButtonElement>, icon: ReactNode, label: string) => <button ref={ref} type="button"
    className={`chalklee-formula-tools-menu${list === kind ? " active" : ""}`} aria-haspopup="dialog" aria-expanded={list === kind} onClick={() => open(kind)}>
    {icon}<span>{label}</span><ChevronDown size={13} aria-hidden="true" />
  </button>;

  return <div ref={rowRef} className={`chalklee-formula-tools is-${placement}`} role="toolbar" aria-label="公式工具"
    onMouseDown={event => { if (!(event.target instanceof HTMLTextAreaElement)) event.preventDefault(); }}>
    {history ? <>
      <button type="button" className="chalklee-formula-tool-icon" aria-label="撤销" title="撤销（⌘/Ctrl + Z）" disabled={!history.canUndo} onClick={history.undo}><Undo2 size={15} /></button>
      <button type="button" className="chalklee-formula-tool-icon" aria-label="重做" title="重做（⌘/Ctrl + Shift + Z）" disabled={!history.canRedo} onClick={history.redo}><Redo2 size={15} /></button>
      <i className="chalklee-toolbar-separator" aria-hidden="true" />
    </> : null}
    {quick ? <span ref={quickRef} className="chalklee-formula-tools-quick">
      {CHALKLEE_MATH_QUICK_STRUCTURES.map(entry => {
        const hint = hintOf(entry);
        return <button key={entry.label} type="button" className="chalklee-formula-tool" aria-label={entry.label}
          title={hint ? `${entry.label}　打 ${hint}` : entry.label} onClick={() => { onList(null); onWrite(entry); }}>
          <span className="chalklee-formula-tool-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mathToolMarkup(entry.preview ?? entry.latex) }} />
        </button>;
      })}
    </span> : null}
    {menu("structure", structureRef, <Radical size={15} aria-hidden="true" />, "结构")}
    {menu("symbol", symbolRef, <Omega size={15} aria-hidden="true" />, "符号")}
    <button ref={sourceRef} type="button" className={`chalklee-formula-tools-source${source.open ? " active" : ""}`} aria-pressed={source.open}
      onClick={() => { onList(null); source.toggle(); }}><Braces size={15} aria-hidden="true" /><span>LaTeX</span></button>
    <span className="chalklee-formula-tools-gap" aria-hidden="true" />
    <button type="button" className="chalklee-formula-tools-done" title="完成（Enter）" onClick={onDone}><Check size={15} aria-hidden="true" /><span>完成</span></button>
    {list === "structure" ? <StructureList anchor={structureRef} placement={placement} formula={formula} onWrite={write} /> : null}
    {list === "symbol" ? <SymbolList anchor={symbolRef} placement={placement} onWrite={write} /> : null}
    {source.open ? <MathToolsPopover anchor={sourceRef} placement={placement} className="chalklee-formula-tools-source-panel">{source.editor}</MathToolsPopover> : null}
  </div>;
}

/**
 * Below its button, kept in the window and, in the toolbar, within the toolbar's width; floating, it opens above the
 * tools where there is more room there, and it is never taller than the room it has.
 */
function MathToolsPopover({ anchor, placement, align = "start", className, label, children }: {
  anchor: RefObject<HTMLElement | null>; placement: MathToolsProps["placement"]; align?: "start" | "end"; className: string; label?: string; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current, button = anchor.current;
    if (!panel || !button) return;
    panel.popover = "manual";
    panel.showPopover();
    const wanted = { width: panel.offsetWidth, height: panel.offsetHeight };
    const place = () => {
      const at = button.getBoundingClientRect(), margin = 8, gap = placement === "toolbar" ? 4 : 6;
      const bounds = placement === "toolbar" ? button.closest(".chalklee-editor-toolbar")?.getBoundingClientRect() : null;
      const min = Math.max(margin, (bounds?.left ?? 0) + margin), max = Math.min(window.innerWidth, bounds?.right ?? window.innerWidth) - margin;
      const width = Math.min(wanted.width, max - min);
      const left = Math.max(min, Math.min(align === "end" ? at.right - width : at.left, max - width));
      const below = (bounds?.bottom ?? at.bottom) + gap, under = window.innerHeight - margin - below, over = at.top - gap - margin;
      const up = !bounds && wanted.height > under && over > under;
      const height = Math.min(wanted.height, up ? over : under);
      Object.assign(panel.style, { left: `${left}px`, top: `${up ? at.top - gap - height : below}px`, maxWidth: `${max - min}px`, maxHeight: `${Math.max(120, height)}px` });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (panel.matches(":popover-open")) panel.hidePopover();
    };
  }, []);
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

/** The structures by group, the teacher's own formulas first when there are any. */
function StructureList({ anchor, placement, formula, onWrite }: {
  anchor: RefObject<HTMLElement | null>; placement: MathToolsProps["placement"]; formula: string; onWrite(entry: MathToolEntry): void;
}) {
  const [kept, setKept] = useState(() => readMathFavorites());
  const keep = (next: string[]) => { setKept(next); writeMathFavorites(next); };
  const { cell, status } = useEntryCells(onWrite);
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fitGlyphs(bodyRef.current));
  const value = formula.trim(), already = kept.includes(value);
  return <MathToolsPopover anchor={anchor} placement={placement} className="chalklee-formula-panel is-structure" label="结构">
    <div className="chalklee-formula-panel-main">
      <div ref={bodyRef} className="chalklee-formula-panel-body">
        {kept.length ? <section>
          <h3 className="chalklee-formula-panel-heading">我的公式</h3>
          <div className="chalklee-formula-panel-kept">
            {kept.map(latex => <span key={latex} className="chalklee-formula-panel-formula">
              <button type="button" aria-label={`写入 ${latex}`} title={latex} onClick={() => onWrite({ label: latex, latex })}>
                <span className="chalklee-formula-tool-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mathToolMarkup(latex) }} />
              </button>
              <button type="button" className="chalklee-formula-panel-forget" aria-label="从我的公式中去掉" title="去掉" onClick={() => keep(kept.filter(item => item !== latex))}><X size={11} strokeWidth={2.2} /></button>
            </span>)}
          </div>
        </section> : null}
        {CHALKLEE_MATH_STRUCTURE_GROUPS.map(group => <section key={group.id}>
          <h3 className="chalklee-formula-panel-heading">{group.label}</h3>
          <div className="chalklee-formula-panel-grid is-structure">{group.entries.map(entry => cell(entry, group.look))}</div>
        </section>)}
      </div>
      {status(<button type="button" className="chalklee-formula-panel-keep" disabled={!value || already} title={already ? "已在我的公式中" : undefined}
        onClick={() => keep(keepMathFavorite(kept, value))}><Star size={14} aria-hidden="true" />存为我的公式</button>)}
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
function SymbolList({ anchor, placement, onWrite }: { anchor: RefObject<HTMLElement | null>; placement: MathToolsProps["placement"]; onWrite(entry: MathToolEntry): void }) {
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
