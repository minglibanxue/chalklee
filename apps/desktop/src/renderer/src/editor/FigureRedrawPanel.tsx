import type { Editor } from "@tiptap/core";
import { ArrowUp, Layers2, LoaderCircle, Redo2, Square, TriangleAlert, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { chalkLeeGraphicPicture, chalkLeeRedrawAtWidth, chalkLeeRedrawSvg, type ChalkLeeImageRedraw } from "@chalklee/format";
import type { TikzPart } from "@chalklee/tikz";
import { FIGURE_SAID_MAX_LENGTH, missingFigurePoints, type FigureArea } from "../../../shared/redraw/figureRedraw";
import type { FigureAlignment } from "../../../shared/redraw/figureDifference";
import { figureQuestionText, findFigure, type FigureMark, type FigureRedraws } from "./figureRedraws";
import { RailSectionIcon } from "../ui/RailSectionIcon";
import { FigureHandOffOffer, figureHandOffText, useFigureHandOff } from "./FigureHandOff";

/** How long the change stays shown on the drawing. */
const CHANGE_SHOWN_MS = 10_000;
const GAP = 10, EDGE = 8;

const percent = (value: number) => `${value * 100}%`;
const areaStyle = ({ x, y, width, height }: FigureArea) => ({ left: percent(x), top: percent(y), width: percent(width), height: percent(height) });
const within = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Keeps a panel beside a picture: below it, or above when there is more room, and always inside the editing area.
 * `shown` changes when what the panel shows does, so it is placed again.
 */
function useBesideFigure(panelRef: RefObject<HTMLElement | null>, editor: Editor, imageId: string, shown: unknown) {
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const place = () => {
      const figure = editor.view.dom.querySelector(`[data-chalklee-image][data-node-id="${CSS.escape(imageId)}"] img`);
      const area = figure?.closest(".chalklee-editor-scroll, .question-library-list")?.getBoundingClientRect(), anchor = figure?.getBoundingClientRect();
      if (!figure || !anchor) return;
      const top = Math.max(0, area?.top ?? 0) + EDGE, bottom = Math.min(window.innerHeight, area?.bottom ?? window.innerHeight) - EDGE;
      const left = Math.max(0, area?.left ?? 0) + EDGE, right = Math.min(window.innerWidth, area?.right ?? window.innerWidth) - EDGE;
      panel.style.maxWidth = `${right - left}px`;
      const { width, height } = panel.getBoundingClientRect();
      const below = anchor.bottom + GAP, above = anchor.top - GAP - height;
      const y = below + height <= bottom ? below : above >= top ? above : Math.max(top, bottom - height);
      panel.style.left = `${Math.max(left, Math.min(right - width, anchor.left + anchor.width / 2 - width / 2))}px`;
      panel.style.top = `${y}px`;
      panel.style.visibility = anchor.bottom < top || anchor.top > bottom ? "hidden" : "visible";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    observer.observe(editor.view.dom);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { observer.disconnect(); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [editor, imageId, shown]);
}

/** The original beside its drawing, where the teacher says what to change. */
export function FigureRedrawPanel({ editor, redraws, original }: { editor: Editor; redraws: FigureRedraws; original: (assetId: string) => string | undefined }) {
  const imageId = useSyncExternalStore(redraws.subscribe, redraws.opened);
  return imageId ? <Panel key={imageId} imageId={imageId} editor={editor} redraws={redraws} original={original} /> : null;
}

function Panel({ imageId, editor, redraws, original }: { imageId: string; editor: Editor; redraws: FigureRedraws; original: (assetId: string) => string | undefined }) {
  const state = useSyncExternalStore(redraws.subscribe, () => redraws.state(imageId));
  const [doc, setDoc] = useState(editor.state.doc);
  useEffect(() => {
    const follow = () => setDoc(editor.state.doc);
    editor.on("transaction", follow);
    return () => { editor.off("transaction", follow); };
  }, [editor]);
  const attrs = useMemo(() => findFigure(doc, imageId)?.node.attrs, [doc, imageId]);
  // Both what is on the page and what was done to it say which drawing this is.
  const drawing = useMemo(() => redraws.drawing(imageId), [redraws, imageId, doc, state]);
  const redraw = drawing?.redraw ?? null, waits = drawing?.used === false;
  const change = state.change && state.change.svg === redraw?.svg ? state.change : null;
  const source = attrs ? original(String(attrs.assetId ?? "")) : undefined;

  const panelRef = useRef<HTMLDivElement>(null);
  const handOff = useFigureHandOff();
  const [said, setSaid] = useState("");
  const [mark, setMark] = useState<FigureMark | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [overlaid, setOverlaid] = useState(false);
  const [opacity, setOpacity] = useState(50);
  const close = useCallback(() => redraws.close(), [redraws]);

  // Undone, or the picture is gone: nothing is left to compare.
  useEffect(() => { if (!redraw && state.loaded) close(); }, [redraw, state.loaded, close]);
  useEffect(() => {
    setShown(change?.shown ?? null);
    if (!change) return;
    const timer = window.setTimeout(() => setShown(null), CHANGE_SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [change]);

  useEffect(() => {
    const leave = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (panelRef.current?.contains(target) || target?.closest?.(`[data-chalklee-image][data-node-id="${CSS.escape(imageId)}"]`)) return;
      close();
    };
    document.addEventListener("pointerdown", leave, true);
    return () => document.removeEventListener("pointerdown", leave, true);
  }, [imageId, close]);

  const question = useMemo(() => figureQuestionText(doc, imageId), [doc, imageId]);
  const [letters, setLetters] = useState<{ shown: readonly string[]; covered: readonly string[]; doubtful: boolean } | null>(null);
  useEffect(() => {
    let stale = false;
    setLetters(null);
    // The engine is only needed here, to check the letters of drawings saved earlier as well.
    if (redraw) void import("@chalklee/tikz").then(({ coveredTikzLabels, renderTikz }) => {
      if (stale) return;
      const { labels, warnings } = renderTikz(redraw.tikz, redraw);
      setLetters({ shown: labels, covered: coveredTikzLabels(redraw.tikz, redraw), doubtful: warnings.length > 0 });
    }).catch(() => {});
    return () => { stale = true; };
  }, [redraw?.tikz, redraw?.fontSizePt, redraw?.lineScale]);
  // Looked for once the pointer is on the drawing, as each part takes drawing it again.
  const [engine, setEngine] = useState<typeof import("@chalklee/tikz") | null>(null);
  const [selected, setSelected] = useState<TikzPart | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const parts = useMemo(() => {
    if (!engine || !redraw || overlaid) return [];
    try { return engine.tikzParts(redraw.tikz, redraw); } catch { return []; }
  }, [engine, overlaid, redraw?.tikz, redraw?.fontSizePt, redraw?.lineScale, redraw?.spacingScale]);
  useEffect(() => { setSelected(null); setRefused(null); }, [parts]);
  /** What a change on the drawing makes of its source, or nothing when it cannot be told apart from the rest. */
  const edit = async (tikz: string | null, said: string) => {
    setRefused(null);
    try {
      if (!tikz || !redraw) throw new Error("这里不能单独修改，请说出要改的地方");
      await redraws.change(imageId, redraw, tikz, said);
      setSelected(null);
    } catch (error) { setRefused(error instanceof Error ? error.message : "没有改成，请说出要改的地方"); }
  };
  const [alignment, setAlignment] = useState<FigureAlignment | null>(null);
  useEffect(() => {
    let stale = false;
    setAlignment(null);
    if (overlaid && source && redraw) void redraws.align(source, redraw).then(value => { if (!stale) setAlignment(value); }).catch(() => {});
    return () => { stale = true; };
  }, [overlaid, source, redraw?.svg, redraws]);
  const missing = question && letters ? missingFigurePoints(question, letters.shown) : [];

  useBesideFigure(panelRef, editor, imageId, redraw !== null);

  if (!redraw || !source) return null;
  const busy = state.running !== null, text = said.trim();
  const { earlier, later } = redraws.around(imageId);
  const send = async () => {
    if (!text || busy) return;
    setShown(null);
    if (await redraws.revise(imageId, text, mark)) { setSaid(""); setMark(null); }
  };
  /** Settles a drawing that waits, then goes on to the next one. */
  const settle = (used: boolean) => {
    if (busy || !(used ? redraws.use(imageId) : redraws.keepOriginal(imageId))) return;
    const next = redraws.nextPending(imageId);
    if (next) { redraws.reveal(next); redraws.open(next); } else { close(); editor.view.focus(); }
  };
  const left = waits ? redraws.pendingCount() : 0;

  return createPortal(
    <div ref={panelRef} className="figure-redraw-panel" role="dialog" aria-label="对照修改题图" onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); close(); editor.view.focus(); }
    }}>
      <header>
        <strong>{waits ? `核对重画图${left > 1 ? `，还有 ${left} 张` : ""}` : "对照修改"}</strong>
        <button type="button" className="figure-redraw-icon-button" aria-pressed={overlaid} title={overlaid ? "左右对照" : "把原图叠在重画图上对照"} aria-label="叠图对照" onClick={() => setOverlaid(value => !value)}><Layers2 size={15} /></button>
        <button type="button" className="figure-redraw-icon-button" disabled={busy || !earlier} title="撤销这张图的修改" aria-label="撤销" onClick={() => redraws.undo(imageId)}><Undo2 size={15} /></button>
        <button type="button" className="figure-redraw-icon-button" disabled={busy || !later} title="重做这张图的修改" aria-label="重做" onClick={() => redraws.redo(imageId)}><Redo2 size={15} /></button>
        <button type="button" className="figure-redraw-text-button" disabled={busy} title="照着原图重新画，可撤销" onClick={() => { setShown(null); void redraws.redraw(imageId); }}>{state.declined ? "仍然重画" : "重新画一张"}</button>
        {waits ? null : <button type="button" className="figure-redraw-text-button" disabled={busy} title="换回原来的图片，之后可以再换回重画图" onClick={() => void redraws.restoreOriginal(imageId)}>恢复原图</button>}
        <button type="button" className="figure-redraw-icon-button" aria-label="关闭" onClick={close}><X size={15} /></button>
      </header>
      <div className="figure-redraw-pictures" data-overlaid={overlaid || undefined}>
        {overlaid ? null : <MarkedPicture caption="原图" source={source} mark={mark?.on === "original" ? mark.area : null} disabled={busy} onMark={area => setMark(area && { on: "original", area })} />}
        <MarkedPicture caption={overlaid ? "原图叠在重画图上" : "重画后"} aside={overlaid
          ? <label className="figure-redraw-opacity"><span>重画图</span><input type="range" min={0} max={100} value={opacity} aria-label="原图的透明度" onChange={event => setOpacity(Number(event.target.value))} /><span>原图</span></label>
          : shown ? <span className="figure-redraw-keys"><i className="added" />新加<i className="removed" />删掉</span> : null} source={chalkLeeGraphicPicture(redraw.svg)} mark={mark?.on === "current" ? mark.area : null} disabled={busy} onMark={area => setMark(area && { on: "current", area })}
          parts={overlaid ? undefined : {
            parts, selected, frame: redraw.svg, find: engine?.tikzPartAt, onSelect: setSelected,
            onNear: () => { if (!engine) void import("@chalklee/tikz").then(setEngine).catch(() => {}); },
            onMove: (part, right, down) => void edit(engine!.moveTikzPart(redraw.tikz, part, right, down, redraw), `移动文字${labelName(part)}`)
          }}>
          {overlaid ? <img className="figure-redraw-over" src={source} alt="" draggable={false} style={{
            opacity: opacity / 100,
            ...(alignment ? { transform: `translate(${alignment.x * 100}%, ${alignment.y * 100}%) scale(${alignment.scaleX}, ${alignment.scaleY})` } : {})
          }} /> : null}
          {shown && !overlaid ? <img className="figure-redraw-changed" src={chalkLeeGraphicPicture(shown)} alt="蓝色是新加的部分，红色是删掉的部分" draggable={false} /> : null}
        </MarkedPicture>
      </div>
      {selected && engine && !busy ? <div className="figure-redraw-part-tools" role="toolbar" aria-label="选中的内容">
        <span>{selected.label === null ? "已选中一处" : "已选中文字，拖动可以移动"}</span>
        {selected.dashed === null ? null : <button type="button" onClick={() => void edit(engine.dashTikzPart(redraw.tikz, selected, redraw), selected.dashed ? "把虚线改成实线" : "把实线改成虚线")}>{selected.dashed ? "改成实线" : "改成虚线"}</button>}
        <button type="button" onClick={() => void edit(engine.removeTikzPart(redraw.tikz, selected, redraw), selected.label === null ? "删除一处" : `删除文字${labelName(selected)}`)}>删除</button>
      </div> : null}
      {refused ? <p className="figure-redraw-note problem" role="alert">{refused}</p> : null}
      {missing.length ? <p className="figure-redraw-note warning"><TriangleAlert size={14} />题干提到点 {missing.join("、")}，图中没有标出，请对照原图</p> : null}
      {letters?.doubtful ? <p className="figure-redraw-note warning"><TriangleAlert size={14} />有的线可能没有画出来，请对照原图</p> : null}
      {letters?.covered.length ? <p className="figure-redraw-note warning"><TriangleAlert size={14} />字母 {letters.covered.join("、")} 压在线上，旁边没有合适的空处</p> : null}
      {state.handOff && handOff ? <div className="figure-redraw-note figure-redraw-hand-off" role="status">
        <FigureHandOffOffer handOff={state.handOff} api={handOff} offer={figureHandOffText(state.handOff)} />
      </div>
        : state.problem ? <p className="figure-redraw-note problem" role="alert">{state.problem}</p>
        : change && !busy ? <p className="figure-redraw-note" role="status"><span>{change.text}</span></p> : null}
      <div className="figure-redraw-ask">
        {/* The same gradient star as ChalkLee AI's button in the title bar: what is said here goes to ChalkLee AI. */}
        <RailSectionIcon section="ai" size={15} />
        {/* Read-only rather than disabled while busy, so the caret stays for what to say next. */}
        <textarea rows={1} value={said} maxLength={FIGURE_SAID_MAX_LENGTH} readOnly={busy} aria-label="告诉 ChalkLee AI 要修改的地方"
          placeholder="告诉 ChalkLee AI 哪里要改，可以先在图上拖动圈出位置" onChange={event => setSaid(event.target.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            // Held down, the key must not go through one picture after another.
            if (text) void send(); else if (waits && !event.repeat) settle(true);
          }} autoFocus={waits} />
        {busy
          ? <button type="button" className="figure-redraw-send stop" title="停止" aria-label="停止" onClick={() => redraws.stop(imageId)}><Square size={11} fill="currentColor" /></button>
          : <button type="button" className="figure-redraw-send" title="交给 ChalkLee AI 修改（Enter）" aria-label="交给 ChalkLee AI 修改" disabled={!text} onClick={() => void send()}><ArrowUp size={15} /></button>}
      </div>
      {busy ? <p className="figure-redraw-note running" role="status"><LoaderCircle size={14} className="figure-redraw-spinner" /><span className="figure-redraw-status-text">{state.running === "redraw" ? "正在重新画" : state.running === "check" ? "正在对照原图检查" : "正在修改"}</span></p> : null}
      {waits ? <footer>
        <button type="button" className="figure-redraw-keep" disabled={busy} onClick={() => settle(false)}>保留原图</button>
        <button type="button" className="figure-redraw-use" disabled={busy} title="输入框为空时按 Enter" onClick={() => settle(true)}>{left > 1 ? "采用，看下一张" : "采用"}</button>
      </footer> : null}
    </div>, document.body);
}

