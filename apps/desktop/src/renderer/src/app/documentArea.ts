import { useCallback, useMemo, useRef, useState, type SetStateAction } from "react";
import { isMarkdownKind } from "../../../shared/document/kinds";
import { closeSplitTabs, EMPTY_SPLIT_VIEW, focusSide, moveTabToSide, otherSide, showTab, tabAfterClosing, type SplitSide, type SplitTab, type SplitView } from "./splitView";
import { blankTabId, isBlankTabId, type OpenTab } from "./tabs";

/** Everything open in the middle: documents on either side, the "+" tabs, and the searches beside a document. */
export interface DocumentArea {
  tabs: OpenTab[];
  blanks: Record<SplitSide, boolean>;
  searches: readonly string[];
  /** Searches open together, across from the document they were asked for from. */
  searchSide: SplitSide;
  view: SplitView;
}

type OpenParts = Pick<DocumentArea, "tabs" | "blanks" | "searches" | "searchSide">;

export const EMPTY_DOCUMENT_AREA: DocumentArea = { tabs: [], blanks: { main: false, beside: false }, searches: [], searchSide: "beside", view: EMPTY_SPLIT_VIEW };

export function canWriteIn(tab: OpenTab): boolean {
  return tab.file.extension === "chalklee" || isMarkdownKind(tab.file.extension) && !tab.original;
}

/** The tabs of both sides as the strips list them: documents, then the "+" tab, then searches. */
export function areaTabs(area: OpenParts): SplitTab[] {
  const blank = (side: SplitSide): SplitTab[] => area.blanks[side] ? [{ id: blankTabId(side), side, editable: false, passing: true }] : [];
  return [
    ...area.tabs.map(tab => ({ id: tab.file.fileId, side: tab.side ?? "main", editable: canWriteIn(tab) })),
    ...area.searches.map(id => ({ id, side: area.searchSide, editable: false, passing: true })),
    ...blank("main"), ...blank("beside")
  ];
}

export function besideOpen(area: OpenParts): boolean {
  return areaTabs(area).some(tab => tab.side === "beside");
}

/**
 * Takes up changed tabs: a renamed file stays where it shows, a closed one gives way to its neighbour, a new one joins
 * the side last pressed, and documents left beside an empty side take that side.
 */
export function changeArea(area: DocumentArea, change: Partial<OpenParts>): DocumentArea {
  const joins: SplitSide = besideOpen(area) ? area.view.focus : "main";
  let tabs = change.tabs ?? area.tabs;
  if (tabs.some(tab => !tab.side)) tabs = tabs.map(tab => tab.side ? tab : { ...tab, side: joins });
  let blanks = change.blanks ?? area.blanks;
  const searches = change.searches ?? area.searches;
  let searchSide = change.searchSide ?? area.searchSide;

  const idByView = new Map(tabs.map(tab => [tab.viewId, tab.file.fileId]));
  const renamed = new Map(area.tabs.map(tab => [tab.file.fileId, idByView.get(tab.viewId) ?? tab.file.fileId]));
  const before = areaTabs(area).map(tab => ({ ...tab, id: renamed.get(tab.id) ?? tab.id }));
  const open = new Set(areaTabs({ tabs, blanks, searches, searchSide }).map(tab => tab.id));
  const closing = new Set(before.filter(tab => !open.has(tab.id)).map(tab => tab.id));
  const now = (id: string | null | undefined) => id == null ? null : renamed.get(id) ?? id;
  const standIn = (side: SplitSide) => {
    const current = now(area.view.shown[side]), under = now(area.view.behind?.[side]);
    if (current === null || !closing.has(current)) return current;
    return before.some(tab => tab.id === current && tab.passing) && under && before.some(tab => tab.id === under && tab.side === side && !closing.has(under))
      ? under : tabAfterClosing(before, closing, current);
  };
  let view: SplitView = { ...area.view, shown: { main: standIn("main"), beside: standIn("beside") } };

  // With nothing on the main side its start page already offers what a "+" tab beside it would.
  const mainEmpty = !blanks.main && !tabs.some(tab => tab.side === "main");
  if (mainEmpty && blanks.beside) {
    blanks = { ...blanks, beside: false };
    if (view.shown.beside === blankTabId("beside")) {
      view = { ...view, shown: { ...view.shown, beside: tabs.findLast(tab => tab.side === "beside")?.file.fileId ?? searches[0] ?? null } };
    }
  }
  const files = new Set(tabs.map(tab => tab.file.fileId));
  const settled = closeSplitTabs(view, areaTabs({ tabs, blanks, searches, searchSide }), new Set(), tab => files.has(tab.id) || isBlankTabId(tab.id));
  const sides = new Map(settled.tabs.map(tab => [tab.id, tab.side]));
  if (tabs.some(tab => sides.get(tab.file.fileId) !== tab.side)) tabs = tabs.map(tab => ({ ...tab, side: sides.get(tab.file.fileId) }));
  if (searches.length) searchSide = sides.get(searches[0]) ?? searchSide;
  return tabs === area.tabs && blanks === area.blanks && searches === area.searches && searchSide === area.searchSide && settled.view === area.view
    ? area : { tabs, blanks, searches, searchSide, view: settled.view };
}

