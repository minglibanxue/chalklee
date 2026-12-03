import { useEffect, useMemo, useState } from "react";
import { isOriginalKind } from "../../../shared/document/kinds";
import type { WorkspaceDirectoryNode } from "../../../shared/contracts";
import { BUILT_IN_CONVERSION_STALL_MS, conversionActivity, conversionIsRunning, type ConversionTask } from "../../../shared/conversion/tasks";
import { findWorkspaceNode } from "./breadcrumbs";

const EMPTY_PATHS: ReadonlySet<string> = new Set();

/**
 * Visible tree rows whose file icon yields to a spinner: only conversions actively
 * running (never queued, stalled, ended, or proofreading). When a converted original
 * is hidden behind its ChalkLee and being converted again, the spinner goes on that
 * ChalkLee instead so the tree still shows it moving.
 */
export function convertingTreePaths(root: WorkspaceDirectoryNode | undefined, tasks: readonly ConversionTask[], now = Date.now()): ReadonlySet<string> {
  if (!root || !tasks.length) return EMPTY_PATHS;
  let paths: Set<string> | undefined;
  for (const task of tasks) {
    if (task.phase === "proofread" || !conversionIsRunning(task)) continue;
    if (conversionActivity(task, now)?.stalled) continue;
    const source = findWorkspaceNode(root, task.source.path);
    const hidden = source?.kind === "file" && isOriginalKind(source.extension) && Boolean(source.convertedTo?.length);
    const target = hidden ? task.into ?? task.result?.file.path ?? task.source.path : task.source.path;
    (paths ??= new Set()).add(target);
    // The answer file converted with it is being read as well.
    for (const entry of task.joined ?? []) paths.add(entry.source.path);
  }
  return paths ?? EMPTY_PATHS;
}

/**
 * Tracks converting tree rows without polling. Recomputes only when tasks or the
 * workspace tree change, or at the exact moment a quiet built-in run becomes stalled.
 */
export function useConvertingTreePaths(root: WorkspaceDirectoryNode | undefined, tasks: readonly ConversionTask[]): ReadonlySet<string> {
  const [stallTick, setStallTick] = useState(0);
  const paths = useMemo(() => convertingTreePaths(root, tasks, Date.now()), [root, tasks, stallTick]);
  useEffect(() => {
    if (!root || !paths.size) return;
    const now = Date.now();
    let nextWait: number | undefined;
    for (const task of tasks) {
      if (task.phase === "proofread" || task.agent || !["preparing", "running"].includes(task.status)) continue;
      const wait = task.updatedAt + BUILT_IN_CONVERSION_STALL_MS - now;
      if (wait > 0 && (nextWait === undefined || wait < nextWait)) nextWait = wait;
    }
    if (nextWait === undefined) return;
    const timer = window.setTimeout(() => setStallTick(value => value + 1), nextWait + 50);
    return () => window.clearTimeout(timer);
  }, [root, tasks, paths]);
  return paths;
}
