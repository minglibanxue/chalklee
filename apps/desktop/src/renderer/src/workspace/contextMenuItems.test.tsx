import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceDirectoryNode, WorkspaceFileNode } from "../../../shared/contracts";
import { workspaceContextMenuItems, type WorkspaceTreeFileActions } from "./contextMenuItems";

const root: WorkspaceDirectoryNode = { kind: "directory", id: "root", name: "workspace", path: "/workspace", children: [] };
const document: WorkspaceFileNode = {
  kind: "file", id: "a", fileId: "a", name: "第一讲.chalklee", path: "/workspace/第一讲.chalklee",
  extension: "chalklee", size: 1, modifiedAt: 1, status: "unparsed"
};
const folder: WorkspaceDirectoryNode = { kind: "directory", id: "f", name: "讲义", path: "/workspace/讲义", children: [] };

const actions = () => ({
  clipboard: null, busy: false, onCopy: vi.fn(), onPaste: vi.fn(), onMove: vi.fn(), onRename: vi.fn(),
  onDuplicate: vi.fn(), onTrash: vi.fn(), onCancelCut: vi.fn()
} satisfies WorkspaceTreeFileActions);
const menu = (node: WorkspaceFileNode | WorkspaceDirectoryNode, onCreate = vi.fn()) =>
  workspaceContextMenuItems({ root, node, fileActions: actions(), onOpen: vi.fn(), onCreate });
const labels = (items: ReturnType<typeof menu>) => items.map(item => item.label);

beforeEach(() => { vi.stubGlobal("window", { chalkLee: { platform: "win32" } }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("文件树的用模板新建", () => {
  it("offers a folder a new ChalkLee from a template, chosen once the name is entered", () => {
    const onCreate = vi.fn();
    const item = menu(folder, onCreate).find(candidate => candidate.label === "用模板新建…")!;
    expect(item).toBeTruthy();
    item.onSelect();
    expect(onCreate).toHaveBeenCalledWith("chalklee", folder.path, { template: "pick" });
  });

  it("leaves a document's own menu as it was", () => {
    expect(labels(menu(document))).not.toContain("用模板新建…");
    expect(labels(menu(document))).not.toContain("另存为模板…");
  });
});