/** What a label says, without what makes it a formula and only when that is short. */
const labelName = ({ label }: TikzPart) => {
  const plain = (label ?? "").replace(/\\[A-Za-z]+|[${}\\]/g, "").trim();
  return plain && plain.length <= 12 ? ` ${plain}` : "";
};

/** How near to a line, in px, the pointer has to be to point at it, and how far a press may stray and still be a click. */
const POINTED = 6, STILL = 3;

interface PictureParts {
  parts: readonly TikzPart[];
  selected: TikzPart | null;
  /** The drawing, whose frame the parts are in. */
  frame: string;
  find?: typeof import("@chalklee/tikz").tikzPartAt;
  onNear: () => void;
  onSelect: (part: TikzPart | null) => void;
  /** Right and down, in the units of the drawing. */
  onMove: (part: TikzPart, right: number, down: number) => void;
}

/**
 * A picture on which dragging marks a place. A click without dragging takes the mark away, and selects the part of the
 * drawing that is there. A selected label can be dragged to another place.
 */
function MarkedPicture({ caption, aside, source, mark, disabled, onMark, parts, children }: {
  caption: string; aside?: ReactNode; source: string; mark: FigureArea | null; disabled: boolean; onMark: (area: FigureArea | null) => void; parts?: PictureParts; children?: ReactNode;
}) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const pressed = useRef<{ x: number; y: number; label: TikzPart | null } | null>(null);
  const [pointed, setPointed] = useState<TikzPart | null>(null);
  const [moved, setMoved] = useState<{ x: number; y: number } | null>(null);
  const frame = parts && /viewBox="([^"]+)"/.exec(parts.frame)?.[1].split(" ").map(Number);
  const partOf = (event: ReactPointerEvent<HTMLElement>) => {
    if (!parts?.find || !frame || disabled) return null;
    const box = event.currentTarget.getBoundingClientRect(), [x, y, width, height] = frame, unit = width / box.width;
    return parts.find(parts.parts, x + (event.clientX - box.left) * unit, y + (event.clientY - box.top) * height / box.height, POINTED * unit);
  };
  const strayed = (event: ReactPointerEvent<HTMLElement>) => pressed.current !== null && Math.hypot(event.clientX - pressed.current.x, event.clientY - pressed.current.y) > STILL;
  const shown = disabled ? null : parts?.selected ?? pointed;
  const spot = (event: ReactPointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: within((event.clientX - box.left) / box.width), y: within((event.clientY - box.top) / box.height) };
  };
  const end = () => { start.current = null; pressed.current = null; setMoved(null); };
  return <figure>
    <figcaption>{caption}{aside}</figcaption>
    <div className="figure-redraw-picture" data-disabled={disabled || undefined}
      onPointerDown={event => {
        if (disabled || event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const part = partOf(event), label = part && part === parts?.selected && part.label !== null ? part : null;
        pressed.current = { x: event.clientX, y: event.clientY, label };
        if (label) return;
        start.current = spot(event);
        onMark(null);
      }}
      onPointerEnter={parts?.onNear}
      onPointerLeave={() => setPointed(null)}
      onPointerMove={event => {
        if (pressed.current?.label) {
          if (moved || strayed(event)) setMoved({ x: event.clientX - pressed.current.x, y: event.clientY - pressed.current.y });
          return;
        }
        if (!pressed.current) setPointed(partOf(event));
        const from = start.current;
        if (!from) return;
        const to = spot(event), width = Math.abs(to.x - from.x), height = Math.abs(to.y - from.y);
        if (width > 0.02 || height > 0.02) onMark({ x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.max(width, 0.02), height: Math.max(height, 0.02) });
      }}
      onPointerUp={event => {
        const label = pressed.current?.label, still = pressed.current !== null && !strayed(event), box = event.currentTarget.getBoundingClientRect();
        if (label && moved && frame) parts?.onMove(label, moved.x * frame[2] / box.width, moved.y * frame[3] / box.height);
        else if (still) parts?.onSelect(partOf(event));
        end();
      }}
      onPointerCancel={end} data-pointed={shown ? shown === parts?.selected && shown.label !== null ? "label" : "part" : undefined}>
      <img src={source} alt={caption} draggable={false} />
      {shown && parts ? <img className="figure-redraw-part" data-selected={shown === parts.selected || undefined} alt="" draggable={false}
        src={chalkLeeGraphicPicture(chalkLeeRedrawSvg(shown.svg, chalkLeeRedrawAtWidth(parts.frame)))} style={moved ? { transform: `translate(${moved.x}px, ${moved.y}px)` } : undefined} /> : null}
      {children}
      {mark ? <span className="figure-redraw-mark" style={areaStyle(mark)} /> : null}
    </div>
  </figure>;
}
