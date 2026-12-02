import type { Editor } from "@tiptap/core";
import { LoaderCircle, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useBesideFigure } from "./FigureRedrawPanel";
import { findFigure, type FigureRedraws } from "./figureRedraws";

/**
 * A picture made clear, and what it was before while that can still be put back; or, `offered`, a picture the model would
 * not draw, which can be made clear instead.
 */
export interface FigureClarified { imageId: string; assetId: string; before: { assetId: string; widthPt: number | null } | null; offered?: boolean }

const noSubscription = () => () => {};
const assetOf = (editor: Editor, imageId: string) => {
  const attrs = findFigure(editor.state.doc, imageId)?.node.attrs;
  return attrs && !attrs.redraw ? String(attrs.assetId ?? "") : null;
};

/**
 * The picture made clear beside what it was, with drawing it anew still at hand. Offered when the model would not draw
 * a picture, it says so and makes the picture clear on the teacher's word.
 */
export function FigureClarifyPanel({ editor, clarified, redraws, picture, onClarify, onRestore, onClose }: {
  editor: Editor; clarified: FigureClarified; redraws: FigureRedraws | null;
  picture: (assetId: string) => string | undefined; onClarify: () => void; onRestore: () => void; onClose: (clarified: FigureClarified) => void;
}) {
  const { imageId, offered } = clarified;
  const close = useCallback(() => onClose(clarified), [onClose, clarified]);
  const panelRef = useRef<HTMLDivElement>(null);
  const state = useSyncExternalStore(redraws?.subscribe ?? noSubscription, () => redraws?.state(imageId) ?? null);
  const opened = useSyncExternalStore(redraws?.subscribe ?? noSubscription, () => redraws?.opened() ?? null);
  const [current, setCurrent] = useState(() => assetOf(editor, imageId));
  useEffect(() => {
    const follow = () => setCurrent(assetOf(editor, imageId));
    editor.on("transaction", follow);
    return () => { editor.off("transaction", follow); };
  }, [editor, imageId]);
  // Drawn and opened for comparing, put back, undone or gone: there is nothing left to decide here.
  useEffect(() => { if (opened === imageId || current !== clarified.assetId) close(); }, [opened, current, imageId, clarified.assetId, close]);
  useEffect(() => {
    const leave = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (panelRef.current?.contains(target) || target?.closest?.(`[data-chalklee-image][data-node-id="${CSS.escape(imageId)}"]`)) return;
      close();
    };
    document.addEventListener("pointerdown", leave, true);
    return () => document.removeEventListener("pointerdown", leave, true);
  }, [imageId, close]);
  useBesideFigure(panelRef, editor, imageId, clarified.before !== null);

  const before = clarified.before ? picture(clarified.before.assetId) : undefined, after = picture(clarified.assetId);
  const busy = Boolean(state?.running), declined = state?.declined === clarified.assetId;
  const done = () => { close(); editor.view.focus(); };
  const title = offered ? "AI 重画" : "变清晰";
  return createPortal(
    <div ref={panelRef} className="figure-redraw-panel figure-clarify-panel" data-offered={offered || undefined} role="dialog" aria-label={title} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Escape") { event.preventDefault(); done(); }
    }}>
      <header>
        <strong>{title}</strong>
        {before && !busy ? <button type="button" className="figure-redraw-text-button" title="换回原来的图片" onClick={onRestore}>恢复原图</button> : null}
        <button type="button" className="figure-redraw-icon-button" aria-label="关闭" onClick={done}><X size={15} /></button>
      </header>
      {offered ? null : <div className="figure-redraw-pictures" data-single={before ? undefined : true}>
        {before ? <Picture caption="原图" source={before} /> : null}
        {after ? <Picture caption={before ? "变清晰后" : "已经清晰化过了"} source={after} /> : null}
      </div>}
      {offered && state?.problem && !busy ? <p className="figure-redraw-note">{state.problem}</p> : null}
      <footer>
        {busy
          ? <span className="figure-clarify-hint" role="status"><LoaderCircle size={14} className="figure-redraw-spinner" />{state?.running === "check" ? "正在对照原图检查" : "正在用 AI 重画"}</span>
          : redraws && !offered ? <span className="figure-clarify-hint">{declined ? "这张图不容易画准，画好后请仔细对照原图" : "线条更清楚，可以修改；画好后要对照原图"}</span> : null}
        {redraws ? busy
          ? <button type="button" className="figure-redraw-keep" onClick={() => redraws.stop(imageId)}>停止</button>
          : <button type="button" className="figure-redraw-keep" onClick={() => void redraws.redraw(imageId)}>{declined ? "仍然重画" : "用 AI 重画成线条图"}</button> : null}
        {offered
          ? busy ? null : <button type="button" className="figure-redraw-use" title="不用 AI，内容不变，可撤销" onClick={onClarify}>只变清晰</button>
          : <button type="button" className="figure-redraw-use" onClick={done} autoFocus>就用这张</button>}
      </footer>
    </div>, document.body);
}

function Picture({ caption, source }: { caption: string; source: string }) {
  return <figure>
    <figcaption>{caption}</figcaption>
    <div className="figure-redraw-picture" data-disabled><img src={source} alt={caption} draggable={false} /></div>
  </figure>;
}
