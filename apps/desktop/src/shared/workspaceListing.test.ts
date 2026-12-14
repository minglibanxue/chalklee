import { expect, it } from "vitest";
import type { WorkspaceDirectoryNode, WorkspaceFileNode } from "./contracts";
import { readWorkspaceListing, workspaceListing } from "./workspaceListing";

it.each([["/", "/"], ["C:\\", "\\"], ["/备课/资料", "/"]])("round-trips a large directory at %s", (base, separator) => {
  const folder = (path: string): WorkspaceDirectoryNode => ({
    kind: "directory", id: "directory:" + path, name: "资料", path, modifiedAt: 3.4, children: []
  });
  const root = folder(base);
  const prefix = base.endsWith(separator) ? base : base + separator;
  const nested = folder(prefix + "资料");
  const file = (parent: string, name: string, i: number): WorkspaceFileNode => {
    const path = parent + name;
    return { kind: "file", id: "file:" + path, path, fileId: path, name, status: "unparsed", extension: "md",
      size: i, modifiedAt: 42.5, identity: "0:" + i };
  };
  const source = file(nested.path + separator, "α.md", 0);
  const result = file(nested.path + separator, "α.chalklee", 1);
  Object.assign(result, { status: "editable", extension: "chalklee", createdAt: 75.25 });
  source.convertedTo = [result.path];
  source.markdownConversions = [{ path: result.path, edited: true }];
  nested.children.push(source, result);
  root.children.push(nested, { ...file(prefix, "其他.md", 2), fileId: "other" });
  for (let i = 3; i < 10000; i++) root.children.push(file(prefix, `练习${i}.md`, i));
  const snapshot = { root, fileCount: 10000, scannedAt: 123 };
  expect(readWorkspaceListing(workspaceListing(snapshot, separator))).toEqual(snapshot);
});
