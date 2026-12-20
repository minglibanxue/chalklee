import { useCallback, useMemo, useRef, useState, type SetStateAction } from "react";
import { isMarkdownKind } from "../../../shared/document/kinds";
import { closeSplitTabs, EMPTY_SPLIT_VIEW, focusSide, moveTabToSide, otherSide, showTab, tabAfterClosing, type SplitSide, type SplitTab, type SplitView } from "./splitView";
import { blankTabId, isBlankTabId, type OpenTab } from "./tabs";

/** A search as its tab; what it lists is kept by the library. */
export interface AreaSearch {
  id: string;
  side: SplitSide;
  /** Opened for the document beside it, and closed when the split ends. */
  passing?: boolean;
}

/** Everything open in the middle: documents and searches on either side, and the "+" tabs. */
export interface DocumentArea {
  tabs: OpenTab[];
  searches: readonly AreaSearch[];
  blanks: Record<SplitSide, boolean>;
  /** Documents, by view, and searches in the order the strips list them. */
  order: readonly string[];
  view: SplitView;
}

type OpenParts = Pick<DocumentArea, "tabs" | "searches" | "blanks" | "order">;

export const EMPTY_DOCUMENT_AREA: DocumentArea = { tabs: [], searches: [], blanks: { main: false, beside: false }, order: [], view: EMPTY_SPLIT_VIEW };

export function canWriteIn(tab: OpenTab): boolean {
  return tab.file.extension === "chalklee" || isMarkdownKind(tab.file.extension) && !tab.original;
}

/** The tabs of both sides as the strips list them, each side's "+" tab last. */
export function areaTabs(area: OpenParts): SplitTab[] {
  const documents = new Map(area.tabs.map(tab => [tab.viewId, tab])), searches = new Map(area.searches.map(search => [search.id, search]));
  const blank = (side: SplitSide): SplitTab[] => area.blanks[side] ? [{ id: blankTabId(side), side, kind: "blank", editable: false }] : [];
  return [
    ...area.order.flatMap((key): SplitTab[] => {
      const tab = documents.get(key), search = searches.get(key);
      return tab ? [{ id: tab.file.fileId, side: tab.side ?? "main", editable: canWriteIn(tab) }]
        : search ? [{ id: search.id, side: search.side, kind: "search", editable: false }] : [];
    }),
    ...blank("main"), ...blank("beside")
  ];
}

/**
 * The strips' order once tabs change: documents keep the order of the list they come in, a replaced one hands over its
 * place, and what is new goes before the document that follows it, or to the end.
 */
function orderAfter(order: readonly string[], before: readonly OpenTab[], tabs: readonly OpenTab[], searches: readonly AreaSearch[]): readonly string[] {
  const documents = tabs.map(tab => tab.viewId), kept = new Set([...documents, ...searches.map(search => search.id)]), known = new Set(before.map(tab => tab.viewId));
  const replaced = new Map(before.length !== tabs.length ? [] : before.flatMap((tab, index) => kept.has(tab.viewId) || known.has(documents[index]) ? [] : [[tab.viewId, documents[index]] as const]));
  const next = order.map(key => replaced.get(key) ?? key).filter(key => kept.has(key));
  const placed = documents.filter(key => next.includes(key)), isDocument = new Set(documents);
  let at = 0;
  next.forEach((key, index) => { if (isDocument.has(key)) next[index] = placed[at++]; });
  documents.forEach((key, index) => {
    if (next.includes(key)) return;
    const follower = documents.slice(index + 1).find(other => next.includes(other));
    if (follower === undefined) next.push(key); else next.splice(next.indexOf(follower), 0, key);
  });
  for (const search of searches) if (!next.includes(search.id)) next.push(search.id);
  return next.length === order.length && next.every((key, index) => key === order[index]) ? order : next;
}

export function besideOpen(area: OpenParts): boolean {
  return areaTabs(area).some(tab => tab.side === "beside");
}

/**
 * Takes up changed tabs: a renamed file stays where it shows, a closed one gives way to another, a new one joins the
 * side last pressed, and what is left beside an empty side takes that side.
 */
