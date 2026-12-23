import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import type { ConversionTask } from "../../../shared/conversion/tasks";
import { ConversionUnfinishedBanner, unfinishedConversionFor } from "./ConversionUnfinishedBanner";

let root: Root;
let container: HTMLElement;
const source: WorkspaceFileNode = { kind: "file", id: "/w/卷.pdf", fileId: "/w/卷.pdf", path: "/w/卷.pdf", name: "卷.pdf", extension: "pdf", size: 1, modifiedAt: 1, status: "unparsed" };
const path = "/w/卷.chalklee";
const record = (reason?: string) => ({ questionCount: 12, model: "flash", conversion: { units: reason ? [{ status: "source-preserved", page: 1, reason }, { status: "source-preserved", page: 2, reason }] : [{ status: "source-preserved", page: 3 }, { status: "converted", page: 4 }] } });
const task = (patch: Partial<ConversionTask> = {}, reason?: string): ConversionTask => ({ id: "t1", workspaceRoot: "/w", source, snapshot: source, sourceHash: "a", status: "draft",
  result: { file: { ...source, path, extension: "chalklee" }, record: record(reason) } as unknown as ConversionTask["result"], createdAt: 0, updatedAt: Date.now(), elapsedMs: 0, attempt: 1, attempts: [], ...patch });
const callbacks = () => ({ onContinue: vi.fn(async () => {}), onConvertPart: vi.fn(async () => {}), onStop: vi.fn(async () => {}), onAcknowledge: vi.fn(async () => {}), onReview: vi.fn(async () => {}), onReveal: vi.fn(), onOpenSource: vi.fn(), onAsk: vi.fn(), onChooseModel: vi.fn() });
const render = (value: ConversionTask, handlers = callbacks(), model = "flash", topUp?: { label: string; url: string }) => { act(() => root.render(<ConversionUnfinishedBanner task={value} model={model} topUp={topUp} {...handlers} />)); return handlers; };
const labels = () => Array.from(container.querySelectorAll("button")).map(item => item.textContent);
const click = (text: string) => act(async () => { Array.from(container.querySelectorAll("button")).find(item => item.textContent === text)!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });

