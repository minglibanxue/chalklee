import type { Editor } from "@tiptap/core";
import { LoaderCircle, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { createPortal } from "react-dom";
import { chalkLeeGraphicPicture } from "@chalklee/format";
import type { FigureStatus } from "../../../shared/redraw/figureHistory";
import { RailSectionIcon } from "../ui/RailSectionIcon";
import { figureIds, figureInSight, figureName, figureQuestion, findFigure, type FigureRedraws } from "./figureRedraws";
import { chalkLeeQuestionNames } from "./questionNames";

const STATUS: Record<FigureStatus, string> = { none: "", running: "正在重画", review: "待核对", used: "已采用", original: "已保留原图", failed: "没有画成" };

/**
 * Whether none of the pictures can be seen in the scrolled paper. Seen as when a drawing comes: a picture out of sight
 * then waits to be checked, so the notice shows exactly while that would happen.
 */
function useOutOfSight(editor: Editor, scroller: RefObject<HTMLElement | null>, ids: string): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (!ids) { setAway(false); return; }
    const pictures = ids.split(" ");
    let frame = 0;
    const check = () => { frame = 0; setAway(!pictures.some(id => figureInSight(editor.view.dom, id, scroller.current))); };
    const later = () => { if (!frame) frame = window.requestAnimationFrame(check); };
    check();
    document.addEventListener("scroll", later, true);
    document.addEventListener("visibilitychange", later);
    window.addEventListener("resize", later);
    editor.on("update", later);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("scroll", later, true);
      document.removeEventListener("visibilitychange", later);
      window.removeEventListener("resize", later);
      editor.off("update", later);
    };
  }, [editor, scroller, ids]);
  return away;
}

/** The list to choose the pictures of the document to draw from, while it is open. */
export function FigureBatchList({ editor, redraws, original }: { editor: Editor; redraws: FigureRedraws; original: (assetId: string) => string | undefined }) {
  const listed = useSyncExternalStore(redraws.subscribe, redraws.listed);
  return listed ? <FigureList editor={editor} redraws={redraws} original={original} /> : null;
}

