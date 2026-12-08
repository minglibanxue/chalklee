import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceDirectoryNode, WorkspaceFileNode, WorkspaceNode } from "../../../shared/contracts";
import { workspaceFavoriteEntries } from "./favoriteEntries";
import { WorkspaceTree } from "./WorkspaceTree";
import { DEFAULT_WORKSPACE_SORT } from "./sorting";
import { WORKSPACE_ENTRY_DRAG_TYPE } from "./drag";

let root: Root, container: HTMLElement, win: Window & typeof globalThis;

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  Object.assign(window, { innerWidth: 1040, innerHeight: 680, chalkLee: { platform: "darwin" }, requestAnimationFrame: vi.fn(() => 1), cancelAnimationFrame: vi.fn() });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("Node", window.Node);
  vi.stubGlobal("CustomEvent", window.CustomEvent);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("getComputedStyle", () => ({ marginTop: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px" }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.HTMLElement.prototype.focus = vi.fn();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  Object.assign(window.HTMLElement.prototype, { setSelectionRange: vi.fn() });
  window.HTMLElement.prototype.showPopover = function () { this.setAttribute("data-popover-open", ""); };
  window.HTMLElement.prototype.hidePopover = function () { this.removeAttribute("data-popover-open"); };
  const matches = window.HTMLElement.prototype.matches;
  window.HTMLElement.prototype.matches = function (selector: string) {
    return selector === ":popover-open" ? this.hasAttribute("data-popover-open") : matches.call(this, selector);
  };
  win = window as never;
  container = document.getElementById("root")!;
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const file = (folder: string, name: string): WorkspaceFileNode => {
  const path = `${folder}/${name}`;
  return { kind: "file", id: path, fileId: path, path, name, extension: name.endsWith(".pdf") ? "pdf" : "chalklee", size: 1, modifiedAt: 1, status: "editable" };
};
const folder = (path: string, children: WorkspaceNode[]): WorkspaceDirectoryNode => ({ kind: "directory", id: path, name: path.split("/").pop()!, path, children });
const tree = folder("/workspace", [
  folder("/workspace/七上", [folder("/workspace/七上/Unit 3", [file("/workspace/七上/Unit 3", "练习.chalklee")])]),
  folder("/workspace/八上", [folder("/workspace/八上/Unit 3", [])]),
  file("/workspace", "教学计划.chalklee")
]);

function dispatch(target: Element, type: string, values = {}) {
  const event = new win.Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, values);
  act(() => { target.dispatchEvent(event); });
  return event;
}
const keptRows = () => Array.from(container.querySelectorAll<HTMLElement>(".tree-favorites-list [data-workspace-path]"), row => row.textContent);
const kept = (path: string) => container.querySelector<HTMLElement>(`.tree-favorites [data-workspace-path="${path}"]`)!;
const heading = () => container.querySelector<HTMLButtonElement>(".tree-favorites-label");
/** The row in the tree below, not its copy under 收藏夹. */
const inTree = (path: string) => Array.from(container.querySelectorAll<HTMLElement>(`[data-workspace-path="${path}"]`)).find(row => !row.closest(".tree-favorites"))!;

function mount(paths: string[], { open = true, query = "", keptPaths = paths, keptOpen = [] as string[], revealRequest = null as { id: number; path: string; kept?: string } | null,
  creation = undefined as { directoryPath: string; kept?: string } | undefined, renaming = undefined as { path: string; kept?: string } | undefined } = {}) {
  const props = { onOpen: vi.fn(), onToggle: vi.fn(), onSelectPath: vi.fn(), onReveal: vi.fn(), onSet: vi.fn(), onMove: vi.fn(), onKeptToggle: vi.fn(), onOpenChange: vi.fn() };
  const node = renaming ? [tree, ...tree.children.flatMap(item => item.kind === "directory" ? [item, ...item.children] : [item])].find(item => item.path === renaming.path)! : undefined;
  act(() => root.render(<WorkspaceTree root={tree} expanded={new Set(["/workspace/七上"])} activePath={null} query={query} sort={DEFAULT_WORKSPACE_SORT} revealRequest={revealRequest}
    creationControls={creation ? { creation: { id: 1, kind: "chalklee", initialName: "未命名.chalklee", ...creation }, onCreate: vi.fn(), onCancel: vi.fn() } : undefined}
    renameControls={renaming ? { id: 1, node: node!, kept: renaming.kept, onRename: vi.fn(), onCancel: vi.fn() } : undefined}
    favorites={{ has: path => keptPaths.includes(path), onSet: props.onSet }}
    favoriteList={{ paths, open, onOpenChange: props.onOpenChange, expanded: new Set(keptOpen), onToggle: props.onKeptToggle }}
    fileActions={{ onMove: props.onMove } as never}
    onSelectPath={props.onSelectPath} onReveal={props.onReveal} onToggle={props.onToggle} onOpen={props.onOpen} />));
  return props;
}
function dragFrom(path: string) {
  const types: string[] = [];
  const transfer = { types, dropEffect: "none", effectAllowed: "all", setData: (type: string) => { types.push(type); } };
  dispatch(inTree(path), "dragstart", { dataTransfer: transfer });
  expect(types).toContain(WORKSPACE_ENTRY_DRAG_TYPE);
  return transfer;
}

describe("收藏夹 drawer at the foot of the tree", () => {
  it("shows only once something still in the workspace is kept, docked after the tree, and not during a search", () => {
    mount([]);
    expect(heading()).toBeNull();
    mount(["/workspace/讲义"]);
    expect(heading()).toBeNull();
    mount(["/workspace/教学计划.chalklee"], { query: "计划" });
    expect(heading()).toBeNull();
    mount(["/workspace/教学计划.chalklee"]);
    expect(heading()?.querySelector("strong")?.textContent).toBe("收藏夹");
    expect(heading()?.querySelector(".tree-favorites-count")?.textContent).toBe("1");
    const shell = container.querySelector(".workspace-tree-shell")!;
    const drawer = container.querySelector(".tree-favorites")!;
    expect(shell.lastElementChild).toBe(drawer);
  });

  it("lists what is kept in the tree's order, leaving out what is no longer there", () => {
    mount(["/workspace/教学计划.chalklee", "/workspace/讲义", "/workspace/八上/Unit 3", "/workspace/七上/Unit 3"]);
    // Folders come first as in the tree; those of the same name show the folder they are in.
    expect(keptRows()).toEqual(["Unit 3八上", "Unit 3七上", "教学计划.chalklee"]);
  });

  it("folds to its own row, and is folded by its heading", () => {
    const props = mount(["/workspace/教学计划.chalklee"]);
    dispatch(heading()!, "click");
    expect(props.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(props.onSelectPath).not.toHaveBeenCalled();
    mount(["/workspace/教学计划.chalklee"], { open: false });
    expect(heading()?.getAttribute("aria-expanded")).toBe("false");
    expect(keptRows()).toEqual([]);
  });

  it("opens a kept folder in place, apart from the tree below, and opens the files in it", () => {
    const props = mount(["/workspace/七上/Unit 3"]);
    dispatch(kept("/workspace/七上/Unit 3"), "click");
    expect(props.onKeptToggle).toHaveBeenCalledExactlyOnceWith("/workspace/七上/Unit 3");
    expect(props.onToggle).not.toHaveBeenCalled();

    const opened = mount(["/workspace/七上/Unit 3"], { keptOpen: ["/workspace/七上/Unit 3"] });
    expect(kept("/workspace/七上/Unit 3").getAttribute("aria-expanded")).toBe("true");
    // The tree below keeps its own folders as they were.
    expect(inTree("/workspace/七上/Unit 3").getAttribute("aria-expanded")).toBe("false");
    dispatch(kept("/workspace/七上/Unit 3/练习.chalklee"), "click");
    expect(opened.onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "/workspace/七上/Unit 3/练习.chalklee" }));
  });

  it("offers the tree's own menu for a kept entry, taking it off from there", () => {
    const props = mount(["/workspace/教学计划.chalklee"]);
    dispatch(kept("/workspace/教学计划.chalklee"), "contextmenu", { clientX: 100, clientY: 100 });
    const item = document.querySelector<HTMLElement>('[data-action="favorite"]')!;
    expect(item.textContent).toBe("取消收藏");
    dispatch(item, "click");
    expect(props.onSet).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ path: "/workspace/教学计划.chalklee" })], false);
  });

  it("keeps what is dragged onto its heading, moving nothing", () => {
    const props = mount(["/workspace/教学计划.chalklee"]);
    const transfer = dragFrom("/workspace/七上/Unit 3");
    const over = dispatch(heading()!, "dragover", { dataTransfer: transfer });
    expect(over.defaultPrevented).toBe(true);
    expect(container.querySelector(".tree-favorites.drop-target")).not.toBeNull();
    dispatch(heading()!, "drop", { dataTransfer: transfer });
    expect(props.onSet).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ path: "/workspace/七上/Unit 3" })], true);
    expect(props.onMove).not.toHaveBeenCalled();
    expect(container.querySelector(".tree-favorites.drop-target")).toBeNull();
  });

  it("moves what is dropped on a kept folder into that folder, as the tree does", () => {
    const props = mount(["/workspace/八上/Unit 3"]);
    const transfer = dragFrom("/workspace/教学计划.chalklee");
    const over = dispatch(kept("/workspace/八上/Unit 3"), "dragover", { dataTransfer: transfer });
    expect(over.defaultPrevented).toBe(true);
    dispatch(kept("/workspace/八上/Unit 3"), "drop", { dataTransfer: transfer });
    expect(props.onMove).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ path: "/workspace/教学计划.chalklee" })], "/workspace/八上/Unit 3");
    expect(props.onSet).not.toHaveBeenCalled();
  });

  it("brings up the tree's own row, not its copy under 收藏夹", () => {
    Object.assign(win, { requestAnimationFrame: (callback: FrameRequestCallback) => { callback(0); return 1; } });
    const focus = vi.mocked(win.HTMLElement.prototype.focus);
    mount(["/workspace/七上/Unit 3"], { revealRequest: { id: 1, path: "/workspace/七上/Unit 3" } });
    const focused = focus.mock.contexts.at(-1) as HTMLElement;
    expect(focused.dataset.workspacePath).toBe("/workspace/七上/Unit 3");
    expect(focused.closest(".tree-favorites")).toBeNull();
  });

  it("keeps or takes off an entry with the star at the right of its row, opening nothing", () => {
    const props = mount(["/workspace/七上/Unit 3", "/workspace/教学计划.chalklee"]);
    const star = (row: HTMLElement) => row.querySelector<HTMLElement>(":scope > .tree-row-star")!;
    // Kept: filled, and named so for the screen reader; others: an outline shown on hover.
    expect(star(inTree("/workspace/七上/Unit 3")).classList.contains("on")).toBe(true);
    expect(star(inTree("/workspace/七上/Unit 3")).title).toBe("取消收藏");
    expect(inTree("/workspace/七上/Unit 3").getAttribute("aria-label")).toBe("Unit 3，已收藏");
    expect(inTree("/workspace/教学计划.chalklee").getAttribute("aria-label")).toBe("教学计划.chalklee，已收藏");
    expect(star(inTree("/workspace/七上")).classList.contains("on")).toBe(false);
    expect(star(inTree("/workspace/七上")).title).toBe("收藏");

    dispatch(star(inTree("/workspace/七上")), "click");
    expect(props.onSet).toHaveBeenLastCalledWith([expect.objectContaining({ path: "/workspace/七上" })], true);
    dispatch(star(inTree("/workspace/教学计划.chalklee")), "click");
    expect(props.onSet).toHaveBeenLastCalledWith([expect.objectContaining({ path: "/workspace/教学计划.chalklee" })], false);
    // Under 收藏夹 too, where it takes the entry off.
    dispatch(star(kept("/workspace/七上/Unit 3")), "click");
    expect(props.onSet).toHaveBeenLastCalledWith([expect.objectContaining({ path: "/workspace/七上/Unit 3" })], false);
    expect(props.onSet).toHaveBeenCalledTimes(3);
    expect(props.onOpen).not.toHaveBeenCalled();
    expect(props.onToggle).not.toHaveBeenCalled();
    expect(props.onKeptToggle).not.toHaveBeenCalled();
  });

  it("tells which kept entry a row was picked under, for a click, a menu and a drop", () => {
    const props = mount(["/workspace/七上", "/workspace/八上/Unit 3"], { keptOpen: ["/workspace/七上", "/workspace/七上/Unit 3"] });
    dispatch(kept("/workspace/七上/Unit 3/练习.chalklee"), "click");
    expect(props.onSelectPath).toHaveBeenLastCalledWith("/workspace/七上/Unit 3/练习.chalklee", "/workspace/七上");
    dispatch(kept("/workspace/八上/Unit 3"), "contextmenu", { clientX: 100, clientY: 100 });
    expect(props.onSelectPath).toHaveBeenLastCalledWith("/workspace/八上/Unit 3", "/workspace/八上/Unit 3");
    dispatch(inTree("/workspace/教学计划.chalklee"), "click");
    expect(props.onSelectPath).toHaveBeenLastCalledWith("/workspace/教学计划.chalklee");

    const transfer = dragFrom("/workspace/教学计划.chalklee");
    dispatch(kept("/workspace/七上/Unit 3"), "dragover", { dataTransfer: transfer });
    dispatch(kept("/workspace/七上/Unit 3"), "drop", { dataTransfer: transfer });
    expect(props.onSelectPath).toHaveBeenLastCalledWith("/workspace/七上/Unit 3", "/workspace/七上");
    expect(props.onMove).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ path: "/workspace/教学计划.chalklee" })], "/workspace/七上/Unit 3");
  });

  it("enters a new name under the kept entry it was started from, the tree below left as it was", () => {
    mount(["/workspace/七上"], { keptOpen: ["/workspace/七上", "/workspace/七上/Unit 3"], creation: { directoryPath: "/workspace/七上/Unit 3", kept: "/workspace/七上" } });
    const field = container.querySelector(".workspace-tree-creation")!;
    expect(field.closest(".tree-favorites")).not.toBeNull();
    expect(container.querySelectorAll(".workspace-tree-creation")).toHaveLength(1);
    expect(inTree("/workspace/七上/Unit 3").getAttribute("aria-expanded")).toBe("false");

    mount(["/workspace/七上"], { keptOpen: ["/workspace/七上", "/workspace/七上/Unit 3"], creation: { directoryPath: "/workspace/七上/Unit 3" } });
    expect(container.querySelector(".workspace-tree-creation")!.closest(".tree-favorites")).toBeNull();
    expect(container.querySelectorAll(".workspace-tree-creation")).toHaveLength(1);
  });

  it("renames a kept entry in its row under 收藏夹 when started there", () => {
    mount(["/workspace/教学计划.chalklee"], { renaming: { path: "/workspace/教学计划.chalklee", kept: "/workspace/教学计划.chalklee" } });
    const field = container.querySelector(".workspace-tree-creation")!;
    expect(field.closest(".tree-favorites")).not.toBeNull();
    expect(container.querySelectorAll(".workspace-tree-creation")).toHaveLength(1);
    // The tree's own row stays as it is.
    expect(inTree("/workspace/教学计划.chalklee")).toBeDefined();
  });

  it("brings up the row under 收藏夹 when asked for the kept entry it is under", () => {
    Object.assign(win, { requestAnimationFrame: (callback: FrameRequestCallback) => { callback(0); return 1; } });
    const focus = vi.mocked(win.HTMLElement.prototype.focus);
    mount(["/workspace/七上"], { keptOpen: ["/workspace/七上"], revealRequest: { id: 1, path: "/workspace/七上/Unit 3", kept: "/workspace/七上" } });
    const focused = focus.mock.contexts.at(-1) as HTMLElement;
    expect(focused.dataset.workspacePath).toBe("/workspace/七上/Unit 3");
    expect(focused.closest(".tree-favorites")).not.toBeNull();
  });

  it("tells apart favorites of the same name by as many folders above them as it takes", () => {
    const deeper = folder("/workspace", [folder("/workspace/甲", [folder("/workspace/甲/练习", [folder("/workspace/甲/练习/Unit 1", [])])]),
      folder("/workspace/乙", [folder("/workspace/乙/练习", [folder("/workspace/乙/练习/Unit 1", [])])]), folder("/workspace/Unit 1", [])]);
    const entries = workspaceFavoriteEntries(deeper, ["/workspace/甲/练习/Unit 1", "/workspace/乙/练习/Unit 1", "/workspace/Unit 1"], DEFAULT_WORKSPACE_SORT);
    expect(Object.fromEntries(entries.map(entry => [entry.relative, entry.place]))).toEqual({ "甲/练习/Unit 1": "甲/练习", "乙/练习/Unit 1": "乙/练习", "Unit 1": "workspace" });
  });
});

