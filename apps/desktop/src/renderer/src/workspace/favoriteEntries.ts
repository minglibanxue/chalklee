import type { WorkspaceDirectoryNode, WorkspaceNode } from "../../../shared/contracts";
import { workspacePathContains } from "../../../shared/workspace/paths";
import { sortWorkspaceSiblings, type WorkspaceTreeSort } from "./sorting";

export interface WorkspaceFavorite {
  node: WorkspaceNode;
  /** The folder it is in, shown only to tell apart favorites of the same name. */
  place?: string;
  /** Where it is in the workspace, for the tooltip. */
  relative: string;
}

const separated = (value: string) => value.replaceAll("\\", "/");

/**
 * The favorites still in the workspace, in the order the tree lists them, so those in the same folder sit together.
 * Only the folders that lead to a favorite are walked, which keeps a large tree cheap. One renamed, moved or deleted
 * outside the app is left out, and shows again once it is back.
 */
export function workspaceFavoriteEntries(root: WorkspaceDirectoryNode, paths: readonly string[], sort: WorkspaceTreeSort): WorkspaceFavorite[] {
  if (!paths.length) return [];
  const wanted = new Set(paths);
  const found: WorkspaceNode[] = [];
  const visit = (nodes: WorkspaceNode[]) => {
    for (const node of sortWorkspaceSiblings(nodes, sort)) {
      if (wanted.has(node.path)) found.push(node);
      if (node.kind === "directory" && paths.some(path => path !== node.path && workspacePathContains(node.path, path))) visit(node.children);
    }
  };
  visit(root.children);

  const base = separated(root.path).replace(/\/$/, "");
  const entries = found.map(node => ({ node, relative: separated(node.path).slice(base.length + 1) }));
  // Favorites of the same name show as many of the folders above them as it takes to tell them apart.
  const groups = new Map<string, typeof entries>();
  for (const entry of entries) groups.set(entry.node.name, [...(groups.get(entry.node.name) ?? []), entry]);
  return entries.map(entry => {
    const same = groups.get(entry.node.name)!;
    if (same.length < 2) return entry;
    const folders = (item: typeof entry) => item.relative.split("/").slice(0, -1);
    const longest = Math.max(...same.map(item => folders(item).length));
    let depth = 1;
    const label = (item: typeof entry, count: number) => folders(item).slice(-count).join("/") || root.name;
    while (depth < longest && new Set(same.map(item => label(item, depth))).size < same.length) depth += 1;
    return { ...entry, place: label(entry, depth) };
  });
}
