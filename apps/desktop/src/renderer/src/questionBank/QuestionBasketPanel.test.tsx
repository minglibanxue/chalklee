import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuestionBankEntry, QuestionBasketItem } from "../../../shared/questionBank/search";
import type { KnowledgeEntry } from "../../../shared/questionBank/knowledge";
import { QuestionBasketPanel, type QuestionBasketPanelProps } from "./QuestionBasketPanel";
import { basketItemKey } from "./questionPresentation";

let root: Root;
let document: Document;

beforeEach(() => {
  const dom = parseHTML("<html><body><div id='root'></div></body></html>");
  document = dom.document as unknown as Document;
  Object.assign(dom.window, { chalkLee: { platform: "darwin" }, requestAnimationFrame: vi.fn(() => 1), cancelAnimationFrame: vi.fn() });
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.document);
  vi.stubGlobal("Node", dom.window.Node);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

function question(id: string, type: string): QuestionBasketItem {
  const entry = {
    path: "/workspace/paper.chalklee", relativePath: "paper.chalklee", documentTitle: "期中试卷", questionId: id, number: id,
    contentHash: `hash-${id}`, renderHash: "render", type, stem: `第 ${id} 题`, score: 5, imageCount: 0
  } as unknown as QuestionBankEntry;
  return { relativePath: "paper.chalklee", questionId: id, contentHash: entry.contentHash, addedAt: 1, insertedInto: [], status: "ready", entry };
}

function knowledge(id: string): QuestionBasketItem {
  const piece = {
    path: "/workspace/handout.chalklee", relativePath: "handout.chalklee", documentTitle: "讲义", knowledgeId: id,
    contentHash: `hash-${id}`, title: `考点 ${id}`, text: "讲解", trail: [], tags: []
  } as unknown as KnowledgeEntry;
  return { relativePath: "handout.chalklee", questionId: "", knowledgeId: id, contentHash: piece.contentHash, addedAt: 1, insertedInto: [], status: "ready", entry: null, knowledge: piece };
}

const basket = [knowledge("k1"), question("1", "选择题"), question("2", "填空题"), question("3", "选择题")];

function render(overrides: Partial<QuestionBasketPanelProps> = {}) {
  const props: QuestionBasketPanelProps = {
    basket, target: { title: "讲义", reason: null }, inserting: false,
    onChange: vi.fn(), onInsert: vi.fn(), onReplace: vi.fn(), onCompose: vi.fn(), onLocate: vi.fn(), onOpenKnowledge: vi.fn(), onSearch: vi.fn(),
    ...overrides
  };
  act(() => root.render(<QuestionBasketPanel {...props} />));
  return props;
}

const click = (element: Element) => act(() => (element as HTMLElement).click());
const filter = (label: string) => [...document.querySelectorAll("button.question-basket-filter")].find(button => button.textContent?.startsWith(label))!;
const rows = () => [...document.querySelectorAll(".question-basket-row .question-basket-number")].map(number => number.textContent);
const button = (selector: string) => document.querySelector(selector)!;

describe("QuestionBasketPanel", () => {
  it("composes or clears every choice kind together without including other questions or knowledge", () => {
    const mixed = [knowledge("k1"), question("1", "单选题"), question("2", "填空题"), question("3", "选择题"), question("4", "多选题")];
    const props = render({ basket: mixed });
    expect(filter("全部选择题").textContent).toBe("全部选择题3");
    click(filter("选择题（未细分）"));
    expect(rows()).toEqual(["4"]);
    click(filter("单选题"));
    expect(rows()).toEqual(["2"]);
    click(filter("多选题"));
    expect(rows()).toEqual(["5"]);
    click(filter("全部选择题"));
    expect(rows()).toEqual(["2", "4", "5"]);
    click(button(".question-basket-compose"));
    expect(props.onCompose).toHaveBeenCalledWith([mixed[1], mixed[3], mixed[4]].map(basketItemKey));
    // Even if only one choice remains, clearing this filter must not remove unrelated items.
    render({ basket: mixed.slice(0, 3), onChange: props.onChange });
    expect(rows()).toEqual(["2"]);
    click(button(".question-pane-text-button"));
    click(button(".question-pane-text-button"));
    expect(props.onChange).toHaveBeenCalledWith([mixed[0], mixed[2]]);
    click(filter("全部选择题"));
    expect(rows()).toEqual(["1", "2", "3"]);
  });

  it("shows one kind picked in the summary and acts on just those items", () => {
    const props = render();
    expect(rows()).toEqual(["1", "2", "3", "4"]);

    click(filter("选择题"));
    expect(filter("选择题").getAttribute("aria-pressed")).toBe("true");
    // The items keep their place in the basket, which is the order they go in.
    expect(rows()).toEqual(["2", "4"]);
    expect(button(".question-basket-insert").textContent).toContain("插入 2 题到《");

    click(button(".question-basket-insert"));
    expect(props.onInsert).toHaveBeenCalledWith([basketItemKey(basket[1]), basketItemKey(basket[3])]);
    click(button(".question-basket-compose"));
    expect(props.onCompose).toHaveBeenCalledWith([basketItemKey(basket[1]), basketItemKey(basket[3])]);

    // Clearing under a filter takes out what is shown and keeps the rest.
    click(button(".question-pane-text-button"));
    click(button(".question-pane-text-button"));
    expect(props.onChange).toHaveBeenCalledWith([basket[0], basket[2]]);

    click(filter("选择题"));
    expect(rows()).toEqual(["1", "2", "3", "4"]);
    click(button(".question-basket-insert"));
    expect(props.onInsert).toHaveBeenLastCalledWith(undefined);
  });

  it("does not offer a filter when the basket holds one kind", () => {
    render({ basket: [question("1", "选择题"), question("2", "选择题")] });
    expect(document.querySelectorAll("button.question-basket-filter")).toHaveLength(0);
    expect(document.querySelector(".question-basket-summary")?.textContent).toContain("选择题2");
  });

  it("lets the filter go once its kind has left the basket", () => {
    render();
    click(filter("知识"));
    expect(rows()).toEqual(["1"]);
    render({ basket: basket.slice(1) });
    expect(rows()).toEqual(["1", "2", "3"]);
    // It does not come back when the kind does.
    render();
    expect(rows()).toEqual(["1", "2", "3", "4"]);
  });
});
