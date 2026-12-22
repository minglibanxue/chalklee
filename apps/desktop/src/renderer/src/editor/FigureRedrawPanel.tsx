import type { Editor } from "@tiptap/core";
import { ArrowUp, ChevronLeft, ChevronRight, Layers2, LoaderCircle, Maximize2, Minimize2, Redo2, Square, TriangleAlert, Undo2, X, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { chalkLeeGraphicPicture, chalkLeeRedrawAtWidth, chalkLeeRedrawSvg, type ChalkLeeImageRedraw } from "@chalklee/format";
import type { TikzEdit, TikzPart } from "@chalklee/tikz";
import { FIGURE_SAID_MAX_LENGTH, missingFigurePoints, type FigureArea } from "../../../shared/redraw/figureRedraw";
import type { FigureAlignment } from "../../../shared/redraw/figureDifference";
import { figureQuestionText, findFigure, type FigureMark, type FigureRedraws } from "./figureRedraws";
import { FIGURE_ZOOM_MAX, FIGURE_ZOOM_MIN, fittedFigureSize, stepFigureZoom, wheelFigureZoom, type FigureDimensions } from "./figureZoom";
import { RailSectionIcon } from "../ui/RailSectionIcon";
import { FigureDrawingLayer, FigureHandTools, FigureWords, figureAdditionName, figureWordsName, type FigureDraft, type FigureFrame, type FigureTool } from "./FigureHandDrawing";
import { FigureHandOffOffer, figureHandOffText, useFigureHandOff } from "./FigureHandOff";

/** How long the change stays shown on the drawing. */
const CHANGE_SHOWN_MS = 10_000;
const GAP = 10, EDGE = 8;
/** Total horizontal/vertical inset inside `.figure-redraw-stage` (12px padding each side + 2px border/rounding slack). */
const STAGE_INSET = 26;
/** Room around the drawing while something is added, so it can go past the edge; as in the stylesheet. */
const DRAWING_MARGIN = 20;
/** The most room on each side for an original that reaches further than its drawing, as a share of the drawing. */
const MOST_ROOM = 0.8;
interface Room { left: number; right: number; top: number; bottom: number }
const NO_ROOM: Room = { left: 0, right: 0, top: 0, bottom: 0 };
/** What the original takes beyond the edges of its drawing, in shares of the drawing. */
const roomFor = ({ x, y, scaleX, scaleY }: FigureAlignment): Room => {
  const room = (value: number) => Math.min(MOST_ROOM, Math.max(0, value));
  return { left: room(-x), right: room(x + scaleX - 1), top: room(-y), bottom: room(y + scaleY - 1) };
};
/** The most a drawing takes of the height while something is added in the small view. */
const DRAWING_HEIGHT = 420;

const percent = (value: number) => `${value * 100}%`;
const areaStyle = ({ x, y, width, height }: FigureArea) => ({ left: percent(x), top: percent(y), width: percent(width), height: percent(height) });
const within = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Keeps a panel beside a picture: below it, or above when there is more room, and always inside the editing area.
 * `shown` changes when what the panel shows does, so it is placed again.
 */
function useBesideFigure(panelRef: RefObject<HTMLElement | null>, editor: Editor, imageId: string, shown: unknown, active: boolean) {
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (!active) {
      panel.style.left = "";
      panel.style.top = "";
      panel.style.maxWidth = "";
      panel.style.visibility = "";
      return;
    }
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
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(panel);
    if (editor.view.dom) observer?.observe(editor.view.dom);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { observer?.disconnect(); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [editor, imageId, shown, active]);
}

/** The original beside its drawing, where the teacher says what to change. */
export function FigureRedrawPanel({ editor, redraws, original }: { editor: Editor; redraws: FigureRedraws; original: (assetId: string) => string | undefined }) {
  const imageId = useSyncExternalStore(redraws.subscribe, redraws.opened);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { if (!imageId) setExpanded(false); }, [imageId]);
  return imageId ? <Panel key={imageId} imageId={imageId} editor={editor} redraws={redraws} original={original} expanded={expanded} onExpandedChange={setExpanded} /> : null;
}