export function changeArea(area: DocumentArea, change: Partial<OpenParts>, wasSplit = besideOpen(area)): DocumentArea {
  const joins: SplitSide = wasSplit ? area.view.focus : "main";
  let tabs = change.tabs ?? area.tabs;
  if (tabs.some(tab => !tab.side)) tabs = tabs.map(tab => tab.side ? tab : { ...tab, side: joins });
  let blanks = change.blanks ?? area.blanks, searches = change.searches ?? area.searches;
  const order = orderAfter(change.order ?? area.order, area.tabs, tabs, searches);

  const idByView = new Map(tabs.map(tab => [tab.viewId, tab.file.fileId]));
  const renamed = new Map(area.tabs.map(tab => [tab.file.fileId, idByView.get(tab.viewId) ?? tab.file.fileId]));
  const now = (id: string) => renamed.get(id) ?? id;
  const before = areaTabs(area).map(tab => ({ ...tab, id: now(tab.id) }));
  const open = new Set(areaTabs({ tabs, searches, blanks, order }).map(tab => tab.id));
  const closing = new Set(before.filter(tab => !open.has(tab.id)).map(tab => tab.id));
  const recent = area.view.recent.some(id => now(id) !== id || closing.has(id)) ? area.view.recent.map(now).filter(id => !closing.has(id)) : area.view.recent;
  const standIn = (side: SplitSide) => {
    const id = area.view.shown[side];
    if (id === null) return null;
    return closing.has(now(id)) ? tabAfterClosing(before, closing, now(id), recent) : now(id);
  };
  let view: SplitView = { ...area.view, recent, shown: { main: standIn("main"), beside: standIn("beside") } };

  // With nothing on the main side its start page already offers what a "+" tab beside it would.
  if (blanks.beside && !blanks.main && ![...tabs, ...searches].some(tab => tab.side === "main")) {
    const blank = blankTabId("beside"), tabsNow = areaTabs({ tabs, searches, blanks, order });
    blanks = { ...blanks, beside: false };
    if (view.shown.beside === blank) view = { ...view, shown: { ...view.shown, beside: tabAfterClosing(tabsNow, new Set([blank]), blank, recent) } };
  }
  const settled = closeSplitTabs(view, areaTabs({ tabs, searches, blanks, order }), new Set());
  const sides = new Map(settled.tabs.map(tab => [tab.id, tab.side]));
  if (tabs.some(tab => sides.get(tab.file.fileId) !== tab.side)) tabs = tabs.map(tab => ({ ...tab, side: sides.get(tab.file.fileId) }));
  if (searches.some(search => sides.get(search.id) !== search.side)) searches = searches.map(search => ({ ...search, side: sides.get(search.id)! }));
  if (wasSplit && !settled.tabs.some(tab => tab.side === "beside") && searches.some(search => search.passing)) {
    return changeArea({ ...area, tabs, searches, blanks, order, view: settled.view }, { searches: searches.filter(search => !search.passing) }, false);
  }
  return tabs === area.tabs && blanks === area.blanks && searches === area.searches && order === area.order && settled.view === area.view
    ? area : { tabs, searches, blanks, order, view: settled.view };
}

/** Shows an open tab where it is; `null` leaves the side last pressed with none. */
export function showInArea(area: DocumentArea, id: string | null): DocumentArea {
  const view = id === null
    ? focusSide({ ...area.view, shown: { ...area.view.shown, [area.view.focus]: null } }, areaTabs(area), area.view.focus)
    : showTab(area.view, areaTabs(area), id);
  return view === area.view ? area : { ...area, view };
}

const isSearch = (area: DocumentArea, id: string | null) => id !== null && area.searches.some(search => search.id === id);
const isDocument = (area: DocumentArea, id: string | null) => id !== null && !isSearch(area, id) && !isBlankTabId(id);

/** The document a side last showed, also while a search or an empty tab covers it. */
export function lastDocumentOn(area: DocumentArea, side: SplitSide): string | null {
  const on = area.tabs.filter(tab => (tab.side ?? "main") === side).map(tab => tab.file.fileId);
  return area.view.recent.findLast(id => on.includes(id)) ?? on.at(-1) ?? null;
}

/**
 * The document the toolbar, the properties and insertions work on. A search is never one: with a search in front it is
 * the document across from it, or else the one last looked at behind it.
 */
export function currentTabId(area: DocumentArea): string | null {
  const { shown, current } = area.view, id = shown[current], across = shown[otherSide(current)];
  if (!isSearch(area, id)) return id;
  if (isDocument(area, across)) return across;
  return lastDocumentOn(area, current) ?? lastDocumentOn(area, otherSide(current));
}

/** Brings a document in front where searches cover them all: the one last looked at, or the start page with none open. */
export function showDocumentInArea(area: DocumentArea): DocumentArea {
  const { shown, focus } = area.view, across = otherSide(focus);
  if (!isSearch(area, shown[focus])) return area;
  if (shown[across] !== null && !isSearch(area, shown[across])) return { ...area, view: focusSide(area.view, areaTabs(area), across) };
  return showInArea(area, currentTabId(area));
}

