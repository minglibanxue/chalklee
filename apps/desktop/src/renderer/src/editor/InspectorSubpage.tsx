import { createContext, forwardRef, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";
import { useChalkLeeInspector, type ChalkLeeInspectorPage, type ChalkLeeLayPage } from "./inspectorContext";

export interface ChalkLeePinnedAskSpec {
  id: string;
  layPage?: ChalkLeeLayPage;
  scope?: string;
  label?: string;
  placeholders?: readonly string[];
  onAsk(text: string): void;
}

export interface ChalkLeeSubpageTrailItem {
  label: string;
  onClick(): void;
}

interface SubpageEntry {
  id: string;
  layPage: ChalkLeeLayPage;
  title: string;
  onBack(): void;
}

interface TypesetHostValue {
  /** Whether the right pane pins one contextual ChalkLee AI bar at its foot. */
  pinnedAsk: boolean;
  /** Currently visible 排版 / 模板 tab: subpages and AI scopes belonging to other tabs stay mounted but hidden. */
  activeLayPage: ChalkLeeLayPage;
  /** Name of the active top-level tab (e.g. 样式, 版面), used as the root breadcrumb. */
  rootLabel: string;
  /** Syncs host state when the provider sits above both the editor and the inspector (to bridge portals). */
  setHostState(next: { pinnedAsk: boolean; activeLayPage: ChalkLeeLayPage; rootLabel: string }): void;
  stack: readonly SubpageEntry[];
  registerSubpage(entry: SubpageEntry): () => void;
  updateSubpage(entry: SubpageEntry): void;
  activeAsk: ChalkLeePinnedAskSpec | null;
  registerAsk(spec: ChalkLeePinnedAskSpec): () => void;
  updateAsk(spec: ChalkLeePinnedAskSpec): void;
}

const ChalkLeeTypesetHostContext = createContext<TypesetHostValue | null>(null);
const ChalkLeeSubpageLayPageContext = createContext<ChalkLeeLayPage | null>(null);

export const useChalkLeeTypesetHost = () => useContext(ChalkLeeTypesetHostContext);
export const useChalkLeeSubpageLayPage = () => useContext(ChalkLeeSubpageLayPageContext);

/**
 * Shared state for the 排版 / 模板 right pane: sits above both the editor and the inspector so portaled subpages
 * and inline ChalkLeeStyleAsk registrations share the exact same React context. Tracks subpages per tab so switching
 * 样式 / 版面 / 整理 preserves each tab's open subpage, renders breadcrumbs when nested, and routes the deepest active
 * ChalkLee AI ask scope to one pinned footer bar.
 */
export function ChalkLeeTypesetHostProvider({ pinnedAsk = false, activeLayPage = "styles", rootLabel = "样式", children }: {
  pinnedAsk?: boolean;
  activeLayPage?: ChalkLeeLayPage;
  rootLabel?: string;
  children: ReactNode;
}) {
  const [hostState, setHostStateRaw] = useState<{ pinnedAsk: boolean; activeLayPage: ChalkLeeLayPage; rootLabel: string } | null>(null);
  const [stack, setStack] = useState<readonly SubpageEntry[]>([]);
  const [asks, setAsks] = useState<readonly ChalkLeePinnedAskSpec[]>([]);

  const setHostState = useCallback((next: { pinnedAsk: boolean; activeLayPage: ChalkLeeLayPage; rootLabel: string }) => {
    setHostStateRaw(current => current && current.pinnedAsk === next.pinnedAsk && current.activeLayPage === next.activeLayPage && current.rootLabel === next.rootLabel ? current : next);
  }, []);

  const effectivePinnedAsk = hostState?.pinnedAsk ?? pinnedAsk;
  const effectiveLayPage = hostState?.activeLayPage ?? activeLayPage;
  const effectiveRootLabel = hostState?.rootLabel ?? rootLabel;

  const registerSubpage = useCallback((entry: SubpageEntry) => {
    setStack(current => [...current.filter(item => item.id !== entry.id), entry]);
    return () => setStack(current => current.filter(item => item.id !== entry.id));
  }, []);

  const updateSubpage = useCallback((entry: SubpageEntry) => {
    setStack(current => {
      const index = current.findIndex(item => item.id === entry.id);
      if (index < 0) return current;
      const existing = current[index];
      if (existing.title === entry.title && existing.layPage === entry.layPage && existing.onBack === entry.onBack) return current;
      const next = current.slice();
      next[index] = entry;
      return next;
    });
  }, []);

  const registerAsk = useCallback((spec: ChalkLeePinnedAskSpec) => {
    setAsks(current => [...current.filter(item => item.id !== spec.id), spec]);
    return () => setAsks(current => current.filter(item => item.id !== spec.id));
  }, []);

  const updateAsk = useCallback((spec: ChalkLeePinnedAskSpec) => {
    setAsks(current => {
      const index = current.findIndex(item => item.id === spec.id);
      if (index < 0) return current;
      const existing = current[index];
      if (existing.layPage === spec.layPage && existing.scope === spec.scope && existing.label === spec.label && existing.placeholders === spec.placeholders && existing.onAsk === spec.onAsk) return current;
      const next = current.slice();
      next[index] = spec;
      return next;
    });
  }, []);

  const visibleStack = useMemo(() => stack.filter(item => item.layPage === effectiveLayPage), [stack, effectiveLayPage]);
  const visibleAsks = useMemo(() => asks.filter(item => !item.layPage || item.layPage === effectiveLayPage), [asks, effectiveLayPage]);
  const activeAsk = visibleAsks.length ? visibleAsks[visibleAsks.length - 1] : null;
  const value = useMemo<TypesetHostValue>(
    () => ({
      pinnedAsk: effectivePinnedAsk, activeLayPage: effectiveLayPage, rootLabel: effectiveRootLabel, setHostState,
      stack: visibleStack, registerSubpage, updateSubpage, activeAsk, registerAsk, updateAsk
    }),
    [effectivePinnedAsk, effectiveLayPage, effectiveRootLabel, setHostState, visibleStack, registerSubpage, updateSubpage, activeAsk, registerAsk, updateAsk]
  );
  return <ChalkLeeTypesetHostContext.Provider value={value}>{children}</ChalkLeeTypesetHostContext.Provider>;
}

/**
 * The choices of one row of the properties, such as the document's heading looks, on a page of their own laid over the
 * row's page: the whole height of the pane for them, nothing below moving, and the row's page kept where it was
 * underneath. Subpages belong to a 排版 tab (`layPage`) so switching to another tab hides them in place and switching
 * back restores them exactly where the teacher left off.
 */
export const InspectorSubpage = forwardRef<HTMLDivElement, {
  page: ChalkLeeInspectorPage;
  /** Which 排版 tab this subpage belongs to; defaults to "styles" when inside 排版 / 模板. */
  layPage?: ChalkLeeLayPage;
  title: string;
  /** Optional compact action on the right side of the subpage bar. */
  action?: ReactNode;
  /** Logical ancestors when a single subpage swaps content across levels (e.g. 例题 › 解析). */
  trail?: readonly ChalkLeeSubpageTrailItem[];
  /** A cover, contents, header or footer selected on the paper, not a row of the document's properties opened. */
  paperElement?: boolean;
  onBack(): void;
  children: ReactNode;
}>(function InspectorSubpage({ page, layPage = "styles", title, action, trail, paperElement, onBack, children }, ref) {
  const host = useChalkLeeInspector().subpageHosts?.[page];
  const typesetHost = useChalkLeeTypesetHost();
  const id = useId();
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const stableBack = useCallback(() => onBackRef.current(), []);

  useEffect(() => {
    if (!typesetHost || page !== "document") return;
    return typesetHost.registerSubpage({ id, layPage, title, onBack: stableBack });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typesetHost?.registerSubpage, page, id, stableBack]);

  useEffect(() => {
    if (!typesetHost || page !== "document") return;
    typesetHost.updateSubpage({ id, layPage, title, onBack: stableBack });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typesetHost?.updateSubpage, page, id, layPage, title, stableBack]);

  if (!host) return null;
  const hiddenByTab = Boolean(typesetHost && page === "document" && typesetHost.activeLayPage !== layPage);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // A field's Esc is its own; a menu open on the page has taken it already.
    if (event.key !== "Escape" || event.defaultPrevented || (event.target as HTMLElement).closest("input, textarea, [contenteditable='true']")) return;
    event.preventDefault();
    event.stopPropagation();
    onBack();
  };

  // Build clickable breadcrumbs only when nested >= 2 levels deep so depth-1 pages stay minimal.
  const crumbs: ChalkLeeSubpageTrailItem[] = [];
  if (typesetHost && page === "document" && !hiddenByTab) {
    const myIndex = typesetHost.stack.findIndex(item => item.id === id);
    const ancestors = myIndex > 0 ? typesetHost.stack.slice(0, myIndex) : [];
    const hasDepth = ancestors.length > 0 || Boolean(trail?.length);
    if (hasDepth) {
      const unwindTo = (keepCount: number) => {
        for (let i = typesetHost.stack.length - 1; i >= keepCount; i--) typesetHost.stack[i].onBack();
      };
      crumbs.push({
        label: typesetHost.rootLabel,
        onClick: () => {
          if (trail?.length) trail[0].onClick();
          else unwindTo(0);
        }
      });
      if (trail?.length) {
        for (const item of trail.slice(1)) crumbs.push(item);
      }
      for (let i = 0; i < ancestors.length; i++) {
        const ancestor = ancestors[i];
        crumbs.push({ label: ancestor.title, onClick: () => unwindTo(i + 1) });
      }
    }
  }

  return createPortal(
    <ChalkLeeSubpageLayPageContext.Provider value={layPage}>
      <div ref={ref} className="inspector-subpage" role="group" aria-label={title} data-paper-element={paperElement ? "" : undefined} hidden={hiddenByTab || undefined} onKeyDown={onKeyDown}>
        {crumbs.length ? <nav className="inspector-subpage-trail" aria-label="返回上层">
          {crumbs.map((crumb, index) => (
            <span key={`${crumb.label}-${index}`} className="inspector-subpage-crumb">
              {index > 0 ? <ChevronRight size={11} aria-hidden="true" /> : null}
              <button type="button" onClick={crumb.onClick}>{crumb.label}</button>
            </span>
          ))}
        </nav> : null}
        <div className="inspector-subpage-bar">
          <button type="button" className="inspector-subpage-back" aria-label={`返回，${title}`} onClick={onBack}>
            <ChevronLeft size={16} aria-hidden="true" /><span>{title}</span>
          </button>
          {action ?? null}
        </div>
        <SidebarOverlayScrollArea className="inspector-subpage-scroll">
          <div className="chalklee-question-settings chalklee-question-settings-panel">{children}</div>
        </SidebarOverlayScrollArea>
      </div>
    </ChalkLeeSubpageLayPageContext.Provider>,
    host
  );
});

/**
 * Arriving at a subpage the teacher opened: it slides in over the row's page, and keyboard focus goes to its way back.
 * Not when it only shows again, for the next question.
 */
export function arriveAtSubpage(subpage: HTMLElement | null) {
  if (!subpage) return;
  if (typeof subpage.animate === "function" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    subpage.animate([{ opacity: 0, transform: "translateX(16px)" }, { opacity: 1, transform: "none" }], { duration: 250, easing: "ease-out" });
  }
  subpage.querySelector<HTMLElement>(".inspector-subpage-back")?.focus({ preventScroll: true });
}
