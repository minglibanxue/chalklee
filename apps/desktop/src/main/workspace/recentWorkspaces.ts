import { stat } from "node:fs/promises";
import path from "node:path";
import type { RecentWorkspace } from "../../shared/contracts";

export const MAX_RECENT_WORKSPACES = 10;

/** The folder just opened goes first; each folder appears once. */
export function rememberRecentWorkspace(list: readonly string[], root: string): string[] {
  return [root, ...list.filter(item => item !== root)].slice(0, MAX_RECENT_WORKSPACES);
}

/** Taken off the list only; the folder itself is left alone. */
export function forgetRecentWorkspace(list: readonly string[], root: string): string[] {
  return list.filter(item => item !== root);
}

/** The saved state from before the list existed holds only the last workspace; it starts the list. */
export function parseRecentWorkspaces(state: { workspaceRoot?: unknown; recentWorkspaces?: unknown }): string[] {
  const saved = Array.isArray(state.recentWorkspaces)
    ? state.recentWorkspaces.filter((item): item is string => typeof item === "string" && path.isAbsolute(item))
    : typeof state.workspaceRoot === "string" ? [state.workspaceRoot] : [];
  return [...new Set(saved)].slice(0, MAX_RECENT_WORKSPACES);
}

/**
 * The folders that are there now. One that was moved or deleted, or sits on a drive or a cloud folder that is not
 * connected, is left out but stays remembered, so it comes back once it is reachable again.
 */
export async function availableRecentWorkspaces(list: readonly string[]): Promise<RecentWorkspace[]> {
  const present = await Promise.all(list.map(root => stat(root).then(entry => entry.isDirectory(), () => false)));
  return list.filter((_, index) => present[index]).map(root => ({ path: root, name: path.basename(root) || root }));
}