/** Moves a document or a search across, before another tab there or at its end. Moved by the teacher, a search is a tab like any other. */
export function moveInArea(area: DocumentArea, id: string, side: SplitSide, beforeId: string | null = null, byTeacher = true): DocumentArea {
  const open = areaTabs(area), item = open.find(tab => tab.id === id);
  if (!item || item.kind === "blank" || item.side === side) return area;
  const moved = moveTabToSide(area.view, open, id, side, beforeId);
  const keys = new Map(area.tabs.map(tab => [tab.file.fileId, tab.viewId]));
  return changeArea({
    ...area,
    tabs: byOrder(area.tabs.map(tab => tab.file.fileId === id ? { ...tab, side } : tab), moved.tabs.map(tab => keys.get(tab.id) ?? tab.id)),
    searches: area.searches.map(search => search.id === id ? { id, side, ...(search.passing && !byTeacher ? { passing: true } : {}) } : search),
    order: moved.tabs.flatMap(tab => tab.kind === "blank" ? [] : [keys.get(tab.id) ?? tab.id]),
    view: moved.view
  }, {}, besideOpen(area));
}

function byOrder(tabs: OpenTab[], order: readonly string[]): OpenTab[] {
  return [...tabs].sort((a, b) => order.indexOf(a.viewId) - order.indexOf(b.viewId));
}

/** Puts a tab, by its place in `order`, before another in the same strip or at the end. */
export function reorderInArea(area: DocumentArea, key: string, beforeKey: string | null): DocumentArea {
  if (key === beforeKey || !area.order.includes(key) || beforeKey !== null && !area.order.includes(beforeKey)) return area;
  const order = area.order.filter(item => item !== key);
  order.splice(beforeKey === null ? order.length : order.indexOf(beforeKey), 0, key);
  if (order.every((item, index) => item === area.order[index])) return area;
  const tabs = byOrder(area.tabs, order);
  return { ...area, order, tabs: tabs.every((tab, index) => tab === area.tabs[index]) ? area.tabs : tabs };
}

/** Opens or shows a search on a side, the one last pressed when none is given. */
export function showSearchInArea(area: DocumentArea, id: string, side?: SplitSide): DocumentArea {
  const open = isSearch(area, id) ? area : changeArea(area, { searches: [...area.searches, { id, side: side ?? (besideOpen(area) ? area.view.focus : "main") }] });
  return showInArea(open, id);
}

/** Opens a search, or brings one over, across from the current document, which stays in front on its own side. */
export function showSearchBesideInArea(area: DocumentArea, id: string): DocumentArea {
  const documentId = currentTabId(area), side = area.tabs.find(tab => tab.file.fileId === documentId)?.side;
  if (!side) return showSearchInArea(area, id);
  const across = otherSide(side), open = isSearch(area, id) ? moveInArea(area, id, across, null, false)
    : changeArea(area, { searches: [...area.searches, { id, side: across, passing: true }] });
  const shown = showInArea(showInArea(open, documentId), id);
  // An empty tab in front there was to choose what goes beside the document, which is now this.
  return area.view.shown[across] === blankTabId(across) ? changeArea(shown, { blanks: { ...shown.blanks, [across]: false } }) : shown;
}

/**
 * Puts a search beside a document out of sight but keeps its tab: its side shows what it did before, or, with nothing
 * else there, the search joins the document's tabs behind it.
 */
export function tuckSearchInArea(area: DocumentArea, id: string): DocumentArea {
  const open = areaTabs(area), item = open.find(tab => tab.id === id);
  if (!item || area.view.shown[item.side] !== id) return area;
  const under = tabAfterClosing(open, new Set([id]), id, area.view.recent);
  if (under !== null) return showInArea(area, under);
  const documentId = currentTabId(area), joined = moveInArea(area, id, otherSide(item.side));
  return documentId === null ? joined : showInArea(joined, documentId);
}

/**
 * Puts away every search on a side, whose document comes back in front; with none there the split ends. Ones opened
 * for the document across close and the teacher's own keep their tabs. The document across stays current.
 */
export function putSearchesAwayInArea(area: DocumentArea, side: SplitSide): DocumentArea {
  const under = lastDocumentOn(area, side), across = otherSide(side);
  const view = { ...area.view, focus: across, shown: { ...area.view.shown, [side]: under } };
  return changeArea({ ...area, view }, {
    searches: area.searches.flatMap(search => search.side !== side ? [search] : search.passing ? [] : [under === null ? { ...search, side: across } : search]),
    ...(under === null ? { blanks: { ...area.blanks, [side]: false } } : {})
  });
}

/**
 * Ends the split: the tabs of both sides share one strip with the current one in front. What was only opened for the
 * document beside it, an original or a search, closes.
 */
