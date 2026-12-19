import { X, ZoomIn, ZoomOut } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { PictureOriginal } from "../../../shared/recognize/pictureQuestions";
import { FIGURE_ZOOM_MAX, FIGURE_ZOOM_MIN, stepFigureZoom } from "./figureZoom";

/** The pictures this paper's questions were recognized from, by question. */
export interface PictureOriginals { shown: string | null; of(questionId: string): PictureOriginal | undefined; toggle(original: PictureOriginal): void }
export const ChalkLeePictureOriginalsContext = createContext<PictureOriginals | null>(null);
export const useChalkLeePictureOriginals = () => useContext(ChalkLeePictureOriginalsContext);

const EDGE = 12, WIDTH = 440;
const within = (value: number, least: number, most: number) => Math.max(least, Math.min(value, Math.max(least, most)));

/**
 * The picture some questions were recognized from, beside the paper while the teacher puts right what was misread: it
 * is dragged by its head to wherever it covers nothing needed, and the paper stays open to typing.
 */
export function PictureOriginalPanel({ read, area, onAsk, onClose }: {
  read: () => Promise<string | null>; area: RefObject<HTMLElement | null>; onAsk: (() => void) | null; onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null), dragRef = useRef<{ x: number; y: number } | null>(null);
  const [picture, setPicture] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null), [zoom, setZoom] = useState(1);
  useEffect(() => {
    let stale = false;
    read().then(data => { if (stale) return; if (data) setPicture(data); else setProblem("原图已过保留时间，已经清理"); }, () => { if (!stale) setProblem("无法读取原图，请稍后再试"); });
    return () => { stale = true; };
  }, [read]);
  const bounded = (left: number, top: number) => {
    const size = panelRef.current?.getBoundingClientRect();
    return { left: within(left, EDGE, window.innerWidth - (size?.width ?? WIDTH) - EDGE), top: within(top, EDGE, window.innerHeight - (size?.height ?? 0) - EDGE) };
  };
  useLayoutEffect(() => {
    // Over the side panel rather than over the questions it is compared with.
    setPlace(bounded(window.innerWidth, (area.current?.getBoundingClientRect().top ?? 0) + EDGE));
    const keep = () => setPlace(current => current && bounded(current.left, current.top));
    window.addEventListener("resize", keep);
    return () => window.removeEventListener("resize", keep);
  }, [area]);
  // ChalkLee AI answers in the side panel.
  const ask = onAsk && (() => {
    const right = area.current?.getBoundingClientRect().right;
    if (right) setPlace(current => current && bounded(Math.min(current.left, right - (panelRef.current?.offsetWidth ?? WIDTH) - EDGE * 2), current.top));
    onAsk();
  });
  const grab = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !place || (event.target as Element).closest("button")) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX - place.left, y: event.clientY - place.top };
  };
  return createPortal(
    <div ref={panelRef} className="figure-redraw-panel picture-original-panel" role="dialog" aria-label="识别前的原图" style={place ?? { visibility: "hidden" }}
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
      <header onPointerDown={grab} onPointerMove={event => { const from = dragRef.current; if (from) setPlace(bounded(event.clientX - from.x, event.clientY - from.y)); }}
        onPointerUp={() => { dragRef.current = null; }} onPointerCancel={() => { dragRef.current = null; }}>
        <span className="figure-redraw-title"><strong>原图</strong></span>
        {picture ? <>
          <button type="button" className="figure-redraw-icon-button" disabled={zoom <= FIGURE_ZOOM_MIN} title="缩小" aria-label="缩小" onClick={() => setZoom(value => stepFigureZoom(value, -1))}><ZoomOut size={15} /></button>
          <button type="button" className="figure-redraw-icon-button" disabled={zoom >= FIGURE_ZOOM_MAX} title="放大" aria-label="放大" onClick={() => setZoom(value => stepFigureZoom(value, 1))}><ZoomIn size={15} /></button>
          {ask ? <button type="button" className="figure-redraw-text-button" title="让 ChalkLee AI 对照原图，改正识别错的地方" onClick={ask}>ChalkLee AI 核对</button> : null}
        </> : null}
        <button type="button" className="figure-redraw-icon-button" title="关闭" aria-label="关闭" onClick={onClose}><X size={15} /></button>
      </header>
      {picture ? <div className="picture-original-view" tabIndex={0}><img src={picture} alt="识别前的原图" draggable={false} style={{ width: `${zoom * 100}%` }} /></div>
        : problem ? <p className="figure-redraw-note" role="alert">{problem}</p> : null}
    </div>, document.body);
}
