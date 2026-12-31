import { LoaderCircle, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { DocumentFileIcon } from "../ui/DocumentFileIcon";
import { withoutDocumentExtension, type OpenTab } from "./tabs";
import type { useTabReorder } from "./useTabReorder";

export interface StripTab {
  /** Told by the drag that reorders tabs; a tab without one stays where it is. */
  dragId?: string;
  key: string;
  title: string;
  icon: ReactNode;
  className?: string;
  notes?: ReactNode;
  hint?: string;
  active: boolean;
  onActivate(): void;
  onClose(): void;
}

/** An open document as its tab: wherever the teacher is, it tells of pictures being redrawn and drawings to check. */
export function documentStripTab(tab: OpenTab, active: boolean, onActivate: () => void, onClose: () => void): StripTab {
  return {
    dragId: tab.viewId, key: tab.viewId, title: tab.file.skill?.displayName ?? withoutDocumentExtension(tab.file.name), active, onActivate, onClose,
    icon: tab.figures?.running ? <LoaderCircle size={16} className="unified-tab-working ai-import-spinner" aria-hidden="true" /> : <DocumentFileIcon kind={tab.file.extension} />,
    className: `${tab.stale ? " stale" : ""}${tab.dirty ? " dirty" : ""}${tab.figures?.pending ? " has-review" : ""}`,
    hint: tab.figures?.running ? `正在重画 ${tab.figures.running} 张题图` : undefined,
    notes: <>
      {tab.missing ? <small>不可用</small> : null}
      {tab.dirty ? <small>未保存</small> : null}
      {tab.figures?.pending ? <small className="is-review" title={`${tab.figures.pending} 张重画图待核对`}>待核对</small> : null}
    </>
  };
}

/** One row of tabs in the title bar; split, each side of the window has its own. */
export function TabStrip({ label, tabs, stripRef, index, reorder, onTabPressed }: {
  label: string;
  tabs: readonly StripTab[];
  stripRef: RefObject<HTMLDivElement>;
  /** Which of the strips the drag knows this one is. */
  index: number;
  reorder: ReturnType<typeof useTabReorder>;
  onTabPressed?(): void;
}) {
  const activeRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startScrollLeft: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [metrics, setMetrics] = useState({ scrollLeft: 0, scrollWidth: 0, clientWidth: 0 });
  const measure = useCallback(() => {
    const element = stripRef.current;
    if (!element) return;
    const next = { scrollLeft: element.scrollLeft, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
    setMetrics(current => current.scrollLeft === next.scrollLeft && current.scrollWidth === next.scrollWidth && current.clientWidth === next.clientWidth ? current : next);
  }, [stripRef]);
  const activeKey = tabs.find(tab => tab.active)?.key;
  // Also once the strip gets narrower, as it does when the window is split.
  useEffect(() => { activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [activeKey, metrics.clientWidth]);
  useEffect(() => {
    const element = stripRef.current;
    if (!element) return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener("scroll", measure, { passive: true });
    return () => { observer.disconnect(); element.removeEventListener("scroll", measure); };
  }, [measure, stripRef]);
  useEffect(measure, [tabs.length, measure]);

  const { preview } = reorder;
  const overflowing = metrics.scrollWidth > metrics.clientWidth;
  const stopScrollbar = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    dragRef.current = null;
    setDragging(false);
  };
  return (
    <div
      className={`unified-tabs-region${preview ? " is-reordering" : ""}${metrics.scrollLeft > 0 ? " clip-start" : ""}${metrics.scrollLeft + metrics.clientWidth < metrics.scrollWidth - 1 ? " clip-end" : ""}`}
      onClickCapture={reorder.onClickCapture}
      onWheel={event => {
        const scroller = stripRef.current;
        if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return;
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        if (!delta) return;
        event.preventDefault();
        scroller.scrollLeft += delta * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? scroller.clientWidth : 1);
      }}
    >
      <div ref={stripRef} className="unified-tabs-scroll" role="tablist" aria-label={label}
        onClickCapture={onTabPressed ? event => { if ((event.target as Element).closest(".unified-tab-target")) onTabPressed(); } : undefined}>
        {tabs.map(tab => {
          const dragged = preview !== null && preview.id === tab.dragId;
          return (
            <div
              ref={tab.active ? activeRef : undefined}
              key={tab.key}
              data-tab-id={tab.dragId}
              className={`unified-document-tab ${tab.active ? "active" : "secondary"}${tab.className ?? ""}${dragged ? " is-dragging" : ""}`}
              style={dragged ? { transform: `translateX(${preview.offset}px)` } : undefined}
              role="tab"
              aria-selected={tab.active}
              onPointerDown={tab.dragId ? reorder.onPointerDown : undefined}
              onDragStart={event => event.preventDefault()}
              onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
              onAuxClick={event => {
                if (event.button !== 1) return;
                event.preventDefault();
                tab.onClose();
              }}
            >
              {tab.icon}
              <button type="button" className="unified-tab-target" onClick={tab.onActivate} title={tab.hint}>
                <span data-overflow-tooltip={tab.title}>{tab.title}</span>
                {tab.notes}
              </button>
              <button type="button" className="unified-tab-close" title={`关闭 ${tab.title}`} aria-label={`关闭 ${tab.title}`} onClick={tab.onClose}><X size={12} /></button>
            </div>
          );
        })}
      </div>
      {preview?.strip === index && preview.dropLeft !== null ? <span className="unified-tab-drop-indicator" style={{ left: preview.dropLeft }} aria-hidden="true" /> : null}
      {overflowing ? (
        <div className={`unified-tabs-scrollbar${dragging ? " dragging" : ""}`} aria-hidden="true"
          onPointerDown={event => {
            const scroller = stripRef.current;
            if (event.target !== event.currentTarget || !scroller) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const thumb = rect.width * scroller.clientWidth / scroller.scrollWidth, travel = Math.max(1, rect.width - thumb);
            const target = Math.max(0, Math.min(travel, event.clientX - rect.left - thumb / 2));
            scroller.scrollLeft = target * Math.max(0, scroller.scrollWidth - scroller.clientWidth) / travel;
          }}>
          <span
            style={{ width: `${metrics.clientWidth / metrics.scrollWidth * 100}%`, left: `${metrics.scrollLeft / metrics.scrollWidth * 100}%` }}
            onPointerDown={event => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              dragRef.current = { startX: event.clientX, startScrollLeft: stripRef.current?.scrollLeft ?? 0 };
              setDragging(true);
            }}
            onPointerMove={event => {
              const drag = dragRef.current, scroller = stripRef.current, track = event.currentTarget.parentElement;
              if (!drag || !scroller || !track) return;
              const travel = Math.max(1, track.clientWidth - track.clientWidth * scroller.clientWidth / scroller.scrollWidth);
              scroller.scrollLeft = drag.startScrollLeft + (event.clientX - drag.startX) * Math.max(0, scroller.scrollWidth - scroller.clientWidth) / travel;
            }}
            onPointerUp={stopScrollbar}
            onPointerCancel={stopScrollbar}
          />
        </div>
      ) : null}
    </div>
  );
}
