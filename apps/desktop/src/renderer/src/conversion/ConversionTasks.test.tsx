import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import type { ConversionTask } from "../../../shared/conversion/tasks";
import type { ImportRecord, ImportUnitResult } from "../../../shared/conversion/types";
import { ConversionTasksPanel, ConversionTasksToggle, useConversionTasks } from "./ConversionTasks";

let root: Root;
let initialTasks: ConversionTask[];
let listener: (tasks: ConversionTask[]) => void;
const onError = vi.fn(), onFinished = vi.fn(), onDismiss = vi.fn(), onOpenTask = vi.fn(), onResume = vi.fn(), onProofread = vi.fn(), onSkipProofread = vi.fn(), onBatch = vi.fn(), onDelete = vi.fn();
const unsubscribe = vi.fn();
const getConversionTasks = vi.fn(async () => initialTasks);
const onConversionTasks = vi.fn((next: typeof listener) => { listener = next; return unsubscribe; });
const file = (path: string): WorkspaceFileNode => ({ kind: "file", id: path, fileId: path, path, name: path.split("/").at(-1)!, extension: "pdf", size: 1, modifiedAt: 1, status: "unparsed" });
const task = (id: string, workspaceRoot: string, patch: Partial<ConversionTask> = {}): ConversionTask => ({
  id, workspaceRoot, source: file(`${workspaceRoot}/${id}.pdf`), snapshot: file(`${workspaceRoot}/.chalklee/sources/${id}.pdf`), sourceHash: id,
  status: "running", createdAt: 0, updatedAt: Date.now(), elapsedMs: 0, attempt: 1, attempts: [], ...patch
});
const finished = (conversion: Partial<NonNullable<ImportRecord["conversion"]>>, warnings: ImportRecord["warnings"] = []) =>
  task("卷", "/current", { status: "completed", elapsedMs: 180_000,
    result: { file: file("/current/卷.chalklee"), record: { conversion, warnings } } as ConversionTask["result"] });

