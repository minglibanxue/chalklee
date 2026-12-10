import type { QuestionBankCount } from "../../../shared/questionBank/search";

/** One workspace folder in the library's folder filter tree. */
export interface QuestionFolderNode {
  /** Workspace-relative POSIX path, e.g. "初三/数学". */
  path: string;
  /** Folder display name (the last path segment). */
  name: string;
  /** Deduplicated matching questions inside this folder and its subfolders. */
  count: number;
  children: QuestionFolderNode[];
}

const folderCollator = new Intl.Collator("zh-CN", { numeric: true });

/** Whether `path` lies strictly inside `ancestor`. */
export const isInsideFolder = (path: string, ancestor: string) => path.startsWith(`${ancestor}/`);

/** Ancestor folder paths above `path`, closest parent first (e.g. "a/b/c" -> ["a/b", "a"]). */
export function folderAncestors(path: string): string[] {
  const parts = path.split("/");
  const result: string[] = [];
  for (let index = parts.length - 1; index > 0; index--) result.push(parts.slice(0, index).join("/"));
  return result;
}

/** Builds a sorted tree from the workspace's folder facet entries; fills missing ancestors for stale picks. */
export function buildQuestionFolderTree(entries: readonly QuestionBankCount[]): QuestionFolderNode[] {
  const nodes = new Map<string, QuestionFolderNode>();
  const ensure = (folderPath: string, count: number): QuestionFolderNode => {
    const existing = nodes.get(folderPath);
    if (existing) {
      if (count > existing.count) existing.count = count;
      return existing;
    }
    const parts = folderPath.split("/");
    const node: QuestionFolderNode = { path: folderPath, name: parts[parts.length - 1]!, count, children: [] };
    nodes.set(folderPath, node);
    if (parts.length > 1) {
      const parent = ensure(parts.slice(0, -1).join("/"), 0);
      parent.children.push(node);
    }
    return node;
  };
  for (const entry of entries) {
    if (!entry.value) continue;
    ensure(entry.value, entry.count);
  }
  const sort = (list: QuestionFolderNode[]): QuestionFolderNode[] => {
    list.sort((left, right) => folderCollator.compare(left.name, right.name));
    for (const node of list) if (node.children.length) sort(node.children);
    return list;
  };
  return sort([...nodes.values()].filter(node => !node.path.includes("/")));
}

function indexFolderNodes(roots: readonly QuestionFolderNode[]): Map<string, QuestionFolderNode> {
  const map = new Map<string, QuestionFolderNode>();
  const visit = (node: QuestionFolderNode) => {
    map.set(node.path, node);
    for (const child of node.children) visit(child);
  };
  for (const root of roots) visit(root);
  return map;
}

/** Checked: picked itself or inside a picked ancestor. Mixed: has some picked descendant below it. */
export function folderSelectionStates(roots: readonly QuestionFolderNode[], selected: readonly string[]): Map<string, "checked" | "mixed"> {
  const states = new Map<string, "checked" | "mixed">();
  if (!selected.length) return states;
  const map = indexFolderNodes(roots);
  const check = (node: QuestionFolderNode) => {
    states.set(node.path, "checked");
    for (const child of node.children) check(child);
  };
  for (const path of selected) {
    const node = map.get(path);
    if (node) check(node);
    else states.set(path, "checked");
    for (const parent of folderAncestors(path)) if (!states.has(parent)) states.set(parent, "mixed");
  }
  return states;
}

/** Clicking a folder name shows only that folder; clicking it again when it is the sole pick clears it. */
export function soloFolderPath(selected: readonly string[], path: string): string[] {
  return selected.length === 1 && selected[0] === path ? [] : [path];
}

/**
 * Checkbox toggle in the folder tree. Picking a folder replaces picks below it; unpicking a folder inside a picked
 * ancestor splits that ancestor into its other sibling branches. Unlike tag groups, picking every child folder does
 * not fold into the parent because the parent may hold direct documents of its own.
 */
export function toggleFolderPath(roots: readonly QuestionFolderNode[], selected: readonly string[], path: string): string[] {
  const map = indexFolderNodes(roots);
  const picked = new Set(selected);
  const chain = folderAncestors(path);
  const pickedAncestor = chain.findIndex(parent => picked.has(parent));
  if (picked.has(path)) {
    picked.delete(path);
  } else if (pickedAncestor >= 0) {
    picked.delete(chain[pickedAncestor]!);
    let below = path;
    for (const parent of chain.slice(0, pickedAncestor + 1)) {
      const parentNode = map.get(parent);
      if (parentNode) {
        for (const child of parentNode.children) {
          if (child.path !== below) picked.add(child.path);
        }
      }
      below = parent;
    }
  } else {
    for (const other of [...picked]) {
      if (isInsideFolder(other, path)) picked.delete(other);
    }
    picked.add(path);
  }
  return [...picked];
}

/** Every folder path in the tree that has subfolders (so it can be collapsed or expanded). */
export function branchFolderPaths(roots: readonly QuestionFolderNode[]): string[] {
  const result: string[] = [];
  const visit = (node: QuestionFolderNode) => {
    if (!node.children.length) return;
    result.push(node.path);
    for (const child of node.children) visit(child);
  };
  for (const root of roots) visit(root);
  return result;
}
