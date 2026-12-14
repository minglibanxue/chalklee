import type { WorkspaceDirectoryNode, WorkspaceFileNode, WorkspaceSnapshot } from "./contracts";

type Row = [name: string, extension: WorkspaceFileNode["extension"], size: number, modifiedAt: number,
  status: WorkspaceFileNode["status"], identity: string, extra?: Partial<WorkspaceFileNode>];
type Directory = Omit<WorkspaceDirectoryNode, "children"> & { children: (Directory | WorkspaceFileNode | Row)[] };

export type WorkspaceListing = WorkspaceSnapshot | { listing: string; separator: string };
const prefixOf = (path: string, separator: string) => path.endsWith(separator) ? path : path + separator;

/** Avoid cloning a large object tree through both IPC and the isolated preload.
 * Ordinary paths occur in id, fileId and path. Send the parent path only once. */
export function workspaceListing(snapshot: WorkspaceSnapshot, separator: string): WorkspaceListing {
  if (snapshot.fileCount < 10000) return snapshot;
  function pack(directory: WorkspaceDirectoryNode): Directory {
    const prefix = prefixOf(directory.path, separator);
    const children = directory.children.map((node): Directory | WorkspaceFileNode | Row => {
      if (node.kind === "directory") return pack(node);
      const { kind, id, fileId, path, name, extension, size, modifiedAt, status, identity, ...extra } = node;
      if (!identity || path !== prefix + name || fileId !== path || id !== "file:" + path) return node;
      const row: Row = [name, extension, size, modifiedAt, status, identity];
      if (Object.keys(extra).length) row.push(extra);
      return row;
    });
    return { ...directory, children };
  }
  return { listing: JSON.stringify({ ...snapshot, root: pack(snapshot.root) }), separator };
}

export function readWorkspaceListing(value: WorkspaceListing): WorkspaceSnapshot {
  if ("root" in value) return value;
  const { listing, separator } = value;
  const snapshot: Omit<WorkspaceSnapshot, "root"> & { root: Directory } = JSON.parse(listing);
  function unpack(directory: Directory): WorkspaceDirectoryNode {
    const prefix = prefixOf(directory.path, separator);
    const children = directory.children.map((node): WorkspaceFileNode | WorkspaceDirectoryNode => {
      if (!Array.isArray(node)) return node.kind === "directory" ? unpack(node) : node;
      const [name, extension, size, modifiedAt, status, identity, extra] = node;
      const path = prefix + name;
      return { kind: "file", id: "file:" + path, fileId: path, path, name, extension, size, modifiedAt, status, identity, ...extra };
    });
    return { ...directory, children };
  }
  return { ...snapshot, root: unpack(snapshot.root) };
}
