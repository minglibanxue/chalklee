import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceDirectoryNode, WorkspaceFileNode } from "../../../shared/contracts";
import { WorkspaceTree } from "./WorkspaceTree";

let root: Root;
const chalklee = file("试卷.chalklee");
const original = { ...file("试卷.pdf"), convertedTo: [chalklee.path] };

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  Object.assign(window, {
    innerWidth: 1040, innerHeight: 680, chalkLee: { platform: "darwin" },
    requestAnimationFrame: vi.fn(() => 1), cancelAnimationFrame: vi.fn()
  });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("Node", window.Node);
  vi.stubGlobal("CustomEvent", window.CustomEvent);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.HTMLElement.prototype.focus = vi.fn();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.showPopover = function () { this.setAttribute("data-popover-open", ""); };
  window.HTMLElement.prototype.hidePopover = function () { this.removeAttribute("data-popover-open"); };
  const matches = window.HTMLElement.prototype.matches;
  window.HTMLElement.prototype.matches = function (selector: string) {
    return selector === ":popover-open" ? this.hasAttribute("data-popover-open") : matches.call(this, selector);
  };
  Object.defineProperty(window.HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 180 });
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

function file(name: string): WorkspaceFileNode {
  return {
    kind: "file", id: name, fileId: `/workspace/${name}`, path: `/workspace/${name}`, name,
    extension: name.endsWith(".chalklee") ? "chalklee" : "pdf", size: 1, modifiedAt: 1, status: "editable"
  };
}

function workspace(children: WorkspaceDirectoryNode["children"]): WorkspaceDirectoryNode {
  return { kind: "directory", id: "root", name: "workspace", path: "/workspace", children };
}

function mount(tree = workspace([original, chalklee])) {
  const onTrash = vi.fn();
  const fileActions = {
    clipboard: null, busy: false, onCopy: vi.fn(), onPaste: vi.fn(), onMove: vi.fn(), onRename: vi.fn(), onDuplicate: vi.fn(), onTrash, onCancelCut: vi.fn()
  };
  act(() => root.render(<WorkspaceTree
    root={tree} expanded={new Set()} activePath={null} query="" sort={{ field: "name", direction: "ascending" }} revealRequest={null}
    fileActions={fileActions} onToggle={() => {}} onOpen={() => {}}
  />));
  return { onTrash };
}

function dispatch(target: Element, type: string, values = {}) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, values);
  act(() => target.dispatchEvent(event));
}

const row = (path: string) => document.querySelector<HTMLElement>(`[data-workspace-path="${path}"]`)!;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

function openTrash(path: string) {
  dispatch(row(path), "contextmenu", { clientX: 200, clientY: 200 });
  dispatch(document.querySelector('[data-action="trash"]')!, "click");
}

