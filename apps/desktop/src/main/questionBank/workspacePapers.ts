import type { WorkspaceDirectoryNode, WorkspaceFileNode } from "../../shared/contracts";

export type WorkspacePaper = Pick<WorkspaceFileNode, "path" | "size" | "modifiedAt" | "createdAt">;

/** Only saved papers and their file stamps cross into the index worker. */
export function workspacePapers(root: WorkspaceDirectoryNode): WorkspacePaper[] {
  const papers: WorkspacePaper[] = [];
  function visit(directory: WorkspaceDirectoryNode) {
    for (const node of directory.children) {
      if (node.kind === "directory") visit(node);
      else if (node.extension === "chalklee") {
        papers.push({ path: node.path, size: node.size, modifiedAt: node.modifiedAt, createdAt: node.createdAt });
      }
    }
  }
  visit(root);
  return papers;
}