export function joinArea(area: DocumentArea): DocumentArea {
  const front = area.view.shown[area.view.current], documentId = currentTabId(area);
  const searches = area.searches.filter(search => !search.passing).map(search => ({ ...search, side: "main" as const }));
  const shown = searches.some(search => search.id === front) ? front : documentId;
  const tabs = area.tabs.filter(tab => !tab.original || tab.file.fileId === documentId).map(tab => ({ ...tab, side: "main" as const }));
  const open = new Set([...tabs.map(tab => tab.file.fileId), ...searches.map(search => search.id)]);
  const main = shown !== null && open.has(shown) ? shown : area.view.recent.findLast(id => open.has(id)) ?? tabs[0]?.file.fileId ?? searches[0]?.id ?? null;
  const parts = { tabs, searches, blanks: { main: area.blanks.main && !open.size, beside: false }, order: orderAfter(area.order, area.tabs, tabs, searches) };
  return { ...parts, view: focusSide({ shown: { main, beside: null }, focus: "main", current: "main", recent: area.view.recent.filter(id => open.has(id)) }, areaTabs(parts), "main") };
}

export interface AreaRecord extends Pick<DocumentArea, "tabs" | "searches" | "order"> {
  /** The tabs to show, the one last pressed at the end. */
  shown: readonly (string | null | undefined)[];
}

/** The tabs of a workspace as they were left. */
export function restoreArea({ tabs, searches, order, shown }: AreaRecord): DocumentArea {
  return shown.reduce((area, id) => id ? showInArea(area, id) : area, changeArea(EMPTY_DOCUMENT_AREA, { tabs, searches, order }));
}

export function useDocumentArea() {
  const [area, setArea] = useState(EMPTY_DOCUMENT_AREA);
  const areaRef = useRef(area);
  areaRef.current = area;
  const actions = useMemo(() => {
    const searchesWhere = (keep: (search: AreaSearch) => boolean) => (current: DocumentArea) =>
      current.searches.every(keep) ? current : changeArea(current, { searches: current.searches.filter(keep) });
    return {
      restore: (record: AreaRecord) => setArea(restoreArea(record)),
      setTabs: (action: SetStateAction<OpenTab[]>) => setArea(current => {
        const tabs = typeof action === "function" ? action(current.tabs) : action;
        return tabs === current.tabs ? current : changeArea(current, { tabs });
      }),
      setSearches: (searches: readonly AreaSearch[]) => setArea(current => changeArea(current, { searches })),
      setActiveTabId: (action: SetStateAction<string | null>) => setArea(current =>
        showInArea(current, typeof action === "function" ? action(currentTabId(current)) : action)),
      /** Without a side: the one last pressed when opening, both when closing. */
      setBlankTabOpen: (open: boolean, side?: SplitSide) => setArea(current => {
        const sides: SplitSide[] = side ? [side] : open ? [current.view.focus] : ["main", "beside"];
        return sides.every(item => current.blanks[item] === open) ? current
          : changeArea(current, { blanks: { ...current.blanks, ...Object.fromEntries(sides.map(item => [item, open])) } });
      }),
      showDocument: () => setArea(showDocumentInArea),
      showSearch: (id: string, side?: SplitSide) => setArea(current => showSearchInArea(current, id, side)),
      showSearchBeside: (id: string) => setArea(current => showSearchBesideInArea(current, id)),
      tuckSearch: (id: string) => setArea(current => tuckSearchInArea(current, id)),
      putSearchesAway: (side: SplitSide) => setArea(current => putSearchesAwayInArea(current, side)),
      closeSearches: (shouldClose: (search: AreaSearch) => boolean) => setArea(searchesWhere(search => !shouldClose(search))),
      /** A search opened for the split that the teacher has made their own stays once it ends. */
      claimSearches: (ids: readonly string[]) => setArea(current => current.searches.some(search => search.passing && ids.includes(search.id))
        ? { ...current, searches: current.searches.map(search => search.passing && ids.includes(search.id) ? { id: search.id, side: search.side } : search) } : current),
      joinSides: () => setArea(current => besideOpen(current) ? joinArea(current) : current),
      pressSide: (side: SplitSide) => setArea(current => {
        const view = focusSide(current.view, areaTabs(current), side);
        return view === current.view ? current : { ...current, view };
      }),
      moveTab: (id: string, side: SplitSide, beforeId?: string | null) => setArea(current => moveInArea(current, id, side, beforeId)),
      reorderTab: (key: string, beforeKey: string | null) => setArea(current => reorderInArea(current, key, beforeKey))
    };
  }, []);
  return useMemo(() => ({ area, areaRef, ...actions }), [area, actions]);
}
