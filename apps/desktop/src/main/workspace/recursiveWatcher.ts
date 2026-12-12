import { lstatSync, readdirSync, realpathSync, watch } from "node:fs";
import path from "node:path";
import { documentKind, isGoneTreeEntry, isIgnoredName } from "./treeEntries";
import type { WorkspaceWatchMessage } from "./watcher";

const WRITE_SETTLE_MS = 220;

// Directory events need only their kind. Keep the file fields required to detect replacements and edits.
type WatchedFile = { dev: number; ino: number; mtimeMs: number; ctimeMs: number; size: number };
type WatchedEntry = WatchedFile | "directory";

function readEntry(file: string): WatchedEntry | undefined {
  try {
    const stats = lstatSync(file);
    if (stats.isDirectory()) return "directory";
    if (stats.isFile() && documentKind(file)) {
      const { dev, ino, mtimeMs, ctimeMs, size } = stats;
      return { dev, ino, mtimeMs, ctimeMs, size };
    }
  } catch (error) { if (!isGoneTreeEntry(error)) throw error; }
}

function readTree(root: string): Map<string, WatchedEntry> {
  const entries = new Map<string, WatchedEntry>();
  // Retain only relative names. A long workspace prefix would otherwise
  // survive in every file key, twice while a subtree move is reconciled.
  const pending = [""];
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  while (pending.length) {
    const name = pending.pop()!;
    const file = name ? prefix + name : root;
    const stats = readEntry(file);
    if (!stats) continue;
    entries.set(name, stats);
    if (stats !== "directory") continue;
    try {
      for (const child of readdirSync(file, { withFileTypes: true })) {
        if (!isIgnoredName(child.name) && (child.isDirectory() || (child.isFile() && documentKind(child.name)))) {
          pending.push(name ? name + path.sep + child.name : child.name);
        }
      }
    } catch (error) { if (!isGoneTreeEntry(error)) throw error; }
  }
  return entries;
}

/** Recursive fs.watch uses one FSEvents stream on macOS, and one directory handle on Windows, for the entire workspace. */
export function watchRecursiveWorkspace(root: string, report: (message: WorkspaceWatchMessage) => void, failed: (error: unknown) => void) {
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let entries: Map<string, WatchedEntry>;
  const watcher = watch(root, { recursive: true }, (_event, filename) => {
    const file = filename ? path.resolve(root, filename) : root;
    const relative = path.relative(root, file);
    if (path.isAbsolute(relative) || relative.split(path.sep).some(isIgnoredName)) return;
    pending.add(relative);
    clearTimeout(timer);
    timer = setTimeout(flush, WRITE_SETTLE_MS);
  });
  try { entries = readTree(root); }
  catch (error) { watcher.close(); throw error; }
  watcher.on("error", failed);

  function compare(name: string, before?: WatchedEntry, after?: WatchedEntry) {
    if (before === "directory" && after !== "directory") report({ kind: "directory-removed", path: path.join(root, name) });
    const previous = before === "directory" ? undefined : before;
    const current = after === "directory" ? undefined : after;
    if (previous && !current) report({ kind: "removed", path: path.join(root, name) });
    if (after === "directory" && before !== "directory") report({ kind: "directory-added", path: path.join(root, name) });
    if (current && (!previous || previous.ino !== current.ino || previous.dev !== current.dev
        || previous.mtimeMs !== current.mtimeMs || previous.ctimeMs !== current.ctimeMs || previous.size !== current.size)) {
      report({ kind: previous ? "changed" : "added", path: path.join(root, name), stats: { mtimeMs: current.mtimeMs, size: current.size } });
    }
  }

  function flush() {
    timer = undefined;
    let rescan = false;
    const updates = new Map<string, WatchedEntry | undefined>();
    for (const name of pending) {
      const file = path.join(root, name);
      try {
        // Paths from a moved or replaced parent are reconciled against the real directory tree.
        if (!name || entries.get(name) === "directory" || realpathSync(path.dirname(file)) !== path.dirname(file)) {
          rescan = true;
          break;
        }
        const stats = readEntry(file);
        if (stats === "directory") { rescan = true; break; }
        updates.set(name, stats);
      } catch (error) {
        if (isGoneTreeEntry(error)) { rescan = true; break; }
        report({ error: String(error) });
      }
    }
    pending.clear();
    if (rescan) {
      try {
        const current = readTree(root);
        for (const [name, before] of entries) compare(name, before, current.get(name));
        for (const [name, after] of current) if (!entries.has(name)) compare(name, undefined, after);
        entries = current;
      } catch (error) { report({ error: String(error) }); }
      return;
    }
    for (const [name, after] of updates) {
      compare(name, entries.get(name), after);
      if (after) entries.set(name, after);
      else entries.delete(name);
    }
  }

  return {
    close() {
      clearTimeout(timer);
      watcher.close();
    }
  };
}
