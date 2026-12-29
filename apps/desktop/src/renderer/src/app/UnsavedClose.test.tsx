import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdFigureEdit } from "../editor/figureEdits";
import { holdQuestionCardEdit } from "../questionBank/questionCardEdits";
import { registerWorkspaceEditor } from "../workspace/editorSessions";
import type { OpenTab } from "./tabs";
import { useUnsavedClose } from "./UnsavedClose";

let root: Root;
let requestClose: (kind?: "close" | "quit" | "update" | "restore") => void;
let answer: ReturnType<typeof vi.fn>;
let unregister: () => void;
const prepare = vi.fn(async (_save: boolean, _closing?: boolean) => () => {});

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  answer = vi.fn();
  Object.assign(window, {
    chalkLee: { reportUnsavedChanges: vi.fn(), answerCloseRequest: answer, onCloseRequest: (listener: typeof requestClose) => { requestClose = listener; return () => {}; } },
    localStorage: { getItem: () => "false", setItem: () => {} }
  });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.HTMLElement.prototype.focus = vi.fn();
  prepare.mockReset().mockResolvedValue(() => {});
  unregister = registerWorkspaceEditor("/workspace/试卷.chalklee", prepare);
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => { act(() => root.unmount()); unregister(); vi.unstubAllGlobals(); });

function tab(name: string, dirty: boolean): OpenTab {
  return {
    viewId: name, content: null, loadedModifiedAt: 1, loading: false, error: null, stale: false, missing: false, dirty, loadRevision: 0,
    file: { kind: "file", id: name, fileId: name, path: `/workspace/${name}`, name, extension: "chalklee", size: 1, modifiedAt: 1, status: "editable" }
  };
}

function Host({ tabs }: { tabs: OpenTab[] }) { return <>{useUnsavedClose(tabs)}</>; }
const mount = (tabs: OpenTab[]) => act(() => root.render(<Host tabs={tabs} />));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (text: string) => Array.from(dialog()!.querySelectorAll("footer button")).find(item => item.textContent === text)!;
const click = async (target: Element) => { await act(async () => { target.dispatchEvent(new window.Event("click", { bubbles: true })); }); };

