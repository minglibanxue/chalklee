import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuestionTagTree } from "../../../shared/questionBank/tagTree";
import type { PickedQuestion } from "./questionPicks";
import { holdsQuestionCard, startQuestionTagDrag } from "./questionTagDrag";
import { QuestionTagTreePanel } from "./QuestionTagTreePanel";
import { displayTagTree } from "./tagSelection";
import type { QuestionLibrary } from "./useQuestionLibrary";

let root: Root;
let document: Document;

beforeEach(() => {
  vi.useFakeTimers();
  const dom = parseHTML("<html><body><div id='root'></div></body></html>");
  document = dom.document as unknown as Document;
  Object.assign(dom.window, { chalkLee: { platform: "darwin" }, requestAnimationFrame: vi.fn(() => 1), cancelAnimationFrame: vi.fn() });
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.document);
  vi.stubGlobal("Node", dom.window.Node);
  vi.stubGlobal("Element", dom.window.Element);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

const tagTree: QuestionTagTree = { groups: [{ id: "g1", name: "力学", children: ["牛顿第二定律"] }], tags: ["易错题"] };
const questions: PickedQuestion[] = [{ path: "/w/a.chalklee", questionId: "q1", label: "5", document: "a" }, { path: "/w/b.chalklee", questionId: "q2", label: null, document: "b" }];

function transfer() {
  const data = new Map<string, string>();
  return {
    effectAllowed: "", dropEffect: "none", get types() { return [...data.keys()]; }, setDragImage: vi.fn(),
    setData: (type: string, value: string) => { data.set(type, value); }, getData: (type: string) => data.get(type) ?? "", clearData: () => data.clear()
  };
}

function render(collapsed: string[] = [], tags = ["牛顿第二定律", "易错题"]) {
  const toggleCollapsed = vi.fn(), onTagQuestions = vi.fn(), editTagTree = vi.fn(), setSelection = vi.fn();
  const library = {
    workspaceRoot: "/w", tagTree, tree: displayTagTree(tagTree, tags), selection: { scope: "all", nodes: [] }, setSelection,
    collapsed: new Set(collapsed), toggleCollapsed, setCollapsed: vi.fn(), editTagTree, response: null, facets: null, kind: "questions"
  } as unknown as QuestionLibrary;
  act(() => root.render(<QuestionTagTreePanel library={library} onTagQuestions={onTagQuestions} />));
  return { toggleCollapsed, onTagQuestions, editTagTree, setSelection };
}

it("shows inline math but still filters by the complete original name", () => {
  const name = String.raw`比较 $a^2$ 与 $\frac{1}{a}$`;
  const { setSelection } = render([], [name, "价格 $5 和 $10"]);
  const button = [...document.querySelectorAll<HTMLButtonElement>(".question-tag-name")].find(item => item.getAttribute("aria-label") === name)!;
  expect([...button.querySelectorAll('[role="math"]')].map(item => item.getAttribute("aria-label"))).toEqual(["a^2", "\\frac{1}{a}"]);
  expect(document.body.textContent).toContain("价格 $5 和 $10");
  act(() => button.click());
  expect(setSelection).toHaveBeenCalledWith({ scope: "tags", nodes: [{ kind: "tag", name }] });
});

const row = (name: string) => [...document.querySelectorAll<HTMLElement>(".question-tag-row")].find(item => item.textContent?.startsWith(name))!;
function drag(type: string, element: HTMLElement, dataTransfer: ReturnType<typeof transfer>) {
  const event = document.createEvent("Event");
  event.initEvent(type, true, true);
  Object.assign(event, { dataTransfer, clientX: 0, clientY: 0, relatedTarget: null });
  act(() => { element.dispatchEvent(event); });
  return event;
}

describe("questions dragged onto the tag tree", () => {
  it("gives a tag every question dropped on it, and leaves the tree as it is", () => {
    const { onTagQuestions, editTagTree } = render();
    const held = transfer();
    startQuestionTagDrag(held as unknown as DataTransfer, questions);
    expect(held.effectAllowed).toBe("copy");
    expect((held.setDragImage.mock.calls[0][0] as HTMLElement).textContent).toBe("2 题");

    expect(drag("dragover", row("牛顿第二定律"), held).defaultPrevented).toBe(true);
    expect(row("牛顿第二定律").className).toContain("drop-inside");
    drag("drop", row("牛顿第二定律"), held);
    expect(onTagQuestions).toHaveBeenCalledExactlyOnceWith("牛顿第二定律", questions);
    expect(row("牛顿第二定律").className).not.toContain("drop-inside");
    expect(editTagTree).not.toHaveBeenCalled();
  });

  it("takes none on a group, but opens a folded one the questions rest on", () => {
    const { toggleCollapsed, onTagQuestions } = render(["g1"]);
    const held = transfer();
    startQuestionTagDrag(held as unknown as DataTransfer, questions.slice(0, 1));
    expect((held.setDragImage.mock.calls[0][0] as HTMLElement).textContent).toBe("第 5 题");

    expect(drag("dragover", row("力学"), held).defaultPrevented).toBe(false);
    // Only passing over it leaves it folded.
    drag("dragleave", row("力学"), held);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(toggleCollapsed).not.toHaveBeenCalled();
    drag("dragover", row("力学"), held);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(toggleCollapsed).toHaveBeenCalledExactlyOnceWith("g1", false);
    drag("drop", row("力学"), held);
    expect(onTagQuestions).not.toHaveBeenCalled();
  });

  it("holds a card by its head and margins, a ticked one by its words too, and never by a button", () => {
    document.body.innerHTML = "<article><header><b>5</b><button>编辑</button></header><div class='question-card-body'><p>题干</p><button>展开本题</button></div></article>";
    const at = (selector: string) => document.querySelector(selector)!;
    expect([at("article"), at("b"), at("p")].map(target => holdsQuestionCard(target, false))).toEqual([true, true, false]);
    expect(holdsQuestionCard(at("p"), true)).toBe(true);
    expect([at("header button"), at("div button")].map(target => holdsQuestionCard(target, true))).toEqual([false, false]);
  });
});
