import { ArrowUpRight, Circle, Dot, Slash, Spline, Type, type LucideIcon } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import type { TikzAddition, TikzGuides, TikzPart, TikzSnap, TikzSnapKind, TikzSpot } from "@chalklee/tikz";

type Engine = typeof import("@chalklee/tikz");
export type FigureTool = TikzAddition["kind"];

const TOOLS: readonly { kind: FigureTool; label: string; icon: LucideIcon; hint: string }[] = [
  { kind: "line", label: "线", icon: Slash, hint: "按住拖出一条线" },
  { kind: "curve", label: "曲线", icon: Spline, hint: "沿着原图依次点几下，双击结束" },
  { kind: "circle", label: "圆", icon: Circle, hint: "从圆心往外拖" },
  { kind: "dot", label: "点", icon: Dot, hint: "点一下放一个点" },
  { kind: "label", label: "文字", icon: Type, hint: "点一下，再输入文字" }
];

/** What was added, for the history of the picture. */
export const figureAdditionName = (addition: TikzAddition) => addition.kind === "label" ? `添文字${figureWordsName(addition.words)}`
  : { line: "添一条线", curve: "添一条曲线", circle: "添一个圆", dot: "添一个点" }[addition.kind];
/** What a label says, only when that is short. */
export const figureWordsName = (words: string | null) => words && words.length <= 12 && !words.includes("\n") ? ` ${words}` : "";

export interface FigurePartActions { onWords: () => void; onDash: () => void; onArrow: (arrows: { start: boolean; end: boolean }, said: string) => void; onRemove: () => void }

/** What can be added to a drawing, and what can be done with the part that is selected. */
export function FigureHandTools({ tool, selected, disabled, actions, onNear, onTool }: {
  tool: FigureTool | null; selected: TikzPart | null; disabled: boolean; actions: FigurePartActions; onNear: () => void; onTool: (tool: FigureTool | null) => void;
}) {
  const arrows = selected?.arrows, headed = arrows && (arrows.start || arrows.end);
  return <div className="figure-redraw-tools" role="toolbar" aria-label="手动修改重画图" onPointerEnter={onNear}>
    {TOOLS.map(({ kind, label, icon: Icon, hint }) => <button key={kind} type="button" className="figure-redraw-tool" aria-pressed={tool === kind} disabled={disabled} title={`添${label}：${hint}`}
      onClick={() => onTool(tool === kind ? null : kind)}><Icon size={14} strokeWidth={kind === "dot" ? 7 : 2} />{label}</button>)}
    {selected && !disabled ? <div className="figure-redraw-part-tools" role="group" aria-label="选中的内容">
      {selected.words === null ? null : <button type="button" onClick={actions.onWords}>改字</button>}
      {selected.dashed === null ? null : <button type="button" onClick={actions.onDash}>{selected.dashed ? "改成实线" : "改成虚线"}</button>}
      {!arrows ? null : headed ? <>
        {arrows.start !== arrows.end ? <button type="button" onClick={() => actions.onArrow({ start: arrows.end, end: arrows.start }, "箭头换向")}>箭头换向</button> : null}
        <button type="button" onClick={() => actions.onArrow({ start: false, end: false }, "去掉箭头")}>去掉箭头</button>
      </> : <button type="button" onClick={() => actions.onArrow({ start: false, end: true }, "加箭头")}><ArrowUpRight size={13} />加箭头</button>}
      {selected.removable ? <button type="button" title="删除（Delete）" onClick={actions.onRemove}>删除</button> : null}
    </div> : <span className="figure-redraw-hint">{TOOLS.find(({ kind }) => kind === tool)?.hint ?? "点图上的线或文字可以修改"}</span>}
  </div>;
}

/** Where the drawing's `viewBox` is: left, top, width and height. */
export type FigureFrame = readonly number[];
const placeStyle = ([left, top, width, height]: FigureFrame, { x, y }: { x: number; y: number }) => ({ "--x": `${(x - left) / width * 100}%`, "--y": `${(y - top) / height * 100}%` }) as React.CSSProperties;