describe("trash confirmation", () => {
  it("keeps cancellation harmless and explains that the sole linked original will reappear", () => {
    const { onTrash } = mount();
    openTrash(chalklee.path);
    expect(onTrash).not.toHaveBeenCalled();
    expect(dialog()?.getAttribute("aria-label")).toBe("将文档移到废纸篓？");
    expect(dialog()?.textContent).toContain("《试卷.chalklee》将移到电脑废纸篓，可随时放回原处。");
    expect(dialog()?.textContent).toContain("原稿《试卷.pdf》保留不动，移走后会重新显示在目录中。");

    dispatch(dialog()!.querySelector("footer button")!, "click");
    expect(dialog()).toBeNull();
    expect(onTrash).not.toHaveBeenCalled();

    openTrash(chalklee.path);
    dispatch(dialog()!.querySelector("footer button.danger")!, "click");
    expect(onTrash).toHaveBeenCalledExactlyOnceWith([chalklee], false);
    expect(dialog()).toBeNull();
  });

  it("confirms other files and folders, noting hidden originals inside a deleted folder", () => {
    const note = file("讲义.pdf");
    const insideDoc = file("第一单元/练习.chalklee");
    const insideOriginal = { ...file("第一单元/练习.pdf"), convertedTo: [insideDoc.path] };
    const folder: WorkspaceDirectoryNode = { kind: "directory", id: "unit", name: "第一单元", path: "/workspace/第一单元", children: [insideOriginal, insideDoc] };
    const { onTrash } = mount(workspace([folder, note]));
    openTrash(note.path);
    expect(onTrash).not.toHaveBeenCalled();
    expect(dialog()?.getAttribute("aria-label")).toBe("将文件移到废纸篓？");
    expect(dialog()?.textContent).toContain("《讲义.pdf》将移到电脑废纸篓，可随时放回原处。");
    dispatch(dialog()!.querySelector("footer button")!, "click");

    openTrash(folder.path);
    expect(dialog()?.getAttribute("aria-label")).toBe("将文件夹移到废纸篓？");
    expect(dialog()?.textContent).toContain("《第一单元》及其中的全部内容将移到电脑废纸篓，可随时放回原处。");
    expect(dialog()?.textContent).toContain("文件夹内还有 1 份未显示的原稿，会一并移到废纸篓。");
    dispatch(dialog()!.querySelector("footer button.danger")!, "click");
    expect(onTrash).toHaveBeenCalledExactlyOnceWith([folder], false);
  });

  it("does not promise that an original will reappear while another conversion remains", () => {
    const copy = file("试卷 副本.chalklee");
    mount(workspace([{ ...original, convertedTo: [chalklee.path, copy.path] }, chalklee, copy]));
    openTrash(chalklee.path);
    expect(dialog()?.textContent).toContain("原稿《试卷.pdf》保留不动，目录中仍有其他转换结果。");
    expect(dialog()?.textContent).not.toContain("重新显示在目录中");
    dispatch(dialog()!, "keydown", { key: "Escape" });
    expect(dialog()).toBeNull();
  });

  it("uses the same confirmation for the keyboard shortcut", () => {
    const { onTrash } = mount();
    dispatch(row(chalklee.path), "keydown", { key: "Backspace", metaKey: true });
    expect(dialog()).not.toBeNull();
    expect(onTrash).not.toHaveBeenCalled();
  });

  it("offers distinct archive and direct actions, counts complete copies and handles a pending scan", async () => {
    const count = vi.fn(async () => ({ ready: true, total: 20, count: 12 }));
    Object.assign(window.chalkLee, { countOrphanQuestions: count });
    const note = file("讲义.pdf");
    const { onTrash } = mount(workspace([original, chalklee, note]));
    openTrash(chalklee.path);
    await act(async () => {});
    expect(count).toHaveBeenCalledWith([chalklee.path]);
    expect(dialog()?.textContent).toContain("这份文档共 20 道题");
    expect(dialog()?.textContent).toContain("12 道题只保存在这里");
    expect(dialog()?.textContent).toContain("归档 12 题并删除");
    dispatch(dialog()!.querySelector("footer button.primary")!, "click");
    expect(onTrash).toHaveBeenLastCalledWith([chalklee], true, expect.objectContaining({ count: 12 }), undefined);

    count.mockResolvedValueOnce({ ready: true, total: 12, count: 12 });
    openTrash(chalklee.path);
    await act(async () => {});
    expect(dialog()?.textContent).toContain("直接删除后，这 12 道题将无法搜到");
    dispatch(dialog()!.querySelector("footer button.trash-direct")!, "click");
    expect(onTrash).toHaveBeenLastCalledWith([chalklee], false, expect.objectContaining({ count: 12 }), undefined);

    count.mockResolvedValueOnce({ ready: true, total: 15, count: 0 });
    openTrash(chalklee.path);
    await act(async () => {});
    expect(dialog()?.textContent).toContain("15 道题在其他文档中都有留存");
    expect(dialog()?.querySelector("footer button.primary")).toBeNull();
    dispatch(dialog()!.querySelector("footer button")!, "click");

    count.mockResolvedValueOnce({ ready: false, total: 0, count: 0 });
    openTrash(chalklee.path);
    await act(async () => {});
    expect(dialog()?.textContent).toContain("题库正在整理");
    expect(dialog()?.textContent).toContain("先归档再删除");
    dispatch(dialog()!.querySelector("footer button")!, "click");

    count.mockClear();
    openTrash(note.path);
    await act(async () => {});
    expect(count).not.toHaveBeenCalled();
    expect(dialog()?.querySelector(".chalklee-trash-questions")).toBeNull();
    dispatch(dialog()!.querySelector("footer button")!, "click");

    count.mockResolvedValueOnce({ ready: true, total: 0, count: 0 });
    openTrash(chalklee.path);
    await act(async () => {});
    expect(dialog()?.querySelector(".chalklee-trash-questions")).toBeNull();
  });

  it("keeps just the versions the teacher picked and never archives an archive into itself", async () => {
    const items = [1, 2].map(i => ({ path: chalklee.path, number: String(i), documentTitle: "试卷",
      questionId: "q" + i, contentHash: "h" + i, stem: "试题 " + i, different: i === 1 }));
    const count = vi.fn().mockResolvedValueOnce({ ready: true, total: 5, count: 2, items })
      .mockResolvedValueOnce({ ready: true, count: 2, total: 5, archiveOnly: true });
    Object.assign(window.chalkLee, { countOrphanQuestions: count });
    const { onTrash } = mount();
    openTrash(chalklee.path);
    await act(async () => {});
    expect(dialog()?.textContent).toContain("有差异");
    dispatch(dialog()!.querySelector(".trash-details")!, "click");
    const checkbox = dialog()!.querySelector<HTMLInputElement>("input")!;
    act(() => { checkbox.checked = false; checkbox.click(); });
    expect(dialog()?.textContent).toContain("归档 1 题并删除");
    dispatch(dialog()!.querySelector("footer button.primary")!, "click");
    expect(onTrash).toHaveBeenCalledWith([chalklee], true, expect.anything(), [items[1]]);
    openTrash(chalklee.path);
    await act(async () => {});
    expect(dialog()?.getAttribute("aria-label")).toContain("归档文档");
    expect(dialog()?.querySelector("footer button.primary")).toBeNull();
  });

  it("lists selected names and folder contents on multi-select, and uses Recycle Bin wording on Windows", () => {
    const a = file("第1讲.pdf"), b = file("第2讲.pdf"), c = file("第3讲.pdf");
    const folder: WorkspaceDirectoryNode = { kind: "directory", id: "unit", name: "复习", path: "/workspace/复习", children: [file("复习/模拟.pdf")] };
    Object.assign(window.chalkLee, { platform: "win32" });
    mount(workspace([folder, a, b, c]));
    dispatch(row(folder.path), "click", { ctrlKey: true });
    dispatch(row(a.path), "click", { ctrlKey: true });
    dispatch(row(b.path), "click", { ctrlKey: true });
    dispatch(row(c.path), "click", { ctrlKey: true });
    dispatch(row(c.path), "contextmenu", { clientX: 200, clientY: 200 });
    dispatch(document.querySelector('[data-action="trash"]')!, "click");

    expect(dialog()?.getAttribute("aria-label")).toBe("将 4 项移到回收站？");
    expect(dialog()?.textContent).toContain("《复习》《第1讲.pdf》等 4 项（含文件夹中的全部内容）将移到电脑回收站，可随时还原。");
    expect(dialog()?.textContent).not.toContain("文件资源管理器");
  });

  it("lists only same-folder originals, even if an older snapshot still contains cross-folder links", () => {
    const remote = { ...file("备份/另一份.pdf"), convertedTo: [chalklee.path] };
    mount(workspace([{ ...original, convertedTo: [chalklee.path, "/workspace/备份/副本.chalklee"] }, chalklee,
      { kind: "directory", id: "backup", name: "备份", path: "/workspace/备份", children: [remote] }]));
    openTrash(chalklee.path);
    expect(dialog()?.textContent).toContain("原稿《试卷.pdf》保留不动，移走后会重新显示在目录中。");
    expect(dialog()?.textContent).not.toContain("另一份.pdf");
    expect(dialog()?.textContent).not.toContain("其他转换结果");
  });
});