/** How far drawing the pictures of the document has come, stacked with the paper's other notices. */
export function FigureBatch({ editor, redraws, scroller }: { editor: Editor; redraws: FigureRedraws; scroller: RefObject<HTMLElement | null> }) {
  const progress = useSyncExternalStore(redraws.subscribe, redraws.batch);
  const opened = useSyncExternalStore(redraws.subscribe, redraws.opened), left = useSyncExternalStore(redraws.subscribe, () => redraws.pendingCount());
  const failed = useSyncExternalStore(redraws.subscribe, () => redraws.failedCount());
  // Put away, it comes back with the next pictures to be drawn, or one more drawing to check. What waits is still marked on the pictures.
  const [hidden, setHidden] = useState(false), running = Boolean(progress?.running);
  const lastLeft = useRef(left);
  useEffect(() => { if (running) setHidden(false); }, [running]);
  useEffect(() => { if (left > lastLeft.current) setHidden(false); lastLeft.current = left; }, [left]);
  // A picture drawn on its own while the teacher has scrolled away from it is found again from here.
  // When several pictures are being drawn at once, the bar stays so the teacher can jump among them.
  const drawing = useSyncExternalStore(redraws.subscribe, () => redraws.drawingNow().join(" "));
  const ids = drawing ? drawing.split(" ") : [];
  const away = useOutOfSight(editor, scroller, running || ids.length > 1 ? "" : drawing);
  const lastRevealed = useRef<string | null>(null);
  if (!running && ids.length > 0 && (ids.length > 1 || away)) {
    const [first] = ids, multiple = ids.length > 1, name = figureName(editor.state.doc, first);
    const verb = !multiple && redraws.state(first).running === "revise" ? "修改" : "重画";
    const what = multiple ? `正在重画 ${ids.length} 张题图` : `正在${verb}${name === "这张图" ? "一张题图" : name}`;
    const revealNext = () => {
      if (!multiple) { redraws.reveal(first); return; }
      const seen = lastRevealed.current;
      const start = seen && ids.includes(seen) ? (ids.indexOf(seen) + 1) % ids.length : 0;
      const ordered = [...ids.slice(start), ...ids.slice(0, start)];
      const target = ordered.find(id => !figureInSight(editor.view.dom, id, scroller.current)) ?? ordered[0];
      lastRevealed.current = target;
      redraws.reveal(target);
    };
    return <div className="chalklee-editor-status figure-batch-status" data-state="notice" data-phase="running" role="status">
      <span className="figure-notice-lead">
        <LoaderCircle size={14} className="figure-redraw-spinner" />
        <span className="figure-redraw-status-text">{`${what}${left ? `，另有 ${left} 张待核对` : ""}`}</span>
      </span>
      <span className="figure-notice-actions">
        <button type="button" className="figure-notice-secondary" onClick={revealNext}>{multiple ? "下一张" : "查看"}</button>
        {multiple && redraws.batches ? <button type="button" className="figure-notice-secondary" onClick={() => redraws.openList()}>查看全部</button> : null}
        {left && !opened ? <button type="button" className="figure-notice-primary" onClick={() => redraws.reviewNext()}>开始核对</button> : null}
        <button type="button" className="figure-notice-secondary" onClick={() => { for (const id of ids) redraws.stop(id); }}>停止</button>
      </span>
    </div>;
  }
  return running || left > 0 && !hidden ? <div className="chalklee-editor-status figure-batch-status" data-state="notice" data-phase={running ? "running" : "review"} role="status">
      <span className="figure-notice-lead">
        {running ? <LoaderCircle size={14} className="figure-redraw-spinner" />
          : <span className="figure-notice-icon" aria-hidden="true"><RailSectionIcon section="ai" size={15} /></span>}
        <span className={running ? "figure-redraw-status-text" : "figure-notice-text"}>{progress && running ? `正在重画题图，已完成 ${progress.done}/${progress.total}${left ? `，${left} 张待核对` : ""}` : `${left} 张重画图待核对，采用之前文档里仍是原图${failed ? `；另有 ${failed} 张没有画成` : ""}`}</span>
      </span>
      <span className="figure-notice-actions">
        {left && !opened ? <button type="button" className="figure-notice-primary" onClick={() => redraws.reviewNext()}>开始核对</button> : null}
        <button type="button" className="figure-notice-secondary" onClick={() => redraws.openList()}>查看全部</button>
        {running ? <button type="button" className="figure-notice-secondary" onClick={() => redraws.stopAll()}>停止</button>
          : <button type="button" className="figure-notice-close" aria-label="关闭提示" title="关闭提示，图片上仍会标出待核对" onClick={() => setHidden(true)}><X size={14} /></button>}
      </span>
    </div> : null;
}

/**
 * Whether a picture is shown no bigger than a symbol among the words around it, as a formula or letter kept as a
 * picture when converting: drawing it would spend the model on nothing to see.
 */
function symbolSized(editor: Editor, imageId: string): boolean {
  const picture = editor.view.dom.querySelector(`[data-chalklee-image][data-node-id="${CSS.escape(imageId)}"]`);
  const box = picture?.getBoundingClientRect(), size = picture?.parentElement ? parseFloat(getComputedStyle(picture.parentElement).fontSize) : 0;
  return Boolean(box?.height && size && box.height < size * 2.5 && box.width < size * 4);
}

