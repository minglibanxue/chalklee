import { ChevronUp } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FAVORITES_HEIGHT_KEY } from "../app/session";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";

const MIN_DRAWER_HEIGHT = 88;
const MIN_TREE_HEIGHT = 96;
const MAX_DRAWER_RATIO = 0.75;

export interface WorkspaceTreeFavoriteList {
  /** The kept entries as stored; those no longer in the workspace are left out. */
  paths: readonly string[];
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Folders opened within 收藏夹, apart from the tree below, so opening one there does not open it twice. */
  expanded: ReadonlySet<string>;
  onToggle(path: string): void;
  /** Told when the drawer comes to the foot of the tree and when it leaves, for the pane's own foot to meet it. */
  onDockedChange?(docked: boolean): void;
}

function loadSavedDrawerHeight(): number | null {
  try {
    const raw = localStorage.getItem(FAVORITES_HEIGHT_KEY);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= MIN_DRAWER_HEIGHT ? Math.round(value) : null;
  } catch {
    return null;
  }
}

function saveDrawerHeight(height: number | null) {
  try {
    if (height === null) localStorage.removeItem(FAVORITES_HEIGHT_KEY);
    else localStorage.setItem(FAVORITES_HEIGHT_KEY, String(height));
  } catch {
    // Ignore storage failures in restricted environments.
  }
}

/** The gold star of 收藏夹, also marking the kept entries in the tree. */
export function FavoriteStar({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M8 2.3L9.62 6.38L13.99 6.65L10.62 9.45L11.7 13.7L8 11.35L4.3 13.7L5.38 9.45L2.01 6.65L6.38 6.38Z"
        fill="var(--cm-folder-icon-front)" stroke="var(--cm-folder-icon-back)" strokeWidth={1} strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Collapsible 收藏夹 drawer docked at the foot of the workspace tree.
 * Adapts to its content height up to a cap, scrolls with overlay scrollbars when needed,
 * and allows dragging its top edge to adjust the height cap (double-click to reset).
 */
export function TreeFavorites({ open, count, dropTarget, onOpenChange, onDockedChange, children }: {
  open: boolean;
  count: number;
  /** Entries dragged from the tree would be kept on dropping on the drawer's header or empty space. */
  dropTarget: boolean;
  onOpenChange(open: boolean): void;
  onDockedChange?(docked: boolean): void;
  children: ReactNode;
}) {
  const drawerRef = useRef<HTMLElement>(null);
  const [maxHeight, setMaxHeight] = useState<number | null>(loadSavedDrawerHeight);
  const [resizing, setResizing] = useState(false);

  useLayoutEffect(() => {
    onDockedChange?.(true);
    return () => onDockedChange?.(false);
  }, [onDockedChange]);

  useEffect(() => {
    if (!resizing) return;
    const previousCursor = document.body.style.cursor;
    document.body.style.cursor = "row-resize";
    return () => { document.body.style.cursor = previousCursor; };
  }, [resizing]);

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !open) return;
    const drawer = drawerRef.current;
    const shell = drawer?.parentElement;
    if (!drawer || !shell) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);
    const startY = event.clientY;
    const startHeight = drawer.getBoundingClientRect().height;
    const shellHeight = shell.getBoundingClientRect().height;
    const maxAllowed = Math.max(
      MIN_DRAWER_HEIGHT + 32,
      Math.min(Math.round(shellHeight * MAX_DRAWER_RATIO), Math.round(shellHeight - MIN_TREE_HEIGHT))
    );
    let latestHeight = Math.round(startHeight);
    setResizing(true);

    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.round(Math.min(maxAllowed, Math.max(MIN_DRAWER_HEIGHT, startHeight + (startY - moveEvent.clientY))));
      latestHeight = next;
      setMaxHeight(next);
    };
    const onEnd = (endEvent: PointerEvent) => {
      if (handle.hasPointerCapture?.(endEvent.pointerId)) handle.releasePointerCapture(endEvent.pointerId);
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      setResizing(false);
      saveDrawerHeight(latestHeight);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };

  const resetHeight = () => {
    setMaxHeight(null);
    saveDrawerHeight(null);
  };

  return (
    <section
      ref={drawerRef}
      className={`tree-favorites${open ? " is-open" : ""}${dropTarget ? " drop-target" : ""}${resizing ? " is-resizing" : ""}`}
      style={open && maxHeight ? { "--favorites-drawer-max-height": `${maxHeight}px` } as React.CSSProperties : undefined}
      aria-label="收藏夹"
    >
      {open ? (
        <div
          className="tree-favorites-resizer"
          role="separator"
          aria-orientation="horizontal"
          aria-label="调整收藏夹高度"
          title="拖动调整高度，双击恢复默认"
          onPointerDown={startResize}
          onDoubleClick={resetHeight}
        >
          <span className="tree-favorites-resizer-line" aria-hidden="true" />
        </div>
      ) : null}
      <div className="tree-favorites-header">
        <button
          type="button"
          className="tree-favorites-label"
          aria-expanded={open}
          aria-label={`收藏夹，${count} 项`}
          onClick={() => onOpenChange(!open)}
        >
          <FavoriteStar size={14} className="tree-favorites-icon" />
          <strong>收藏夹</strong>
          <span className="tree-favorites-count" aria-hidden="true">{count}</span>
          <ChevronUp size={13} className={`tree-favorites-chevron${open ? " is-open" : ""}`} aria-hidden="true" />
        </button>
      </div>
      {open ? (
        <div className="tree-favorites-body">
          <SidebarOverlayScrollArea as="section" className="tree-favorites-list" ariaLabel="收藏夹列表">
            {children}
          </SidebarOverlayScrollArea>
        </div>
      ) : null}
    </section>
  );
}
