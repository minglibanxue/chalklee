import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuestionBankCopy, QuestionBankResult, QuestionPaperRef } from "../../../shared/questionBank/search";
import { QuestionLibraryInspector } from "./QuestionLibraryInspector";

let root: Root;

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
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

function copy(index: number, overrides: Partial<QuestionBankCopy> = {}): QuestionBankCopy {
  return {
    path: `/workspace/paper-${index}.chalklee`,
    relativePath: `paper-${index}.chalklee`,
    documentTitle: `九年级数学试卷 ${index}`,
    questionId: `q-${index}`,
    number: String(index),
    contentHash: "hash",
    section: "一、选择题",
    copied: false,
    ...overrides
  };
}

function questionWithCopies(duplicates: QuestionBankCopy[], overrides: Partial<QuestionBankResult> = {}): QuestionBankResult {
  return {
    path: "/workspace/paper-1.chalklee",
    relativePath: "paper-1.chalklee",
    documentTitle: "九年级数学试卷 1",
    questionId: "q-1",
    number: "1",
    section: "一、选择题",
    type: "选择题",
    typeGiven: true,
    writing: false,
    group: false,
    stem: "已知函数",
    options: [],
    subQuestions: [],
    subQuestionCount: 0,
    answer: "A",
    analysis: "",
    imageCount: 0,
    score: 3,
    difficulty: "medium",
    tags: [],
    years: [],
    grades: [],
    contentHash: "hash",
    renderHash: "render",
    paper: { widthPx: 600, heightPx: 120, solutionsPx: 60 },
    copiedFrom: null,
    figures: [],
    order: 0,
    duplicates,
    ...overrides
  };
}

function render(question: QuestionBankResult, expandSourcesRequest = 0, onOpenPaper = vi.fn()) {
  act(() => {
    root.render(
      <QuestionLibraryInspector
        width={280}
        hidden={false}
        question={question}
        expandSourcesRequest={expandSourcesRequest}
        onSave={vi.fn(async () => ({ papers: 1, failed: [], undoId: null, error: null }))}
        onUndo={vi.fn(async () => ({ restored: 1, kept: [] }))}
        onOpenPaper={onOpenPaper}
      />
    );
  });
  return { onOpenPaper };
}

const sourceRows = () => Array.from(document.querySelectorAll<HTMLButtonElement>(".question-library-source-row"));
const moreButton = () => document.querySelector<HTMLButtonElement>(".question-library-source-more");

describe("QuestionLibraryInspector sources list", () => {
  it("omits the copy count for a single source and opens that document on click", () => {
    const { onOpenPaper } = render(questionWithCopies([]));
    expect(document.querySelector(".question-library-source > header")?.textContent).toBe("来源");
    expect(sourceRows()).toHaveLength(1);
    expect(moreButton()).toBeNull();
    act(() => sourceRows()[0].click());
    expect(onOpenPaper).toHaveBeenCalledWith(expect.objectContaining({ path: "/workspace/paper-1.chalklee", questionId: "q-1" }));
  });

  it("shows the copy count and collapses beyond 3 sources until expanded", () => {
    const question = questionWithCopies([
      copy(2, { copied: true, number: "5" }),
      copy(3),
      copy(4),
      copy(5)
    ]);
    render(question);

    expect(document.querySelector(".question-library-source > header > small")?.textContent).toBe("5 份文档");
    expect(sourceRows().map(row => row.querySelector("span")?.textContent)).toEqual([
      "九年级数学试卷 1",
      "九年级数学试卷 2",
      "九年级数学试卷 3"
    ]);
    // One line each, the title then where in the document; a copy says it was inserted from the library.
    expect(sourceRows()[1].querySelector("small")?.textContent).toBe("第 5 题，从题库插入");
    expect(moreButton()?.textContent).toBe("展开其余 2 份");

    act(() => moreButton()!.click());
    expect(sourceRows()).toHaveLength(5);
    expect(moreButton()?.textContent).toBe("收起");

    act(() => moreButton()!.click());
    expect(sourceRows()).toHaveLength(3);
  });

  it("expands all sources when requested via card copy badge and resets when selecting another question", () => {
    const first = questionWithCopies([copy(2), copy(3), copy(4)]);
    const second = questionWithCopies([copy(6), copy(7), copy(8)], {
      path: "/workspace/paper-5.chalklee",
      relativePath: "paper-5.chalklee",
      documentTitle: "九年级数学试卷 5",
      questionId: "q-5"
    });

    render(first, 1);
    expect(sourceRows()).toHaveLength(4);
    expect(moreButton()?.textContent).toBe("收起");

    render(second, 1);
    expect(sourceRows()).toHaveLength(3);
    expect(moreButton()?.textContent).toBe("展开其余 1 份");
  });
});

