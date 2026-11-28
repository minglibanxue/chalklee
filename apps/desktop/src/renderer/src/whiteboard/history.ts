import type { WhiteboardPage } from "../../../shared/whiteboard/types";

export interface WhiteboardHistoryState {
  past: WhiteboardPage[][];
  future: WhiteboardPage[][];
}

const MAX_HISTORY = 80;

export function clonePages(pages: readonly WhiteboardPage[]): WhiteboardPage[] {
  return JSON.parse(JSON.stringify(pages)) as WhiteboardPage[];
}

export function createWhiteboardHistory(): WhiteboardHistoryState {
  return { past: [], future: [] };
}

export function pushWhiteboardHistory(history: WhiteboardHistoryState, previousPages: readonly WhiteboardPage[]): WhiteboardHistoryState {
  const past = [...history.past, clonePages(previousPages)];
  if (past.length > MAX_HISTORY) past.shift();
  return { past, future: [] };
}

export function undoWhiteboardHistory(
  history: WhiteboardHistoryState,
  currentPages: readonly WhiteboardPage[]
): { history: WhiteboardHistoryState; pages: WhiteboardPage[] } | null {
  if (!history.past.length) return null;
  const past = history.past.slice(0, -1);
  const restored = history.past[history.past.length - 1];
  return {
    history: { past, future: [clonePages(currentPages), ...history.future].slice(0, MAX_HISTORY) },
    pages: clonePages(restored)
  };
}

export function redoWhiteboardHistory(
  history: WhiteboardHistoryState,
  currentPages: readonly WhiteboardPage[]
): { history: WhiteboardHistoryState; pages: WhiteboardPage[] } | null {
  if (!history.future.length) return null;
  const [restored, ...future] = history.future;
  return {
    history: { past: [...history.past, clonePages(currentPages)].slice(-MAX_HISTORY), future },
    pages: clonePages(restored)
  };
}