beforeEach(() => {
  const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>');
  vi.stubGlobal("window", window); vi.stubGlobal("document", document); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.getElementById("root")!; root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

describe("unfinished conversion banner on a document", () => {
  it("shows on the document of an unfinished conversion until the teacher says they know", () => {
    expect(unfinishedConversionFor([task()], path)?.id).toBe("t1");
    expect(unfinishedConversionFor([task({ dismissed: true })], path)).toBeUndefined();
    expect(unfinishedConversionFor([task({ noticeDismissed: true })], path)).toBeUndefined();
    expect(unfinishedConversionFor([task({ dismissed: true, noticeDismissed: false })], path)?.id).toBe("t1");
    expect(unfinishedConversionFor([task({ status: "completed" })], path)).toBeUndefined();
    expect(unfinishedConversionFor([task({ status: "running" })], path)).toBeUndefined();
    expect(unfinishedConversionFor([task({ status: "running", into: path })], path)?.id).toBe("t1");
    expect(unfinishedConversionFor([task({ status: "running", into: path, phase: "proofread" })], path)).toBeUndefined();
    // Converting again into the paper under a task of its own: it has no result yet, and the older task does not hide it.
    expect(unfinishedConversionFor([task(), task({ id: "t2", status: "running", into: path, result: undefined })], path)?.id).toBe("t2");
  });
  it("says what is left and continues or stays out of the way", async () => {
    const handlers = render(task());
    expect(container.querySelector("strong")!.textContent).toBe("转换未完成");
    expect(container.querySelector(".source-conversion-detail")!.textContent).toBe("第 3 页没转好，其余已保存");
    expect(labels()).toEqual(["知道了", "继续转换"]);
    await click("继续转换");
    expect(handlers.onContinue).toHaveBeenCalledWith("t1");
    await click("知道了");
    expect(handlers.onAcknowledge).toHaveBeenCalledWith("t1");
  });
  it("sends the teacher to settings for the service or another model", async () => {
    const handlers = render(task({}, "模型的 Key 无法使用，进度已保存"));
    expect(labels()).toEqual(["知道了", "继续转换", "打开模型设置"]);
    await click("打开模型设置");
    expect(handlers.onChooseModel).toHaveBeenCalled();
    // A balance is not topped up in settings: without a service's site to send the teacher to, continuing comes first.
    render(task({}, "模型余额或额度不足，进度已保存"), handlers);
    expect(labels()).toEqual(["知道了", "打开模型设置", "继续转换"]);
    expect(container.querySelector("button.primary")!.textContent).toBe("继续转换");
    render(task({ unfinishedRuns: 4 }), handlers);
    expect(labels()).toEqual(["知道了", "换个模型转换"]);
    render(task({ unfinishedRuns: 4 }), handlers, "another");
    expect(labels()).toEqual(["知道了", "继续转换"]);
  });
  it("shows a delivered conversion as done, with the places to check and a way to continue", async () => {
    const delivered = task({ status: "completed", result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 27, model: "flash", conversion: { followUp: { questions: ["18", "19", "20", "23", "24", "25"], pages: [] } } } } as unknown as ConversionTask["result"] });
    expect(unfinishedConversionFor([delivered], path)?.id).toBe("t1");
    expect(unfinishedConversionFor([{ ...delivered, dismissed: true }], path)).toBeUndefined();
    const handlers = render(delivered);
    expect(container.querySelector("strong")!.textContent).toBe("转换完成");
    expect(container.querySelector(".source-conversion-detail")!.textContent).toBe("第 18 题：请检查");
    expect(container.querySelector(".has-error")).toBeNull();
    expect(labels()).toEqual(["第 18 题：请检查", "", "", "对比原稿", "没问题", "继续整理", ""]);
    await click("继续整理");
    expect(handlers.onContinue).toHaveBeenCalledWith("t1");
  });
  it("does not call a document handed over without a usable model done, and leads to settings", async () => {
    const followUp = { service: "模型的 Key 无法使用", questions: [], pages: [1], items: [{ page: 1, reason: "保留为原图" }] };
    const stopped = task({ status: "completed", result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 0, model: "flash", conversion: { followUp } } } as unknown as ConversionTask["result"] });
    expect(unfinishedConversionFor([stopped], path)?.id).toBe("t1");
    const handlers = render(stopped);
    expect(container.querySelector("strong")!.textContent).toBe("转换未完成");
    expect(container.querySelector(".source-conversion-detail")!.textContent).toBe("模型的 Key 无法使用，第 1 页还没转好；改好 Key 后继续转换，已转好的部分不重做");
    expect(container.querySelector(".has-error")).not.toBeNull();
    expect(container.querySelector(".is-done")).toBeNull();
    expect(labels()).toEqual(["知道了", "继续转换", "打开模型设置"]);
    await click("打开模型设置");
    expect(handlers.onChooseModel).toHaveBeenCalled();
    await click("继续转换");
    expect(handlers.onContinue).toHaveBeenCalledWith("t1");
  });
  it("sends the teacher whose balance ran out to top up, then makes continuing the thing to do", async () => {
    const followUp = { service: "模型余额或额度不足", questions: ["1", "2", "3"], pages: [5, 8], items: [{ question: "1", reason: "请检查" }] };
    const stopped = task({ status: "completed", result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 17, model: "flash", conversion: { followUp } } } as unknown as ConversionTask["result"] });
    const opened = vi.fn();
    vi.stubGlobal("open", opened); Object.assign(window, { open: opened });
    const handlers = render(stopped, callbacks(), "flash", { label: "去 DeepSeek 充值", url: "https://platform.deepseek.com/" });
    // What is left and what to do, not the questions it did not get to.
    expect(container.querySelector(".source-conversion-detail")!.textContent).toBe("模型余额或额度不足，第 5、8 页还没转好；充值后继续转换，已转好的部分不重做");
    expect(labels()).toEqual(["知道了", "去 DeepSeek 充值", "继续转换"]);
    expect(container.querySelector("button.primary")!.textContent).toBe("去 DeepSeek 充值");
    await click("去 DeepSeek 充值");
    expect(opened).toHaveBeenCalledWith("https://platform.deepseek.com/", "_blank", "noopener");
    expect(container.querySelector("button.primary")!.textContent).toBe("继续转换");
    await click("继续转换");
    expect(handlers.onContinue).toHaveBeenCalledWith("t1");
  });

  it("offers continuing for a page kept as an image, and goes to it in the document", async () => {
    const page = { page: 4, reason: "保留为原图" };
    const handlers = render(task({ status: "completed", result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 3, model: "flash", conversion: { followUp: { questions: [], pages: [4], items: [page], rerun: true } } } } as unknown as ConversionTask["result"] }));
    expect(labels()).toEqual(["第 4 页：保留为原图", "对比原稿", "没问题", "继续整理", ""]);
    await click("第 4 页：保留为原图");
    expect(handlers.onReveal).toHaveBeenLastCalledWith(page);
  });
  it.each([
    ["“大家都说小马跑得很快可以获胜”也可能是“大家都说小马跑的很快可以获胜”，请对照原稿核对", "原稿是“跑得很快”还是“跑的很快”？"],
    ["“苹果香蕉”也可能是“苹果和香蕉”，请对照原稿核对", "原稿是“苹果香蕉”还是“苹果和香蕉”？"],
    ["“向北走”也可能是“向南走”，请对照原稿核对；题图不完整", "“向北走”也可能是“向南走”，请对照原稿核对；题图不完整"]
  ])("keeps the full note for locating and framing when showing %s", async (reason, shown) => {
    const item = { question: "5", reason };
    const followUp = { questions: ["5"], pages: [], items: [item] };
    const handlers = { ...callbacks(), onFrame: vi.fn(() => true) };
    render(task({ status: "completed", result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 5, conversion: { followUp } } } as unknown as ConversionTask["result"] }), handlers);
    const place = container.querySelector<HTMLButtonElement>(".source-conversion-place")!;
    expect(place.textContent).toBe(`第 5 题：${shown}`);
    expect(place.title).toBe(`第 5 题：${item.reason}`);
    await click(place.textContent!);
    expect(handlers.onReveal).toHaveBeenCalledWith(item);
    await click("框出给 AI 改");
    expect(handlers.onFrame).toHaveBeenCalledWith(item, "q5");
  });
  it("checks a place off only when ChalkLee AI changed the document, and brings it back on undo", async () => {
    const followUp = { questions: ["37", "41"], pages: [], items: [{ question: "37", page: 7, reason: "结构可能不对" }, { question: "41", page: 7, reason: "题号不对" }] };
    const handlers = render(task({ status: "completed", result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 45, model: "flash", conversion: { followUp } } } as unknown as ConversionTask["result"] }));
    await click("ChalkLee AI 修改");
    expect(labels()).toContain("正在修改");
    const follow = handlers.onAsk.mock.lastCall![1 as never] as unknown as { onEnded(edited: boolean): void; onUndone(): void };
    await act(async () => follow.onEnded(false));
    expect(labels()).toContain("ChalkLee AI 修改");
    expect(handlers.onReview).not.toHaveBeenCalled();
    await act(async () => follow.onEnded(true));
    expect(handlers.onReview).toHaveBeenLastCalledWith("t1", "q37@7");
    expect(handlers.onReveal).not.toHaveBeenCalled();
    await act(async () => follow.onUndone());
    expect(handlers.onReview).toHaveBeenLastCalledWith("t1", "q37@7", false);
  });
  it("makes words left out of any question one on the spot, and checks the place off only when it did", async () => {
    const followUp = { questions: ["6"], pages: [], items: [{ question: "6", nodeId: "p6", reason: "像是一道题，没有认出来，留作了普通段落，请核对" }, { question: "9", nodeId: "p9", reason: "结构可能不对" }] };
    const value = task({ status: "completed", result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 45, model: "flash", conversion: { followUp } } } as unknown as ConversionTask["result"] });
    const apply = vi.fn(() => false), handlers = { ...callbacks(), wordsFix: (place: { nodeId?: string }) => place.nodeId === "p6" ? { label: "设为题目", apply } : null };
    render(value, handlers);
    expect(container.querySelector("button.primary")!.textContent).toBe("设为题目");
    await click("设为题目");
    expect(apply).toHaveBeenCalledTimes(1);
    expect(handlers.onReview).not.toHaveBeenCalled();
    apply.mockReturnValue(true);
    await click("设为题目");
    expect(handlers.onReview).toHaveBeenLastCalledWith("t1", "np6");
    expect(handlers.onReveal).not.toHaveBeenCalled();
    render({ ...value, reviewed: ["np6"] }, handlers);
    expect(labels()).not.toContain("设为题目");
  });
  it("says a question the document does not have was not converted, whatever its check first said", async () => {
    const followUp = { questions: ["26"], pages: [], items: [{ question: "26", page: 6, reason: "答案没有归到题目里" }] };
    const handlers = { ...callbacks(), onFrame: vi.fn(() => true), missing: (place: { question?: string }) => place.question === "26" };
    render(task({ status: "completed", result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 25, model: "flash", conversion: { followUp } } } as unknown as ConversionTask["result"] }), handlers);
    expect(container.querySelector(".source-conversion-place")!.textContent).toBe("第 26 题：文档里没有这道题，原稿上的题目可能没有转换出来");
    await click("框出给 AI 改");
    expect(handlers.onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ question: "26", reason: "文档里没有这道题，原稿上的题目可能没有转换出来" }), "q26@6");
  });
  it("steps through the places to check and leaves each one once it is checked", async () => {
    const followUp = { questions: ["37", "41"], pages: [], items: [{ question: "41", page: 7, reason: "原稿答案的题号印成了 37" }, { question: "37", page: 7, reason: "结构可能不对" }] };
    const delivered = (reviewed?: string[]) => task({ status: "completed", reviewed, result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 45, model: "flash", conversion: { followUp } } } as unknown as ConversionTask["result"] });
    const handlers = callbacks();
    render(delivered(), handlers);
    expect(container.querySelector(".source-conversion-detail")!.textContent).toBe("第 37 题：结构可能不对");
    await click("第 37 题：结构可能不对");
    expect(handlers.onReveal).toHaveBeenLastCalledWith(expect.objectContaining({ question: "37" }));
    await click("ChalkLee AI 修改");
    expect(handlers.onAsk).toHaveBeenLastCalledWith("对照原稿第 7 页检查第 37 题：结构可能不对。有错直接改在这份文档里，没错告诉我。只处理这一处，不要新建文档。", expect.anything());
    await act(async () => (handlers.onAsk.mock.lastCall![1 as never] as unknown as { onEnded(edited: boolean): void }).onEnded(false));
    await click("没问题");
    expect(handlers.onReview).toHaveBeenCalledWith("t1", "q37@7");
    expect(handlers.onReveal).toHaveBeenLastCalledWith(expect.objectContaining({ question: "41" }));
    render(delivered(["q37"]), handlers);
    expect(container.querySelector(".source-conversion-detail")!.textContent).toBe("第 41 题：原稿答案的题号印成了 37");
  });

  describe("a PDF converted in parts", () => {
    const partly = (patch: Partial<ConversionTask> = {}, followUp?: object) => task({ status: "completed", part: { from: 1, to: 10, context: [] }, ...patch,
      result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 9, model: "flash", pages: { count: 195, parts: [{ from: 1, to: 10 }] }, conversion: { ...(followUp ? { followUp } : {}) } } } as unknown as ConversionTask["result"] });

    it("says how far it has got, and converts the same pages again or more of them", async () => {
      expect(unfinishedConversionFor([partly()], path)?.id).toBe("t1");
      expect(unfinishedConversionFor([partly({ dismissed: true })], path)).toBeUndefined();
      const handlers = render(partly());
      expect(container.querySelector("strong")!.textContent).toBe("已转换第 1–10 页");
      expect(container.querySelector(".source-conversion-detail")!.textContent).toBe("共 195 页，还有 185 页没转");
      expect(labels().slice(0, 2)).toEqual(["重转这部分", "接着转"]);
      await click("重转这部分");
      expect(handlers.onConvertPart).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }), { from: 1, to: 10 });
    });

    it("keeps the way on next to places to check, and says why the rest stopped", () => {
      render(partly({}, { questions: ["5"], pages: [], items: [{ question: "5", page: 2, reason: "看不清" }] }));
      expect(container.querySelector(".source-conversion-place")!.textContent).toContain("看不清");
      expect(labels()).toEqual(expect.arrayContaining(["没问题", "接着转"]));
      render(partly({ paused: "第 21–40 页中有 5 页没转好，已暂停，看过后可以继续" }));
      expect(container.querySelector(".source-conversion-detail")!.textContent).toBe("第 21–40 页中有 5 页没转好，已暂停，看过后可以继续");
      expect(container.querySelector(".source-conversion-banner")!.className).toContain("has-error");
    });

    it("leaves once every page is converted", () => {
      const whole = partly();
      whole.result!.record.pages!.parts = [{ from: 1, to: 195 }];
      expect(unfinishedConversionFor([whole], path)).toBeUndefined();
    });
  });

  it("goes through a book's places one by one, though their numbers repeat or they have none", async () => {
    const items = [
      { question: "1", page: 8, nodeId: "page_8_source_1", reason: "题图可能没有裁好，请核对" },
      { question: "1", page: 10, nodeId: "page_10_source_1", reason: "4 张题图可能没有裁好，请核对" },
      { page: 5, nodeId: "page_5_source_3", assetId: "page_5_figure_1", sourceText: "例 5 看图 2-3，按规律画出下一个图形", reason: "题图可能带进了旁边的内容，请核对" }
    ];
    const delivered = (reviewed?: string[]) => task({ status: "completed", reviewed, result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 9, model: "flash",
      conversion: { followUp: { questions: ["1"], pages: [], items } } } } as unknown as ConversionTask["result"] });
    const handlers = render(delivered());
    const place = () => container.querySelector(".source-conversion-place")!.textContent;
    const next = () => act(async () => { container.querySelector<HTMLButtonElement>("button[aria-label='下一处']")!.click(); });
    expect(place()).toBe("第 5 页“例 5 看图 2-3，按规律画出…”附近：题图可能带进了旁边的内容，请核对");
    await next(); expect(place()).toBe("第 8 页第 1 题：题图可能没有裁好，请核对");
    await next(); expect(place()).toBe("第 10 页第 1 题：4 张题图可能没有裁好，请核对");
    expect(handlers.onReveal).toHaveBeenLastCalledWith(expect.objectContaining({ nodeId: "page_10_source_1" }));
    await click("没问题");
    expect(handlers.onReview).toHaveBeenLastCalledWith("t1", "npage_10_source_1");
    render(delivered(["npage_10_source_1"]), handlers);
    expect(container.textContent).toContain("/2");
    // Checked in an older version by its number, which is two places here: both are shown again.
    render(delivered(["q1"]), handlers);
    expect(container.textContent).toContain("/3");
  });

  it("turns the original open beside the document to each place and reports the current place", async () => {
    const followUp = { questions: ["5", "8"], pages: [], items: [{ question: "5", page: 2, reason: "没有整理成题目" }, { question: "8", page: 3, reason: "答案没有归到题目里" }] };
    const delivered = task({ status: "completed", result: { file: { ...source, path, extension: "chalklee" }, record: { questionCount: 9, model: "flash", conversion: { followUp } } } as unknown as ConversionTask["result"] });
    const handlers = { ...callbacks(), onCurrentPlace: vi.fn() };
    act(() => root.render(<ConversionUnfinishedBanner task={delivered} model="flash" {...handlers} sourceShown />));
    expect(handlers.onCurrentPlace).toHaveBeenLastCalledWith(expect.objectContaining({ question: "5", page: 2 }));
    await act(async () => { container.querySelector<HTMLButtonElement>("button[aria-label='下一处']")!.click(); });
    expect(handlers.onReveal).toHaveBeenLastCalledWith(expect.objectContaining({ question: "8" }));
    expect(handlers.onOpenSource).toHaveBeenLastCalledWith(expect.objectContaining({ question: "8", page: 3 }));
    expect(handlers.onCurrentPlace).toHaveBeenLastCalledWith(expect.objectContaining({ question: "8", page: 3 }));
    act(() => root.unmount());
    expect(handlers.onCurrentPlace).toHaveBeenLastCalledWith(undefined);
    root = createRoot(container);
  });
  it("follows the conversion while it continues into the document", async () => {
    const handlers = render(task({ status: "running", into: path, startedAt: Date.now() - 2 * 60_000, progress: { sourcePath: source.path, completed: 1, total: 2, message: "正在接着上次的进度转换，已完成的题目会保留" } }));
    expect(container.querySelector("strong")!.textContent).toBe("ChalkLee AI 正在转换");
    expect(container.querySelector(".source-conversion-detail")!.textContent).toBe("正在接着上次的进度转换，已完成的题目会保留，已用 2 分钟");
    expect(labels()).toEqual(["停止转换"]);
    await click("停止转换");
    expect(handlers.onStop).toHaveBeenCalledWith("t1");
  });
});
