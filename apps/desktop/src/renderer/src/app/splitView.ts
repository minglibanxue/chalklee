/** The document area in two: each side keeps its own tabs. The beside side is open while it holds any tab. */
export type SplitSide = "main" | "beside";

export interface SplitTab {
  id: string;
  side: SplitSide;
  /** Left out for a document. */
  kind?: "search" | "blank";
  /** A document that can be written in; an original, a search or an empty tab cannot. */
  editable: boolean;
}

export interface SplitView {
  shown: Record<SplitSide, string | null>;
  /** The side last pressed: files open there. */
  focus: SplitSide;
  /** The side whose document the toolbar, the properties and insertions work on. */
  current: SplitSide;
  /** Tabs in the order they were last shown, on either side, the latest at the end. */
  recent: readonly string[];
}

export const EMPTY_SPLIT_VIEW: SplitView = { shown: { main: null, beside: null }, focus: "main", current: "main", recent: [] };

export function otherSide(side: SplitSide): SplitSide {
  return side === "main" ? "beside" : "main";
}

/** Pressing an original or a search keeps the document being written current, so what is picked there still lands in it. */
function currentSide(shown: SplitView["shown"], focus: SplitSide, tabs: readonly SplitTab[]): SplitSide {
  const editable = (side: SplitSide) => tabs.some(tab => tab.id === shown[side] && tab.side === side && tab.editable);
  return !editable(focus) && editable(otherSide(focus)) ? otherSide(focus) : focus;
}

function sameView(a: SplitView, b: SplitView): boolean {
  return a.shown.main === b.shown.main && a.shown.beside === b.shown.beside && a.focus === b.focus && a.current === b.current
    && a.recent.length === b.recent.length && a.recent.every((id, index) => id === b.recent[index]);
}

export function focusSide(view: SplitView, tabs: readonly SplitTab[], side: SplitSide): SplitView {
  const focus = view.shown[side] === null && view.shown[otherSide(side)] !== null ? otherSide(side) : side;
  const front = view.shown[focus];
  const recent = front === null || view.recent.at(-1) === front ? view.recent : [...view.recent.filter(id => id !== front), front];
  const next = { ...view, focus, current: currentSide(view.shown, focus, tabs), recent };
  return sameView(view, next) ? view : next;
}

/** Shows a tab on the side that holds it and takes that side up. */
export function showTab(view: SplitView, tabs: readonly SplitTab[], id: string): SplitView {
  const tab = tabs.find(item => item.id === id);
  if (!tab) return view;
  const next = focusSide({ ...view, shown: { ...view.shown, [tab.side]: id } }, tabs, tab.side);
  return sameView(view, next) ? view : next;
}

/**
 * The tab that takes the place of one closing or moved away. A document gives way to the next one on its side, or the
 * one before when it was last; a search or an empty tab to what its side showed before it.
 */
export function tabAfterClosing(tabs: readonly SplitTab[], closing: ReadonlySet<string>, id: string, recent: readonly string[] = []): string | null {
  const tab = tabs.find(item => item.id === id);
  if (!tab) return null;
  const side = tabs.filter(item => item.side === tab.side);
  const index = side.findIndex(item => item.id === id);
  const stays = (item: SplitTab) => item.id !== id && !closing.has(item.id);
  const neighbour = (wanted: (item: SplitTab) => boolean) => side.slice(index + 1).find(wanted) ?? side.slice(0, index).findLast(wanted);
  const before = recent.findLast(last => side.some(item => item.id === last && stays(item)));
  return (tab.kind ? before : neighbour(item => stays(item) && !item.kind)?.id ?? before) ?? neighbour(stays)?.id ?? null;
}

/** Closes tabs. A side left with none gives its room back: what remains beside moves to the main side. */
export function closeSplitTabs<T extends SplitTab>(view: SplitView, tabs: readonly T[], closing: ReadonlySet<string>): { view: SplitView; tabs: T[] } {
  const shown = { ...view.shown };
  for (const side of ["main", "beside"] as const) {
    const id = shown[side];
    if (id !== null && closing.has(id)) shown[side] = tabAfterClosing(tabs, closing, id, view.recent);
  }
  let left = tabs.filter(tab => !closing.has(tab.id));
  if (left.length && left.every(tab => tab.side === "beside")) {
    shown.main = shown.beside ?? left[0].id;
    shown.beside = null;
    left = left.map(tab => ({ ...tab, side: "main" }));
  }
  const recent = view.recent.filter(id => left.some(tab => tab.id === id));
  return { tabs: left, view: focusSide({ ...view, shown, recent: recent.length === view.recent.length ? view.recent : recent }, left, shown[view.focus] === null ? otherSide(view.focus) : view.focus) };
}

/** Moves a tab to a side, before another tab there or at its end, and shows it. */
export function moveTabToSide<T extends SplitTab>(view: SplitView, tabs: readonly T[], id: string, side: SplitSide, beforeId: string | null = null): { view: SplitView; tabs: T[] } {
  const tab = tabs.find(item => item.id === id);
  if (!tab || tab.side === side) return { view, tabs: [...tabs] };
  const from = tab.side;
  const shown = { ...view.shown, [side]: id };
  if (shown[from] === id) shown[from] = tabAfterClosing(tabs, new Set([id]), id, view.recent);
  const moved = { ...tab, side };
  const rest = tabs.filter(item => item.id !== id);
  const at = beforeId === null ? -1 : rest.findIndex(item => item.id === beforeId && item.side === side);
  const next = at < 0 ? [...rest, moved] : rest.toSpliced(at, 0, moved);
  return { tabs: next, view: focusSide({ ...view, shown }, next, side) };
}
