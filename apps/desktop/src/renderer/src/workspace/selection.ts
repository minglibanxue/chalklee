import type { WorkspaceNode } from "../../../shared/contracts";

export interface VisibleTreeEntry {
  node: WorkspaceNode;
  index: number;
  parentPath: string;
}

/** The rows the tree shows, top to bottom: what a Shift-click range runs over and what a selection may keep. */
export function visibleTreeEntries(
  nodes: WorkspaceNode[],
  rootPath: string,
  expanded: ReadonlySet<string>,
  forceExpanded: boolean,
  listChildren: (children: WorkspaceNode[]) => WorkspaceNode[]
): { rows: WorkspaceNode[]; byPath: Pick<Map<string, VisibleTreeEntry>, "get" | "has"> } {
  const rows: WorkspaceNode[] = [], entries = new Map<string, VisibleTreeEntry>();
  // Folder clicks need only the directory positions. Delay the file index
  // until a file is selected, dragged or used as a drop target.
  const files: { start: number; end: number; parentPath: string }[] = [];
  function visit(children: readonly WorkspaceNode[], parentPath: string) {
    let start = -1;
    for (const node of children) {
      if (node.kind === "file") {
        if (start < 0) start = rows.length;
        rows.push(node);
        continue;
      }
      if (start >= 0) { files.push({ start, end: rows.length, parentPath }); start = -1; }
      entries.set(node.path, { node, parentPath, index: rows.length });
      rows.push(node);
      if (forceExpanded || expanded.has(node.path)) visit(listChildren(node.children), node.path);
    }
    if (start >= 0) files.push({ start, end: rows.length, parentPath });
  }
  visit(nodes, rootPath);
  function get(path: string) {
    if (files.length && !entries.has(path)) {
      for (const { start, end, parentPath } of files) {
        for (let index = start; index < end; index++) {
          const node = rows[index];
          entries.set(node.path, { node, index, parentPath });
        }
      }
      files.length = 0;
    }
    return entries.get(path);
  }
  return { rows, byPath: { get, has: path => get(path) !== undefined } };
}

/** A selected folder brings its contents along, so entries inside another selected folder are left out. */
export function outermostEntries<T extends WorkspaceNode>(nodes: readonly T[]): T[] {
  const folders = new Map<string, WorkspaceNode | null>();
  for (const node of nodes) {
    if (node.kind !== "directory") continue;
    const path = node.path.replaceAll("\\", "/").replace(/\/$/, "");
    const previous = folders.get(path);
    folders.set(path, previous === undefined || previous === node ? node : null);
  }
  if (!folders.size) return nodes.slice();

  return nodes.filter(node => {
    const path = node.path.replaceAll("\\", "/");
    for (let length = path.length; length >= 0; length = path.lastIndexOf("/", length - 1)) {
      const folder = folders.get(path.slice(0, length));
      if (folder !== undefined && folder !== node) return false;
      if (!length) break;
    }
    return true;
  });
}