describe("keeping entries from the tree", () => {
  function mountTree(kept: string[]) {
    const onSet = vi.fn();
    act(() => root.render(<WorkspaceTree root={tree} expanded={new Set(["/workspace/七上"])} activePath={null} query="" sort={DEFAULT_WORKSPACE_SORT} revealRequest={null}
      favorites={{ has: path => kept.includes(path), onSet }} onToggle={vi.fn()} onOpen={vi.fn()} />));
    return onSet;
  }
  const row = (path: string) => container.querySelector<HTMLElement>(`[data-workspace-path="${path}"]`)!;

  it("offers to keep a folder or file, or to take it off when it is kept, but not the workspace itself", () => {
    const onSet = mountTree(["/workspace/教学计划.chalklee"]);
    dispatch(row("/workspace/七上/Unit 3"), "contextmenu", { clientX: 100, clientY: 100 });
    dispatch(document.querySelector('[data-action="favorite"]')!, "click");
    expect(onSet).toHaveBeenLastCalledWith([expect.objectContaining({ path: "/workspace/七上/Unit 3" })], true);

    dispatch(row("/workspace/教学计划.chalklee"), "contextmenu", { clientX: 100, clientY: 100 });
    expect(document.querySelector('[data-action="favorite"]')?.textContent).toBe("取消收藏");
    dispatch(document.querySelector('[data-action="favorite"]')!, "click");
    expect(onSet).toHaveBeenLastCalledWith([expect.objectContaining({ path: "/workspace/教学计划.chalklee" })], false);

    dispatch(container.querySelector(".workspace-tree")!, "contextmenu", { clientX: 100, clientY: 100 });
    expect(document.querySelector('[data-action="favorite"]')).toBeNull();
  });

  it("keeps the selected entries not yet kept, and takes them all off once all are", () => {
    const onSet = mountTree(["/workspace/教学计划.chalklee"]);
    dispatch(row("/workspace/七上/Unit 3"), "click", { button: 0, metaKey: true });
    dispatch(row("/workspace/教学计划.chalklee"), "click", { button: 0, metaKey: true });
    dispatch(row("/workspace/教学计划.chalklee"), "contextmenu", { clientX: 100, clientY: 100 });
    expect(document.querySelector('[data-action="favorite"]')?.textContent).toBe("收藏");
    dispatch(document.querySelector('[data-action="favorite"]')!, "click");
    expect(onSet).toHaveBeenLastCalledWith([expect.objectContaining({ path: "/workspace/七上/Unit 3" })], true);
  });
});
