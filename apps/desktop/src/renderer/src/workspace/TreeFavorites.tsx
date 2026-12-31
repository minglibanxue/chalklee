import { isQuestionTagDrag, readQuestionTagDrag } from "../questionBank/questionTagDrag";
import { useQuestionArchive } from "../questionBank/QuestionArchive";
import { ChevronUp, Star } from "lucide-react";
import { WorkspaceSectionIcon } from "../ui/WorkspaceSectionIcon";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { drawerLabels, type DrawerSection } from "./drawer";
import { FAVORITES_HEIGHT_KEY } from "../app/session";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";

const MIN_DRAWER_HEIGHT = 88;
const MIN_TREE_HEIGHT = 96;
/** The most of the tree area the drawer takes by itself; dragged, it may take up to MAX_DRAWER_RATIO. */
const AUTO_DRAWER_RATIO = 0.42;
const MAX_DRAWER_RATIO = 0.75;
/** How long the pointer stays out of the left pane before the drawer fits itself to what it holds. */
const SETTLE_DELAY = 300;

export interface WorkspaceTreeFavoriteList {
  /** The kept entries as stored; those no longer in the workspace are left out. */
  paths: readonly string[];
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Folders opened in the favorites list, independent of the main tree. */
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

/** Amber marker for kept entries in the directory. */
export function FavoriteStar({ size = 15, className }: { size?: number; className?: string }) {
  return (
    <Star
      size={size}
      strokeWidth={1.5}
      fill="var(--cm-favorite-star-fill)"
      stroke="var(--cm-favorite-star-stroke)"
      className={className}
      aria-hidden="true"
      focusable="false"
    />
  );
}

/** The room `drawer` may take at the foot of its pane: `ratio` of it at most, leaving the tree MIN_TREE_HEIGHT. */
function drawerRoom(drawer: HTMLElement, ratio: number) {
  const shell = drawer.parentElement;
  if (!shell) return Infinity;
  const style = getComputedStyle(drawer);
  const height = shell.getBoundingClientRect().height;
  return Math.max(MIN_DRAWER_HEIGHT, Math.min(height * ratio, height - MIN_TREE_HEIGHT) - parseFloat(style.marginTop) - parseFloat(style.marginBottom));
}

/** The height at which `drawer` shows all it holds now, its folders as opened, without scrolling. */
function fittingHeight(drawer: HTMLElement) {
  const list = drawer.querySelector<HTMLElement>(".tree-favorites-list");
  const content = list?.firstElementChild;
  if (!list || !content) return drawer.getBoundingClientRect().height;
  const style = getComputedStyle(list);
  const frame = drawer.getBoundingClientRect().height - list.getBoundingClientRect().height;
  return Math.ceil(frame + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + content.getBoundingClientRect().height);
}

/**
 * A single drawer for favorites and the two workspace folders.
 * Its top edge holds still while the teacher works in it: opening a folder there, or a name being typed, scrolls the
 * list instead of moving the edge. Left to itself it fits what it holds, up to AUTO_DRAWER_RATIO of the tree area: on
 * opening, and once the pointer has left the pane; keeping or letting go an entry adds or takes away its own rows.
 * Dragged by its top edge it keeps the height dragged to, on this computer, until double-clicked.
 */
export function TreeDrawer({ section, open, count, expanded, dropTarget, onSelect, onDockedChange, children }: {
  section: DrawerSection;
  open: boolean;
  count: number;
  /** Folders opened within the drawer: one just opened is scrolled into view. */
  expanded: ReadonlySet<string>;
  /** Entries dragged from the tree would be kept on dropping on the drawer's header or empty space. */
  dropTarget: boolean;
  onSelect(section: DrawerSection): void;
  onDockedChange?(docked: boolean): void;
  children: ReactNode;
}) {
  const drawerRef = useRef<HTMLElement>(null);
  const archive = useQuestionArchive();
  const bodyId = useId();
  const label = drawerLabels[section];
  const scrollPositions = useRef({ favorites: 0, archive: 0, skills: 0 });
  const listRef = useRef<HTMLElement>(null);
  const [draggedHeight, setDraggedHeight] = useState<number | null>(loadSavedDrawerHeight);
  /** The height the drawer took by itself while open; null until measured. */
  const [fittedHeight, setFittedHeight] = useState<number | null>(null);
  /** Whether the pointer is in the left pane or the keyboard is in the drawer, when the drawer holds still. */
  const [inUse, setInUse] = useState(false);
  const [, setRoom] = useState(0);
  const resizingRef = useRef(false);
  const [resizing, setResizing] = useState(false);
  const measuredRef = useRef<{ section: DrawerSection; count: number; fit: number } | null>(null);
  const expandedRef = useRef(expanded);

  useLayoutEffect(() => {
    onDockedChange?.(true);
    return () => onDockedChange?.(false);
  }, [onDockedChange]);

  useEffect(() => {
    const drawer = drawerRef.current;
    const pane = drawer?.closest<HTMLElement>(".workspace-left-column") ?? drawer?.parentElement;
    if (!drawer || !pane) return;
    let timer = 0;
    let pointerIn = false;
    let keyboardIn = false;
    // A name being typed in the drawer, or rows walked with the keyboard; a row merely clicked keeps nothing still.
    const busy = () => {
      const focused = drawer.contains(document.activeElement) ? document.activeElement : null;
      return resizingRef.current || pointerIn || Boolean(focused && (keyboardIn || focused.tagName === "INPUT"));
    };
    const engage = () => { window.clearTimeout(timer); setInUse(true); };
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setInUse(busy()), SETTLE_DELAY);
    };
    const onPointerOver = () => { if (!pointerIn) { pointerIn = true; engage(); } };
    const onPointerLeave = () => { pointerIn = false; settle(); };
    const onKeyDown = () => { keyboardIn = true; engage(); };
    const onPointerDown = () => { keyboardIn = false; };
    const onFocusIn = () => { if (busy()) engage(); };
    const observer = new ResizeObserver(() => setRoom(tick => tick + 1));
    observer.observe(drawer.parentElement ?? pane);
    // mouseover rather than mouseenter, so a pointer already in the pane when the drawer comes counts on its first move.
    pane.addEventListener("mouseover", onPointerOver);
    pane.addEventListener("mouseleave", onPointerLeave);
    drawer.addEventListener("keydown", onKeyDown);
    drawer.addEventListener("pointerdown", onPointerDown);
    drawer.addEventListener("focusin", onFocusIn);
    drawer.addEventListener("focusout", settle);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      pane.removeEventListener("mouseover", onPointerOver);
      pane.removeEventListener("mouseleave", onPointerLeave);
      drawer.removeEventListener("keydown", onKeyDown);
      drawer.removeEventListener("pointerdown", onPointerDown);
      drawer.removeEventListener("focusin", onFocusIn);
      drawer.removeEventListener("focusout", settle);
    };
  }, []);

  // Measured after every render, as what the drawer holds changes with the tree around it.
  useLayoutEffect(() => {
    const drawer = drawerRef.current;
    if (!open || !drawer) {
      measuredRef.current = null;
      if (fittedHeight !== null) setFittedHeight(null);
      return;
    }
    const fit = fittingHeight(drawer);
    const last = measuredRef.current;
    measuredRef.current = { section, count, fit };
    if (draggedHeight !== null) return;
    const room = drawerRoom(drawer, AUTO_DRAWER_RATIO);
    const height = fittedHeight;
    let next: number;
    if (height === null || !inUse || last?.section !== section) next = Math.min(fit, room);
    else if (last && last.count !== count) {
      // An entry kept or let go: as many rows more or fewer, short of a gap already there or a scroll still left.
      const change = fit - last.fit;
      next = change > 0 ? Math.min(room, Math.max(height, Math.min(fit, height + change))) : Math.min(height, Math.max(fit, height + change));
    } else next = Math.min(height, room);
    if (height === null || Math.abs(next - height) >= 1) setFittedHeight(next);
  });

  // A keyed list prevents focus and scroll from carrying over into a different section.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = scrollPositions.current[section];
    const save = () => { scrollPositions.current[section] = list.scrollTop; };
    list.addEventListener("scroll", save);
    return () => list.removeEventListener("scroll", save);
  }, [open, section]);

  // A folder just opened in the drawer shows its contents, its own row kept in sight.
  useLayoutEffect(() => {
    const before = expandedRef.current;
    expandedRef.current = expanded;
    const opened = open && before !== expanded ? [...expanded].filter(path => !before.has(path)) : [];
    const drawer = drawerRef.current;
    const list = drawer?.querySelector<HTMLElement>(".tree-favorites-list");
    if (opened.length !== 1 || !drawer || !list) return;
    const rows = Array.from(drawer.querySelectorAll<HTMLElement>("[data-workspace-path]")).filter(row => row.dataset.workspacePath === opened[0]);
    const row = rows.find(item => item === document.activeElement) ?? rows[0];
    const folder = row?.closest<HTMLElement>(".tree-folder");
    if (!row || !folder) return;
    const style = getComputedStyle(list);
    const view = list.getBoundingClientRect();
    const below = folder.getBoundingClientRect().bottom - (view.bottom - parseFloat(style.paddingBottom));
    const above = row.getBoundingClientRect().top - (view.top + parseFloat(style.paddingTop));
    const by = Math.min(below, above);
    if (by > 0) list.scrollBy({ top: by, behavior: "smooth" });
  }, [expanded, open]);

  useEffect(() => {
    if (!resizing) return;
    const previousCursor = document.body.style.cursor;
    document.body.style.cursor = "row-resize";
    return () => { document.body.style.cursor = previousCursor; };
  }, [resizing]);

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !open) return;
    const drawer = drawerRef.current;
    if (!drawer) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);
    const startY = event.clientY;
    const startHeight = drawer.getBoundingClientRect().height;
    const maxAllowed = Math.max(MIN_DRAWER_HEIGHT, drawerRoom(drawer, MAX_DRAWER_RATIO));
    let latestHeight = Math.round(startHeight);
    resizingRef.current = true;
    setResizing(true);
    setDraggedHeight(latestHeight);

    const onMove = (moveEvent: PointerEvent) => {
      latestHeight = Math.round(Math.min(maxAllowed, Math.max(MIN_DRAWER_HEIGHT, startHeight + (startY - moveEvent.clientY))));
      setDraggedHeight(latestHeight);
    };
    const onEnd = (endEvent: PointerEvent) => {
      if (handle.hasPointerCapture?.(endEvent.pointerId)) handle.releasePointerCapture(endEvent.pointerId);
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      resizingRef.current = false;
      setResizing(false);
      saveDrawerHeight(latestHeight);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };

  const resetHeight = () => {
    setDraggedHeight(null);
    setFittedHeight(null);
    saveDrawerHeight(null);
  };
  const height = draggedHeight ?? fittedHeight;

  return (
    <section
      ref={drawerRef}
      className={`tree-favorites${open ? " is-open" : ""}${dropTarget ? " drop-target" : ""}${resizing ? " is-resizing" : ""}`}
      style={open && height !== null ? { "--favorites-drawer-height": `${height}px` } as React.CSSProperties : undefined}
      aria-label="工作区抽屉"
      data-section={section}
    >
      {open ? (
        <div
          className="tree-favorites-resizer"
          role="separator"
          aria-orientation="horizontal"
          aria-label="调整抽屉高度"
          title="拖动调整高度，双击恢复默认"
          onPointerDown={startResize}
          onDoubleClick={resetHeight}
        >
          <span className="tree-favorites-resizer-line" aria-hidden="true" />
        </div>
      ) : null}
      <div className="tree-favorites-header" role="group" aria-label="切换列表">
        {(Object.keys(drawerLabels) as DrawerSection[]).map(key => {
          const active = open && section === key;
          return (
            <button key={key} type="button" className="tree-favorites-label" data-section-button={key}
              onDragOver={key === "archive" && archive ? event => {
                if (isQuestionTagDrag(event.dataTransfer)) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = "copy"; }
              } : undefined}
              onDrop={key === "archive" && archive ? event => {
                if (!isQuestionTagDrag(event.dataTransfer)) return;
                event.preventDefault();
                event.stopPropagation();
                const questions = readQuestionTagDrag(event.dataTransfer);
                if (Array.isArray(questions) && questions.length) void archive(questions);
              } : undefined}
              aria-expanded={active} aria-controls={active ? bodyId : undefined} onClick={() => onSelect(key)}>
              <WorkspaceSectionIcon section={key} active={active} />
              {drawerLabels[key]}
            </button>
          );
        })}
        <button type="button" className="tree-drawer-toggle" aria-expanded={open}
          aria-label={`${open ? "收起" : "展开"}${label}`} onClick={() => onSelect(section)}>
          <ChevronUp size={13} className={`tree-favorites-chevron${open ? " is-open" : ""}`} aria-hidden="true" />
        </button>
      </div>
      {open ? (
        <div id={bodyId} className="tree-favorites-body" key={section}>
          <SidebarOverlayScrollArea ref={listRef} as="section" className="tree-favorites-list" ariaLabel={`${label}列表`}>
            {children}
          </SidebarOverlayScrollArea>
        </div>
      ) : null}
    </section>
  );
}