/** Words typed on the drawing, where they will be. They stay when they cannot be drawn. `onDone` is told whether a key ended it. */
export function FigureWords({ frame, at, initial, onDone, onSubmit }: {
  frame: FigureFrame; at: { x: number; y: number }; initial: string; onDone: (byKey: boolean) => void; onSubmit: (words: string) => Promise<boolean>;
}) {
  const [words, setWords] = useState(initial), field = useRef<HTMLTextAreaElement>(null), settled = useRef(false);
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  const submit = async (byKey: boolean) => {
    const text = words.trim();
    if (settled.current) return;
    settled.current = true;
    if (!text || text === initial || await onSubmit(text)) onDone(byKey);
    else { settled.current = false; field.current?.focus(); }
  };
  return <textarea ref={field} className="figure-redraw-words" rows={1} value={words} maxLength={60} aria-label="图上的文字" style={placeStyle(frame, at)}
    onChange={event => setWords(event.target.value)} onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
    onBlur={() => void submit(false)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); settled.current = true; onDone(true); }
      else if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.stopPropagation(); void submit(true); }
    }} />;
}

const NAMES: Record<TikzSnapKind, string> = { point: "端点", crossing: "交点", center: "圆心", middle: "中点", foot: "垂足", line: "线上", level: "水平", upright: "竖直" };
/** In px: how near something has to be to line up with it, how far a press may stray and still be a click, and the least size of what is drawn. */
const REACH = 8, STILL = 4, LEAST = 5;

/** What the keys do while something is being drawn. Each says whether there was anything to do. */
export interface FigureDraft { drop: () => boolean; back: () => boolean; finish: () => boolean }

