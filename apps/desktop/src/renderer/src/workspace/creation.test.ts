import { describe, expect, it } from "vitest";
import type { WorkspaceDirectoryNode, WorkspaceFileNode } from "../../../shared/contracts";
import { addWorkspaceEntry, addWorkspaceSkill, defaultWorkspaceEntryName, workspaceCreationDirectory } from "./creation";

const file: WorkspaceFileNode = { kind: "file", id: "file", fileId: "/root/资料/未命名讲义.chalklee", path: "/root/资料/未命名讲义.chalklee", name: "未命名讲义.chalklee", extension: "chalklee", size: 1, modifiedAt: 1, status: "editable" };
const folder: WorkspaceDirectoryNode = { kind: "directory", id: "folder", path: "/root/资料", name: "资料", children: [file] };
const root: WorkspaceDirectoryNode = { kind: "directory", id: "root", path: "/root", name: "root", children: [folder] };

describe("workspace inline creation", () => {
  it("adds the skills folder only once, preserving previous skills when the watcher has already seen a creation", () => {
    const directory: WorkspaceDirectoryNode = { kind: "directory", id: "skills", path: "/root/技能", name: "技能", children: [] };
    const skill = (name: string): [WorkspaceDirectoryNode, WorkspaceFileNode] => {
      const path = "/root/技能/" + name;
      return [{ ...directory, id: path, name, path }, { ...file, id: name, name: "SKILL.md", extension: "md", path: path + "/SKILL.md", fileId: path + "/SKILL.md", skill: { description: "练习", displayName: name } }];
    };
    const first = skill("one"), second = skill("two");
    const current = addWorkspaceSkill({ root, fileCount: 1, scannedAt: 1 }, directory, ...first);
    const next = addWorkspaceSkill(addWorkspaceSkill(current, directory, ...second), directory, ...second);
    expect(next.fileCount).toBe(3);
    expect(next.root.children).toEqual([folder, { ...directory, children: [first, second].map(([dir, file]) => ({ ...dir, children: [file] })) }]);
  });

  it("uses the selected folder or a selected file's parent and falls back to the root for stale selections", () => {
    expect(workspaceCreationDirectory(root, folder.path)).toBe(folder);
    expect(workspaceCreationDirectory(root, file.path)).toBe(folder);
    expect(workspaceCreationDirectory(root, null)).toBe(root);
    expect(workspaceCreationDirectory(root, "/other/资料")).toBe(root);
  });

  it("suggests available default names including collisions with folders", () => {
    expect(defaultWorkspaceEntryName(root, "chalklee")).toBe("未命名讲义.chalklee");
    expect(defaultWorkspaceEntryName(folder, "chalklee")).toBe("未命名讲义 2.chalklee");
    expect(defaultWorkspaceEntryName({ ...root, children: [{ ...folder, name: "新建文件夹" }, { ...folder, name: "新建文件夹 2" }] }, "directory")).toBe("新建文件夹 3");
  });

  it("updates nested folders immediately without duplicating watcher results or mutating the previous snapshot", () => {
    const snapshot = { root, fileCount: 1, scannedAt: 1 };
    const entry = { ...file, id: "new", path: "/root/资料/新.chalklee", name: "新.chalklee" };
    const next = addWorkspaceEntry(snapshot, folder.path, entry);
    expect(workspaceCreationDirectory(next.root, folder.path).children).toEqual([file, entry]);
    expect(next.fileCount).toBe(2);
    expect(folder.children).toEqual([file]);
    const repeated = addWorkspaceEntry(next, folder.path, entry);
    expect(repeated.fileCount).toBe(2);
    expect(workspaceCreationDirectory(repeated.root, folder.path).children).toHaveLength(2);
  });
});
