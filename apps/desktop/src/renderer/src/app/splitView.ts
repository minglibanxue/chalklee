/** The document area in two: each side keeps its own tabs. The beside side is open while it holds any tab. */
export type SplitSide = "main" | "beside";

export interface SplitTab {
  id: string;
  side: SplitSide;
  /** A document that can be written in; an original, a search or an empty tab cannot. */
  editable: boolean;
  /** A search or an empty tab, opened over what its side shows for a while. */
  passing?: boolean;
}

export interface SplitView {
  shown: Record<SplitSide, string | null>;
  /** The side last pressed: files open there. */
  focus: SplitSide;
  /** The side whose document the toolbar, the properties and insertions work on. */
  current: SplitSide;
  /** What each side showed before the searches and empty tabs over it, and shows again once they close. */
  behind?: Partial<Record<SplitSide, string>>;
}

export const EMPTY_SPLIT_VIEW: SplitView = { shown: { main: null, beside: null }, focus: "main", current: "main" };

export function otherSide(side: SplitSide): SplitSide {
  return side === "main" ? "beside" : "main";
}

/** Pressing an original or a search keeps the document being written current, so what is picked there still lands in it. */
function currentSide(shown: SplitView["shown"], focus: SplitSide, tabs: readonly SplitTab[]): SplitSide {
  const editable = (side: SplitSide) => tabs.some(tab => tab.id === shown[side] && tab.side === side && tab.editable);
  return !editable(focus) && editable(otherSide(focus)) ? otherSide(focus) : focus;
}

function sameView(a: SplitView, b: SplitView): boolean {
  return a.shown.main === b.shown.main && a.shown.beside === b.shown.beside && a.focus === b.focus && a.current === b.current;
}

export function focusSide(view: SplitView, tabs: readonly SplitTab[], side: SplitSide): SplitView {
  const focus = view.shown[side] === null && view.shown[otherSide(side)] !== null ? otherSide(side) : side;
  const next = { ...view, focus, current: currentSide(view.shown, focus, tabs) };
  return sameView(view, next) ? view : next;
}

/** Shows a tab on the side that holds it and takes that side up. */
export function showTab(view: SplitView, tabs: readonly SplitTab[], id: string): SplitView {
  const tab = tabs.find(item => item.id === id);
  if (!tab) return view;
  const under = tabs.find(item => item.id === view.shown[tab.side] && item.side === tab.side);
  const behind = tab.passing && under && !under.passing ? { ...view.behind, [tab.side]: under.id } : view.behind;
  const next = focusSide({ ...view, shown: { ...view.shown, [tab.side]: id }, ...(behind ? { behind } : {}) }, tabs, tab.side);
  return sameView(view, next) ? view : next;
}

/** The tab that takes a closing one's place: the next one on its side, or the one before when it was last. */
export function tabAfterClosing(tabs: readonly SplitTab[], closing: ReadonlySet<string>, id: string): string | null {
  const tab = tabs.find(item => item.id === id);
  if (!tab) return null;
  const side = tabs.filter(item => item.side === tab.side);
  const index = side.findIndex(item => item.id === id);
  const stays = (item: SplitTab) => !closing.has(item.id);
  return (side.slice(index + 1).find(stays) ?? side.slice(0, index).findLast(stays))?.id ?? null;
}

/**
 * Closes tabs. A side left with none gives its room back: what remains beside moves to the main side,
 * unless only searches remain there, which have no use without a document next to them.
 */
export function closeSplitTabs<T extends SplitTab>(view: SplitView, tabs: readonly T[], closing: ReadonlySet<string>, canStandAlone: (tab: T) => boolean): { view: SplitView; tabs: T[] } {
  const shown = { ...view.shown };
  for (const side of ["main", "beside"] as const) {
    const id = shown[side];
    if (id !== null && closing.has(id)) shown[side] = tabAfterClosing(tabs, closing, id);
  }
  let left = tabs.filter(tab => !closing.has(tab.id));
  if (!left.some(tab => tab.side === "main" && canStandAlone(tab)) && left.some(canStandAlone)) {
    const documents = left.filter(canStandAlone), searches = left.filter(tab => !canStandAlone(tab));
    const kept = (among: readonly T[]) => (among.find(tab => tab.id === shown.main || tab.id === shown.beside) ?? among[0])?.id ?? null;
    shown.main = kept(documents);
    shown.beside = kept(searches);
    left = left.map(tab => ({ ...tab, side: canStandAlone(tab) ? "main" : "beside" }));
  }
  return { tabs: left, view: focusSide({ ...view, shown }, left, shown[view.focus] === null ? otherSide(view.focus) : view.focus) };
}

/** Moves a tab to a side, before another tab there or at its end, and shows it. */
export function moveTabToSide<T extends SplitTab>(view: SplitView, tabs: readonly T[], id: string, side: SplitSide, beforeId: string | null = null): { view: SplitView; tabs: T[] } {
  const tab = tabs.find(item => item.id === id);
  if (!tab || tab.side === side) return { view, tabs: [...tabs] };
  const from = tab.side;
  const shown = { ...view.shown, [side]: id };
  if (shown[from] === id) shown[from] = tabAfterClosing(tabs, new Set([id]), id);
  const moved = { ...tab, side };
  const rest = tabs.filter(item => item.id !== id);
  const at = beforeId === null ? -1 : rest.findIndex(item => item.id === beforeId && item.side === side);
  const next = at < 0 ? [...rest, moved] : rest.toSpliced(at, 0, moved);
  return { tabs: next, view: focusSide({ ...view, shown }, next, side) };
}