/** Takes what is drawn over the picture with a tool, and shows it as it will be. */
export function FigureDrawingLayer({ tool, engine, guides, frame, parts, rewording, draft, onStart, onAdd, onReword }: {
  tool: FigureTool; engine: Engine; guides: TikzGuides; frame: FigureFrame; draft: Ref<FigureDraft>;
  /** What is there already; a label among it is changed rather than written over. */
  parts: readonly TikzPart[]; rewording: boolean;
  /** Takes the keys. */
  onStart: () => void; onAdd: (addition: TikzAddition) => Promise<boolean>; onReword: (part: TikzPart) => void;
}) {
  const area = useRef<SVGSVGElement>(null), pressed = useRef<{ x: number; y: number; first: boolean } | null>(null);
  const [points, setPoints] = useState<readonly TikzSpot[]>([]);
  const [hover, setHover] = useState<TikzSpot & { kind?: TikzSnapKind } | null>(null);
  const [writing, setWriting] = useState<TikzSpot | null>(null);
  const [left, top, width, height] = frame, [unit, setUnit] = useState(1);

  const spotOf = (event: ReactPointerEvent, from?: TikzSpot): TikzSpot & { kind?: TikzSnapKind } => {
    const box = area.current!.getBoundingClientRect(), size = width / box.width, spot = { x: left + (event.clientX - box.left) * size, y: top + (event.clientY - box.top) * height / box.height };
    if (size !== unit) setUnit(size);
    if (tool === "label") return spot;
    const snap: TikzSnap | null = engine.snapTikz(guides, spot, REACH * size, tool === "line" ? from : undefined);
    // A circle goes through a point, not to whatever line is near.
    return !snap || tool === "circle" && from && !["point", "crossing", "middle"].includes(snap.kind) ? spot : snap;
  };
  const far = (one: TikzSpot, other: TikzSpot, px: number) => Math.hypot(one.x - other.x, one.y - other.y) > px * unit;
  const plain = ({ x, y, name }: TikzSpot): TikzSpot => name ? { x, y, name } : { x, y };
  const add = (addition: TikzAddition) => { setPoints([]); void onAdd(addition); };
  const endCurve = (through: readonly TikzSpot[], closed = false) => {
    if (through.length < 2) return false;
    add({ kind: "curve", through: through.map(plain), closed });
    return true;
  };
  useImperativeHandle(draft, () => ({
    drop: () => { const some = points.length > 0; setPoints([]); return some; },
    back: () => { const some = points.length > 0; setPoints(points.slice(0, -1)); return some; },
    finish: () => tool === "curve" && endCurve(points)
  }));

  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    onStart();
    // This only ends what was being typed.
    if (writing || rewording) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const spot = spotOf(event, points[0]);
    pressed.current = { x: event.clientX, y: event.clientY, first: points.length === 0 };
    setHover(spot);
    if (tool === "curve") {
      const last = points[points.length - 1];
      if (last && !far(spot, last, REACH)) { if (endCurve(points)) pressed.current = null; }
      else if (points.length > 2 && !far(spot, points[0], REACH)) { endCurve(points, true); pressed.current = null; }
      else setPoints([...points, spot]);
    } else if ((tool === "line" || tool === "circle") && !points.length) setPoints([spot]);
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    const from = pressed.current, strayed = from !== null && Math.hypot(event.clientX - from.x, event.clientY - from.y) > STILL;
    pressed.current = null;
    if (!from) return;
    const spot = spotOf(event, points[0]);
    if (tool === "dot") add({ kind: "dot", at: plain(spot) });
    else if (tool === "label") {
      const part = engine.tikzPartAt(parts.filter(({ words }) => words !== null), spot.x, spot.y, STILL * unit);
      if (part) onReword(part); else setWriting(spot);
    }
    else if (tool === "curve") { if (strayed && points.length && far(spot, points[points.length - 1], REACH)) setPoints([...points, spot]); }
    else if (points.length && far(spot, points[0], LEAST)) {
      add(tool === "line" ? { kind: "line", from: plain(points[0]), to: plain(spot) } : { kind: "circle", center: plain(points[0]), radius: Math.hypot(spot.x - points[0].x, spot.y - points[0].y) });
      // Pressed and let go in one place, it goes on to the next click.
    } else if (!from.first) setPoints([]);
  };

  const [start] = points, shown = hover && !writing ? hover : null;
  return <div className="figure-redraw-draw" onPointerDown={down} onPointerMove={event => setHover(spotOf(event, points[0]))} onPointerUp={up}
    onPointerLeave={() => { if (!pressed.current) setHover(null); }} onPointerCancel={() => { pressed.current = null; setPoints([]); }}>
    <div className="figure-redraw-draw-area">
      <svg ref={area} viewBox={frame.join(" ")} preserveAspectRatio="none" aria-hidden="true">
        {start && shown && tool === "line" ? <line x1={start.x} y1={start.y} x2={shown.x} y2={shown.y} /> : null}
        {start && shown && tool === "circle" ? <circle cx={start.x} cy={start.y} r={Math.hypot(shown.x - start.x, shown.y - start.y)} /> : null}
        {start && tool === "curve" ? <path d={engine.tikzCurve(shown && far(shown, points[points.length - 1], 1) ? [...points, shown] : points)} /> : null}
        {points.map(({ x, y }, i) => <circle key={i} className="placed" cx={x} cy={y} r={2.5 * unit} />)}
        {shown?.kind ? <circle className="snapped" cx={shown.x} cy={shown.y} r={5 * unit} /> : null}
      </svg>
      {shown?.kind ? <span className="figure-redraw-snap" style={placeStyle(frame, shown)}>{NAMES[shown.kind]}</span> : null}
      {writing ? <FigureWords key={`${writing.x} ${writing.y}`} frame={frame} at={writing} initial="" onDone={byKey => { setWriting(null); if (byKey) onStart(); }} onSubmit={words => onAdd({ kind: "label", at: plain(writing), words })} /> : null}
    </div>
  </div>;
}
