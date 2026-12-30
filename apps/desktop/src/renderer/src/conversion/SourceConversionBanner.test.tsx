import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import type { ConversionTask } from "../../../shared/conversion/tasks";
import { externalConnectionOf, SourceConversionBanner, type ExternalConnection } from "./SourceConversionBanner";

let root: Root;
let container: HTMLElement;
const file: WorkspaceFileNode = { kind: "file", id: "file:/w/期中卷.pdf", fileId: "/w/期中卷.pdf", path: "/w/期中卷.pdf", name: "期中卷.pdf", extension: "pdf", size: 1, modifiedAt: 1, status: "unparsed" };
const task = (patch: Partial<ConversionTask>): ConversionTask => ({ id: "t1", workspaceRoot: "/w", source: file, snapshot: { ...file, path: "/w/.chalklee/sources/a.pdf" }, sourceHash: "a",
  status: "running", createdAt: 0, updatedAt: Date.now(), elapsedMs: 0, attempt: 1, attempts: [], ...patch });
const handlers = () => ({ onPreviewRules: vi.fn<(useAi: () => void, into?: string) => void>(), onStart: vi.fn(async () => {}), onResume: vi.fn(async () => {}), onStop: vi.fn(async () => {}), onProofread: vi.fn(async () => {}), onSkipProofread: vi.fn(async () => {}), onOpenResult: vi.fn(), onOpenDocument: vi.fn(), onCheckConnection: vi.fn(async (): Promise<ExternalConnection> => "ready"), onCopyInstruction: vi.fn(async () => {}), onEnableConnection: vi.fn(async (): Promise<ExternalConnection> => "ready"), onSetUpAgent: vi.fn(), onChooseModel: vi.fn() });
const render = (value: ConversionTask | undefined, callbacks = handlers(), shown: WorkspaceFileNode = file, context: { conversionModel?: string; caution?: string; conversionModelId?: string; resultAvailable?: boolean; pageCount?: number; askPart?: boolean; onPartAsked?(): void; scanned?: boolean; ocrMissing?: boolean; onSetUpOcr?(): void; topUp?: { label: string; url: string }; fallback?: { name: string; continue(id: string): Promise<void> } } = {}) => {
  act(() => root.render(<SourceConversionBanner key={shown.path} file={shown} task={value} disabled={false} {...context} {...callbacks} />));
  return callbacks;
};
const button = (text: string) => Array.from(container.querySelectorAll("button")).find(item => item.textContent === text);
/** The banner's own buttons; the ways to convert under the arrow are read with `methods`. */
const labels = () => Array.from(container.querySelectorAll("button:not(.app-select-trigger):not([role='option'])")).map(item => item.textContent);
const methodMenu = () => container.querySelector<HTMLButtonElement>(".source-conversion-method .app-select-trigger");
const options = () => Array.from(container.querySelectorAll<HTMLButtonElement>("[role='option']"));
/** The ways under the arrow, those that can't be used now marked. */
const toggle = () => act(() => { methodMenu()!.dispatchEvent(new window.Event("click", { bubbles: true })); });
const methods = () => {
  toggle();
  const listed = options().map(option => `${option.textContent}${option.disabled ? "（不可用）" : ""}`);
  toggle();
  return listed;
};
const chooseMethod = async (text: string) => {
  toggle();
  await act(async () => { options().find(option => option.textContent === text)!.dispatchEvent(new window.Event("click", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
};
const detail = () => container.querySelector(".source-conversion-detail")!.textContent;
const prompt = () => container.querySelector(".source-conversion-prompt");
/** Clicks and lets the hand-off's connection check settle. */
const press = (text: string) => act(async () => { button(text)!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });

beforeEach(() => {
  const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>');
  vi.stubGlobal("window", window); vi.stubGlobal("document", document); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // The menu of ways to convert tells other menus it opened.
  vi.stubGlobal("CustomEvent", window.CustomEvent);
  // The connection prompt opens in the top layer.
  const element = window.HTMLElement.prototype, matches = element.matches;
  Object.assign(element, {
    showPopover(this: HTMLElement) { this.setAttribute("data-popover-open", ""); },
    hidePopover(this: HTMLElement) { this.removeAttribute("data-popover-open"); },
    matches(this: HTMLElement, selector: string) { return selector === ":popover-open" ? this.hasAttribute("data-popover-open") : matches.call(this, selector); }
  });
  container = document.getElementById("root")!; root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

describe("source conversion banner", () => {
  it("offers conversion through the size limit and explains how to split a larger PDF before hand-off", () => {
    const limit = 100 * 1024 * 1024, over = { ...file, size: limit + 1 };
    const callbacks = { ...handlers(), onSetConversionNeeded: vi.fn(async () => {}) };
    render(undefined, callbacks, { ...file, size: limit }, { pageCount: 198 });
    expect(labels()).toContain("先转一部分");
    expect(methods()).toContain("交给外部 AI 应用");
    render(undefined, callbacks, over, { pageCount: 198 });
    expect(detail()).toContain("超过 100 MB");
    expect(detail()).toContain("拆分");
    expect(labels()).toEqual(["不需要转换"]);
    expect(methodMenu()).toBeNull();
    render(undefined, callbacks, { ...over, earlierConversions: ["/w/期中卷.chalklee"] });
    expect(labels()).toEqual(["打开 ChalkLee"]);
  });

  it.each([
    ["wsd", "EE 原稿"], ["md", "Markdown 文档"], ["markdown", "Markdown 文档"], ["tex", "LaTeX 原稿"]
  ] as const)("opens the same rules panel from the default button and menu for a .%s original", async (extension, title) => {
    const name = `练习.${extension}`;
    const original = { ...file, extension, path: `/w/${name}`, name };
    const actions = render(undefined, handlers(), original);
    expect(container.querySelector("strong")!.textContent).toBe(title);
    expect(labels()).toEqual(["按规则转换"]);
    expect(methods()).toEqual(["用 ChalkLee AI 转换", "交给外部 AI 应用", "按规则转换（不用 AI）"]);
    await press("按规则转换");
    expect(actions.onPreviewRules).toHaveBeenCalledTimes(1);
    await chooseMethod("按规则转换（不用 AI）");
    expect(actions.onPreviewRules).toHaveBeenCalledTimes(2);
    expect(actions.onStart).not.toHaveBeenCalled();
  });

  it("keeps the preview’s AI fallback and manual choices local to the current original", async () => {
    const note = { ...file, extension: "md" as const, path: "/w/练习.md", name: "练习.md" };
    const actions = render(undefined);
    await chooseMethod("交给外部 AI 应用");
    expect(actions.onCopyInstruction).toHaveBeenCalledWith(false);
    render(undefined, actions, note);
    expect(labels()).toEqual(["按规则转换"]);
    await press("按规则转换");
    expect(actions.onPreviewRules).toHaveBeenCalledTimes(1);
    expect(actions.onStart).not.toHaveBeenCalled();
    // The fallback in a preview with no questions offers AI for this original only.
    act(() => actions.onPreviewRules.mock.calls[0][0]());
    expect(labels()).toEqual(["用 ChalkLee AI 转换"]);
    await chooseMethod("用 ChalkLee AI 转换");
    expect(actions.onStart).toHaveBeenLastCalledWith({ sourcePath: note.path, expectedModifiedAt: 1, priority: true });
    await chooseMethod("交给外部 AI 应用");
    expect(actions.onCopyInstruction).toHaveBeenCalledTimes(2);
    render(undefined, actions, { ...note, path: "/w/另一份.md" });
    expect(labels()).toEqual(["按规则转换"]);
    render(undefined, actions, file);
    expect(labels()).toEqual(["用 ChalkLee AI 转换"]);
  });

  it("defaults to ChalkLee AI for a DOC original and starts the selected file", async () => {
    const doc = { ...file, extension: "doc" as const, path: "/w/旧试卷.DOC", name: "旧试卷.DOC" };
    const callbacks = render(undefined, handlers(), doc);
    expect(container.querySelector("strong")!.textContent).toBe("DOC 原稿");
    expect(labels()).toEqual(["用 ChalkLee AI 转换"]);
    expect(methods()).toEqual(["用 ChalkLee AI 转换", "交给外部 AI 应用", "按规则转换（不用 AI）"]);
    await chooseMethod("交给外部 AI 应用");
    expect(callbacks.onCopyInstruction).toHaveBeenCalledWith(false);
    // The hand-off stays available while this original is open.
    expect(labels()).toEqual(["如何接入", "交给外部 AI 应用"]);
    await chooseMethod("用 ChalkLee AI 转换");
    expect(callbacks.onStart).toHaveBeenCalledWith({ sourcePath: doc.path, expectedModifiedAt: doc.modifiedAt, priority: true });
    expect(labels()).toEqual(["用 ChalkLee AI 转换"]);
  });

  it("lets the markers be changed once the rules have converted an original, into the same ChalkLee", async () => {
    const path = "/w/lesson.chalklee", result = { file: { ...file, path, extension: "chalklee" }, record: { questionCount: 3 } } as unknown as ConversionTask["result"];
    const callbacks = render(task({ status: "completed", method: "rules", result }));
    expect(labels()).toEqual(["调整标记", "打开 ChalkLee"]);
    await press("调整标记");
    expect(callbacks.onPreviewRules).toHaveBeenCalledWith(expect.any(Function), path);
    expect(callbacks.onStart).not.toHaveBeenCalled();
    render(task({ status: "completed", result }), callbacks);
    expect(labels()).toEqual(["打开 ChalkLee"]);
  });

  it("previews the rules for a PDF and keeps AI available if the rules fail", async () => {
    const callbacks = render(undefined);
    expect(methods()).toEqual(["用 ChalkLee AI 转换", "交给外部 AI 应用", "按规则转换（不用 AI）"]);
    await chooseMethod("按规则转换（不用 AI）");
    expect(callbacks.onPreviewRules).toHaveBeenCalledTimes(1);
    expect(labels()).toEqual(["按规则转换"]);
    await press("按规则转换");
    expect(callbacks.onPreviewRules).toHaveBeenCalledTimes(2);
    expect(callbacks.onStart).not.toHaveBeenCalled();
    // A conversion by rules that could not finish leaves every way open, ChalkLee AI starting over.
    render(task({ status: "failed", method: "rules", error: "这份 PDF 没有可以直接读取的文字（多为扫描件），不能按规则转换。请用 ChalkLee AI 转换。" }), callbacks);
    expect(detail()).toContain("不能按规则转换");
    await chooseMethod("用 ChalkLee AI 转换");
    expect(callbacks.onStart).toHaveBeenCalledWith({ sourcePath: file.path, expectedModifiedAt: 1, priority: true, force: true });
    render(undefined, callbacks, file, { scanned: true });
    expect(methods()).toContain("按规则转换（不用 AI）（不可用）");
    // Too long for one go: only part by part, by ChalkLee AI.
    render(undefined, callbacks, file, { pageCount: 260 });
    expect(labels()).toEqual(["先转一部分"]);
    expect(methods()).toEqual(["用 ChalkLee AI 转换", "交给外部 AI 应用（不可用）", "按规则转换（不用 AI）（不可用）"]);
  });

  describe("a long PDF", () => {
    const pages = (label: string) => container.querySelector<HTMLInputElement>(`input[aria-label='${label}']`)!;
    const choose = (index: number) => act(() => { const input = container.querySelectorAll<HTMLInputElement>("input[type='radio']")[index]; input.checked = true; input.click(); });
    const submit = () => act(async () => { container.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
    const partly = (patch: Partial<ConversionTask> = {}) => task({ status: "completed", part: { from: 1, to: 10, context: [] }, ...patch,
      result: { file: { ...file, path: "/w/期中卷.chalklee", extension: "chalklee" }, record: { questionCount: 9, pages: { count: 195, parts: [{ from: 1, to: 10 }] } } } as unknown as ConversionTask["result"] });

    it("is tried on its first pages, while a short one converts at once", async () => {
      const callbacks = render(undefined, handlers(), file, { pageCount: 20 });
      expect(labels()).toEqual(["用 ChalkLee AI 转换"]);
      render(undefined, callbacks, file, { pageCount: 60 });
      expect(detail()).toBe("共 60 页，可以先转几页看看效果");
      expect(labels()).toEqual(["先转一部分"]);
      await press("先转一部分");
      expect([pages("开始页").value, pages("结束页").value]).toEqual(["1", "10"]);
      await submit();
      expect(callbacks.onStart).toHaveBeenCalledWith({ sourcePath: file.path, expectedModifiedAt: 1, priority: true, part: { from: 1, to: 10 } });
      expect(prompt()).toBeNull();
    });

    it("says beforehand that the model is slow or its allowance small, unless the PDF is short", async () => {
      const caution = "豆包 CLI 转换较慢，适合几页的短文档", usual = "转换为 ChalkLee 后可编辑题目、公式和排版，原稿保留";
      const model = { conversionModel: "豆包", caution };
      const callbacks = render(undefined, handlers(), file, { ...model, pageCount: 8 });
      expect(detail()).toBe(caution);
      expect(labels()).toEqual(["用 ChalkLee AI 转换"]);
      render(undefined, callbacks, file, { ...model, pageCount: 60 });
      expect(detail()).toBe(caution);
      expect(labels()).toEqual(["先转一部分"]);
      // Short, or its pages not counted yet.
      for (const pageCount of [3, 0]) { render(undefined, callbacks, file, { ...model, pageCount }); expect(detail()).toBe(usual); }
      // A Word original's pages are not known. Once it is converting, how far it got is what is said.
      const word = { ...file, path: "/w/期中卷.docx", extension: "docx" as const };
      render(undefined, callbacks, word, model);
      expect(detail()).toBe(caution);
      render(task({ status: "queued" }), callbacks, word, model);
      expect(detail()).not.toContain(caution);
      // The rules and an outside app do not use the model.
      const note = { ...file, path: "/w/期中卷.md", extension: "md" as const };
      render(undefined, callbacks, note, model);
      expect(detail()).not.toContain(caution);
    });

    it("can be converted whole from the same place, part by part", async () => {
      const callbacks = render(undefined, handlers(), file, { pageCount: 260 });
      // An outside app could only convert it whole, which is too long.
      expect(labels()).toEqual(["先转一部分"]);
      expect(methods()).toEqual(["用 ChalkLee AI 转换", "交给外部 AI 应用（不可用）", "按规则转换（不用 AI）（不可用）"]);
      await press("先转一部分");
      expect(container.textContent).toContain("全部 260 页");
      choose(1);
      await submit();
      expect(callbacks.onStart).toHaveBeenCalledWith(expect.objectContaining({ part: "rest" }));
    });

    it("hands off the whole PDF as a new conversion when the result made in parts is gone", async () => {
      const callbacks = render(partly(), handlers(), file, { pageCount: 195, resultAvailable: false });
      expect(methods()).toContain("交给外部 AI 应用");
      await chooseMethod("交给外部 AI 应用");
      expect(callbacks.onCopyInstruction).toHaveBeenCalledWith(false);
      expect(callbacks.onResume).not.toHaveBeenCalled();
    });

    it("goes on from what is converted, whether or not a task still remembers it", async () => {
      const callbacks = render(partly());
      expect(container.querySelector("strong")!.textContent).toBe("已转换第 1–10 页");
      expect(detail()).toBe("共 195 页，还有 185 页没转");
      expect(labels()).toEqual(["重转这部分", "打开 ChalkLee", "接着转"]);
      await press("接着转");
      expect([pages("开始页").value, pages("结束页").value]).toEqual(["11", "30"]);
      expect(container.textContent).toContain("剩余的全部 185 页");
      await submit();
      expect(callbacks.onStart).toHaveBeenLastCalledWith({ sourcePath: file.path, expectedModifiedAt: 1, priority: true, part: { from: 11, to: 30 } });

      render(undefined, callbacks, { ...file, partConversion: { path: "/w/期中卷.chalklee", count: 195, parts: [{ from: 1, to: 10 }, { from: 60, to: 67 }] } }, { pageCount: 195 });
      expect(container.querySelector("strong")!.textContent).toBe("已转换第 1–10、60–67 页");
      expect(labels()).toEqual(["打开 ChalkLee", "接着转"]);
      await press("打开 ChalkLee");
      expect(callbacks.onOpenDocument).toHaveBeenCalledWith("/w/期中卷.chalklee");
      await press("接着转"); await submit();
      expect(callbacks.onStart).toHaveBeenLastCalledWith(expect.objectContaining({ part: { from: 11, to: 30 }, into: "/w/期中卷.chalklee" }));
    });

    it("asks at once when chosen from the menu, also for a short one", async () => {
      const onPartAsked = vi.fn();
      const callbacks = render(undefined, handlers(), file, { pageCount: 0, askPart: true, onPartAsked });
      expect(prompt()).toBeNull();
      render(undefined, callbacks, file, { pageCount: 13, askPart: true, onPartAsked });
      expect([pages("开始页").value, pages("结束页").value]).toEqual(["1", "10"]);
      await submit();
      expect(onPartAsked).toHaveBeenCalled();
    });

    it("suggests OCR where the pages of a long scan are chosen, and still converts without it", async () => {
      const onSetUpOcr = vi.fn(), long = { pageCount: 195, scanned: true, ocrMissing: true, conversionModel: "DeepSeek", onSetUpOcr };
      let callbacks = render(undefined, handlers(), file, long);
      await press("先转一部分");
      expect(prompt()!.textContent).toContain("没有设置文字识别（OCR）");
      expect(Array.from(prompt()!.querySelectorAll("footer button")).map(item => item.textContent)).toEqual(["取消", "仍然转换", "设置 OCR"]);
      await press("设置 OCR");
      expect(onSetUpOcr).toHaveBeenCalledOnce();
      expect(callbacks.onStart).not.toHaveBeenCalled();
      expect(prompt()).toBeNull();
      await press("先转一部分"); await submit();
      expect(callbacks.onStart).toHaveBeenCalledWith(expect.objectContaining({ part: { from: 1, to: 10 } }));

      // Pages with a text layer are read from it, with OCR set up nothing is to be said, and a short scan is soon read.
      for (const other of [{ scanned: false }, { ocrMissing: false }, { pageCount: 20, askPart: true }, { conversionModel: undefined }]) {
        callbacks = render(undefined, handlers(), file, { ...long, ...other });
        if (!prompt()) await press("先转一部分");
        expect(prompt()!.textContent).not.toContain("OCR");
        expect(prompt()!.querySelector("footer .primary")!.textContent).toBe("开始转换");
        act(() => root.render(<></>));
      }
    });

    it("keeps the prompt open with the reason when the conversion can't start", async () => {
      const callbacks = { ...handlers(), onStart: vi.fn(async () => { throw new Error("Error invoking remote method 'conversion:start': Error: 这份 PDF 的页面都已转换。"); }) } as ReturnType<typeof handlers>;
      render(undefined, callbacks, file, { pageCount: 60 });
      await press("先转一部分"); await submit();
      expect(prompt()!.querySelector("[role='alert']")!.textContent).toBe("这份 PDF 的页面都已转换。");
    });

    it("says why converting the rest stopped, and names the pages being converted", () => {
      render(partly({ paused: "模型余额或额度不足，已暂停，前面的内容已保存" }));
      expect(detail()).toBe("模型余额或额度不足，已暂停，前面的内容已保存");
      expect(container.querySelector(".source-conversion-banner")!.className).not.toContain("is-done");
      render(task({ status: "failed", error: "这份 PDF 有 260 页，一次最多转换 200 页，请先转一部分。" }), handlers(), file, { pageCount: 260 });
      expect(labels()).toEqual(["先转一部分"]);
    });
  });

  it("keeps an original for reading, and brings it back for conversion", async () => {
    const onSetConversionNeeded = vi.fn(async () => {});
    const callbacks = { ...handlers(), onSetConversionNeeded } as ReturnType<typeof handlers>;
    render(undefined, callbacks);
    expect(labels()).toEqual(["不需要转换", "用 ChalkLee AI 转换"]);
    await press("不需要转换");
    expect(onSetConversionNeeded).toHaveBeenCalledWith(false);
    render(undefined, callbacks, { ...file, noConversion: true });
    expect(container.querySelector("strong")!.textContent).toBe("PDF 原稿");
    expect(detail()).toBe("不需要转换，只用来阅读");
    expect(labels()).toEqual(["需要转换"]);
    await press("需要转换");
    expect(onSetConversionNeeded).toHaveBeenLastCalledWith(true);
  });

  it("offers to convert a note that reads like a paper, or to keep it as a note", async () => {
    const onSetConversionNeeded = vi.fn(async () => {});
    const note = { ...file, extension: "md" as const, path: "/w/单元练习.md", name: "单元练习.md" };
    render(undefined, { ...handlers(), onSetConversionNeeded } as ReturnType<typeof handlers>, note);
    expect(container.querySelector("strong")!.textContent).toBe("Markdown 文档");
    expect(detail()).toBe("转换为 ChalkLee 后可排版、打印，这份 Markdown 保留");
    expect(labels()).toEqual(["不需要转换", "按规则转换"]);
    await press("不需要转换");
    expect(onSetConversionNeeded).toHaveBeenCalledWith(false);
  });

  it("lets a note whose ChalkLee was deleted be converted again or kept as a note", async () => {
    const onSetConversionNeeded = vi.fn(async () => {});
    const note = { ...file, extension: "md" as const, path: "/w/单元练习.md", name: "单元练习.md" };
    const result = { file: { ...file, path: "/w/单元练习.chalklee", extension: "chalklee" } } as ConversionTask["result"];
    const callbacks = render(task({ source: note, snapshot: note, status: "completed", result }), { ...handlers(), onSetConversionNeeded } as ReturnType<typeof handlers>, note, { resultAvailable: false });
    expect(container.querySelector("strong")!.textContent).toBe("转换结果不可用");
    expect(labels()).toEqual(["不需要转换", "按规则转换"]);
    await press("不需要转换");
    expect(onSetConversionNeeded).toHaveBeenCalledWith(false);
    await press("按规则转换");
    expect(callbacks.onPreviewRules).toHaveBeenCalledTimes(1);
    expect(callbacks.onStart).not.toHaveBeenCalled();
    await chooseMethod("用 ChalkLee AI 转换");
    expect(callbacks.onStart).toHaveBeenCalledWith({ sourcePath: note.path, expectedModifiedAt: 1, force: true, priority: true });
  });

  it("offers conversion when a readable historical result is in another folder", async () => {
    const result = { file: { ...file, path: "/w/备份/期中卷.chalklee", extension: "chalklee" } } as ConversionTask["result"];
    const callbacks = render(task({ status: "completed", result }), handlers(), file, { resultAvailable: true });
    expect(labels()).toEqual(["重新转换"]);
    expect(detail()).toContain("移到别处");
    await press("重新转换");
    expect(callbacks.onStart).toHaveBeenCalledWith({ sourcePath: file.path, expectedModifiedAt: 1, force: true, priority: true });
    expect(callbacks.onOpenResult).not.toHaveBeenCalled();
  });
  it("offers proofreading or keeping a finished first draft, and shows a running proofread with its own steps", async () => {
    const result = { file: { ...file, path: "/w/期中卷.chalklee", extension: "chalklee" } } as ConversionTask["result"];
    const drafted = task({ status: "drafted", result, progress: { sourcePath: file.path, completed: 10, total: 10, message: "正在保存文档" } });
    const callbacks = render(drafted);
    expect(container.querySelector("strong")!.textContent).toBe("初稿完成");
    expect(labels()).toEqual(["不校对", "ChalkLee AI 校对", "打开 ChalkLee"]);
    expect(detail()).toBe("打开看看是否够用；需要时让 AI 对照原稿校对");
    await press("ChalkLee AI 校对");
    expect(callbacks.onProofread).toHaveBeenCalledWith("t1");
    await press("不校对");
    expect(callbacks.onSkipProofread).toHaveBeenCalledWith("t1");
    render({ ...drafted, status: "running", phase: "proofread", proofreadFromMs: 0, startedAt: Date.now() - 2 * 60_000,
      progress: { sourcePath: file.path, completed: 10, total: 10, stage: "reviewing", reviewed: 3, message: "正在对照原稿核对第 4 页" } }, callbacks);
    expect(container.querySelector("strong")!.textContent).toBe("ChalkLee AI 正在校对");
    expect(detail()).toBe("正在对照原稿核对第 4 页，已用 2 分钟");
    expect(labels()).toEqual(["停止校对"]);
    render({ ...drafted, status: "failed", phase: "proofread", error: "ChalkLee AI 校对尚未完成，已保存校对进度，可继续校对。" }, callbacks);
    expect(container.querySelector("strong")!.textContent).toBe("校对未完成");
    expect(labels()).toEqual(["不校对", "继续校对", "打开 ChalkLee"]);
  });
  it("offers a fresh conversion when a finished task's result is unavailable, and opens it again after repair", async () => {
    const result = { file: { ...file, path: "/w/期中卷.chalklee", extension: "chalklee" } } as ConversionTask["result"];
    const finished = task({ status: "completed", result });
    const callbacks = render(finished, handlers(), file, { resultAvailable: false });
    expect(container.querySelector("strong")!.textContent).toBe("转换结果不可用");
    expect(labels()).toEqual(["重新转换"]);
    expect(detail()).toContain("原稿保留");
    await press("重新转换");
    expect(callbacks.onStart).toHaveBeenCalledWith({ sourcePath: file.path, expectedModifiedAt: 1, force: true, priority: true });
    expect(callbacks.onResume).not.toHaveBeenCalled();
    render(finished, callbacks, file, { resultAvailable: true });
    expect(labels()).toEqual(["打开 ChalkLee"]);
    await press("打开 ChalkLee");
    expect(callbacks.onOpenResult).toHaveBeenCalledWith(finished);
  });
  it("opens another valid result when the task's own result is unavailable", async () => {
    const result = { file: { ...file, path: "/w/已删除.chalklee", extension: "chalklee" } } as ConversionTask["result"];
    const callbacks = render(task({ status: "completed", result }), handlers(), { ...file, convertedTo: ["/w/副本.chalklee"] }, { resultAvailable: false });
    expect(labels()).toEqual(["重新转换", "打开 ChalkLee"]);
    await press("打开 ChalkLee");
    expect(callbacks.onOpenDocument).toHaveBeenCalledWith("/w/副本.chalklee");
    expect(callbacks.onOpenResult).not.toHaveBeenCalled();
  });
  it("opens an earlier result instead of converting again, and converts again only on request", async () => {
    const callbacks = render(undefined, handlers(), { ...file, convertedTo: ["/w/期中卷.chalklee"] });
    expect(container.querySelector("strong")!.textContent).toBe("已转换为 ChalkLee");
    expect(labels()).toEqual(["重新转换", "打开 ChalkLee"]);
    await act(async () => button("打开 ChalkLee")!.click());
    expect(callbacks.onOpenDocument).toHaveBeenCalledWith("/w/期中卷.chalklee");
    await act(async () => button("重新转换")!.click());
    expect(callbacks.onStart).toHaveBeenCalledWith({ sourcePath: file.path, expectedModifiedAt: 1, force: true, priority: true, into: "/w/期中卷.chalklee" });
  });
  it("tells an original edited after conversion apart from a new one, and opens or reconverts it", async () => {
    const callbacks = render(undefined, handlers(), { ...file, earlierConversions: ["/w/期中卷.chalklee", "/w/其他/期中卷.chalklee"] });
    expect(container.querySelector("strong")!.textContent).toBe("转换后改过的原稿");
    expect(detail()).toContain("改动前的内容");
    expect(detail()).toContain("你改过的内容保留");
    expect(labels()).toEqual(["重新转换", "打开 ChalkLee"]);
    await act(async () => button("打开 ChalkLee")!.click());
    expect(callbacks.onOpenDocument).toHaveBeenCalledWith("/w/期中卷.chalklee");
    await act(async () => button("重新转换")!.click());
    expect(callbacks.onStart).toHaveBeenCalledWith({ sourcePath: file.path, expectedModifiedAt: 1, force: true, priority: true, into: "/w/期中卷.chalklee" });
  });
  it("labels the copy kept at conversion without offering to convert it", () => {
    render(undefined, handlers(), { ...file, path: "/w/.chalklee/sources/abc.pdf" });
    expect(container.querySelector("strong")!.textContent).toBe("转换时的原稿");
    expect(detail()).toContain("原文件已更改或移出工作区");
    expect(labels()).toEqual([]);
  });
  it("tells the built-in conversion and the hand-off to an outside AI app apart by who does the work", async () => {
    const callbacks = render(undefined, handlers(), file, { conversionModel: "qwen3-vl-plus-百炼" });
    expect(container.querySelector("strong")!.textContent).toBe("PDF 原稿");
    expect(detail()).toBe("转换为 ChalkLee 后可编辑题目、公式和排版，原稿保留");
    // Teachers know AI apps, not agents.
    expect(container.textContent).not.toContain("Agent");
    expect(labels()).toEqual(["用 ChalkLee AI 转换"]);
    expect(button("用 ChalkLee AI 转换")!.getAttribute("title")).toContain("ChalkLee AI 用“qwen3-vl-plus-百炼”识别");
    await chooseMethod("交给外部 AI 应用");
    expect(button("交给外部 AI 应用")!.getAttribute("title")).toBe("复制一句转换指令，到 WorkBuddy、Codex 等外部 AI 应用中粘贴发送；它用自己的模型转换，结果保存在这个工作区");
    expect(callbacks.onCopyInstruction).toHaveBeenCalledWith(false);
    // The label stays put; the check icon and the detail say it was copied, with a way to connect an app.
    expect(labels()).toEqual(["如何接入", "交给外部 AI 应用"]);
    expect(detail()).toContain("已复制，粘贴到 WorkBuddy 等外部 AI 应用中发送，进度会显示在这里");
    // Where to paste stays after the button's brief check mark is gone.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 2100)); });
    expect(detail()).toContain("已复制");
    await act(async () => button("如何接入")!.click());
    expect(callbacks.onSetUpAgent).toHaveBeenCalled();
    expect(callbacks.onStart).not.toHaveBeenCalled();
    await chooseMethod("用 ChalkLee AI 转换");
    expect(callbacks.onStart).toHaveBeenCalledWith({ sourcePath: file.path, expectedModifiedAt: 1, priority: true });
  });
  it("does not infer a new conversion's app from a deleted historical result", async () => {
    const completed = task({ status: "completed", agent: "WorkBuddy", result: { file: { ...file, path: "/w/期中卷.chalklee", extension: "chalklee" } } as ConversionTask["result"] });
    render(completed, handlers(), { ...file, extension: "docx", path: "/w/期中卷.docx", name: "期中卷.docx" }, { resultAvailable: false });
    expect(labels()).toEqual(["重新转换"]);
    await chooseMethod("交给外部 AI 应用");
    expect(detail()).toContain("粘贴到 WorkBuddy 等外部 AI 应用中发送");
    render(undefined, handlers(), file);
    expect(labels()).toEqual(["用 ChalkLee AI 转换"]);
  });
  it("keeps a local handoff from targeting a remote folder until the teacher switches back", async () => {
    const switchBack = vi.fn(async () => ({ enabled: true }));
    Object.assign(window, { chalkLee: { useLocalWorkspaceForMcp: switchBack } });
    const callbacks = { ...handlers(), onCheckConnection: vi.fn(async () => externalConnectionOf({ enabled: true, remoteTarget: "远程资料" })) };
    render(undefined, callbacks, file);
    await chooseMethod("交给外部 AI 应用");
    expect(callbacks.onCopyInstruction).not.toHaveBeenCalled();
    await press("切回本地并复制");
    expect(switchBack).toHaveBeenCalledOnce();
    expect(callbacks.onCopyInstruction).toHaveBeenCalledOnce();
  });
  it("stops and asks before copying while outside apps cannot connect", async () => {
    const callbacks = { ...handlers(), onCheckConnection: vi.fn(async (): Promise<ExternalConnection> => "off") };
    render(undefined, callbacks, file);
    await chooseMethod("交给外部 AI 应用");
    // Nothing is copied yet: the prompt under the button has to be answered.
    expect(callbacks.onCopyInstruction).not.toHaveBeenCalled();
    expect(prompt()?.querySelector("strong")?.textContent).toBe("外部 AI 应用现在连不上 ChalkLee");
    expect(prompt()?.textContent).toContain("连接已在设置中关闭，打开后它才能在 ChalkLee 里做事。");
    expect(button("交给外部 AI 应用")!.getAttribute("aria-expanded")).toBe("true");
    await press("取消");
    expect(prompt()).toBeNull();
    expect(callbacks.onCopyInstruction).not.toHaveBeenCalled();
    await press("交给外部 AI 应用");
    await press("打开连接并复制");
    expect(callbacks.onEnableConnection).toHaveBeenCalled();
    expect(callbacks.onCopyInstruction).toHaveBeenCalledWith(false);
    expect(prompt()).toBeNull();
    expect(detail()).toContain("已复制，粘贴到 WorkBuddy 等外部 AI 应用中发送，进度会显示在这里");
  });
  it("explains a connection that failed to start, and copies only when asked", async () => {
    const callbacks = { ...handlers(), onCheckConnection: vi.fn(async (): Promise<ExternalConnection> => "off"), onEnableConnection: vi.fn(async (): Promise<ExternalConnection> => "failed") };
    render(undefined, callbacks);
    await chooseMethod("交给外部 AI 应用");
    await press("打开连接并复制");
    // Turned on but not running: the prompt says so instead of copying into nowhere.
    expect(prompt()?.querySelector("strong")?.textContent).toBe("外部 AI 应用的连接没能启动");
    expect(callbacks.onCopyInstruction).not.toHaveBeenCalled();
    await press("查看原因");
    expect(callbacks.onSetUpAgent).toHaveBeenCalled();
    expect(prompt()).toBeNull();
    callbacks.onCheckConnection.mockResolvedValue("failed");
    await press("交给外部 AI 应用");
    expect(labels().slice(-2)).toEqual(["仍然复制", "查看原因"]);
    await press("仍然复制");
    expect(callbacks.onCopyInstruction).toHaveBeenCalledWith(false);
    // A refused switch keeps the prompt open with the reason; an unreadable state copies anyway.
    act(() => root.unmount()); root = createRoot(container);
    const refused = { ...handlers(), onCheckConnection: vi.fn(async (): Promise<ExternalConnection> => "off"), onEnableConnection: vi.fn(async (): Promise<ExternalConnection> => { throw new Error("无法写入设置"); }) };
    render(undefined, refused);
    await chooseMethod("交给外部 AI 应用");
    await press("打开连接并复制");
    expect(prompt()?.querySelector(".source-conversion-prompt-error")?.textContent).toBe("无法写入设置");
    act(() => root.unmount()); root = createRoot(container);
    const unknown = { ...handlers(), onCheckConnection: vi.fn(async (): Promise<ExternalConnection> => { throw new Error("desktop only"); }) };
    render(undefined, unknown);
    await chooseMethod("交给外部 AI 应用");
    expect(unknown.onCopyInstruction).toHaveBeenCalled();
    expect(prompt()).toBeNull();
    expect([externalConnectionOf({ enabled: false }), externalConnectionOf({ enabled: true, error: "端口被占用" }), externalConnectionOf({ enabled: true })]).toEqual(["off", "failed", "ready"]);
  });
  it("shows an external conversion generically with its last activity and lets the person stop it", async () => {
    const callbacks = render(task({ agent: "WorkBuddy", sessionId: "s1", updatedAt: Date.now() - 5 * 60_000 }));
    expect(container.querySelector("strong")!.textContent).toBe("外部 AI 正在转换");
    expect(detail()).toBe("进度在外部 AI 应用中查看，最近活动 5 分钟前");
    expect(labels()).toEqual(["停止转换"]);
    await act(async () => button("停止转换")!.click());
    expect(callbacks.onStop).toHaveBeenCalledWith("t1");
    render(task({ agent: "WorkBuddy", sessionId: "s1" }));
    expect(container.textContent).not.toContain("最近活动");
  });
  it.each(["外部 Agent", "rmcp", "executor-mcp", "quest-mcp-adaptor"])("keeps external client %s generic while converting", agent => {
    render(task({ agent, sessionId: "s1" }));
    expect(container.querySelector("strong")!.textContent).toBe("外部 AI 正在转换");
    expect(detail()).toBe("进度在外部 AI 应用中查看");
    expect(container.textContent).not.toContain(agent);
    render(task({ agent, sessionId: "s1", status: "interrupted" }));
    expect(container.querySelector("strong")!.textContent).toBe("转换已中断");
    expect(labels()).toEqual(["交给外部 AI 应用", "改用 ChalkLee AI 转换"]);
  });
  it("shows an idle external conversation as waiting and preserves the resume action", async () => {
    const callbacks = render(task({ agent: "DoubaoWork", sessionId: "s1", status: "interrupted", externalWait: "idle", error: "暂未收到新的转换进度，已保存的进度保留" }));
    expect(container.querySelector("strong")!.textContent).toBe("等待继续转换");
    expect(container.querySelector(".ai-import-spinner")).toBeNull();
    expect(detail()).toContain("已保存的进度保留");
    await press("交给外部 AI 应用");
    expect(callbacks.onCopyInstruction).toHaveBeenCalledWith(true);
  });
  it("names ChalkLee AI while it converts, and offers to cancel a conversion still waiting", () => {
    const now = Date.now();
    render(task({ startedAt: now - 6 * 60_000, updatedAt: now, progress: { sourcePath: file.path, completed: 5, total: 8, message: "正在对照原稿核对第 6 页" } }));
    expect(container.querySelector("strong")!.textContent).toBe("ChalkLee AI 正在转换");
    expect(detail()).toBe("正在对照原稿核对第 6 页，已用 6 分钟");
    render(task({ startedAt: now - 20 * 60_000, updatedAt: now - 6 * 60_000, progress: { sourcePath: file.path, completed: 5, total: 8, message: "正在对照原稿核对第 6 页" } }));
    expect(detail()).toBe("已有 6 分钟没有新进展，可停止后继续转换，已用 20 分钟");
    expect(container.querySelector(".source-conversion-banner.is-stalled")).not.toBeNull();
    expect(labels()).toEqual(["停止转换"]);
    render(task({ status: "stopping" }));
    expect(container.querySelector("strong")!.textContent).toBe("正在停止");
    render(task({ status: "queued" }));
    expect(container.querySelector("strong")!.textContent).toBe("等待转换");
    expect(labels()).toEqual(["取消等待"]);
  });
  it("offers any external AI app or ChalkLee AI an interrupted conversion", async () => {
    const callbacks = render(task({ agent: "WorkBuddy", sessionId: "s1", status: "interrupted", error: "已有 10 分钟没有新进展，可让 WorkBuddy 继续，或改用 ChalkLee AI 转换。" }));
    expect(container.querySelector("strong")!.textContent).toBe("转换已中断");
    expect(labels()).toEqual(["交给外部 AI 应用", "改用 ChalkLee AI 转换"]);
    await press("交给外部 AI 应用");
    expect(callbacks.onCopyInstruction).toHaveBeenCalledWith(true);
    expect(detail()).toBe("已复制，粘贴到任意已连接的外部 AI 应用中发送，从中断处接着转换如何接入");
    await act(async () => button("改用 ChalkLee AI 转换")!.click());
    expect(callbacks.onResume).toHaveBeenCalledWith("t1");
    act(() => root.unmount()); root = createRoot(container);
    render(task({ agent: "WorkBuddy", sessionId: "s1", status: "stopped" }));
    expect(labels()).toEqual(["交给外部 AI 应用", "改用 ChalkLee AI 转换"]);
  });
  describe("when a conversion did not finish", () => {
    const unfinished = (units: unknown[], questionCount = 12, patch: Partial<ConversionTask> = {}) => task({ status: "draft", ...patch,
      result: { file: { ...file, path: "/w/期中卷.chalklee", extension: "chalklee" }, record: { questionCount, model: "flash", conversion: { units } } } as unknown as ConversionTask["result"] });
    const pages = [{ status: "source-preserved", page: 3, reason: "第 3 页内容识别未完成" }, { status: "converted", page: 4 }];
    const balance = [{ status: "source-preserved", page: 1, reason: "模型余额或额度不足，进度已保存" }, { status: "source-preserved", page: 2, reason: "模型余额或额度不足，进度已保存" }];
    const banner = () => container.querySelector(".source-conversion-banner")!;

    it("says so plainly, without a tick, and continues from the banner", async () => {
      const callbacks = render(unfinished(pages));
      expect(container.querySelector("strong")!.textContent).toBe("转换未完成");
      expect(detail()).toBe("第 3 页没转好，其余已保存");
      expect(banner().classList.contains("is-done")).toBe(false);
      expect(banner().classList.contains("has-error")).toBe(true);
      expect(labels()).toEqual(["继续转换"]);
      await press("继续转换");
      expect(callbacks.onResume).toHaveBeenCalledWith("t1");
    });
    it("does not offer a document with nothing in it, even when continuing keeps stopping", () => {
      const empty = [{ status: "source-preserved", page: 1, reason: "题目还没整理完，进度已保存" }];
      render(unfinished(empty, 0));
      expect(detail()).toBe("还没有转出可用内容，进度已保存");
      expect(labels()).toEqual(["继续转换"]);
      render(unfinished(empty, 0, { unfinishedRuns: 4 }), handlers(), file, { conversionModelId: "flash" });
      expect(labels()).toEqual(["换个模型转换"]);
      // A handout has no questions, but its converted pages are still worth opening.
      render(unfinished(pages, 0, { unfinishedRuns: 4 }), handlers(), file, { conversionModelId: "flash" });
      expect(labels()).toEqual(["先用已转好的部分", "换个模型转换"]);
    });
    it("sends a balance or Key problem to settings, with continuing beside it for afterwards", async () => {
      const callbacks = render(unfinished(balance));
      expect(detail()).toBe("模型余额或额度不足，进度已保存");
      // A balance is topped up on the service's site, not in settings: without one known, continuing comes first. Without
      // another model, an AI app outside ChalkLee can go on from what is done.
      expect(labels()).toEqual(["打开模型设置", "继续转换", "交给外部 AI 应用"]);
      expect(container.querySelector("button.primary")!.textContent).toBe("继续转换");
      await press("打开模型设置");
      expect(callbacks.onChooseModel).toHaveBeenCalled();
      render(task({ status: "failed", error: '402: {"message":"Insufficient Balance"}' }), callbacks);
      expect(detail()).toBe("模型余额或额度不足，进度已保存");
      expect(labels()).toEqual(["交给外部 AI 应用", "打开模型设置", "继续转换"]);
      // Sent to top up where the model's balance is kept, then continuing is the thing to do.
      const opened = vi.fn();
      Object.assign(window, { open: opened });
      render(unfinished(balance), callbacks, file, { topUp: { label: "去 DeepSeek 充值", url: "https://platform.deepseek.com/" } });
      expect(labels()).toEqual(["去 DeepSeek 充值", "继续转换", "交给外部 AI 应用"]);
      await press("去 DeepSeek 充值");
      expect(opened).toHaveBeenCalledWith("https://platform.deepseek.com/", "_blank", "noopener");
      expect(container.querySelector("button.primary")!.textContent).toBe("继续转换");
      await press("继续转换");
      expect(callbacks.onResume).toHaveBeenCalled();
      // A Key is put right in settings.
      render(task({ status: "failed", error: "401 Unauthorized" }), callbacks);
      expect(labels()).toEqual(["交给外部 AI 应用", "继续转换", "打开模型设置"]);
    });
    it("lets the teacher resume a temporary Doubao pause without payment or setup", async () => {
      for (const error of ["豆包 CLI 请求过于频繁", "豆包 CLI 连接已断开", "豆包 CLI 没有返回转换结果", "豆包 CLI 尚未登录或登录已过期"]) {
        const callbacks = render(task({ status: "failed", error }), handlers(), file, { topUp: { label: "去充值", url: "https://example.org" } });
        expect(detail()).toContain(error);
        expect(labels().join(" ")).not.toMatch(/充值|设置/);
        expect(container.querySelector("button.primary")!.textContent).toBe("继续转换");
        await press("继续转换");
        expect(callbacks.onResume).toHaveBeenCalled();
      }
    });
    it("says when a command-line tool's allowance is back rather than to top it up", () => {
      const error = "豆包 CLI 的使用额度已用完，预计 12月22日 15:54 恢复。（近 7 天免费额度已用完，预计12月22日 15:54 恢复。）";
      render(task({ status: "failed", error }));
      expect(detail()).toBe("豆包 CLI 的额度已用完，预计 12月22日 15:54 恢复，进度已保存");
      expect(labels()).toEqual(["交给外部 AI 应用", "打开模型设置", "继续转换"]);
      const result = { file: { ...file, path: "/w/期中卷.chalklee", extension: "chalklee" }, record: { questionCount: 17, model: "auto", conversion: { followUp: { service: "豆包 CLI 这一小时的额度已用完，预计 15:40 恢复", questions: [], pages: [5, 8] } } } } as unknown as ConversionTask["result"];
      render(task({ status: "completed", result }));
      expect(detail()).toBe("豆包 CLI 这一小时的额度已用完，预计 15:40 恢复，第 5、8 页还没转好；额度恢复后继续转换，已转好的部分不重做");
    });
    it("does not call a document handed over after the balance ran out done, and offers topping up and continuing", async () => {
      const result = { file: { ...file, path: "/w/期中卷.chalklee", extension: "chalklee" }, record: { questionCount: 17, model: "flash", conversion: { followUp: { service: "模型余额或额度不足", questions: ["1", "2"], pages: [5, 8] } } } } as unknown as ConversionTask["result"];
      const callbacks = render(task({ status: "completed", result }), handlers(), file, { topUp: { label: "去 DeepSeek 充值", url: "https://platform.deepseek.com/" } });
      expect(container.querySelector("strong")!.textContent).toBe("转换未完成");
      expect(detail()).toBe("模型余额或额度不足，第 5、8 页还没转好；充值后继续转换，已转好的部分不重做");
      expect(container.querySelector(".is-done")).toBeNull();
      expect(container.querySelector(".has-error")).not.toBeNull();
      expect(labels()).toEqual(["打开 ChalkLee", "去 DeepSeek 充值", "继续转换", "交给外部 AI 应用"]);
      await press("打开 ChalkLee");
      expect(callbacks.onOpenResult).toHaveBeenCalled();
      // Handed to an app outside ChalkLee, which goes on from this document rather than convert the original anew.
      await press("交给外部 AI 应用");
      expect(callbacks.onCopyInstruction).toHaveBeenCalledWith(false);
      expect(detail()).toBe("已复制，粘贴到 WorkBuddy 等外部 AI 应用中发送，接着转换没转好的部分如何接入");
    });
    it("goes on with another model already added when the balance ran out, in one click", async () => {
      const result = { file: { ...file, path: "/w/期中卷.chalklee", extension: "chalklee" }, record: { questionCount: 17, model: "flash", conversion: { followUp: { service: "模型余额或额度不足", questions: ["1", "2"], pages: [5, 8] } } } } as unknown as NonNullable<ConversionTask["result"]>;
      const fallback = { name: "千问", continue: vi.fn(async () => {}) };
      const stopped = task({ status: "completed", result });
      render(stopped, handlers(), file, { topUp: { label: "去 DeepSeek 充值", url: "https://platform.deepseek.com/" }, fallback });
      expect(labels()).toEqual(["打开 ChalkLee", "去 DeepSeek 充值", "继续转换", "改用千问继续"]);
      expect(container.querySelector("button.primary")!.textContent).toBe("改用千问继续");
      await press("改用千问继续");
      expect(fallback.continue).toHaveBeenCalledWith(stopped.id);
      // Without a known place to top up, no settings detour either: continuing or the other model.
      render(task({ status: "failed", error: '402: {"message":"Insufficient Balance"}' }), handlers(), file, { fallback: { ...fallback, name: "Claude" } });
      expect(labels()).toEqual(["交给外部 AI 应用", "继续转换", "改用 Claude 继续"]);
      // Only for a balance: a Key is put right in settings.
      render(task({ status: "failed", error: "401 Unauthorized" }), handlers(), file, { fallback });
      expect(labels()).toEqual(["交给外部 AI 应用", "继续转换", "打开模型设置"]);
    });
    it("only goes on when paused for using far more than conversions do, with nothing to put right in settings", async () => {
      const result = { file: { ...file, path: "/w/期中卷.chalklee", extension: "chalklee" }, record: { questionCount: 17, model: "flash", conversion: { followUp: { service: "这份转换的模型用量比平常高出很多", questions: [], pages: [5, 8] } } } } as unknown as NonNullable<ConversionTask["result"]>;
      const paused = task({ status: "completed", result });
      const callbacks = render(paused, handlers(), file, { topUp: { label: "去 DeepSeek 充值", url: "https://platform.deepseek.com/" }, fallback: { name: "千问", continue: vi.fn(async () => {}) } });
      expect(container.textContent).toContain("这份转换的模型用量比平常高出很多，第 5、8 页还没转好；需要时继续转换，已转好的部分不重做");
      expect(labels()).toEqual(["打开 ChalkLee", "继续转换"]);
      expect(container.querySelector("button.primary")!.textContent).toBe("继续转换");
      await press("继续转换");
      expect(callbacks.onResume).toHaveBeenCalledWith(paused.id);
    });
    it("offers what is done and another model once this one keeps stopping, and continues after the change", async () => {
      const stuck = unfinished(pages, 12, { unfinishedRuns: 4 });
      const callbacks = render(stuck, handlers(), file, { conversionModelId: "flash" });
      expect(labels()).toEqual(["先用已转好的部分", "换个模型转换"]);
      await press("先用已转好的部分");
      expect(callbacks.onOpenResult).toHaveBeenCalledWith(stuck);
      render(stuck, handlers(), file, { conversionModelId: "another" });
      expect(labels()).toEqual(["先用已转好的部分", "继续转换"]);
    });
    it("continues a failed run under the same name as any other", () => {
      render(task({ status: "failed", error: "转换结果结构校验失败" }));
      expect(labels()).toEqual(["交给外部 AI 应用", "继续转换"]);
    });
  });
  it("keeps the built-in resume label beside the hand-off, and does not count questions to check once done", () => {
    render(task({ status: "interrupted" }));
    expect(labels()).toEqual(["交给外部 AI 应用", "继续转换"]);
    const result = { file: { ...file, path: "/w/期中卷.chalklee", extension: "chalklee" } } as ConversionTask["result"];
    render(task({ status: "completed", result }));
    expect(labels()).toEqual(["打开 ChalkLee"]);
    expect(detail()).toBe("打开 ChalkLee 编辑题目、公式和排版，原稿保留");
    render(task({ status: "completed", pendingReviewCount: 3, result: { ...result!, record: { warnings: [] } } as unknown as ConversionTask["result"] }));
    expect(detail()).toBe("打开 ChalkLee 编辑题目、公式和排版，原稿保留");
  });
});