const paperRows = () => Array.from(document.querySelectorAll<HTMLButtonElement>(".question-library-paper-row"));
const paperCount = () => document.querySelector(".question-library-papers > header > small")?.textContent;

function stubPaperReads(readQuestionPapers: ReturnType<typeof vi.fn>, onQuestionBankChange?: (listener: () => void) => () => void) {
  (window as unknown as { chalkLee: Record<string, unknown> }).chalkLee = { platform: "darwin", readQuestionPapers, ...(onQuestionBankChange ? { onQuestionBankChange } : {}) };
}

describe("QuestionLibraryInspector composed papers", () => {
  it("shows the compose count and newest-first paper list, opening the paper on its question", async () => {
    const readQuestionPapers = vi.fn(async () => ({
      revision: 4,
      papers: [
        { paperId: "document-2", path: "/workspace/组卷 二.chalklee", relativePath: "组卷/组卷 二.chalklee", documentTitle: "组卷 二", composedAt: Date.parse("2026-12-02T08:00:00.000Z"), questionId: "copy-2" },
        { paperId: "document-1", path: "/workspace/组卷 一.chalklee", relativePath: "组卷/组卷 一.chalklee", documentTitle: "组卷 一", composedAt: Date.parse("2026-12-01T08:00:00.000Z"), questionId: "copy-1" }
      ]
    }));
    stubPaperReads(readQuestionPapers);
    const { onOpenPaper } = render(questionWithCopies([]));
    await act(async () => { await Promise.resolve(); });
    expect(readQuestionPapers).toHaveBeenCalledWith("/workspace/paper-1.chalklee", "q-1");
    expect(paperCount()).toBe("2 次组卷");
    expect(paperRows().map(row => row.querySelector("span")?.textContent)).toEqual(["组卷 二", "组卷 一"]);
    expect(paperRows().map(row => row.querySelector("small")?.textContent)).toEqual(["2026-12-02", "2026-12-01"]);
    act(() => paperRows()[0].click());
    expect(onOpenPaper).toHaveBeenCalledWith({
      path: "/workspace/组卷 二.chalklee", relativePath: "组卷/组卷 二.chalklee", documentTitle: "组卷 二", questionId: "copy-2"
    });
  });

  it("shows an empty state when the question is in no composed paper and refreshes on index changes", async () => {
    const readQuestionPapers = vi.fn(async (): Promise<{ revision: number; papers: QuestionPaperRef[] }> => ({ revision: 1, papers: [] }));
    let listener: (() => void) | undefined;
    stubPaperReads(readQuestionPapers, change => { listener = change; return () => {}; });
    render(questionWithCopies([]));
    await act(async () => { await Promise.resolve(); });
    expect(paperCount()).toBe("0 次组卷");
    expect(paperRows()).toHaveLength(0);
    expect(document.querySelector(".question-library-paper-empty")?.textContent).toBe("尚未被组卷");
    readQuestionPapers.mockResolvedValueOnce({
      revision: 2,
      papers: [{ paperId: "document-3", path: "/workspace/组卷 三.chalklee", relativePath: "组卷 三.chalklee", documentTitle: "组卷 三", composedAt: Date.parse("2026-12-03T08:00:00.000Z"), questionId: "copy-3" }]
    });
    await act(async () => { listener?.(); await Promise.resolve(); });
    expect(readQuestionPapers).toHaveBeenCalledTimes(2);
    expect(paperCount()).toBe("1 次组卷");
    expect(paperRows().map(row => row.querySelector("span")?.textContent)).toEqual(["组卷 三"]);
  });

  it("refreshes the list when the paper is no longer in the workspace", async () => {
    const readQuestionPapers = vi.fn()
      .mockResolvedValueOnce({ revision: 1, papers: [{ paperId: "document-1", path: "/workspace/旧组卷.chalklee", relativePath: "旧组卷.chalklee", documentTitle: "旧组卷", composedAt: Date.now(), questionId: "copy-1" }] })
      .mockResolvedValueOnce({ revision: 2, papers: [] });
    stubPaperReads(readQuestionPapers);
    const onOpenPaper = vi.fn(() => false);
    render(questionWithCopies([]), 0, onOpenPaper);
    await act(async () => { await Promise.resolve(); });
    expect(paperRows()).toHaveLength(1);
    act(() => paperRows()[0].click());
    expect(onOpenPaper).toHaveReturnedWith(false);
    await act(async () => { await Promise.resolve(); });
    expect(readQuestionPapers).toHaveBeenCalledTimes(2);
    expect(paperRows()).toHaveLength(0);
    expect(document.querySelector(".question-library-paper-empty")?.textContent).toBe("尚未被组卷");
  });
});