function Tasks({ workspaceRoot }: { workspaceRoot: string | undefined }) {
  const tasks = useConversionTasks(workspaceRoot, onError, onFinished);
  return <><ConversionTasksToggle tasks={tasks} shown onClick={() => {}} />
    <ConversionTasksPanel tasks={tasks} onOpenTask={onOpenTask} onStop={() => {}} onResume={onResume} onDelete={onDelete} onProofread={onProofread} onSkipProofread={onSkipProofread}
      onCopyInstruction={async () => {}} onDismiss={onDismiss} onError={onError} onBatch={onBatch} /></>;
}
async function render(workspaceRoot: string | undefined) { await act(async () => root.render(<Tasks workspaceRoot={workspaceRoot} />)); }
function emit(tasks: ConversionTask[]) { act(() => listener(tasks)); }
const taskFile = () => document.querySelector<HTMLButtonElement>(".conversion-task-file")!;
const trigger = () => document.querySelector(".conversion-tasks-trigger")!;
const rows = () => Array.from(document.querySelectorAll(".conversion-task-row strong")).map(item => item.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  initialTasks = [];
  getConversionTasks.mockImplementation(async () => initialTasks);
  const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>');
  vi.stubGlobal("window", window); vi.stubGlobal("document", document); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  Object.assign(window, { chalkLee: { getConversionTasks, onConversionTasks }, requestAnimationFrame: vi.fn(() => 1), cancelAnimationFrame: vi.fn() });
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

describe("workspace conversion tasks", () => {
  it("shows the current conversion method as a title badge without a redundant full-row hover tooltip", async () => {
    const original = task("试卷", "/current", { status: "queued", method: "rules" });
    const method = () => document.querySelector(".conversion-task-heading .conversion-task-method")?.textContent;
    const desc = () => taskFile().getAttribute("aria-description");
    initialTasks = [original];
    await render("/current");
    expect(method()).toBe("按规则转换");
    expect(document.querySelector(".conversion-task-step")?.textContent).toBe("等待转换");
    expect(taskFile().hasAttribute("title")).toBe(false);
    expect(document.querySelector(".conversion-task-heading strong")?.getAttribute("data-overflow-tooltip")).toBe("试卷.pdf");
    expect(desc()).toContain("按规则转换，等待转换");
    emit([{ ...original, status: "completed" }]);
    expect(method()).toBe("按规则转换");
    expect(document.querySelector(".conversion-task-meta")).toBeNull();
    expect(desc()).toContain("按规则转换，转换完成");

    const external = { ...original, status: "running" as const, agent: "WorkBuddy" };
    emit([external]);
    expect(method()).toBe("外部 AI");
    expect(document.querySelector(".conversion-task-step")?.textContent).toBe("正在转换");
    expect(desc()).toContain("外部 AI，正在转换");
    emit([{ ...external, status: "completed" }]);
    expect(method()).toBe("外部 AI");
    expect(desc()).toContain("外部 AI，转换完成");

    const retry = { ...original, method: undefined };
    emit([retry]);
    expect(method()).toBe("ChalkLee AI");
    expect(desc()).toContain("ChalkLee AI，等待转换");
    emit([{ ...retry, status: "completed", joined: [{ source: file("/current/答案.pdf"), sourceHash: "ans" }] }]);
    expect(method()).toBe("ChalkLee AI");
    expect(taskFile().title).toBe("试卷.pdf和答案《答案.pdf》");
    expect(desc()).toContain("ChalkLee AI，转换完成");
  });

  it("shows OCR page counts in metadata and fallback notes directly, only for the delivered attempt", async () => {
    const unit = (page: number, patch: Partial<ImportUnitResult> = {}): ImportUnitResult =>
      ({ id: `page_${page}`, label: `第 ${page} 页`, page, status: "converted", ...patch });
    const mixed = finished({ units: [
      unit(1, { id: "page_1_left", ocr: "DeepSeek OCR" }), unit(1, { id: "page_1_right", ocr: "DeepSeek OCR" }),
      unit(2, { ocr: "Doc2X" }), unit(3, { recognition: "native-text" }), unit(4, { ocrFallback: true })
    ] });
    const meta = () => Array.from(document.querySelectorAll(".conversion-task-meta > span")).map(item => item.textContent);
    const note = () => document.querySelector(".conversion-task-note")?.textContent;
    const desc = () => taskFile().getAttribute("aria-description");
    initialTasks = [mixed];
    await render("/current");
    expect(document.querySelector(".conversion-task-heading .conversion-task-method")?.textContent).toBe("ChalkLee AI");
    expect(meta()).toEqual(["用时 3 分钟", "2 页由 OCR 识别"]);
    expect(note()).toBe("部分页面改用转换模型");
    expect(document.querySelector(".conversion-task-note")?.getAttribute("data-overflow-tooltip")).toBe("部分页面改用转换模型");
    expect(desc()).toContain("OCR 识别 2 页，部分页面改用转换模型");
    emit([{ ...mixed, status: "running", progress: { sourcePath: mixed.source.path, completed: 0, total: 4, message: "正在用 Doc2X 识别第 1 页" } }]);
    expect(meta()).toEqual(["正在用 Doc2X 识别第 1 页", "已用 3 分钟"]);
    expect(document.querySelector(".conversion-task-step")?.getAttribute("data-overflow-tooltip")).toBe("正在用 Doc2X 识别第 1 页");
    expect(note()).toBeUndefined();
    expect(desc()).not.toContain("OCR");
    emit([{ ...mixed, status: "stopped" }]);
    expect(meta()).toEqual(["已停止", "用时 3 分钟"]);
    expect(note()).toBeUndefined();
    expect(desc()).not.toContain("OCR");
    emit([finished({ units: [unit(1, { ocrFallback: true })] })]);
    expect(meta()).toEqual(["用时 3 分钟"]);
    expect(note()).toBe("OCR 未成功，已改用转换模型");
    expect(desc()).toContain("OCR 未成功，已改用转换模型");
    emit([finished({ units: [unit(1, { recognition: "native-text" })] })]);
    expect(meta()).toEqual(["用时 3 分钟"]);
    expect(note()).toBeUndefined();
    expect(desc()).not.toContain("OCR");
    emit([{ ...finished({ ocrPages: [{ service: "Doc2X", pages: [1, 2] }, { service: "DeepSeek OCR", pages: [2, 3] }] }), agent: "WorkBuddy" }]);
    expect(document.querySelector(".conversion-task-heading .conversion-task-method")?.textContent).toBe("外部 AI");
    expect(meta()).toEqual(["用时 3 分钟", "3 页由 OCR 识别"]);
    expect(note()).toBeUndefined();
    expect(desc()).toContain("OCR 识别 3 页");
    expect(desc()).toContain("外部 AI");
    emit([finished({ units: [unit(1, { recognitionReason: "已用 OCR 模型识别" })] }, [{ message: "第 2 页的 OCR 识别未完成（超时），已改用转换模型识别。" }])]);
    expect(meta()).toEqual(["用时 3 分钟", "1 页由 OCR 识别"]);
    expect(note()).toBe("部分页面改用转换模型");
    expect(desc()).toContain("OCR 识别 1 页，部分页面改用转换模型");
  });

  it("keeps the remaining checks calm without a retry button and shows partial page ranges", async () => {
    const checkable = finished({ followUp: { questions: ["5", "7"], pages: [] } });
    initialTasks = [checkable];
    await render("/current");
    const row = document.querySelector(".conversion-task-row")!;
    expect(row.classList.contains("is-success")).toBe(true);
    expect(document.querySelector(".conversion-task-note")?.classList.contains("is-warning")).toBe(true);
    expect(row.textContent).toContain("第 5、7 题请检查");
    expect(document.querySelector(".conversion-task-retry")).toBeNull();
    // Closing the document's review banner keeps the finished task visible in the list.
    emit([{ ...checkable, noticeDismissed: true }]);
    expect(rows()).toEqual(["卷.pdf"]);
    expect(document.querySelector(".conversion-task-row")?.textContent).toContain("第 5、7 题请检查");
    // Once every place is reviewed, the stale check reminder drops off the row.
    emit([{ ...checkable, noticeDismissed: true, reviewed: ["q5", "q7"] }]);
    expect(rows()).toEqual(["卷.pdf"]);
    expect(document.querySelector(".conversion-task-note")).toBeNull();
    const partial = { file: file("/current/长卷.chalklee"), record: { pages: { count: 12, parts: [{ from: 1, to: 5 }] } } } as ConversionTask["result"];
    emit([task("长卷", "/current", { status: "completed", result: partial })]);
    expect(document.querySelector(".conversion-task-row")?.textContent).toContain("已转换第 1–5 页");
  });

  it("tells what an unfinished conversion left and continues it, opening the original when nothing came out", async () => {
    const result = (questionCount: number) => ({ file: file("/current/卷.chalklee"), record: { questionCount, conversion: { units: [{ status: "source-preserved", page: 3 }, { status: "converted", page: 4 }] } } }) as unknown as ConversionTask["result"];
    initialTasks = [task("卷", "/current", { status: "draft", result: result(12) })];
    await render("/current");
    const text = document.querySelector(".conversion-task-row")!.textContent;
    expect(text).toContain("转换未完成"); expect(text).toContain("第 3 页没转好，其余已保存"); expect(text).not.toContain("草稿");
    const retry = document.querySelector<HTMLButtonElement>(".conversion-task-meta .conversion-task-inline")!;
    expect(retry.textContent).toBe("继续");
    act(() => retry.click());
    expect(onResume).toHaveBeenCalledWith("卷");
    expect(onOpenTask).not.toHaveBeenCalled();
    act(() => (document.querySelector(".conversion-task-file") as HTMLElement).click());
    expect(onOpenTask).toHaveBeenCalledWith(initialTasks[0], "result");
    // Taken back as though never converted, from the hover close button in the top right.
    const remove = document.querySelector<HTMLButtonElement>('.conversion-task-delete[aria-label="删除：卷.pdf"]')!;
    act(() => remove.click());
    expect(onDelete).toHaveBeenCalledWith(initialTasks[0]);
    const empty = task("卷", "/current", { status: "draft", result: { ...result(0)!, record: { questionCount: 0, conversion: { units: [{ status: "source-preserved", page: 1 }] } } } as unknown as ConversionTask["result"] });
    emit([empty]);
    act(() => (document.querySelector(".conversion-task-file") as HTMLElement).click());
    expect(onOpenTask).toHaveBeenLastCalledWith(empty, "source");
  });
  it("lists a document handed over without a usable model as unfinished, to continue once settings are right", async () => {
    const followUp = { questions: [], pages: [1], service: "模型的 Key 无法使用" };
    initialTasks = [task("卷", "/current", { status: "completed", result: { file: file("/current/卷.chalklee"), record: { questionCount: 0, conversion: { followUp } } } as unknown as ConversionTask["result"] })];
    await render("/current");
    const text = document.querySelector(".conversion-task-row")!.textContent;
    expect(text).toContain("转换未完成"); expect(text).toContain("模型的 Key 无法使用"); expect(text).not.toContain("转换完成");
    expect(document.querySelector(".conversion-task-retry")!.textContent).toBe("继续");
    expect(document.querySelector(".conversion-task-retry")!.getAttribute("aria-label")).toBe("继续转换：卷.pdf");
    // A whole document came out: it stands in for the original, so there is nothing to take back.
    expect(document.querySelector('[aria-label^="删除"]')).toBeNull();
  });
  it("announces a finished first draft and lets the teacher proofread it or keep it from the list", async () => {
    const draftResult = { file: { ...file("/current/初稿.chalklee"), extension: "chalklee" } } as ConversionTask["result"];
    initialTasks = [task("初稿", "/current", { progress: { sourcePath: "/current/初稿.pdf", completed: 10, total: 10, message: "正在保存文档" } })]; await render("/current");
    const drafted = task("初稿", "/current", { status: "drafted", result: draftResult });
    emit([drafted]);
    expect(onFinished).toHaveBeenCalledWith([drafted], [drafted]);
    expect(document.body.textContent).toContain("初稿完成");
    const actions = Array.from(document.querySelectorAll<HTMLButtonElement>(".conversion-task-retry"));
    expect(actions.map(item => item.textContent)).toEqual(["ChalkLee AI 校对", "不校对"]);
    act(() => actions[1].click()); act(() => actions[0].click());
    expect(onProofread).toHaveBeenCalledWith("初稿"); expect(onSkipProofread).toHaveBeenCalledWith("初稿");
    act(() => document.querySelector<HTMLButtonElement>(".conversion-task-file")!.click());
    expect(onOpenTask).toHaveBeenCalledWith(drafted, "result");
  });
  it("limits built-in and agent tasks, running counts and history to the current workspace", async () => {
    initialTasks = [task("内置转换", "/current"), task("Agent转换", "/current", { agent: "WorkBuddy" }),
      task("本区记录", "/current", { status: "completed", result: { file: file("/current/本区记录.chalklee") } as ConversionTask["result"] }), task("已清理", "/current", { status: "failed", dismissed: true }),
      task("其他转换", "/other", { agent: "Codex" }), task("其他记录", "/other", { status: "completed" })];
    await render("/current");
    expect(rows()).toEqual(["内置转换.pdf", "Agent转换.pdf", "本区记录.pdf"]);
    expect(Array.from(document.querySelectorAll(".conversion-task-file")).map(item => item.getAttribute("aria-label"))).toEqual(["查看原稿：内置转换.pdf", "查看原稿：Agent转换.pdf", "打开转换后的文档：本区记录.pdf"]);
    expect(trigger().getAttribute("aria-label")).toBe("转换任务，2 份转换中");
    expect(trigger().getAttribute("title")).toBe("转换任务，2 份转换中");
    expect(trigger().querySelector(".activity-rail-badge")?.textContent).toBe("2");
    expect(document.querySelector("summary")?.textContent).toBe("最近结束1");
    expect(onFinished).not.toHaveBeenCalled();
    act(() => document.querySelector<HTMLButtonElement>("footer button")!.click());
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("lists the conversion that ended last first, including an earlier one converted again", async () => {
    initialTasks = [task("上午建的", "/current", { status: "completed", createdAt: 1, finishedAt: 300 }),
      task("下午建的", "/current", { status: "completed", createdAt: 2, finishedAt: 200 })];
    await render("/current");
    expect(rows()).toEqual(["上午建的.pdf", "下午建的.pdf"]);
  });

  it("switches immediately without stopping background work or replaying its completion notifications", async () => {
    const a = task("原工作区", "/first"), b = task("当前工作区", "/second");
    initialTasks = [a, b];
    await render("/first");
    await render("/second");
    expect(rows()).toEqual(["当前工作区.pdf"]);
    expect(getConversionTasks).toHaveBeenCalledOnce();
    expect(onConversionTasks).toHaveBeenCalledOnce();
    expect(unsubscribe).not.toHaveBeenCalled();

    const finishedA = { ...a, status: "completed" as const };
    emit([finishedA, b]);
    expect(onFinished).not.toHaveBeenCalled();
    expect(trigger().getAttribute("aria-label")).toBe("转换任务，1 份转换中");
    await render("/first");
    expect(rows()).toEqual(["原工作区.pdf"]);
    expect(trigger().querySelector(".activity-rail-badge")).toBeNull();
    expect(onFinished).not.toHaveBeenCalled();

    await render("/second");
    const finishedB = { ...b, status: "failed" as const };
    emit([finishedA, finishedB]);
    expect(onFinished).toHaveBeenCalledExactlyOnceWith([finishedB], [finishedB]);
  });

  it("tells a batch's progress, and stops, continues or decides proofreading for all of it", async () => {
    const batch = { batchId: "b1" }, draft = (id: string) => ({ file: file(`/current/${id}.chalklee`), record: { unitCount: 4 } } as ConversionTask["result"]);
    initialTasks = [
      task("一", "/current", { ...batch, status: "drafted", result: draft("一") }),
      task("二", "/current", { ...batch, status: "drafted", result: draft("二") }),
      task("三", "/current", batch), task("四", "/current", { ...batch, status: "queued" }), task("五", "/current", { ...batch, status: "stopped" }),
      task("单独", "/current", { status: "queued", priority: true })
    ];
    await render("/current");
    const card = () => document.querySelector(".conversion-batch")!;
    expect(card().querySelector("header")?.textContent).toBe("批量转换已转换 2 / 5 份");
    expect(card().querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("2");
    expect(Array.from(card().querySelectorAll("p")).map(item => item.textContent)).toEqual(["1 份转换中，1 份等待，1 份未完成，2 份初稿待决定"]);
    expect(Array.from(document.querySelectorAll("section h3")).map(item => item.textContent)).toEqual(["正在转换1", "排队等待2"]);
    expect(trigger().getAttribute("aria-label")).toBe("转换任务，1 份转换中，2 份等待");
    const buttons = Array.from(card().querySelectorAll<HTMLButtonElement>("button"));
    expect(buttons.map(item => item.textContent)).toEqual(["全部停止", "继续 1 份", "全部不校对", "全部校对（2 份）"]);
    buttons.forEach(button => act(() => button.click()));
    expect(onBatch.mock.calls).toEqual([["b1", "stop"], ["b1", "resume"], ["b1", "skip-proofread"], ["b1", "proofread"]]);

    emit(initialTasks.filter(item => item.id === "三" || item.id === "四"));
    expect(card().querySelector("header")?.textContent).toContain("已转换 0 / 2 份");
    expect(card().textContent).not.toContain("份等待");
    expect(card().textContent).toContain("全部停止");

    emit(initialTasks.map(item => item.batchId ? { ...item, status: item.status === "drafted" ? "completed" : "drafted", result: draft(item.id) } : { ...item, status: "completed" }));
    expect(card().querySelector("header strong")?.textContent).toBe("批量转换已结束");
    expect(card().querySelector("p")?.textContent).toBe("2 份完成，3 份完成初稿");
    expect(Array.from(card().querySelectorAll("button")).map(item => item.textContent)).toEqual(["全部不校对", "全部校对（3 份）"]);

    emit(initialTasks.map(item => ({ ...item, status: "completed", result: draft(item.id) })));
    expect(document.querySelector(".conversion-batch")).toBeNull();
  });

  it("shows an empty state when no workspace is open or it has no tasks", async () => {
    initialTasks = [task("其他转换", "/other")];
    await render(undefined);
    expect(rows()).toEqual([]);
    expect(trigger().classList.contains("is-running")).toBe(false);
    expect(document.body.textContent).toContain("暂无正在转换的任务");
    expect(document.querySelector("footer, .activity-rail-badge")).toBeNull();
    await render("/empty");
    expect(rows()).toEqual([]);
    await render("/other");
    expect(rows()).toEqual(["其他转换.pdf"]);
  });

  it("keeps the latest queue event when the initial request returns after a workspace switch", async () => {
    let resolve!: (tasks: ConversionTask[]) => void;
    getConversionTasks.mockReturnValueOnce(new Promise(next => { resolve = next; }));
    await render("/first");
    await render("/second");
    emit([task("新任务", "/second")]);
    await act(async () => resolve([task("旧任务", "/first")]));
    expect(rows()).toEqual(["新任务.pdf"]);
    expect(onError).not.toHaveBeenCalled();
  });
});
