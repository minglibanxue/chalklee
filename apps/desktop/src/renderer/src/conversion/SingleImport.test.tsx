import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportHistory } from "../../../shared/conversion/types";
import type { ChalkLeeDocument } from "@chalklee/format";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { SingleImportControls } from "./SingleImport";
import { useImportHistory } from "./useImportHistory";

let root: Root;
let host: HTMLElement;
const file = { path: "/a.chalklee", extension: "chalklee", modifiedAt: 1 } as WorkspaceFileNode;
const history = (path = file.path): ImportHistory => ({ source: { ...file, path, name: "原稿.docx" }, record: {
  documentId: "doc", sourceName: "原稿.docx", sourcePath: "原稿.docx", sourceHash: "hash", model: "test", createdAt: "2026-09-11T00:00:00Z", questionCount: 46, unitCount: 1,
  warnings: [{ message: "第2题公式不清", questionIds: ["q2"] }, { message: "第2题选项不清", questionIds: ["q2"] }, { message: "页眉页脚保留在原稿中", questionIds: [] }]
} });
beforeEach(() => {
  const { window, document } = parseHTML('<html><body><div id="root"></div><div id="host"></div></body></html>');
  vi.stubGlobal("window", window); vi.stubGlobal("document", document); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.getElementById("root")!); host = document.getElementById("host")!;
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

describe("conversion review presentation", () => {
  it("keeps conversion reminders in the record instead of counting questions to check", () => {
    const value = history();
    const onOpenSource = vi.fn();
    act(() => root.render(<SingleImportControls host={host} file={file} disabled={false} history={value} onStart={vi.fn()} onOpenSource={onOpenSource} />));
    const originalButton = Array.from(host.querySelectorAll("button")).find(button => button.querySelector("span")?.textContent === "原稿");
    expect(originalButton?.querySelector("small")?.textContent).toBe("原稿.docx");
    expect(originalButton?.getAttribute("title")).toBe("原稿.docx");
    act(() => originalButton!.click());
    expect(onOpenSource).toHaveBeenCalledWith(value.source);
    // A finished conversion's record is reached from the version history, not a row of its own.
    expect(host.textContent).not.toContain("转换记录");
    expect(host.textContent).not.toContain("待核对");
    expect(document.querySelector(".ai-import-dialog")).toBeNull();
    act(() => root.render(<SingleImportControls host={host} file={file} disabled={false} history={value} recordRequests={1} onStart={vi.fn()} onOpenSource={onOpenSource} />));
    const sections = Array.from(document.querySelectorAll(".ai-import-dialog section"));
    expect(sections).toHaveLength(1);
    expect(sections[0].querySelector("h3")?.textContent).toBe("转换提醒");
    expect(Array.from(sections[0].querySelectorAll("li span")).map(item => item.textContent)).toEqual(["第2题公式不清", "第2题选项不清", "页眉页脚保留在原稿中"]);
    const external = { ...value, record: { ...value.record, model: "external:executor-mcp" } };
    act(() => root.render(<SingleImportControls host={host} file={file} disabled={false} history={external} recordRequests={2} onStart={vi.fn()} onOpenSource={onOpenSource} />));
    expect(document.querySelector(".ai-import-timeline")!.textContent).toContain("外部 AI");
    expect(document.querySelector(".ai-import-timeline")!.textContent).not.toContain("executor-mcp");
  });
  it("offers to change the markers of a document converted by rules, on its original and answers as they were converted", () => {
    const value = history(), onAdjustRules = vi.fn(), answers = { ...file, path: "/答案.docx" };
    const row = () => Array.from(host.querySelectorAll("button")).find(button => button.querySelector("small")?.textContent === "调整标记");
    const show = (more: Partial<ImportHistory>, strategy: "rules-v1" | "autonomous-v1" = "rules-v1", adjust: typeof onAdjustRules | undefined = onAdjustRules) => act(() => root.render(<SingleImportControls host={host} file={file} disabled={false}
      history={{ ...value, ...more, record: { ...value.record, conversion: { strategy, status: "converted", structureModel: "rules", calls: [], cachedUnits: 0 } } }} onAdjustRules={adjust} onStart={vi.fn()} onOpenSource={vi.fn()} />));
    show({ joined: [answers] });
    act(() => row()!.click());
    expect(onAdjustRules).toHaveBeenCalledWith(value.source, ["/答案.docx"]);
    // ChalkLee AI's work is not replaced by the rules', and an original changed or gone cannot be read again.
    show({}, "autonomous-v1"); expect(row()).toBeUndefined();
    show({ source: undefined }); expect(row()).toBeUndefined();
    show({ joined: [null] }); expect(row()).toBeUndefined();
    act(() => root.render(<SingleImportControls host={host} file={file} disabled={false} history={value} onStart={vi.fn()} onOpenSource={vi.fn()} />));
    expect(row()).toBeUndefined();
  });
  it("offers to read a document ChalkLee AI converted by the teacher's markers, its original there or not", () => {
    const value = history(), onUseRules = vi.fn();
    const row = () => Array.from(host.querySelectorAll("button")).find(button => button.textContent === "按规则识别题目");
    const show = (strategy: "rules-v1" | "autonomous-v1", source = value.source) => act(() => root.render(<SingleImportControls host={host} file={file} disabled={false}
      history={{ ...value, source, record: { ...value.record, conversion: { strategy, status: "converted", structureModel: "model", calls: [], cachedUnits: 0 } } }} onUseRules={onUseRules} onStart={vi.fn()} onOpenSource={vi.fn()} />));
    show("autonomous-v1", undefined);
    act(() => row()!.click());
    expect(onUseRules).toHaveBeenCalledOnce();
    show("rules-v1"); expect(row()).toBeUndefined();
  });
  it("says how the document was converted and which OCR read how many pages", () => {
    const value = history();
    const shown = (record: Partial<ImportHistory["record"]>, requests: number) => {
      act(() => root.render(<SingleImportControls host={host} file={file} disabled={false} history={{ ...value, record: { ...value.record, ...record } }} recordRequests={requests} onStart={vi.fn()} onOpenSource={vi.fn()} />));
      return Array.from(document.querySelectorAll(".ai-import-timeline li:last-child span")).slice(1).map(item => item.textContent);
    };
    // The record opens on a request made after the document did.
    act(() => root.render(<SingleImportControls host={host} file={file} disabled={false} history={value} onStart={vi.fn()} onOpenSource={vi.fn()} />));
    const conversion = (more: object) => ({ strategy: "autonomous-v1", status: "converted", structureModel: "deepseek-flash", calls: [], cachedUnits: 0, ...more }) as NonNullable<ImportHistory["record"]["conversion"]>;
    // A page another way after OCR failed names no service; a record from before services were named says only OCR.
    expect(shown({ model: "deepseek-flash", conversion: conversion({ units: [
      { id: "page_1", label: "第 1 页", page: 1, status: "converted", ocr: "PaddleOCR-VL 本地部署" },
      { id: "page_2", label: "第 2 页", page: 2, status: "converted", ocr: "PaddleOCR-VL 本地部署" },
      { id: "page_3", label: "第 3 页", page: 3, status: "converted", recognitionReason: "文字层不足，使用视觉识别" }
    ] }) }, 1)).toEqual(["用 ChalkLee AI 转换，模型 deepseek-flash", "用 PaddleOCR-VL 本地部署识别了 2 页"]);
    expect(shown({ model: "deepseek-flash", conversion: conversion({ units: [{ id: "page_1", label: "第 1 页", page: 1, status: "converted", recognitionReason: "文字层不足，使用视觉识别；已用 OCR 模型识别" }] }) }, 2))
      .toEqual(["用 ChalkLee AI 转换，模型 deepseek-flash", "用 OCR 识别了 1 页"]);
    expect(shown({ model: "external:WorkBuddy", conversion: conversion({ ocrPages: [{ service: "GLM-OCR 本地部署", pages: [1, 2, 3] }] }) }, 3)).toEqual(["用外部 AI 应用转换", "用 GLM-OCR 本地部署识别了 3 页"]);
    expect(shown({ model: "rules" }, 4)).toEqual(["按规则转换"]);
    // Gone on with another model when the balance of the first ran out: both are named, in order.
    expect(shown({ model: "qwen3.8-plus", models: ["deepseek-flash", "qwen3.8-plus"] }, 5)).toEqual(["用 ChalkLee AI 转换，模型 deepseek-flash、qwen3.8-plus"]);
  });
  it("keeps an unfinished conversion's record in sight, and shows no record for a request made before the document opened", () => {
    const value = history();
    const draft: ImportHistory = { ...value, record: { ...value.record, conversion: { status: "draft", strategy: "autonomous-v1", calls: [] } as unknown as NonNullable<ImportHistory["record"]["conversion"]> } };
    act(() => root.render(<SingleImportControls host={host} file={file} disabled={false} history={draft} recordRequests={3} onStart={vi.fn()} onOpenSource={vi.fn()} />));
    expect(document.querySelector(".ai-import-dialog")).toBeNull();
    const row = Array.from(host.querySelectorAll("button")).find(button => button.textContent?.startsWith("转换记录"));
    expect(row?.querySelector("small")?.textContent).toBe("转换未完成，46 道题");
  });
  it("uses the saved paper to remove references to deleted questions without altering the original record", async () => {
    const original = history();
    const readOpenPaperImportRecord = vi.fn(async () => original);
    window.chalkLee = { readOpenPaperImportRecord } as unknown as Window["chalkLee"];
    const paper = { id: "doc", content: { type: "doc", content: [{ type: "question", attrs: { id: "q2" } }] } } as unknown as ChalkLeeDocument;
    function Probe({ document }: { document: ChalkLeeDocument }) {
      const value = useImportHistory(file, false, document);
      return <span>{value?.history?.record.warnings[0].questionIds?.join() ?? "loading"}</span>;
    }
    await act(async () => root.render(<Probe document={paper} />));
    expect(document.getElementById("root")!.textContent).toBe("q2");
    await act(async () => root.render(<Probe document={{ ...paper, content: { type: "doc", content: [] } }} />));
    expect(document.getElementById("root")!.textContent).toBe("");
    expect(original.record.warnings[0].questionIds).toEqual(["q2"]);
  });

  it("ignores an old document's late history response after switching files", async () => {
    const reads = new Map<string, (value: ImportHistory) => void>();
    window.chalkLee = { readImportHistory: vi.fn(path => new Promise(resolve => reads.set(path, resolve))) } as unknown as Window["chalkLee"];
    function Probe({ path }: { path: string }) { const value = useImportHistory({ ...file, path }); return <span>{value?.history?.source?.path ?? "loading"}</span>; }
    act(() => root.render(<Probe path="/a.chalklee" />));
    act(() => root.render(<Probe path="/b.chalklee" />));
    await act(async () => reads.get("/b.chalklee")!(history("/b.chalklee")));
    await act(async () => reads.get("/a.chalklee")!(history("/a.chalklee")));
    expect(document.getElementById("root")!.textContent).toBe("/b.chalklee");
  });
});
