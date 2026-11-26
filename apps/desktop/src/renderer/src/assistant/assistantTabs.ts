import type { AssistantConversationSummary } from "../../../shared/agent/assistant";

export interface AssistantTab {
  /** Local tab identifier, kept stable while an empty tab sends its first message. */
  tabId: string;
  /** Backed conversation id in the main process, or null for an unsent new conversation. */
  conversationId: string | null;
  /** Fallback title before the full conversation is loaded or while unsent. */
  title: string;
}

export interface AssistantTabsState {
  root: string | null;
  tabs: AssistantTab[];
  activeTabId: string;
}

export const MAX_SAVED_ASSISTANT_TABS = 10;
export const NEW_ASSISTANT_TAB_TITLE = "新对话";

const CONVERSATION_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const storageKey = (root: string) => `chalklee.assistant.tabs:${root}`;

export function createAssistantTab(
  conversationId: string | null = null,
  title: string = NEW_ASSISTANT_TAB_TITLE,
  id: () => string = () => crypto.randomUUID()
): AssistantTab {
  return { tabId: id(), conversationId, title: title.trim() || NEW_ASSISTANT_TAB_TITLE };
}

export function createInitialAssistantTabs(
  root: string | null,
  id: () => string = () => crypto.randomUUID()
): AssistantTabsState {
  const tab = createAssistantTab(null, NEW_ASSISTANT_TAB_TITLE, id);
  return { root, tabs: [tab], activeTabId: tab.tabId };
}

export function activeAssistantTab(state: AssistantTabsState): AssistantTab {
  return state.tabs.find(tab => tab.tabId === state.activeTabId) ?? state.tabs[0];
}

/** Opens an empty tab, or switches to the existing empty tab so empty tabs never pile up. */
export function newAssistantTab(
  state: AssistantTabsState,
  id: () => string = () => crypto.randomUUID()
): AssistantTabsState {
  const existing = state.tabs.find(tab => tab.conversationId === null);
  if (existing) return existing.tabId === state.activeTabId ? state : { ...state, activeTabId: existing.tabId };
  const fresh = createAssistantTab(null, NEW_ASSISTANT_TAB_TITLE, id);
  return { ...state, tabs: [...state.tabs, fresh], activeTabId: fresh.tabId };
}

/**
 * Opens a conversation from history: switches to it if already open; otherwise replaces the
 * current tab when it is idle, or opens a new tab when the current tab is running or waiting.
 */
export function openAssistantTab(
  state: AssistantTabsState,
  conversationId: string,
  title: string,
  isBusy: (tab: AssistantTab) => boolean,
  id: () => string = () => crypto.randomUUID()
): AssistantTabsState {
  const label = title.trim() || NEW_ASSISTANT_TAB_TITLE;
  const existing = state.tabs.find(tab => tab.conversationId === conversationId);
  if (existing) {
    const tabs = existing.title === label ? state.tabs : state.tabs.map(tab => tab.tabId === existing.tabId ? { ...tab, title: label } : tab);
    return tabs === state.tabs && existing.tabId === state.activeTabId ? state : { ...state, tabs, activeTabId: existing.tabId };
  }
  const current = activeAssistantTab(state);
  const next = createAssistantTab(conversationId, label, id);
  if (!current || isBusy(current)) {
    return { ...state, tabs: [...state.tabs, next], activeTabId: next.tabId };
  }
  return {
    ...state,
    tabs: state.tabs.map(tab => tab.tabId === current.tabId ? next : tab),
    activeTabId: next.tabId
  };
}

/**
 * Ensures a conversation (e.g. one waiting for approval after its tab was closed) is open in a tab
 * and focused, replacing a sole untouched empty tab instead of leaving it dangling.
 */
export function ensureAssistantTab(
  state: AssistantTabsState,
  conversationId: string,
  title: string,
  id: () => string = () => crypto.randomUUID()
): AssistantTabsState {
  const label = title.trim() || NEW_ASSISTANT_TAB_TITLE;
  const existing = state.tabs.find(tab => tab.conversationId === conversationId);
  if (existing) {
    const tabs = existing.title === label ? state.tabs : state.tabs.map(tab => tab.tabId === existing.tabId ? { ...tab, title: label } : tab);
    return tabs === state.tabs && existing.tabId === state.activeTabId ? state : { ...state, tabs, activeTabId: existing.tabId };
  }
  const next = createAssistantTab(conversationId, label, id);
  if (state.tabs.length === 1 && state.tabs[0].conversationId === null) {
    return { ...state, tabs: [next], activeTabId: next.tabId };
  }
  return { ...state, tabs: [...state.tabs, next], activeTabId: next.tabId };
}

/**
 * Closes a tab without deleting or stopping its conversation. Closing the active tab moves focus
 * to its right neighbour (or the last remaining tab); closing the last tab returns to the greeting page.
 */
export function closeAssistantTab(
  state: AssistantTabsState,
  tabId: string,
  id: () => string = () => crypto.randomUUID()
): AssistantTabsState {
  const index = state.tabs.findIndex(tab => tab.tabId === tabId);
  if (index < 0) return state;
  const remaining = state.tabs.filter(tab => tab.tabId !== tabId);
  if (!remaining.length) {
    const fresh = createAssistantTab(null, NEW_ASSISTANT_TAB_TITLE, id);
    return { ...state, tabs: [fresh], activeTabId: fresh.tabId };
  }
  if (state.activeTabId !== tabId) return { ...state, tabs: remaining };
  const next = remaining[Math.min(index, remaining.length - 1)];
  return { ...state, tabs: remaining, activeTabId: next.tabId };
}

