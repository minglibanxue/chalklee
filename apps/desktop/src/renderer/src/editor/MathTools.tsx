import { Check, ChevronDown, Redo2, Star, Undo2, X } from "lucide-react";
import { convertLatexToMarkup } from "mathlive";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { keepMathFavorite, readMathFavorites, writeMathFavorites } from "./mathFavorites";
import { chalkLeeMathTypingHint } from "./mathSuggestions";
import {
  CHALKLEE_MATH_ROW_STRUCTURES, CHALKLEE_MATH_ROW_SYMBOLS, CHALKLEE_MATH_TOOL_CATEGORIES, readMathRecent, withMathRecent, writeMathRecent,
  type MathToolCategory, type MathToolEntry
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
/** A button's name, and how to type what it writes without it. */
function titleOf(entry: MathToolEntry) {
  const hint = hintOf(entry);
  return hint ? `${entry.label}　打 ${hint}` : entry.label;
}

const RECENT = "recent";
const TAB_KEY = "chalklee.math.tab";
let lastTab: string | null = null;
function firstTab() {
  if (lastTab) return lastTab;
  try { lastTab = localStorage.getItem(TAB_KEY); } catch { /* The first tab then. */ }
  if (lastTab && (lastTab === RECENT || CHALKLEE_MATH_TOOL_CATEGORIES.some(category => category.id === lastTab))) return lastTab;
  return readMathRecent().length || readMathFavorites().length ? RECENT : "structure";
}

export interface MathToolsProps {
  /** In the editor's toolbar, or floating over the formula where there is none. */
  placement: "toolbar" | "floating";
  /** The formula being written, to keep among the teacher's own. */
  formula: string;
  /** The formula's own undo and redo, where the document's stand in the toolbar. */
  history?: { canUndo: boolean; canRedo: boolean; undo(): void; redo(): void };
  /** The LaTeX source, opened under its button. */
  source: { open: boolean; toggle(): void; editor: ReactNode };
  moreOpen: boolean;
  onMoreOpen(open: boolean): void;
  onWrite(entry: MathToolEntry): void;
  onDone(): void;
}

const CELL = 32;
const MORE_WIDTH = 64;

/**
 * The formula tools. The structures written most and as many symbols as fit stand in the row; “更多” opens all of
 * them by kind, with the ones used lately and the teacher's own formulas. Each button names what it writes and how
 * to type it; nothing here takes the focus from the formula.
 */
export function MathTools({ placement, formula, history, source, moreOpen, onMoreOpen, onWrite, onDone }: MathToolsProps) {
  const symbolsRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const sourceRef = useRef<HTMLButtonElement>(null);
  const [fit, setFit] = useState(placement === "toolbar" ? 0 : 8);

  useLayoutEffect(() => {
    const row = symbolsRef.current;
    if (!row) return;
    const measure = () => setFit(Math.max(0, Math.floor((row.clientWidth - MORE_WIDTH) / CELL)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fitGlyphs(rootRef.current));
  const write = (entry: MathToolEntry) => { onWrite(entry); onMoreOpen(false); };
  const entryButton = (entry: MathToolEntry, className = "chalklee-formula-tool") => <button key={entry.latex} type="button" className={className}
    aria-label={entry.label} title={titleOf(entry)} onClick={() => write(entry)}>
    <span className="chalklee-formula-tool-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mathToolMarkup(entry.preview ?? entry.latex) }} />
  </button>;

  return <div ref={rootRef} className={`chalklee-formula-tools is-${placement}`} role="toolbar" aria-label="公式工具"
    onMouseDown={event => { if (!(event.target instanceof HTMLTextAreaElement)) event.preventDefault(); }}>
    {history ? <>
      <button type="button" className="chalklee-formula-tool-icon" aria-label="撤销" title="撤销（⌘/Ctrl + Z）" disabled={!history.canUndo} onClick={history.undo}><Undo2 size={15} /></button>
      <button type="button" className="chalklee-formula-tool-icon" aria-label="重做" title="重做（⌘/Ctrl + Shift + Z）" disabled={!history.canRedo} onClick={history.redo}><Redo2 size={15} /></button>
      <i className="chalklee-toolbar-separator" aria-hidden="true" />
    </> : null}
    <div className="chalklee-formula-tools-structures" role="group" aria-label="结构">
      {CHALKLEE_MATH_ROW_STRUCTURES.map(entry => entryButton(entry, "chalklee-formula-tool is-structure"))}
    </div>
    <i className="chalklee-toolbar-separator" aria-hidden="true" />
    <div ref={symbolsRef} className="chalklee-formula-tools-symbols" role="group" aria-label="符号">
      {CHALKLEE_MATH_ROW_SYMBOLS.slice(0, fit).map(entry => entryButton(entry))}
      <button ref={moreRef} type="button" className={`chalklee-formula-tools-more${moreOpen ? " active" : ""}`} aria-haspopup="dialog" aria-expanded={moreOpen}
        title="全部结构和符号" onClick={() => { onMoreOpen(!moreOpen); if (source.open) source.toggle(); }}>更多<ChevronDown size={13} aria-hidden="true" /></button>
    </div>
    <button ref={sourceRef} type="button" className={`chalklee-formula-tools-source${source.open ? " active" : ""}`} aria-pressed={source.open} title="LaTeX 源码"
      onClick={() => { onMoreOpen(false); source.toggle(); }}>LaTeX</button>
    <button type="button" className="chalklee-formula-tools-done" title="完成（Enter）" onClick={onDone}><Check size={15} aria-hidden="true" />完成</button>
    {moreOpen ? <MathToolsPanel anchor={moreRef} placement={placement} formula={formula} onWrite={write} onClose={() => onMoreOpen(false)} /> : null}
    {source.open ? <MathToolsPopover anchor={sourceRef} placement={placement} align="end" className="chalklee-formula-tools-source-panel">{source.editor}</MathToolsPopover> : null}
  </div>;
}

/**
 * Below its button, kept in the window and, in the toolbar, within the toolbar's width; floating, it opens above the
 * tools where there is more room there, and it is never taller than the room it has.
 */
function MathToolsPopover({ anchor, placement, align = "start", className, label, children }: {
  anchor: React.RefObject<HTMLElement | null>; placement: MathToolsProps["placement"]; align?: "start" | "end"; className: string; label?: string; children: ReactNode;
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

function MathToolsPanel({ anchor, placement, formula, onWrite, onClose }: {
  anchor: React.RefObject<HTMLElement | null>; placement: MathToolsProps["placement"]; formula: string; onWrite(entry: MathToolEntry): void; onClose(): void;
}) {
  const [tab, setTab] = useState(firstTab);
  const [recent, setRecent] = useState(() => readMathRecent());
  const [kept, setKept] = useState(() => readMathFavorites());
  // The one under the pointer or the keyboard's focus, named at the bottom with how to type it.
  const [pointed, setPointed] = useState<MathToolEntry | null>(null);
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
  const keep = (list: string[]) => { setKept(list); writeMathFavorites(list); };
  const value = formula.trim();
  const category = CHALKLEE_MATH_TOOL_CATEGORIES.find(item => item.id === tab);
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fitGlyphs(bodyRef.current));

  const cell = (entry: MathToolEntry, look: MathToolCategory["look"]) => <button key={entry.latex + entry.label} type="button" className={`chalklee-formula-panel-cell is-${look}`}
    aria-label={entry.label} aria-description={hintOf(entry) ? `打 ${hintOf(entry)}` : undefined} onClick={() => write(entry)}
    onPointerEnter={() => setPointed(entry)} onPointerLeave={() => setPointed(null)} onFocus={() => setPointed(entry)} onBlur={() => setPointed(null)}>
    <span className="chalklee-formula-tool-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mathToolMarkup(entry.preview ?? entry.latex) }} />
    {look === "structure" ? <span className="chalklee-formula-panel-name">{entry.label}</span> : null}
  </button>;

  return <MathToolsPopover anchor={anchor} placement={placement} className="chalklee-formula-panel" label="全部结构和符号">
    <nav className="chalklee-formula-panel-kinds" aria-label="分类">
      {[{ id: RECENT, label: "常用" }, ...CHALKLEE_MATH_TOOL_CATEGORIES].map(item => <button key={item.id} type="button"
        className={item.id === tab ? "active" : undefined} aria-current={item.id === tab ? "true" : undefined} onClick={() => choose(item.id)}>{item.label}</button>)}
    </nav>
    <div className="chalklee-formula-panel-main">
    <div ref={bodyRef} className="chalklee-formula-panel-body">
      {category ? <div className={`chalklee-formula-panel-grid is-${category.look}`}>{category.entries.map(entry => cell(entry, category.look))}</div> : <>
        <h3 className="chalklee-formula-panel-heading">最近用过</h3>
        {recent.length ? <div className="chalklee-formula-panel-grid is-symbol">{recent.map(entry => cell(entry, "symbol"))}</div>
          : <p className="chalklee-formula-panel-empty">点过的结构和符号会列在这里</p>}
        <h3 className="chalklee-formula-panel-heading">我的公式</h3>
        <div className="chalklee-formula-panel-kept">
          {kept.map(latex => <span key={latex} className="chalklee-formula-panel-formula">
            <button type="button" aria-label={`写入 ${latex}`} title={latex} onClick={() => { onWrite({ label: latex, latex }); onClose(); }}>
              <span className="chalklee-formula-tool-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mathToolMarkup(latex) }} />
            </button>
            <button type="button" className="chalklee-formula-panel-forget" aria-label="从我的公式中去掉" title="去掉" onClick={() => keep(kept.filter(item => item !== latex))}><X size={11} strokeWidth={2.2} /></button>
          </span>)}
          <button type="button" className="chalklee-formula-panel-keep" disabled={!value || kept.includes(value)} title={kept.includes(value) ? "已在我的公式中" : undefined}
            onClick={() => keep(keepMathFavorite(kept, value))}><Star size={14} aria-hidden="true" />存下正在写的公式</button>
        </div>
      </>}
    </div>
    <p className="chalklee-formula-panel-status" aria-hidden="true">
      {pointed ? <><span>{pointed.label}</span>{hintOf(pointed) ? <span>打 <kbd>{hintOf(pointed)}</kbd></span> : null}</> : null}
    </p>
    </div>
  </MathToolsPopover>;
}
