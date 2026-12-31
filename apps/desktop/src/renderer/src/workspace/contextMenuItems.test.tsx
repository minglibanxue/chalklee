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

it("offers 使用此技能 only on a recognized skill and leaves the current document open", () => {
  const onUseSkill = vi.fn(), onOpen = vi.fn();
  const items = (node: WorkspaceFileNode | WorkspaceDirectoryNode) => workspaceContextMenuItems({ root, node, fileActions: { ...actions(), onUseSkill }, onOpen });
  const skill = { ...document, path: "/workspace/技能/出题.chalklee", skill: { description: "出题" } };
  items(skill).find(item => item.label === "使用此技能")!.onSelect();
  expect(onUseSkill).toHaveBeenCalledWith(skill);
  expect(onOpen).not.toHaveBeenCalled();
  expect(labels(items({ ...document, path: "/workspace/技能/出题/样板.chalklee" }))).not.toContain("使用此技能");
  const entry = { ...document, extension: "md" as const, path: "/workspace/技能/practice/SKILL.md", name: "SKILL.md", skill: { description: "练习", displayName: "出题" } };
  const actionsForSkill = items({ ...folder, path: "/workspace/技能/practice", name: "practice", children: [entry] });
  actionsForSkill.find(item => item.label === "使用此技能")!.onSelect();
  expect(onUseSkill).toHaveBeenLastCalledWith(entry);
  actionsForSkill.find(item => item.label === "编辑技能")!.onSelect();
  expect(onOpen).toHaveBeenCalledWith(entry);
});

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
  });
});

describe("文件树的存为模板", () => {
  const menuWith = (node: WorkspaceFileNode | WorkspaceDirectoryNode, extra: Partial<WorkspaceTreeFileActions>) =>
    workspaceContextMenuItems({ root, node, fileActions: { ...actions(), ...extra }, onOpen: vi.fn() });
  it("offers a ChalkLee document, and only one, to be kept as a template", () => {
    const onSaveAsTemplate = vi.fn();
    menuWith(document, { onSaveAsTemplate }).find(item => item.label === "存为模板…")!.onSelect();
    expect(onSaveAsTemplate).toHaveBeenCalledWith(document);
    for (const node of [folder, { ...document, name: "原稿.pdf", extension: "pdf" } as WorkspaceFileNode]) {
      expect(menuWith(node, { onSaveAsTemplate }).map(item => item.label)).not.toContain("存为模板…");
    }
    expect(menuWith(document, { onSaveAsTemplate, busy: true }).find(item => item.label === "存为模板…")!.disabled).toBe(true);
  });
});

describe("文件树的用默认应用打开", () => {
  const original = (name: string, convertedTo?: string[]): WorkspaceFileNode => ({
    ...document, id: name, fileId: name, name, path: `/workspace/${name}`, extension: name.split(".").at(-1) as WorkspaceFileNode["extension"], ...(convertedTo ? { convertedTo } : {})
  });
  const menuIn = (children: WorkspaceFileNode[], node: WorkspaceFileNode | WorkspaceDirectoryNode, onOpenInDefaultApp?: (path: string) => void) =>
    workspaceContextMenuItems({ root: { ...root, children }, node, fileActions: actions(), onOpen: vi.fn(), onOpenInDefaultApp });

  it("opens a file in this computer's app for it, but not a ChalkLee or a folder", () => {
    const open = vi.fn();
    const paper = original("期中.docx");
    menuIn([paper], paper, open).find(item => item.label === "用默认应用打开")!.onSelect();
    expect(open).toHaveBeenCalledWith(paper.path);
    for (const node of [document, folder]) expect(labels(menuIn([document], node, open)).join()).not.toContain("用默认应用打开");
    expect(labels(menuIn([paper], paper)).join()).not.toContain("用默认应用打开");
  });

  it("opens the originals a ChalkLee stands for, by name when there are several", () => {
    const open = vi.fn();
    const paper = original("期中.docx", [document.path]);
    const answers = original("期中答案.pdf", [document.path]);
    menuIn([document, paper], document, open).find(item => item.label === "用默认应用打开原稿")!.onSelect();
    expect(open).toHaveBeenCalledWith(paper.path);
    menuIn([document, paper, answers], document, open).find(item => item.label === "用默认应用打开原稿《期中答案.pdf》")!.onSelect();
    expect(open).toHaveBeenLastCalledWith(answers.path);
  });
});
