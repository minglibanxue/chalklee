import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuestionBankCopy, QuestionBankResult } from "../../../shared/questionBank/search";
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
const headings = () => Array.from(document.querySelectorAll(".question-library-source > header")).map(header => header.textContent);
const moreButton = () => document.querySelector<HTMLButtonElement>(".question-library-source-more");

it("distinguishes cleared properties from automatic values on the selected library question", () => {
  const auto = { autoContext: { years: [2024], grades: [9] }, autoRegion: "浙江/杭州" };
  const values = () => ["年份", "年级", "地区"].map(name => document.querySelector(`[aria-label="题目${name}"]`)?.textContent);
  render(questionWithCopies([], auto));
  expect(values()).toEqual(["2024", "九年级", "浙江 / 杭州"]);
  render(questionWithCopies([], { ...auto, yearUnset: true, gradeUnset: true, ownRegion: "" }));
  expect(values()).toEqual(["未设置", "未设置", "未设置"]);
});

describe("QuestionLibraryInspector sources list", () => {
  it("omits the copy count for a single source and opens that document on click", () => {
    const { onOpenPaper } = render(questionWithCopies([]));
    expect(headings()).toEqual(["用在还没用过", "来源"]);
    expect(sourceRows()).toHaveLength(1);
    expect(moreButton()).toBeNull();
    act(() => sourceRows()[0].click());
    expect(onOpenPaper).toHaveBeenCalledWith(expect.objectContaining({ path: "/workspace/paper-1.chalklee", questionId: "q-1" }));
  });

  it("shows the copy count and collapses beyond 3 sources until expanded", () => {
    const question = questionWithCopies([
      copy(2, { number: "5" }),
      copy(3),
      copy(4),
      copy(5)
    ]);
    render(question);

    expect(headings()).toEqual(["用在还没用过", "来源5 份文档"]);
    expect(sourceRows().map(row => row.querySelector("span")?.textContent)).toEqual([
      "九年级数学试卷 1",
      "九年级数学试卷 2",
      "九年级数学试卷 3"
    ]);
    // One line each, the title then where in the document.
    expect(sourceRows()[1].querySelector("small")?.textContent).toBe("第 5 题");
    expect(moreButton()?.textContent).toBe("展开其余 2 份");

    act(() => moreButton()!.click());
    expect(sourceRows()).toHaveLength(5);
    expect(moreButton()?.textContent).toBe("收起");

    act(() => moreButton()!.click());
    expect(sourceRows()).toHaveLength(3);
  });

  it("lists the documents the question was put into by themselves, saying which changed it", () => {
    const { onOpenPaper } = render(questionWithCopies([copy(2, { copied: true }), copy(3)], {
      uses: [copy(2, { copied: true }), { ...copy(4, { copied: true }), changed: true }, { ...copy(5, { copied: true }), part: true }]
    }));
    const groups = Array.from(document.querySelectorAll(".question-library-source"));
    expect(groups.map(group => group.querySelector("header")?.textContent)).toEqual(["用在3 份文档", "来源2 份文档"]);
    const rows = Array.from(groups[0].querySelectorAll<HTMLButtonElement>(".question-library-source-row"));
    expect(rows.map(row => row.querySelector("small")?.textContent)).toEqual(["第 2 题", "第 4 题，改过", "第 5 题，部分小题"]);
    act(() => rows[1].click());
    expect(onOpenPaper).toHaveBeenCalledWith(expect.objectContaining({ path: "/workspace/paper-4.chalklee", questionId: "q-4" }));
  });

  it("names the original of a question changed where it was put, and no source when that is gone", () => {
    const put = { copiedFrom: { relativePath: "paper-9.chalklee", questionId: "q-9" }, uses: [{ ...copy(1, { copied: true }), changed: true as const }] };
    const titles = () => Array.from(document.querySelectorAll(".question-library-source")).map(group => `${group.querySelector("header > span")?.textContent}:${group.querySelector(".question-library-source-row > span")?.textContent}`);
    render(questionWithCopies([], { ...put, origin: copy(9) }));
    expect(titles()).toEqual(["用在:九年级数学试卷 1", "来源:九年级数学试卷 9"]);
    render(questionWithCopies([], put));
    expect(titles()).toEqual(["用在:九年级数学试卷 1"]);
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
