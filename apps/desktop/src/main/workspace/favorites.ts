import { randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { workspaceStorageDirectory } from "./storage";

/**
 * Folders and files the teacher keeps in 收藏夹 above the tree, stored with the workspace as
 * `.chalklee/favorites.json` so they come along to another computer that opens the same folder. Paths are relative to
 * the workspace and follow renames and moves made in the app; one moved elsewhere stays stored, and shows again once it is back.
 */
const FILE = "favorites.json";
const MAX_FAVORITES = 500;

/** Each workspace's changes run one after another, so two quick clicks cannot overwrite each other. */
const queues = new Map<string, Promise<unknown>>();

function serialized<T>(root: string, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(root) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(run);
  queues.set(root, next);
  void next.finally(() => { if (queues.get(root) === next) queues.delete(root); }).catch(() => undefined);
  return next;
}

/** A workspace path as stored: relative, with forward slashes; null for the workspace itself, its storage or outside it. */
function storedPath(root: string, entry: string): string | null {
  const relative = path.relative(root, entry);
  if (!relative || path.isAbsolute(relative)) return null;
  const parts = relative.split(path.sep);
  if (parts[0] === ".." || parts[0] === ".chalklee" || parts.some(part => !part || part === "." || part === "..")) return null;
  return parts.join("/");
}

const absolutePath = (root: string, stored: string) => path.join(root, ...stored.split("/"));

async function readStored(root: string): Promise<string[]> {
  try {
    const file = path.join(await workspaceStorageDirectory(root, [], false), FILE);
    const value = JSON.parse(await readFile(file, "utf8")) as { paths?: unknown };
    if (!Array.isArray(value.paths)) return [];
    const valid = value.paths.filter((item): item is string => typeof item === "string" && storedPath(root, absolutePath(root, item)) === item);
    return [...new Set(valid)].slice(0, MAX_FAVORITES);
  } catch (error) {
    // A missing or damaged list starts empty rather than keeping the tree from opening.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) console.warn("[workspace:favorites]", error);
    return [];
  }
}

async function writeStored(root: string, paths: readonly string[]): Promise<void> {
  const directory = await workspaceStorageDirectory(root, [], true), target = path.join(directory, FILE);
  const temporary = `${target}.${randomUUID()}.next`;
  await writeFile(temporary, `${JSON.stringify({ paths }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await rename(temporary, target);
}

/** Changes the stored list and returns it as absolute paths; the file is written only when something changed. */
function update(root: string, change: (paths: string[]) => string[]): Promise<string[]> {
  return serialized(root, async () => {
    const current = await readStored(root);
    const next = [...new Set(change([...current]))].slice(0, MAX_FAVORITES);
    if (next.length !== current.length || next.some((item, index) => item !== current[index])) await writeStored(root, next);
    return next.map(item => absolutePath(root, item));
  });
}

export async function listFavorites(root: string): Promise<string[]> {
  return (await serialized(root, () => readStored(root))).map(item => absolutePath(root, item));
}

/** Adds entries, keeping those already there, or removes them; removing works on entries that are gone too. */
export function setFavorites(root: string, entries: readonly string[], favorite: boolean): Promise<string[]> {
  const stored = entries.map(entry => storedPath(root, entry)).filter((item): item is string => item !== null);
  return update(root, paths => favorite ? [...paths, ...stored] : paths.filter(item => !stored.includes(item)));
}

/** A favorite, or one inside a folder, renamed or moved in the app stays a favorite. */
export function relocateFavorites(root: string, from: string, to: string): Promise<string[]> {
  const source = storedPath(root, from), target = storedPath(root, to);
  return update(root, paths => source === null || target === null ? paths
    : paths.map(item => item === source ? target : item.startsWith(`${source}/`) ? target + item.slice(source.length) : item));
}

/** What the teacher moved to the trash in the app, and everything inside it, leaves the list. */
export function dropFavorites(root: string, entry: string): Promise<string[]> {
  const source = storedPath(root, entry);
  return update(root, paths => source === null ? paths : paths.filter(item => item !== source && !item.startsWith(`${source}/`)));
}