/** Shows an open tab where it is; `null` leaves the side last pressed with none. */
export function showInArea(area: DocumentArea, id: string | null): DocumentArea {
  const view = id === null
    ? focusSide({ ...area.view, shown: { ...area.view.shown, [area.view.focus]: null } }, areaTabs(area), area.view.focus)
    : showTab(area.view, areaTabs(area), id);
  return view === area.view ? area : { ...area, view };
}

export function moveInArea(area: DocumentArea, id: string, side: SplitSide, beforeId: string | null = null): DocumentArea {
  const tab = area.tabs.find(item => item.file.fileId === id);
  if (!tab || (tab.side ?? "main") === side) return area;
  const moved = moveTabToSide(area.view, areaTabs(area), id, side, beforeId);
  const order = new Map(moved.tabs.map((item, index) => [item.id, index]));
  const tabs = area.tabs.map(item => item === tab ? { ...item, side } : item)
    .sort((a, b) => order.get(a.file.fileId)! - order.get(b.file.fileId)!);
  return changeArea({ ...area, tabs, view: moved.view }, {});
}

/** Opens or shows a search across from the current document. */
export function showSearchInArea(area: DocumentArea, id: string): DocumentArea {
  const open = area.searches.includes(id);
  const searchSide = open && area.searches.length > 1 || area.view.shown[area.searchSide] === id ? area.searchSide : otherSide(area.view.current);
  const searches = open ? area.searches : [...area.searches, id];
  if (searchSide === area.searchSide) return showInArea(changeArea(area, { searches }), id);
  // Every search goes along, so the side they leave shows a tab of its own again.
  const without = changeArea(area, { searches: [] });
  return showInArea(changeArea(without, { searches, searchSide }), id);
}

/**
 * Ends the split: the documents of both sides share one strip with the current one in front. What was only opened to
 * look at beside it, an original or a search, closes.
 */
export function joinArea(area: DocumentArea): DocumentArea {
  const current = currentTabId(area);
  const tabs = area.tabs.filter(tab => !tab.original || tab.file.fileId === current).map(tab => ({ ...tab, side: "main" as const }));
  const shown = tabs.some(tab => tab.file.fileId === current) ? current : tabs[0]?.file.fileId ?? null;
  return { tabs, blanks: { main: area.blanks.main && !tabs.length, beside: false }, searches: [], searchSide: "beside",
    view: { shown: { main: shown, beside: null }, focus: "main", current: "main" } };
}

/** The document the toolbar, the properties and insertions work on; a search is never one. */
export function currentTabId(area: DocumentArea): string | null {
  const id = area.view.shown[area.view.current];
  return id !== null && area.searches.includes(id) ? null : id;
}

export function useDocumentArea() {
  const [area, setArea] = useState(EMPTY_DOCUMENT_AREA);
  const areaRef = useRef(area);
  areaRef.current = area;
  const setTabs = useCallback((action: SetStateAction<OpenTab[]>) => setArea(current => {
    const tabs = typeof action === "function" ? action(current.tabs) : action;
    return tabs === current.tabs ? current : changeArea(current, { tabs });
  }), []);
  const setActiveTabId = useCallback((action: SetStateAction<string | null>) => setArea(current =>
    showInArea(current, typeof action === "function" ? action(currentTabId(current)) : action)), []);
  /** Without a side: the one last pressed when opening, both when closing. */
  const setBlankTabOpen = useCallback((open: boolean, side?: SplitSide) => setArea(current => {
    const sides: SplitSide[] = side ? [side] : open ? [current.view.focus] : ["main", "beside"];
    return sides.every(item => current.blanks[item] === open) ? current
      : changeArea(current, { blanks: { ...current.blanks, ...Object.fromEntries(sides.map(item => [item, open])) } });
  }), []);
  const showSearch = useCallback((id: string) => setArea(current => showSearchInArea(current, id)), []);
  const closeSearch = useCallback((id: string) => setArea(current => current.searches.includes(id) ? changeArea(current, { searches: current.searches.filter(item => item !== id) }) : current), []);
  const joinSides = useCallback(() => setArea(current => besideOpen(current) ? joinArea(current) : current), []);
  const pressSide = useCallback((side: SplitSide) => setArea(current => {
    const view = focusSide(current.view, areaTabs(current), side);
    return view === current.view ? current : { ...current, view };
  }), []);
  const moveTab = useCallback((id: string, side: SplitSide, beforeId?: string | null) => setArea(current => moveInArea(current, id, side, beforeId)), []);
  return useMemo(() => ({ area, areaRef, setTabs, setActiveTabId, setBlankTabOpen, showSearch, closeSearch, joinSides, pressSide, moveTab }),
    [area, setTabs, setActiveTabId, setBlankTabOpen, showSearch, closeSearch, joinSides, pressSide, moveTab]);
}