/** Removes any tab showing a deleted conversation. */
export function removeConversationTab(
  state: AssistantTabsState,
  conversationId: string,
  id: () => string = () => crypto.randomUUID()
): AssistantTabsState {
  const target = state.tabs.find(tab => tab.conversationId === conversationId);
  return target ? closeAssistantTab(state, target.tabId, id) : state;
}

/**
 * Picks a fresh tab for a request initiated elsewhere in the window (question menu, empty answer/analysis,
 * image OCR, style panel): uses the current tab when it is an untouched empty "新对话", otherwise switches
 * to an existing untouched empty tab or opens a new one so existing conversations and drafts stay intact.
 */
export function targetTabForExternalRequest(
  state: AssistantTabsState,
  hasDraft: (tab: AssistantTab) => boolean = () => false,
  id: () => string = () => crypto.randomUUID()
): AssistantTabsState {
  const current = activeAssistantTab(state);
  if (current && current.conversationId === null && !hasDraft(current)) return state;
  const reusable = state.tabs.find(tab => tab.conversationId === null && !hasDraft(tab));
  if (reusable) return { ...state, activeTabId: reusable.tabId };
  const fresh = createAssistantTab(null, NEW_ASSISTANT_TAB_TITLE, id);
  return { ...state, tabs: [...state.tabs, fresh], activeTabId: fresh.tabId };
}

/** Binds a newly created conversation id to an empty tab without changing its tabId. */
export function bindAssistantTabConversation(
  state: AssistantTabsState,
  tabId: string,
  conversationId: string,
  title: string
): AssistantTabsState {
  const label = title.trim() || NEW_ASSISTANT_TAB_TITLE;
  let changed = false;
  const tabs = state.tabs.map(tab => {
    if (tab.tabId !== tabId) return tab;
    if (tab.conversationId === conversationId && tab.title === label) return tab;
    changed = true;
    return { ...tab, conversationId, title: label };
  });
  return changed ? { ...state, tabs } : state;
}

/** Syncs tab titles from the workspace's conversation summaries and drops tabs whose conversations no longer exist. */
export function reconcileAssistantTabs(
  state: AssistantTabsState,
  summaries: readonly AssistantConversationSummary[],
  keepIds: ReadonlySet<string>,
  pruneMissing: boolean,
  id: () => string = () => crypto.randomUUID()
): AssistantTabsState {
  const byId = new Map(summaries.map(item => [item.id, item]));
  let changed = false;
  const kept: AssistantTab[] = [];
  for (const tab of state.tabs) {
    if (!tab.conversationId) { kept.push(tab); continue; }
    const summary = byId.get(tab.conversationId);
    if (!summary) {
      if (pruneMissing && !keepIds.has(tab.conversationId)) { changed = true; continue; }
      kept.push(tab);
      continue;
    }
    const title = summary.title.trim() || NEW_ASSISTANT_TAB_TITLE;
    if (tab.title !== title) { changed = true; kept.push({ ...tab, title }); }
    else kept.push(tab);
  }
  if (!changed) return state;
  if (!kept.length) {
    const fresh = createAssistantTab(null, NEW_ASSISTANT_TAB_TITLE, id);
    return { ...state, tabs: [fresh], activeTabId: fresh.tabId };
  }
  const activeTabId = kept.some(tab => tab.tabId === state.activeTabId) ? state.activeTabId : kept[0].tabId;
  return { ...state, tabs: kept, activeTabId };
}

/** Loads this workspace's open assistant tabs from local storage (up to the 10 most recent). */
export function loadAssistantTabs(
  root: string | null,
  id: () => string = () => crypto.randomUUID()
): AssistantTabsState {
  if (!root) return createInitialAssistantTabs(null, id);
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(root)) ?? "null") as { tabs?: unknown; active?: unknown } | null;
    const seen = new Set<string>();
    const conversationIds = (Array.isArray(parsed?.tabs) ? parsed.tabs : [])
      .filter((value): value is string => typeof value === "string" && CONVERSATION_ID.test(value) && !seen.has(value) && (seen.add(value), true))
      .slice(-MAX_SAVED_ASSISTANT_TABS);
    if (!conversationIds.length) return createInitialAssistantTabs(root, id);
    const tabs = conversationIds.map(conversationId => createAssistantTab(conversationId, NEW_ASSISTANT_TAB_TITLE, id));
    const activeConversation = typeof parsed?.active === "string" ? parsed.active : parsed?.active === null ? null : undefined;
    if (activeConversation === null) {
      const empty = createAssistantTab(null, NEW_ASSISTANT_TAB_TITLE, id);
      return { root, tabs: [...tabs.slice(-(MAX_SAVED_ASSISTANT_TABS - 1)), empty], activeTabId: empty.tabId };
    }
    const activeTab = tabs.find(tab => tab.conversationId === activeConversation) ?? tabs.at(-1)!;
    return { root, tabs, activeTabId: activeTab.tabId };
  } catch {
    return createInitialAssistantTabs(root, id);
  }
}

/** Persists up to 10 most recent backed conversation tabs per workspace, keeping the active tab in range. */
export function saveAssistantTabs(state: AssistantTabsState): void {
  if (!state.root) return;
  const active = activeAssistantTab(state);
  const backed = state.tabs.flatMap(tab => tab.conversationId ? [tab.conversationId] : []);
  let saved = backed.slice(-MAX_SAVED_ASSISTANT_TABS);
  if (active?.conversationId && !saved.includes(active.conversationId)) {
    saved = [active.conversationId, ...saved.slice(-(MAX_SAVED_ASSISTANT_TABS - 1))];
  }
  const record = { tabs: saved, active: active?.conversationId ?? null };
  try { localStorage.setItem(storageKey(state.root), JSON.stringify(record)); } catch { /* Tabs restore only when storage is available. */ }
}