function FigureList({ editor, redraws, original }: { editor: Editor; redraws: FigureRedraws; original: (assetId: string) => string | undefined }) {
  const ids = useMemo(() => figureIds(editor.state.doc), [editor]);
  const questions = useMemo(() => {
    const names = chalkLeeQuestionNames(editor.state.doc);
    return new Map(ids.map(id => [id, figureQuestion(editor.state.doc, id, names)]));
  }, [editor, ids]);
  const declined = (id: string) => { const now = redraws.state(id).declined; return now !== null && now === findFigure(editor.state.doc, id)?.node.attrs.assetId; };
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [, refresh] = useState(0);
  useEffect(() => redraws.subscribe(() => refresh(value => value + 1)), [redraws]);
  useEffect(() => { ref.current?.focus(); }, []);
  useEffect(() => {
    let stale = false;
    void Promise.all(ids.map(id => redraws.load(id))).then(() => {
      if (stale) return;
      // What the model said it cannot draw well is drawn only when the teacher picks it, and so is a symbol kept as a picture.
      setChosen(new Set(ids.filter(id => redraws.canDraw(id) && redraws.status(id) === "none" && !declined(id) && !symbolSized(editor, id))));
      setReady(true);
    });
    return () => { stale = true; };
  }, [ids, redraws]);

  const items = ids.flatMap(id => {
    const attrs = findFigure(editor.state.doc, id)?.node.attrs, source = attrs && original(String(attrs.assetId));
    return attrs && source ? [{ id, source, state: redraws.state(id), status: redraws.status(id), drawing: redraws.drawing(id), comparable: Boolean(redraws.compared(id)), free: redraws.canDraw(id) }] : [];
  });
  const wanted = items.filter(item => item.free && chosen.has(item.id)).map(item => item.id), free = items.filter(item => item.free).map(item => item.id);
  const all = free.length > 0 && free.every(id => chosen.has(id)), left = redraws.pendingCount(), close = () => redraws.closeList();
  const toggle = (id: string) => setChosen(now => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });

  return createPortal(<div className="chalklee-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <div ref={ref} className="figure-batch" role="dialog" aria-modal="true" aria-label="用 AI 重画" tabIndex={-1}
      onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") close(); }}>
      <header>
        <h2>用 AI 重画</h2>
        <label><input type="checkbox" checked={all} disabled={!ready || !free.length} onChange={() => setChosen(new Set(all ? [] : free))} />全选</label>
      </header>
      <ul>
        {items.map(({ id, source, state, status, drawing, comparable, free }) => <li key={id} data-chosen={free && chosen.has(id) || undefined}>
          <label>
            <span className="figure-batch-picture"><img src={drawing ? chalkLeeGraphicPicture(drawing.redraw.svg) : source} alt="" draggable={false} /></span>
            <span className="figure-batch-state">
              <input type="checkbox" checked={free && chosen.has(id)} disabled={!ready || !free} aria-label={`用 AI 重画${questions.get(id) ? `${questions.get(id)}的图` : "这张图"}`} onChange={() => toggle(id)} />
              {questions.get(id) ? <span className="figure-batch-question">{questions.get(id)}</span> : null}
              <span title={state.problem ?? undefined}>{state.waiting ? "等待重画" : (status === "failed" || status === "none") && declined(id) ? "不容易画准" : STATUS[status]}</span>
            </span>
          </label>
          {status === "review" || status === "used" || status === "original" && comparable ? <button type="button" onClick={() => { close(); redraws.reveal(id); redraws.open(id); }}>{status === "review" ? "核对" : "对照"}</button>
            : status === "running" || state.waiting ? <button type="button" onClick={() => { close(); redraws.reveal(id); }}>查看</button> : null}
        </li>)}
      </ul>
      <footer>
        {left ? <button type="button" onClick={() => { close(); redraws.reviewNext(); }}>核对 {left} 张</button> : null}
        <button type="button" onClick={close}>关闭</button>
        <button type="button" className="is-primary" disabled={!ready || !wanted.length} onClick={() => { redraws.drawAll(wanted); close(); }}>
          {wanted.length ? `用 AI 重画 ${wanted.length} 张` : "用 AI 重画"}
        </button>
      </footer>
    </div>
  </div>, document.body);
}
