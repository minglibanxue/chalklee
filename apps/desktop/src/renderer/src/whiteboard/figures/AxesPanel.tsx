import type { MathfieldElement } from "mathlive";
import { ArrowLeft, ArrowRight, CornerDownLeft, Delete, Maximize, SlidersHorizontal, Trash2, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { WHITEBOARD_HUES, type WhiteboardAxesItem, type WhiteboardAxesRow, type WhiteboardCurveMark } from "../../../../shared/whiteboard/types";
import { renderMath } from "../../markdown/render";
import { WHITEBOARD_HUE_NAMES } from "../palette";
import { axesScene, axesView, countsInPi, fitted, nextHue, showsAll, sliderRange, withLetters, zoomedAxes, type RowScene, type SliderRange } from "./axes";
import { letterLatex } from "./axesLabels";
import { markLabel, specialOf } from "./curves";
import type { FigureColors } from "./drawFigures";
import { rounded } from "./exactNumber";
import { ExpressionReader, tokensOf, worked } from "./expression";
import { RowField, takeCaret } from "./RowField";

const WIDTH = 304, GAP = 16, EDGE = 12, BOTTOM = 74;
/** How long typing pauses before a formula that cannot be read is said to be so. */
const PAUSE = 900;

const PLANE_EXAMPLES = ["y=x^2-2x-3", "y=ax^2+bx+c", "y=2\\sin(2x+\\frac{\\pi}{3})", "\\frac{x^2}{9}+\\frac{y^2}{4}=1", "y=2x+1(0\\le x\\le2)", "A(1,2)"];
const LINE_EXAMPLES = ["x>2", "-1\\le x<3", "x<-1,x>3", "x^2-2x-3>0", "A=-2"];

interface Key { label: string; name: string; latex: string }
const key = (label: string, latex: string, name = label): Key => ({ label, latex, name });
const COMMON_KEYS = [key("x^2", "^{2}", "平方"), key("x^{n}", "^{#?}", "次方"), key("\\frac{a}{b}", "\\frac{#@}{#?}", "分数"), key("\\sqrt{x}", "\\sqrt{#?}", "根号"), key("|x|", "\\left|#?\\right|", "绝对值"), key("\\pi", "\\pi", "π")];
const PLANE_KEYS = [...COMMON_KEYS, key("\\sin", "\\sin"), key("\\cos", "\\cos"), key("\\tan", "\\tan"), key("\\log_a", "\\log_{#?}", "对数"), key("\\ln", "\\ln"), key("e^x", "e^{#?}", "以 e 为底的指数"), key("\\le", "\\le", "小于等于")];
const LINE_KEYS = [key("<", "<", "小于"), key("\\le", "\\le", "小于等于"), key(">", ">", "大于"), key("\\ge", "\\ge", "大于等于"), key("\\ne", "\\ne", "不等于"), ...COMMON_KEYS];

/** What a keyboard would type, for a board that only has its screen. */
const TOUCH_KEYS = ["7", "8", "9", "+", "x", "y", "(", "4", "5", "6", "-", "a", "b", ")", "1", "2", "3", "=", "c", "k", ",", "0", "."];

const Formula = ({ latex }: { latex: string }) => <span dangerouslySetInnerHTML={{ __html: renderMath(latex, false) }} />;

/** A number as teachers type one: 2, -0.5, 3/2, 2π. */
export function numberIn(text: string): number | null {
  const plain = text.trim().replace(/−/g, "-");
  if (!plain) return null;
  const share = /^(-?[\d.]+)\s*\/\s*([\d.]+)$/.exec(plain), value = share ? Number(share[1]) / Number(share[2]) : Number(plain);
  if (Number.isFinite(value)) return value;
  try { const read = worked(new ExpressionReader(tokensOf(plain), new Set()).read(), { params: {}, functions: new Map() })(NaN, NaN); return Number.isFinite(read) ? read : null; } catch { return null; }
}

function NumberInput({ value, label, onChange }: { value: number; label: string; onChange(value: number): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const done = () => { const next = draft === null ? null : numberIn(draft); setDraft(null); if (next !== null) onChange(next); };
  return <input className="wb-number-input" aria-label={label} inputMode="decimal" value={draft ?? rounded(value)} onFocus={event => event.currentTarget.select()} onChange={event => setDraft(event.target.value)} onBlur={done}
    onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />;
}

/**
 * Beside a coordinate system or number line while it is selected: what is drawn on it, one line each, with the points to
 * mark, sliders for letters and what of the axes is shown. `step` names a run of changes that are undone together; null
 * for a change of its own.
 */
export function AxesPanel({ item, colors, around, right, isNew, byTouch, away, staysPut, onChange, onDelete }: {
  item: WhiteboardAxesItem; colors: FigureColors; around: { left: number; top: number; right: number; bottom: number }; right: number;
  /** Just drawn, so the first formula can be typed at once. */
  isNew: boolean;
  /** Chosen with a finger or a pen rather than a mouse. */
  byTouch: boolean;
  /** Out of the way while something is dragged. */
  away: boolean;
  /** Something was written on it, or its axes were put where they are, so that they must not move by themselves. */
  staysPut: boolean;
  onChange(item: WhiteboardAxesItem, step: string | null): void; onDelete(): void;
}) {
  const panel = useRef<HTMLDivElement>(null), field = useRef<MathfieldElement | null>(null), scene = axesScene(item);
  const [blank, setBlank] = useState(() => newRowId()), [focusOn, setFocusOn] = useState<{ row: string; turn: number }>({ row: isNew ? blank : "", turn: 1 });
  const [focused, setFocused] = useState<string | null>(null), [active, setActive] = useState<string | null>(null), [settings, setSettings] = useState(false), [typing, setTyping] = useState<string | null>(null);
  const [ranges, setRanges] = useState<Record<string, SliderRange>>({}), [hueOf, setHueOf] = useState<string | null>(null), pause = useRef<number | null>(null), latest = useRef(item);
  const [touch, setTouch] = useState(byTouch);
  latest.current = item;
  // What is typed of a formula that cannot be read yet. What it drew before stays until it can be, or is left like that.
  const [drafts, setDrafts] = useState<Record<string, { latex: string; error: string }>>({}), pending = useRef(drafts);
  const setDraft = (id: string, draft: { latex: string; error: string } | null) => { const { [id]: _, ...rest } = pending.current; pending.current = draft ? { ...rest, [id]: draft } : rest; setDrafts(pending.current); };
  // Letters whose value is meant: those set by hand or in a formula that was done with. The others start anew as the formula grows, from y = a to y = a^x.
  const meant = useRef(new Set(Object.keys(item.params)));
  /** The range was typed, and is meant to stay. */
  const ranged = useRef(false);
  const change = (next: WhiteboardAxesItem, step: string | null) => { latest.current = next; onChange(next, step); };
  const rows = [...item.rows, { id: blank, latex: "", hue: nextHue(item.rows) } satisfies WhiteboardAxesRow], all = useMemo(() => showsAll(item), [item]);
  const drawn = scene.rows.filter(({ curve }) => curve), activeRow = drawn.find(({ row }) => row.id === active) ?? (drawn.length === 1 || !active ? drawn[drawn.length - 1] : undefined);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    const place = () => {
      const height = element.offsetHeight, end = window.innerWidth - right, beside = around.right + GAP, before = around.left - GAP - WIDTH;
      const left = beside + WIDTH <= end ? beside : before >= EDGE ? before : around.left - EDGE > end - around.right ? EDGE : end - WIDTH;
      Object.assign(element.style, { left: `${left}px`, top: `${Math.max(EDGE, Math.min(around.top, window.innerHeight - BOTTOM - height))}px` });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  });
  useEffect(() => () => { if (pause.current !== null) window.clearTimeout(pause.current); }, []);

  /** At once where the line is there already, so that nothing typed right after goes elsewhere. */
  const putCaret = (row: string) => {
    const element = [...panel.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []].find(one => one.dataset.row === row)?.querySelector<MathfieldElement>("math-field");
    if (element) takeCaret(element);
    else setFocusOn(({ turn }) => ({ row, turn: turn + 1 }));
  };

  /** A formula done with: lines left empty go, and what is worth seeing comes into view. */
  const settle = (id: string) => {
    const draft = pending.current[id];
    if (draft) { setDraft(id, null); change(withLetters(withRow(latest.current, id, draft.latex)), `row:${id}`); }
    const now = latest.current, row = now.rows.find(one => one.id === id);
    for (const name of Object.keys(now.params)) meant.current.add(name);
    if (!row) return;
    if (!row.latex.trim()) { change(withLetters({ ...now, rows: now.rows.filter(one => one !== row) }), `row:${id}`); return; }
    const { rows: read } = axesScene(now), self = read.find(one => one.row.id === id), others = read.filter(one => one !== self && one.statement);
    if (!self?.statement || self.error || others.length) return;
    // The first formula decides how the axes are divided and what of them is seen.
    const counted = !now.line && countsInPi(now) ? { ...now, pi: true as const } : now;
    if (counted.pi && !now.pi) change(staysPut || ranged.current ? counted : { ...counted, ...aroundWaves(counted) }, `row:${id}`);
    else if (!staysPut && !ranged.current && !showsAll(now)) change(fitted(now), `row:${id}`);
  };
  const write = (id: string, latex: string) => {
    const now = latest.current, known = now.rows.some(row => row.id === id);
    if (!known && !latex.trim()) return;
    if (!known) setBlank(newRowId());
    const next = withLetters({ ...withRow(now, id, latex), params: Object.fromEntries(Object.entries(now.params).filter(([name]) => meant.current.has(name))) }), of = (item: WhiteboardAxesItem) => axesScene(item).rows.find(({ row }) => row.id === id), read = of(next);
    if (known && latex.trim() && !read?.statement && of(now)?.statement) setDraft(id, { latex, error: read?.error ?? "" });
    else { setDraft(id, null); change(next, `row:${id}`); }
    setTyping(id);
    if (pause.current !== null) window.clearTimeout(pause.current);
    pause.current = window.setTimeout(() => setTyping(null), PAUSE);
  };
  /** This line is done: on to the next. */
  const finish = (id: string) => { setTyping(null); settle(id); setActive(id); putCaret(rows[rows.findIndex(row => row.id === id) + 1]?.id ?? id); };
  const remove = (id: string) => {
    const at = item.rows.findIndex(row => row.id === id);
    change(withLetters({ ...latest.current, rows: latest.current.rows.filter(row => row.id !== id) }), null);
    if (focused === id) putCaret(item.rows[at - 1]?.id ?? blank);
  };
  const toggleMark = (row: WhiteboardAxesRow, mark: WhiteboardCurveMark) => {
    const marks = row.marks?.includes(mark) ? row.marks.filter(one => one !== mark) : [...row.marks ?? [], mark];
    change({ ...item, rows: item.rows.map(one => one.id === row.id ? { ...one, marks } : one) }, null);
  };
  const example = (latex: string) => { const id = blank; write(id, latex); settle(id); setTyping(null); setActive(id); };

  return (
    <div ref={panel} className="wb-axes-panel" role="dialog" aria-label={item.line ? "数轴" : "坐标系"} style={{ width: `${WIDTH}px`, visibility: away ? "hidden" : undefined }}
      onPointerDownCapture={event => setTouch(event.pointerType !== "mouse")} onKeyDownCapture={event => { if (event.nativeEvent.isTrusted && event.key !== "Unidentified") setTouch(false); }}
      onPointerDown={event => { if (!(event.target as HTMLElement).closest("math-field, input")) event.preventDefault(); if (!(event.target as HTMLElement).closest(".wb-row-hues, .wb-row-color")) setHueOf(null); }}>
      <header className="wb-axes-head">
        <span>{item.line ? "数轴" : "坐标系"}</span>
        <button type="button" title="缩小刻度，看到更大范围" aria-label="缩小刻度" onClick={() => change(zoomedAxes(item, 1.25), "zoom")}><ZoomOut size={15} /></button>
        <button type="button" title="放大刻度，看得更细" aria-label="放大刻度" onClick={() => change(zoomedAxes(item, 0.8), "zoom")}><ZoomIn size={15} /></button>
        <button type="button" className={all ? "" : "wb-asks"} title={all ? "调到合适的范围" : "有内容在图外，点一下全部显示"} aria-label="全部显示" disabled={!item.rows.length && all} onClick={() => change(fitted(item), null)}><Maximize size={14} /></button>
        <button type="button" className={settings ? "active" : ""} title="网格、刻度和范围" aria-label="网格、刻度和范围" aria-expanded={settings} onClick={() => setSettings(!settings)}><SlidersHorizontal size={15} /></button>
        <button type="button" className="danger" title={item.line ? "删除数轴" : "删除坐标系"} aria-label="删除" onClick={onDelete}><Trash2 size={15} /></button>
      </header>

      {settings ? (
        <div className="wb-axes-settings">
          <div className="wb-axes-toggles">
            {item.line ? null : <button type="button" className={item.grid ? "active" : ""} aria-pressed={item.grid} onClick={() => change({ ...item, grid: !item.grid }, null)}>网格</button>}
            <button type="button" className={item.numbers ? "active" : ""} aria-pressed={item.numbers} onClick={() => change({ ...item, numbers: !item.numbers }, null)}>刻度数字</button>
            {item.line ? null : <button type="button" className={item.labels ? "active" : ""} aria-pressed={item.labels} title="在图像旁写出算式" onClick={() => change({ ...item, labels: !item.labels }, null)}>算式</button>}
            {item.line ? null : <button type="button" className={item.pi ? "active" : ""} aria-pressed={Boolean(item.pi)} title="横轴按 π 标刻度" onClick={() => { const { pi, ...rest } = item; change(pi ? rest : { ...item, pi: true }, null); }}>按 π 标</button>}
          </div>
          {(item.line ? ["x"] as const : ["x", "y"] as const).map(axis => {
            const [low, high] = axis === "x" ? [item.xMin, item.xMax] : [item.yMin, item.yMax], set = (low: number, high: number) => { if (high - low <= 1e-3) return; ranged.current = true; change(axis === "x" ? { ...item, xMin: low, xMax: high } : { ...item, yMin: low, yMax: high }, null); };
            return <div key={axis} className="wb-axes-range"><Formula latex={axis} /><span>从</span><NumberInput label={`${axis} 从`} value={low} onChange={value => set(value, high)} /><span>到</span><NumberInput label={`${axis} 到`} value={high} onChange={value => set(low, value)} /></div>;
          })}
        </div>
      ) : null}

      <div className="wb-axes-rows">
        {rows.map((row, i) => {
          const read = scene.rows[i] as RowScene | undefined, isBlank = row.id === blank, draft = drafts[row.id], written = draft?.error || read?.error, error = written && typing !== row.id ? written : null;
          return (
            <div key={row.id} data-row={row.id} className={`wb-axes-row${focused === row.id ? " is-focused" : ""}`}>
              <button type="button" className="wb-row-color" title="换颜色" aria-label={`颜色：${WHITEBOARD_HUE_NAMES[row.hue]}`} disabled={isBlank} onClick={() => setHueOf(hueOf === row.id ? null : row.id)}><span style={{ backgroundColor: colors.hues[row.hue].line, opacity: isBlank ? 0.35 : 1 }} /></button>
              <RowField latex={draft?.latex ?? row.latex} label={`第 ${i + 1} 行算式`} placeholder={item.rows.length ? "再加一个" : item.line ? "输入不等式或数" : "输入算式"} touch={touch} focused={focusOn.row === row.id ? focusOn.turn : 0}
                onChange={latex => write(row.id, latex)}
                onFocus={element => { field.current = element; setFocused(row.id); if (!isBlank) setActive(row.id); }}
                onBlur={() => { setFocused(current => current === row.id ? null : current); setTyping(null); settle(row.id); }}
                onDone={() => finish(row.id)}
                onMove={by => { const next = rows[i + by]; if (next) putCaret(next.id); }}
                onEmptyBackspace={() => { if (i) putCaret(rows[i - 1].id); if (!isBlank) change(withLetters({ ...latest.current, rows: latest.current.rows.filter(one => one.id !== row.id) }), `row:${row.id}`); }} />
              {isBlank ? null : <button type="button" className="wb-row-remove" title="去掉这一行" aria-label="去掉这一行" onClick={() => remove(row.id)}><X size={14} /></button>}
              {hueOf === row.id ? <div className="wb-row-hues">{WHITEBOARD_HUES.map(hue => <button key={hue} type="button" className={`wb-swatch-btn${row.hue === hue ? " active" : ""}`} style={{ backgroundColor: colors.hues[hue].line }} title={WHITEBOARD_HUE_NAMES[hue]} aria-label={WHITEBOARD_HUE_NAMES[hue]} onClick={() => { setHueOf(null); change({ ...item, rows: item.rows.map(one => one.id === row.id ? { ...one, hue } : one) }, null); }} />)}</div> : null}
              {error ? <p className="wb-row-error" role="status">{error}</p> : null}
              {read && read === activeRow && read.offered.length ? <Marks read={read} item={item} scene={scene.rows} onToggle={mark => toggleMark(row, mark)} /> : null}
            </div>
          );
        })}
      </div>

      {focused ? (
        <div className="wb-math-keys" role="group" aria-label="常用符号">
          {(item.line ? LINE_KEYS : PLANE_KEYS).map(({ label, name, latex }) => <button key={label} type="button" title={name} aria-label={name} onPointerDown={event => event.preventDefault()} onClick={() => field.current?.insert(latex, { format: "latex", selectionMode: "placeholder", focus: true, feedback: false })}><Formula latex={label} /></button>)}
          {item.line ? <button type="button" className="is-words" title="两段都要，用逗号隔开" onPointerDown={event => event.preventDefault()} onClick={() => field.current?.insert(",", { format: "latex", focus: true, feedback: false })}>或</button> : <>
            <button type="button" className="is-words" title="分段函数" onPointerDown={event => event.preventDefault()} onClick={() => field.current?.insert("\\begin{cases}#?,&#?\\\\#?,&#?\\end{cases}", { format: "latex", selectionMode: "placeholder", focus: true, feedback: false })}>分段</button>
            <button type="button" className="is-words" title="只画 x 在一段范围里的部分" onPointerDown={event => event.preventDefault()} onClick={() => field.current?.insert("(#?\\le x\\le#?)", { format: "latex", selectionMode: "placeholder", focus: true, feedback: false })}>取值范围</button>
          </>}
        </div>
      ) : null}
      {focused && touch ? (
        <div className="wb-math-keys" role="group" aria-label="数字和字母">
          {TOUCH_KEYS.map(sign => <button key={sign} type="button" aria-label={sign} onPointerDown={event => event.preventDefault()} onClick={() => field.current?.insert(sign, { format: "latex", focus: true, feedback: false })}><Formula latex={sign} /></button>)}
          <button type="button" title="左移" aria-label="左移" onPointerDown={event => event.preventDefault()} onClick={() => field.current?.executeCommand("moveToPreviousChar")}><ArrowLeft size={15} /></button>
          <button type="button" title="右移" aria-label="右移" onPointerDown={event => event.preventDefault()} onClick={() => field.current?.executeCommand("moveToNextChar")}><ArrowRight size={15} /></button>
          <button type="button" title="退格" aria-label="退格" onPointerDown={event => event.preventDefault()} onClick={() => field.current?.executeCommand("deleteBackward")}><Delete size={16} /></button>
          <button type="button" className="is-words" title="完成这一行" onPointerDown={event => event.preventDefault()} onClick={() => finish(focused)}><CornerDownLeft size={14} /><span>完成</span></button>
        </div>
      ) : null}

      {scene.letters.length ? (
        <div className="wb-axes-letters">
          {scene.letters.map(name => {
            const value = item.params[name] ?? 1, range = ranges[name] ?? sliderRange(value), set = (next: number, step: string | null) => { meant.current.add(name); change({ ...item, params: { ...item.params, [name]: next } }, step); };
            return (
              <label key={name} className="wb-letter">
                <Formula latex={letterLatex(name)} />
                <input type="range" aria-label={`调整 ${name}`} min={range.min} max={range.max} step={range.step} value={Math.max(range.min, Math.min(range.max, value))} style={{ "--wb-filled": `${(Math.max(range.min, Math.min(range.max, value)) - range.min) / (range.max - range.min) * 100}%` } as React.CSSProperties}
                  onChange={event => { if (!ranges[name]) setRanges({ ...ranges, [name]: range }); set(Number(Number(event.target.value).toFixed(4)), `letter:${name}`); }} />
                <NumberInput label={`${name} 的值`} value={value} onChange={next => { setRanges({ ...ranges, [name]: sliderRange(next) }); set(next, null); }} />
              </label>
            );
          })}
        </div>
      ) : null}

      {!item.rows.length ? (
        <div className="wb-axes-examples">
          <span>可以这样写</span>
          {(item.line ? LINE_EXAMPLES : PLANE_EXAMPLES).map(latex => <button key={latex} type="button" title="点一下画出来" onClick={() => example(latex)}><Formula latex={latex} /></button>)}
        </div>
      ) : !item.line && drawn.length && !focused ? <p className="wb-popover-hint">点图像上的位置，标出那一点的坐标</p> : null}
    </div>
  );
}

const withRow = (item: WhiteboardAxesItem, id: string, latex: string): WhiteboardAxesItem => ({ ...item, rows: item.rows.some(row => row.id === id) ? item.rows.map(row => row.id === id ? { ...row, latex } : row) : [...item.rows, { id, latex, hue: nextHue(item.rows) }] });

let made = 0;
const newRowId = () => `row_${Date.now().toString(36)}_${(made++).toString(36)}`;

/** Two waves to each side, with heights that fit. */
function aroundWaves(item: WhiteboardAxesItem): Pick<WhiteboardAxesItem, "xMin" | "xMax" | "yMin" | "yMax"> {
  const x = 2 * Math.PI * 1.08, wide = { ...item, xMin: -x, xMax: x }, { ux } = axesView(wide), y = item.height / ux / 2, even = { ...wide, yMin: -y, yMax: y };
  return showsAll(even) ? even : fitted(even);
}

/** The points and lines of a curve that can be marked, and why one that was asked for is not to be seen. */
function Marks({ read, item, scene, onToggle }: { read: RowScene; item: WhiteboardAxesItem; scene: readonly RowScene[]; onToggle(mark: WhiteboardCurveMark): void }) {
  const curve = read.curve!, others = scene.filter(one => one !== read && one.curve).map(one => one.curve!), view = axesView(item);
  const missing = (read.row.marks ?? []).filter(mark => read.offered.includes(mark)).flatMap(mark => {
    const { points, lines } = specialOf(curve, mark, others, view);
    if (points.length || lines.length) return [];
    const wide = { ...view, xMin: view.xMin * 8 - 60, xMax: view.xMax * 8 + 60, yMin: view.yMin * 8 - 60, yMax: view.yMax * 8 + 60 }, further = specialOf(curve, mark, others, wide, { all: true }).points.length;
    const name = markLabel(mark, curve);
    return [further ? `${name}在图外` : mark === "xAxis" ? "与 x 轴没有交点" : mark === "yAxis" ? "与 y 轴没有交点" : mark === "crossing" ? "图像没有交点" : `没有${name}`];
  });
  return (
    <div className="wb-row-marks">
      <span>标出</span>
      {read.offered.map(mark => <button key={mark} type="button" className={read.row.marks?.includes(mark) ? "active" : ""} aria-pressed={Boolean(read.row.marks?.includes(mark))} onClick={() => onToggle(mark)}>{markLabel(mark, curve)}</button>)}
      {missing.length ? <p>{missing.join("，")}</p> : null}
    </div>
  );
}