describe("closing the window with unsaved documents", () => {
  it("saves before updating even when ordinary auto-save is off", async () => {
    mount([tab("试卷.chalklee", true)]);
    await act(async () => requestClose("update"));
    expect(prepare).toHaveBeenCalledExactlyOnceWith(true, true);
    expect(answer).toHaveBeenCalledExactlyOnceWith(true);
  });

  it.each(["update", "restore"] as const)("blocks %s after a failed save and never offers to discard edits", async kind => {
    prepare.mockRejectedValueOnce(new Error("保存失败"));
    mount([tab("试卷.chalklee", true)]);
    await act(async () => requestClose(kind));
    expect(answer).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("保存失败");
    expect(button("不保存")).toBeUndefined();
    await click(button("取消"));
    expect(answer).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("goes on at once when every document is saved", () => {
    mount([tab("试卷.chalklee", false)]);
    act(() => requestClose());
    expect(dialog()).toBeNull();
    expect(answer).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("saves a live edit before the tab dirty flag has been committed", async () => {
    window.localStorage.getItem = () => null;
    unregister();
    let dirty = false;
    unregister = registerWorkspaceEditor("/workspace/试卷.chalklee", async (save, closing) => {
      const release = await prepare(save, closing);
      dirty = false;
      return release;
    }, () => dirty);
    mount([tab("试卷.chalklee", false)]);
    dirty = true;
    await act(async () => requestClose());
    expect(prepare).toHaveBeenCalledExactlyOnceWith(true, true);
    expect(answer).toHaveBeenCalledExactlyOnceWith(true);
    expect(dirty).toBe(false);
  });

  it("asks about a template's changes even with auto-save on, and saves it only when told", async () => {
    window.localStorage.getItem = () => null;
    const sample = { ...tab("chalklee:layout-sample/1", true), layoutSample: { name: "橙色 副本", builtIn: false } };
    const saveTemplate = vi.fn(async (_save: boolean, _closing?: boolean) => () => {});
    const unregisterSample = registerWorkspaceEditor(sample.file.path, saveTemplate);
    mount([sample]);
    act(() => requestClose());
    expect(dialog()?.getAttribute("aria-label")).toBe("是否保存对模板“橙色 副本”的修改？");
    expect(saveTemplate).not.toHaveBeenCalled();
    await click(button("保存"));
    expect(saveTemplate).toHaveBeenCalledExactlyOnceWith(true, true);
    expect(answer).toHaveBeenCalledExactlyOnceWith(true);
    unregisterSample();
  });

  it("names an unsaved new template cleanly when closing the window", async () => {
    window.localStorage.getItem = () => null;
    const sample = { ...tab("chalklee:layout-sample/2", true), layoutSample: { name: "", builtIn: false, isNew: true } };
    const saveTemplate = vi.fn(async (_save: boolean, _closing?: boolean) => () => {});
    const unregisterSample = registerWorkspaceEditor(sample.file.path, saveTemplate);
    mount([sample]);
    act(() => requestClose());
    expect(dialog()?.getAttribute("aria-label")).toBe("是否保存对新建模板的修改？");
    expect(saveTemplate).not.toHaveBeenCalled();
    await click(button("保存"));
    expect(saveTemplate).toHaveBeenCalledExactlyOnceWith(true, true);
    expect(answer).toHaveBeenCalledExactlyOnceWith(true);
    unregisterSample();
  });

  it("asks, and cancelling keeps the window and the edits", async () => {
    mount([tab("试卷.chalklee", true)]);
    act(() => requestClose());
    expect(dialog()?.getAttribute("aria-label")).toBe("是否保存对《试卷.chalklee》的修改？");
    await click(button("取消"));
    expect(answer).toHaveBeenCalledExactlyOnceWith(false);
    expect(prepare).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("saves through the editor before going on", async () => {
    mount([tab("试卷.chalklee", true)]);
    act(() => requestClose());
    await click(button("保存"));
    expect(prepare).toHaveBeenCalledExactlyOnceWith(true, true);
    expect(answer).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("keeps the question open with the reason when saving fails", async () => {
    prepare.mockRejectedValueOnce(new Error("文件已在其他地方修改"));
    mount([tab("试卷.chalklee", true)]);
    act(() => requestClose());
    await click(button("保存"));
    expect(answer).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("《试卷.chalklee》未能保存：文件已在其他地方修改");
    await click(button("不保存"));
    expect(answer).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("saves without asking when auto-save is on", async () => {
    window.localStorage.getItem = () => null;
    mount([tab("试卷.chalklee", true)]);
    await act(async () => requestClose());
    expect(dialog()).toBeNull();
    expect(prepare).toHaveBeenCalledExactlyOnceWith(true, true);
    expect(answer).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("saves a question being edited on its library card before going on", async () => {
    const flush = vi.fn(async () => true);
    const release = holdQuestionCardEdit(flush);
    mount([tab("试卷.chalklee", false)]);
    expect(window.chalkLee.reportUnsavedChanges).toHaveBeenLastCalledWith(true, false);
    await act(async () => requestClose());
    release();
    expect(flush).toHaveBeenCalledOnce();
    expect(answer).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("ends the picture being changed by hand instead of closing the window", async () => {
    const end = vi.fn(async () => { release(); return true; }), release = holdFigureEdit(end);
    mount([tab("试卷.chalklee", true)]);
    expect(window.chalkLee.reportUnsavedChanges).toHaveBeenLastCalledWith(true, true);
    await act(async () => requestClose("close"));
    expect(end).toHaveBeenCalledOnce();
    expect(answer).toHaveBeenCalledExactlyOnceWith(false);
    expect([dialog(), prepare.mock.calls.length]).toEqual([null, 0]);
    // With the picture done, closing means the window again.
    await act(async () => requestClose("close"));
    expect(dialog()).not.toBeNull();
  });

  it("saves the picture being changed by hand before quitting, and stays when it cannot", async () => {
    window.localStorage.getItem = () => null;
    let saved = false;
    const release = holdFigureEdit(async () => saved);
    mount([tab("试卷.chalklee", true)]);
    await act(async () => requestClose("quit"));
    expect(answer).toHaveBeenLastCalledWith(false);
    expect(prepare).not.toHaveBeenCalled();
    saved = true;
    await act(async () => requestClose("quit"));
    release();
    expect(prepare).toHaveBeenCalledOnce();
    expect(answer).toHaveBeenLastCalledWith(true);
  });

  it("keeps the window when the card being edited cannot be saved", async () => {
    const release = holdQuestionCardEdit(async () => false);
    mount([tab("试卷.chalklee", true)]);
    await act(async () => requestClose());
    release();
    expect(answer).toHaveBeenCalledExactlyOnceWith(false);
    expect(prepare).not.toHaveBeenCalled();
  });
});