function Panel({ imageId, editor, redraws, original, expanded, onExpandedChange }: {
  imageId: string; editor: Editor; redraws: FigureRedraws; original: (assetId: string) => string | undefined; expanded: boolean; onExpandedChange: (expanded: boolean) => void;
}) {
  const state = useSyncExternalStore(redraws.subscribe, () => redraws.state(imageId));
  const reviewList = useSyncExternalStore(redraws.subscribe, redraws.reviewList);
  const nextPending = useSyncExternalStore(redraws.subscribe, () => redraws.nextReviewPending(imageId));
  const [doc, setDoc] = useState(editor.state.doc);
  useEffect(() => {
    const follow = () => setDoc(editor.state.doc);
    editor.on("transaction", follow);
    return () => { editor.off("transaction", follow); };
  }, [editor]);
  const attrs = useMemo(() => findFigure(doc, imageId)?.node.attrs, [doc, imageId]);
  // Both what is on the page and what was done to it say which drawing this is.
  const compared = useMemo(() => redraws.compared(imageId), [redraws, imageId, doc, state]);
  const redraw = compared?.redraw ?? null, status = compared?.status ?? null, waits = status === "review";
  const session = useMemo(() => reviewList.filter(id => Boolean(redraws.compared(id))), [reviewList, redraws, doc, state]);
  const index = session.indexOf(imageId), inReview = index >= 0, showNav = inReview && session.length > 1;
  const previous = showNav && index > 0 ? session[index - 1] : null;
  const next = showNav && index < session.length - 1 ? session[index + 1] : null;
  const change = state.change && state.change.svg === redraw?.svg ? state.change : null;
  const source = attrs ? original(String(attrs.assetId ?? "")) : undefined;

  const panelRef = useRef<HTMLDivElement>(null);
  const originalStageRef = useRef<HTMLDivElement>(null);
  const currentStageRef = useRef<HTMLDivElement>(null);
  const syncingScrollRef = useRef(false);
  const handOff = useFigureHandOff();
  const [said, setSaid] = useState("");
  const [mark, setMark] = useState<FigureMark | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [overlaid, setOverlaid] = useState(false);
  const [tool, setTool] = useState<FigureTool | null>(null);
  const draft = useRef<FigureDraft>(null);
  const [opacity, setOpacity] = useState(50);
  const [zoom, setZoom] = useState(1);
  const close = useCallback(() => redraws.close(), [redraws]);
  const toggleExpanded = useCallback((next: boolean) => {
    if (!next) setZoom(1);
    onExpandedChange(next);
  }, [onExpandedChange]);
  const syncScroll = useCallback((sourceEl: HTMLDivElement, targetEl: HTMLDivElement | null) => {
    if (!expanded || overlaid || tool || !targetEl || syncingScrollRef.current) return;
    const sourceMaxX = sourceEl.scrollWidth - sourceEl.clientWidth;
    const sourceMaxY = sourceEl.scrollHeight - sourceEl.clientHeight;
    const targetMaxX = targetEl.scrollWidth - targetEl.clientWidth;
    const targetMaxY = targetEl.scrollHeight - targetEl.clientHeight;
    const nextLeft = sourceMaxX > 0 && targetMaxX > 0 ? Math.round((sourceEl.scrollLeft / sourceMaxX) * targetMaxX) : 0;
    const nextTop = sourceMaxY > 0 && targetMaxY > 0 ? Math.round((sourceEl.scrollTop / sourceMaxY) * targetMaxY) : 0;
    if (Math.abs(targetEl.scrollLeft - nextLeft) <= 1 && Math.abs(targetEl.scrollTop - nextTop) <= 1) return;
    syncingScrollRef.current = true;
    targetEl.scrollLeft = nextLeft;
    targetEl.scrollTop = nextTop;
    window.requestAnimationFrame(() => { syncingScrollRef.current = false; });
  }, [expanded, overlaid, tool]);
  const handleWheelZoom = useCallback((deltaY: number) => {
    if (!expanded) {
      if (deltaY < 0) toggleExpanded(true);
      return;
    }
    setZoom(current => wheelFigureZoom(current, deltaY));
  }, [expanded, toggleExpanded]);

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
      if (panelRef.current?.contains(target) || (!expanded && target?.closest?.(`[data-chalklee-image][data-node-id="${CSS.escape(imageId)}"]`))) return;
      close();
    };
    document.addEventListener("pointerdown", leave, true);
    return () => document.removeEventListener("pointerdown", leave, true);
  }, [imageId, expanded, close]);

  useEffect(() => {
    if (!expanded) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      toggleExpanded(false);
      panelRef.current?.focus();
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [expanded, toggleExpanded]);

  const question = useMemo(() => figureQuestionText(doc, imageId), [doc, imageId]);
  const [letters, setLetters] = useState<{ shown: readonly string[]; covered: readonly string[]; doubtful: boolean } | null>(null);
  useEffect(() => {
    let stale = false;
    setLetters(null);
    // The engine is only needed here, to check the letters of drawings saved earlier as well.
    if (redraw) void import("@chalklee/tikz").then(loaded => {
      if (stale) return;
      setEngine(loaded);
      const { coveredTikzLabels, renderTikz } = loaded;
      const { labels, warnings } = renderTikz(redraw.tikz, redraw);
      setLetters({ shown: labels, covered: coveredTikzLabels(redraw.tikz, redraw), doubtful: warnings.length > 0 });
    }).catch(() => {});
    return () => { stale = true; };
  }, [redraw?.tikz, redraw?.fontSizePt, redraw?.lineScale]);
  const [engine, setEngine] = useState<typeof import("@chalklee/tikz") | null>(null);
  // Looked for once the pointer is on the drawing, as each part takes drawing it again.
  const [looked, setLooked] = useState(false);
  /** Which part is selected, and of which source, so nothing else is once that has changed. */
  const [selection, setSelection] = useState<{ tikz: string; key: string } | null>(null);
  const [rewording, setRewording] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const busy = state.running !== null, drawing = tool !== null && !busy;
  const parts = useMemo(() => {
    if (!engine || !redraw || !looked || drawing && tool !== "label") return [];
    try { return engine.tikzParts(redraw.tikz, redraw); } catch { return []; }
  }, [engine, looked, drawing && tool !== "label", redraw?.tikz, redraw?.fontSizePt, redraw?.lineScale, redraw?.spacingScale]);
  const selected = useMemo(() => {
    if (!engine || !redraw || selection?.tikz !== redraw.tikz) return null;
    try { return parts.find(({ key }) => key === selection.key) ?? engine.tikzPart(redraw.tikz, selection.key, redraw); } catch { return null; }
  }, [engine, parts, selection, redraw?.tikz, redraw?.fontSizePt, redraw?.lineScale, redraw?.spacingScale]);
  const guides = useMemo(() => {
    if (!engine || !redraw || !drawing) return null;
    try { return engine.tikzGuides(redraw.tikz, redraw); } catch { return null; }
  }, [engine, drawing, redraw?.tikz, redraw?.fontSizePt, redraw?.lineScale, redraw?.spacingScale]);
  useEffect(() => { setRefused(null); setRewording(false); }, [redraw?.tikz]);
  useEffect(() => { if (busy) setTool(null); }, [busy]);
  /** The frame of the drawing before it was changed by hand. */
  const handFrame = useRef<string | null>(null);
  /** Takes over what a change on the drawing makes of its source, and says why when it cannot be done. */
  const edit = async (make: () => TikzEdit | string | null, said: string, impossible = "这里不能单独修改，请说出要改的地方"): Promise<boolean> => {
    setRefused(null);
    try {
      const made = make();
      if (!made || !redraw) throw new Error(impossible);
      const tikz = typeof made === "string" ? made : made.source;
      handFrame.current = frame?.join(" ") ?? null;
      await redraws.change(imageId, redraw, tikz, said);
      setShown(null);
      setSelection(typeof made === "string" ? null : { tikz, key: made.key });
      return true;
    } catch (error) { setRefused(error instanceof Error ? error.message : "没有改成，请说出要改的地方"); return false; }
  };
  /** Where the keys for what is selected or being drawn are heard. */
  const focusPanel = () => panelRef.current?.focus({ preventScroll: true });
  // The button that was pressed goes with what was selected, and the keys would go to the page.
  const drawnFrom = useRef(redraw?.tikz);
  useEffect(() => {
    if (drawnFrom.current !== redraw?.tikz && document.activeElement === document.body) focusPanel();
    drawnFrom.current = redraw?.tikz;
  }, [redraw?.tikz]);
  const removeSelected = () => {
    if (!engine || !redraw || !selected?.removable) return;
    void edit(() => engine.removeTikzPart(redraw.tikz, selected, redraw), selected.words === null ? "删除一处" : `删除文字${figureWordsName(selected.words)}`);
  };
  const frame = useMemo<FigureFrame | null>(() => /viewBox="([^"]+)"/.exec(redraw?.svg ?? "")?.[1].split(" ").map(Number) ?? null, [redraw?.svg]);
  const [alignment, setAlignment] = useState<FigureAlignment | null>(null);
  const aligned = useRef(false);
  // Until it is known for a changed drawing, the original stays where it was.
  useEffect(() => { setAlignment(null); }, [source]);
  useEffect(() => {
    let stale = false;
    // What is traced has to stay where it is as long as the frame does.
    const kept = aligned.current && handFrame.current !== null && handFrame.current === frame?.join(" ");
    handFrame.current = null;
    if (kept) return;
    aligned.current = false;
    if ((overlaid || drawing || looked) && source && redraw) void redraws.align(source, redraw).then(value => { if (!stale) { setAlignment(value); aligned.current = true; } }).catch(() => {});
    return () => { stale = true; };
  }, [overlaid || drawing || looked, source, redraw?.svg, redraws]);
  const room = useMemo(() => alignment ? roomFor(alignment) : NO_ROOM, [alignment]);
  const missing = question && letters ? missingFigurePoints(question, letters.shown) : [];
  const drawingSize = useMemo<FigureDimensions | null>(() => {
    if (!redraw) return null;
    try { const { width, height } = chalkLeeRedrawAtWidth(redraw.svg); return { width, height }; } catch { return null; }
  }, [redraw?.svg]);

  useBesideFigure(panelRef, editor, imageId, redraw !== null, !expanded);

  if (!redraw || !source) return null;
  const text = said.trim();
  const { earlier, later } = redraws.around(imageId);
  const send = async () => {
    if (!text || busy) return;
    setShown(null);
    setTool(null);
    if (await redraws.revise(imageId, text, mark)) { setSaid(""); setMark(null); }
  };
  const goTo = (target: string) => { redraws.reveal(target); redraws.open(target); };
  /** Settles a drawing that waits, then goes on to the next one waiting in this review pass. */
  const settle = (used: boolean) => {
    if (busy || !(used ? redraws.use(imageId) : redraws.keepOriginal(imageId))) return;
    const target = redraws.nextReviewPending(imageId);
    if (target) goTo(target); else { close(); editor.view.focus(); }
  };
  const badge = status === "original" ? "已保留原图" : inReview && status === "used" ? "已采用" : null;
  const showFooter = inReview || status !== "used";
  const zoomPercent = Math.round(zoom * 100);

  return createPortal(<>
    {expanded ? <div className="figure-redraw-backdrop" aria-hidden="true" /> : null}
    <div ref={panelRef} className="figure-redraw-panel" data-expanded={expanded || undefined} role="dialog" aria-modal={expanded || undefined} aria-label="对照修改题图" tabIndex={-1} onKeyDown={event => {
      event.stopPropagation();
      const typing = Boolean((event.target as Element).closest?.("input, textarea")), act = (done: boolean) => { if (done) event.preventDefault(); return done; };
      if (!typing && !busy) {
        if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "z") {
          event.preventDefault();
          if (event.shiftKey) redraws.redo(imageId); else if (!draft.current?.back()) redraws.undo(imageId);
          return;
        }
        if (event.key === "Enter" && act(draft.current?.finish() ?? false)) return;
        if ((event.key === "Delete" || event.key === "Backspace") && act(draft.current?.back() || Boolean(selected?.removable))) { removeSelected(); return; }
      }
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        // First what is half drawn, then the tool, and only then the panel.
        if (draft.current?.drop()) return;
        if (tool) { setTool(null); return; }
        if (expanded) { toggleExpanded(false); return; }
        close();
        editor.view.focus();
      }
    }}>
      <header>
        <span className="figure-redraw-title">
          <strong>{inReview ? "核对重画图" : "对照修改"}</strong>
          {badge ? <span className="figure-redraw-badge">{badge}</span> : null}
        </span>
        {expanded ? <div className="figure-redraw-zoom" role="group" aria-label="缩放图片">
          <button type="button" className="figure-redraw-icon-button" disabled={zoom <= FIGURE_ZOOM_MIN} title="缩小" aria-label="缩小" onClick={() => setZoom(current => stepFigureZoom(current, -1))}><ZoomOut size={15} /></button>
          <button type="button" className="figure-redraw-zoom-value" title="恢复适合窗口大小" aria-label={`当前缩放 ${zoomPercent}%，点击恢复适合大小`} onClick={() => setZoom(1)}>{zoomPercent}%</button>
          <button type="button" className="figure-redraw-icon-button" disabled={zoom >= FIGURE_ZOOM_MAX} title="放大" aria-label="放大" onClick={() => setZoom(current => stepFigureZoom(current, 1))}><ZoomIn size={15} /></button>
        </div> : null}
        <button type="button" className="figure-redraw-icon-button" aria-pressed={expanded} title={expanded ? "恢复大小" : "放大查看"} aria-label={expanded ? "恢复大小" : "放大查看"} onClick={() => toggleExpanded(!expanded)}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
        <button type="button" className="figure-redraw-icon-button" aria-pressed={overlaid} title={overlaid ? "左右对照" : "把原图叠在重画图上对照"} aria-label="叠图对照" onClick={() => { setZoom(1); setOverlaid(value => !value); }}><Layers2 size={15} /></button>
        <button type="button" className="figure-redraw-icon-button" disabled={busy || !earlier} title="撤销这张图的修改" aria-label="撤销" onClick={() => redraws.undo(imageId)}><Undo2 size={15} /></button>
        <button type="button" className="figure-redraw-icon-button" disabled={busy || !later} title="重做这张图的修改" aria-label="重做" onClick={() => redraws.redo(imageId)}><Redo2 size={15} /></button>
        <button type="button" className="figure-redraw-text-button" disabled={busy} title="照着原图重新画，可撤销" onClick={() => { setShown(null); void redraws.redraw(imageId); }}>{state.declined ? "仍然重画" : "重新画一张"}</button>
        {!inReview && status === "used" ? <button type="button" className="figure-redraw-text-button" disabled={busy} title="换回原来的图片，之后可以再换回重画图" onClick={() => void redraws.restoreOriginal(imageId)}>恢复原图</button> : null}
        <button type="button" className="figure-redraw-icon-button" aria-label="关闭" onClick={close}><X size={15} /></button>
      </header>
      <FigureHandTools onNear={() => setLooked(true)} tool={drawing ? tool : null} selected={selected} disabled={busy || !engine} onTool={next => { setTool(next); if (next) setSelection(null); }} actions={{
        onWords: () => setRewording(true), onRemove: removeSelected,
        onDash: () => void edit(() => engine!.dashTikzPart(redraw.tikz, selected!, redraw), selected!.dashed ? "把虚线改成实线" : "把实线改成虚线"),
        onArrow: (arrows, said) => void edit(() => engine!.arrowTikzPart(redraw.tikz, selected!, arrows, redraw), said)
      }} />
      <div className="figure-redraw-pictures" data-overlaid={overlaid || drawing || undefined}>
        {overlaid || drawing ? null : <MarkedPicture caption="原图" source={source} mark={mark?.on === "original" ? mark.area : null} disabled={busy} expanded={expanded} zoom={zoom} fallbackSize={drawingSize}
          stageRef={originalStageRef} onStageScroll={el => syncScroll(el, currentStageRef.current)} onWheelZoom={handleWheelZoom}
          onMark={area => setMark(area && { on: "original", area })} />}
        <MarkedPicture caption={drawing ? "重画后，淡色的是原图" : overlaid ? "原图叠在重画图上" : "重画后"} aside={drawing ? null : overlaid
          ? <label className="figure-redraw-opacity"><span>重画图</span><input type="range" min={0} max={100} value={opacity} aria-label="原图的透明度" onChange={event => setOpacity(Number(event.target.value))} /><span>原图</span></label>
          : shown ? <span className="figure-redraw-keys"><i className="added" />新加<i className="removed" />删掉</span> : null} source={chalkLeeGraphicPicture(redraw.svg)} mark={mark?.on === "current" ? mark.area : null} disabled={busy} expanded={expanded} zoom={zoom} fallbackSize={drawingSize}
          stageRef={currentStageRef} onStageScroll={el => syncScroll(el, originalStageRef.current)} onWheelZoom={handleWheelZoom}
          onMark={area => setMark(area && { on: "current", area })}
          parts={{
            parts, selected, frame: redraw.svg, find: engine?.tikzPartAt, onNear: () => setLooked(true),
            onSelect: part => {
              setSelection(part && { tikz: redraw.tikz, key: part.key });
              setRefused(null);
              // For the keys, unless something is being said to the AI.
              if (part && !text) focusPanel();
            },
            onOpen: part => { if (part.words !== null) setRewording(true); },
            onMove: (part, right, down) => void edit(() => engine!.moveTikzPart(redraw.tikz, part, right, down, redraw), `移动文字${figureWordsName(part.words)}`)
          }}
          layer={drawing && tool && engine && guides && frame ? <FigureDrawingLayer key={tool} tool={tool} engine={engine} guides={guides} frame={frame} draft={draft}
            parts={parts} rewording={rewording} onStart={focusPanel} onReword={part => { setSelection({ tikz: redraw.tikz, key: part.key }); setRewording(true); }}
            onAdd={addition => edit(() => engine.addToTikz(redraw.tikz, addition, redraw), figureAdditionName(addition), "没有画上，请换个位置再试")} /> : null} drawing={drawing} room={room}>
          {overlaid || drawing ? <img className="figure-redraw-over" src={source} alt="" draggable={false} data-below={drawing || undefined} style={{
            ...(drawing ? {} : { opacity: opacity / 100 }),
            ...(alignment ? { transform: `translate(${alignment.x * 100}%, ${alignment.y * 100}%) scale(${alignment.scaleX}, ${alignment.scaleY})` } : {})
          }} /> : null}
          {rewording && selected?.words && selected.center && frame && engine ? <FigureWords key={selected.key} frame={frame} at={{ x: selected.center[0], y: selected.center[1] }} initial={selected.words} onDone={byKey => { setRewording(false); if (byKey) focusPanel(); }}
            onSubmit={words => edit(() => engine.rewordTikzPart(redraw.tikz, selected, words, redraw), `改文字${figureWordsName(selected.words)}`)} /> : null}
          {shown && !overlaid && !drawing ? <img className="figure-redraw-changed" src={chalkLeeGraphicPicture(shown)} alt="蓝色是新加的部分，红色是删掉的部分" draggable={false} /> : null}
        </MarkedPicture>
      </div>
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
            if (text) void send();
            else if (waits && !event.repeat) settle(true);
            else if (inReview && nextPending && !event.repeat) goTo(nextPending);
          }} autoFocus={waits || inReview} />
        {busy
          ? <button type="button" className="figure-redraw-send stop" title="停止" aria-label="停止" onClick={() => redraws.stop(imageId)}><Square size={11} fill="currentColor" /></button>
          : <button type="button" className="figure-redraw-send" title="交给 ChalkLee AI 修改（Enter）" aria-label="交给 ChalkLee AI 修改" disabled={!text} onClick={() => void send()}><ArrowUp size={15} /></button>}
      </div>
      {busy ? <p className="figure-redraw-note running" role="status"><LoaderCircle size={14} className="figure-redraw-spinner" /><span className="figure-redraw-status-text">{state.running === "redraw" ? "正在重新画" : "正在修改"}</span></p> : null}
      {showFooter ? <footer>
        {showNav ? <div className="figure-redraw-nav" aria-label="切换核对的题图">
          <button type="button" className="figure-redraw-nav-button" disabled={!previous} title="查看上一张" onClick={() => previous && goTo(previous)}><ChevronLeft size={14} />上一张</button>
          <span className="figure-redraw-progress" aria-live="polite">{index + 1} / {session.length}</span>
          <button type="button" className="figure-redraw-nav-button" disabled={!next} title="查看下一张" onClick={() => next && goTo(next)}>下一张<ChevronRight size={14} /></button>
        </div> : null}
        <div className="figure-redraw-actions">
          {status === "review" ? <>
            <button type="button" className="figure-redraw-keep" disabled={busy} onClick={() => settle(false)}>保留原图</button>
            <button type="button" className="figure-redraw-use" disabled={busy} title="输入框为空时按 Enter" onClick={() => settle(true)}>{nextPending ? "采用，看下一张" : "采用"}</button>
          </> : status === "used" ? <>
            <button type="button" className="figure-redraw-keep" disabled={busy} onClick={() => void redraws.restoreOriginal(imageId, true)}>改回原图</button>
            {nextPending ? <button type="button" className="figure-redraw-use" disabled={busy} title="输入框为空时按 Enter" onClick={() => goTo(nextPending)}>继续核对</button> : null}
          </> : inReview && nextPending ? <>
            <button type="button" className="figure-redraw-keep" disabled={busy} onClick={() => void redraws.bringBack(imageId)}>改用重画图</button>
            <button type="button" className="figure-redraw-use" disabled={busy} title="输入框为空时按 Enter" onClick={() => goTo(nextPending)}>继续核对</button>
          </> : <button type="button" className="figure-redraw-use" disabled={busy} onClick={() => void redraws.bringBack(imageId)}>改用重画图</button>}
        </div>
      </footer> : null}
    </div>
  </>, document.body);
}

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
  /** Clicked twice. */
  onOpen: (part: TikzPart) => void;
  /** Right and down, in the units of the drawing. */
  onMove: (part: TikzPart, right: number, down: number) => void;
}

/**
 * A picture on which dragging marks a place. A click without dragging takes the mark away, and selects the part of the
 * drawing that is there. A selected label can be dragged to another place.
 */
function MarkedPicture({ caption, aside, source, mark, disabled, expanded, zoom, fallbackSize, stageRef, onStageScroll, onWheelZoom, onMark, parts, layer, drawing = false, room = NO_ROOM, children }: {
  caption: string; aside?: ReactNode; source: string; mark: FigureArea | null; disabled: boolean; expanded: boolean; zoom: number; fallbackSize?: FigureDimensions | null;
  stageRef?: RefObject<HTMLDivElement>; onStageScroll?: (stage: HTMLDivElement) => void; onWheelZoom?: (deltaY: number) => void;
  onMark: (area: FigureArea | null) => void; parts?: PictureParts; children?: ReactNode;
  /** Whether something is being added, and what takes that, over the picture and the room around it. */
  drawing?: boolean; layer?: ReactNode; room?: Room;
}) {
  const localStageRef = useRef<HTMLDivElement>(null);
  const stageElRef = stageRef ?? localStageRef;
  const imgRef = useRef<HTMLImageElement>(null), canvasRef = useRef<HTMLDivElement>(null);
  const centerRef = useRef({ x: 0.5, y: 0.5 });
  const wheelZoomRef = useRef(onWheelZoom);
  wheelZoomRef.current = onWheelZoom;
  const [natural, setNatural] = useState<FigureDimensions | null>(fallbackSize ?? null);
  const [stageSize, setStageSize] = useState<FigureDimensions | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const pressed = useRef<{ x: number; y: number; label: TikzPart | null } | null>(null);
  const [pointed, setPointed] = useState<TikzPart | null>(null);
  const [moved, setMoved] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNatural({ width: img.naturalWidth, height: img.naturalHeight });
    } else if (fallbackSize) {
      setNatural(fallbackSize);
    }
  }, [source, fallbackSize?.width, fallbackSize?.height]);

  useLayoutEffect(() => {
    const stage = stageElRef.current;
    if (!expanded && !drawing || !stage) { setStageSize(null); return; }
    const margin = drawing ? 2 * DRAWING_MARGIN : 0;
    const measure = () => {
      const width = Math.floor(stage.offsetWidth - (expanded ? STAGE_INSET : 0) - margin);
      const height = Math.floor(expanded ? stage.offsetHeight - STAGE_INSET - margin : Math.min(DRAWING_HEIGHT, window.innerHeight / 2));
      setStageSize(width > 0 && height > 0 ? { width, height } : null);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [expanded, drawing, stageElRef]);

  useEffect(() => {
    const stage = stageElRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      wheelZoomRef.current?.(event.deltaY);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [stageElRef]);

  const { left, right, top, bottom } = drawing ? room : NO_ROOM, wide = 1 + left + right, high = 1 + top + bottom;
  const whole = natural && stageSize ? fittedFigureSize({ width: natural.width * wide, height: natural.height * high }, stageSize, zoom) : null;
  const sized = whole && { width: Math.round(whole.width / wide), height: Math.round(whole.height / high) };
  const roomStyle = drawing && sized ? Object.fromEntries(([["left", left * sized.width], ["right", right * sized.width], ["top", top * sized.height], ["bottom", bottom * sized.height]] as const)
    .map(([side, size]) => [`--room-${side}`, `${DRAWING_MARGIN + Math.round(size)}px`])) : undefined;

  useLayoutEffect(() => {
    const stage = stageElRef.current;
    if (!expanded || !stage) return;
    if (zoom <= 1) {
      centerRef.current = { x: 0.5, y: 0.5 };
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
      return;
    }
    const maxLeft = Math.max(0, stage.scrollWidth - stage.clientWidth);
    const maxTop = Math.max(0, stage.scrollHeight - stage.clientHeight);
    stage.scrollLeft = Math.min(maxLeft, Math.max(0, centerRef.current.x * stage.scrollWidth - stage.clientWidth / 2));
    stage.scrollTop = Math.min(maxTop, Math.max(0, centerRef.current.y * stage.scrollHeight - stage.clientHeight / 2));
  }, [expanded, zoom, sized?.width, sized?.height, stageElRef]);

  const frame = parts && /viewBox="([^"]+)"/.exec(parts.frame)?.[1].split(" ").map(Number);
  const partOf = (event: { clientX: number; clientY: number }) => {
    if (!parts?.find || !frame || disabled) return null;
    const box = canvasRef.current!.getBoundingClientRect(), [x, y, width, height] = frame, unit = width / box.width;
    return parts.find(parts.parts, x + (event.clientX - box.left) * unit, y + (event.clientY - box.top) * height / box.height, POINTED * unit);
  };
  const strayed = (event: ReactPointerEvent<HTMLElement>) => pressed.current !== null && Math.hypot(event.clientX - pressed.current.x, event.clientY - pressed.current.y) > STILL;
  // What was pointed at may be gone since.
  const shown = disabled ? null : parts?.selected ?? (pointed && !drawing && parts?.parts.includes(pointed) ? pointed : null);
  const spot = (event: ReactPointerEvent<HTMLElement>) => {
    const box = canvasRef.current!.getBoundingClientRect();
    return { x: within((event.clientX - box.left) / box.width), y: within((event.clientY - box.top) / box.height) };
  };
  const end = () => { start.current = null; pressed.current = null; setMoved(null); };
  return <figure>
    <figcaption>{caption}{aside}</figcaption>
    <div ref={stageElRef} className="figure-redraw-stage" onScroll={event => {
      const stage = event.currentTarget;
      centerRef.current = {
        x: stage.scrollWidth > stage.clientWidth ? (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth : 0.5,
        y: stage.scrollHeight > stage.clientHeight ? (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight : 0.5
      };
      onStageScroll?.(stage);
    }}>
      <div className="figure-redraw-picture" data-disabled={disabled || undefined} data-sized={sized ? "true" : undefined} data-drawing={drawing || undefined} style={roomStyle}
        onPointerDown={event => {
          if (disabled || drawing || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          const part = partOf(event), label = part && part.key === parts?.selected?.key && part.movable ? part : null;
          pressed.current = { x: event.clientX, y: event.clientY, label };
          if (label) return;
          start.current = spot(event);
          onMark(null);
        }}
        onPointerEnter={parts?.onNear}
        onPointerLeave={() => setPointed(null)}
        onDoubleClick={event => { const part = drawing || disabled ? null : partOf(event); if (part) parts?.onOpen(part); }}
        onPointerMove={event => {
          if (drawing) return;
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
          if (drawing) return;
          const label = pressed.current?.label, still = pressed.current !== null && !strayed(event), box = canvasRef.current!.getBoundingClientRect();
          if (label && moved && frame) parts?.onMove(label, moved.x * frame[2] / box.width, moved.y * frame[3] / box.height);
          else if (still) parts?.onSelect(partOf(event));
          end();
        }}
        onPointerCancel={end} data-pointed={shown && !drawing ? shown.key === parts?.selected?.key && shown.movable ? "label" : "part" : undefined}>
        <div ref={canvasRef} className="figure-redraw-canvas" style={sized ? { width: `${sized.width}px`, height: `${sized.height}px` } : undefined}>
          <img ref={imgRef} src={source} alt={caption} draggable={false} onLoad={event => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            if (naturalWidth > 0 && naturalHeight > 0) setNatural({ width: naturalWidth, height: naturalHeight });
          }} />
          {shown && parts ? <img className="figure-redraw-part" data-selected={shown.key === parts.selected?.key || undefined} alt="" draggable={false}
            src={chalkLeeGraphicPicture(chalkLeeRedrawSvg(shown.svg, chalkLeeRedrawAtWidth(parts.frame)))} style={moved ? { transform: `translate(${moved.x}px, ${moved.y}px)` } : undefined} /> : null}
          {children}
          {mark && !drawing ? <span className="figure-redraw-mark" style={areaStyle(mark)} /> : null}
        </div>
        {layer}
      </div>
    </div>
  </figure>;
}
