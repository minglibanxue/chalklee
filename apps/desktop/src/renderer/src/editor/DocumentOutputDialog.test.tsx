import { act } from "react";
import type { Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialPaperView } from "./outputChoice";

// React decides how to detect typing when react-dom loads, so the DOM must exist first.
const dom = parseHTML("<html><body><div id='mount'></div></body></html>");
Object.assign(dom.document, { oninput: null });
vi.stubGlobal("window", dom.window);
vi.stubGlobal("document", dom.document);
vi.stubGlobal("Node", dom.window.Node);
vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
vi.stubGlobal("HTMLInputElement", dom.window.HTMLInputElement);
vi.stubGlobal("Event", dom.window.Event);
vi.stubGlobal("CustomEvent", dom.window.CustomEvent);
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 1; });
Object.defineProperty(dom.window, "innerWidth", { value: 1200, configurable: true });
Object.defineProperty(dom.window, "innerHeight", { value: 800, configurable: true });
dom.window.requestAnimationFrame = (callback: FrameRequestCallback) => { callback(0); return 1; };
const nativeMatches = dom.window.HTMLElement.prototype.matches;
dom.window.HTMLElement.prototype.showPopover = function () { this.setAttribute("data-popover-open", ""); };
dom.window.HTMLElement.prototype.hidePopover = function () { this.removeAttribute("data-popover-open"); };
dom.window.HTMLElement.prototype.matches = function (selector: string) {
  return selector === ":popover-open" ? this.hasAttribute("data-popover-open") : nativeMatches.call(this, selector);
};

const { createRoot } = await import("react-dom/client");
const { DocumentOutputDialog } = await import("./DocumentOutputDialog");

let root: Root;

beforeEach(() => {
  dom.document.body.innerHTML = "<div id='mount'></div>";
  root = createRoot(dom.document.getElementById("mount") as unknown as HTMLElement);
});

afterEach(() => {
  act(() => { root.unmount(); });
});

const both = { answers: true, analysis: true };

function pickPageOption(optionText: string) {
  const trigger = dom.document.querySelector<HTMLButtonElement>(".chalklee-output-pages-field .app-select-trigger")!;
  act(() => { trigger.click(); });
  const option = Array.from(dom.document.querySelectorAll<HTMLButtonElement>(".app-select-option"))
    .find(button => button.textContent?.includes(optionText))!;
  expect(option).toBeTruthy();
  act(() => { option.click(); });
}

function setInputValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
  act(() => {
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}

function submitDialog() {
  act(() => {
    dom.document.querySelector<HTMLFormElement>(".chalklee-output-options")!
      .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("DocumentOutputDialog page selection", () => {
  it.each(["pdf", "print"] as const)("follows the saved subquestion layout and previews a teacher-only choice in %s", action => {
    const onConfirm = vi.fn(), onView = vi.fn();
    const present = { ...both, subquestionSolutions: "each" as const };
    const options = () => dom.document.querySelectorAll<HTMLButtonElement>('[aria-label="小题答案与解析"] button');
    act(() => {
      root.render(<DocumentOutputDialog action={action} view={initialPaperView(present)} paired={false}
        solutionsPresent={present} onView={onView} onConfirm={onConfirm} onClose={() => {}} />);
    });
    expect(options()[1].getAttribute("aria-checked")).toBe("true");
    expect(dom.document.querySelector('[aria-label="答案与解析分栏"]')).toBeNull();
    act(() => { options()[0].click(); });
    expect(onView).toHaveBeenCalledWith(expect.objectContaining({ subquestionSolutions: "together" }));
    const versions = dom.document.querySelectorAll<HTMLButtonElement>('[aria-label="版本"] button');
    act(() => { versions[1].click(); });
    expect(options()).toHaveLength(0);
    act(() => { versions[action === "pdf" ? 2 : 0].click(); });
    expect(options()[0].getAttribute("aria-checked")).toBe("true");
    submitDialog();
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ subquestionSolutions: "together" }), expect.anything());
  });

  it("keeps an appendix selection on its new sheets as the column count changes", () => {
    const onConfirm = vi.fn(), onView = vi.fn();
    const view = initialPaperView(both, { solutionPlacement: "end" });
    const render = (pageCount: number, appendixPage?: number) => act(() => {
      root.render(<DocumentOutputDialog action="pdf" view={view} paired={false} solutionsPresent={both}
        pageCount={pageCount} appendixPage={appendixPage} onView={onView} onConfirm={onConfirm} onClose={() => {}} />);
    });
    render(8, 5);
    pickPageOption("仅答案与解析");
    expect(dom.document.querySelector(".chalklee-output-pages")?.textContent).toBe("已选 4 页，共 8 页");
    act(() => { dom.document.querySelectorAll<HTMLButtonElement>('[aria-label="答案与解析分栏"] button')[1].click(); });
    expect(onView).toHaveBeenCalledWith(expect.objectContaining({ solutionColumns: 2 }));
    render(6);
    submitDialog();
    expect(onConfirm).not.toHaveBeenCalled();
    render(6, 4);
    submitDialog();
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ pages: [4, 5, 6], solutionColumns: 2 }), expect.anything(), true);
  });

  it("offers current page and custom range on multi-page PDF/print and passes parsed pages on confirm", () => {
    const onConfirm = vi.fn();
    act(() => {
      root.render(<DocumentOutputDialog action="pdf" view={initialPaperView(both)} paired={false}
        solutionsPresent={both} pageCount={6} currentPage={3} onView={() => {}} onConfirm={onConfirm} onClose={() => {}} />);
    });
    expect(dom.document.querySelector('[aria-label="答案与解析分栏"]')).toBeNull();
    expect(dom.document.querySelector(".chalklee-output-pages")?.textContent).toBe("共 6 页");

    pickPageOption("当前页（第 3 页）");
    expect(dom.document.querySelector(".chalklee-output-pages")?.textContent).toBe("已选 1 页，共 6 页");
    submitDialog();
    expect(onConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ pages: [3] }), expect.anything());

    pickPageOption("指定页码");
    const input = dom.document.querySelector<HTMLInputElement>(".chalklee-output-pages-input")!;
    expect(input).toBeTruthy();
    setInputValue(input, "1-2、5");
    expect(dom.document.querySelector(".chalklee-output-pages")?.textContent).toBe("已选 3 页，共 6 页");
    submitDialog();
    expect(onConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ pages: [1, 2, 5] }), expect.anything());

    // Selecting all pages omits `pages` so full output runs as normal.
    setInputValue(input, "1-6");
    expect(dom.document.querySelector(".chalklee-output-pages")?.textContent).toBe("共 6 页");
    submitDialog();
    expect(onConfirm.mock.calls.at(-1)?.[0].pages).toBeUndefined();
  });

  it("blocks invalid or out-of-range custom pages and reacts when the page count shrinks", () => {
    const onConfirm = vi.fn();
    const render = (pageCount: number) => act(() => {
      root.render(<DocumentOutputDialog action="print" view={initialPaperView(both)} paired={false}
        solutionsPresent={both} pageCount={pageCount} currentPage={2} onView={() => {}} onConfirm={onConfirm} onClose={() => {}} />);
    });
    render(6);
    pickPageOption("指定页码");
    const input = dom.document.querySelector<HTMLInputElement>(".chalklee-output-pages-input")!;

    // Empty submission shows an error and does not confirm.
    submitDialog();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(dom.document.querySelector(".chalklee-output-pages-error")?.textContent).toContain("请输入页码");

    // Valid on 6 pages, then out of range once switching version shrinks the document to 3 pages.
    setInputValue(input, "2-5");
    expect(dom.document.querySelector(".chalklee-output-pages-error")).toBeNull();
    render(3);
    expect(dom.document.querySelector(".chalklee-output-pages-error")?.textContent).toBe("超出总页数（当前共 3 页）");
    submitDialog();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("hides page selection for single-page documents, Word, Markdown and paired PDF export", () => {
    const onConfirm = vi.fn();
    act(() => {
      root.render(<DocumentOutputDialog key="one" action="pdf" view={initialPaperView(both)} paired={false}
        solutionsPresent={both} pageCount={1} currentPage={1} onView={() => {}} onConfirm={onConfirm} onClose={() => {}} />);
    });
    expect(dom.document.querySelector(".chalklee-output-pages-field")).toBeNull();

    act(() => {
      root.render(<DocumentOutputDialog key="docx" action="docx" view={initialPaperView(both)} paired={false}
        solutionsPresent={both} pageCount={6} currentPage={2} onView={() => {}} onConfirm={onConfirm} onClose={() => {}} />);
    });
    expect(dom.document.querySelector(".chalklee-output-pages-field")).toBeNull();

    act(() => {
      root.render(<DocumentOutputDialog key="md" action="md" view={initialPaperView(both)} paired={false}
        solutionsPresent={both} pageCount={6} currentPage={2} onView={() => {}} onConfirm={onConfirm} onClose={() => {}} />);
    });
    expect(dom.document.querySelector(".chalklee-output-pages-field")).toBeNull();

    act(() => {
      root.render(<DocumentOutputDialog key="paired" action="pdf" view={initialPaperView(both)} paired={true}
        solutionsPresent={both} pageCount={6} currentPage={2} onView={() => {}} onConfirm={onConfirm} onClose={() => {}} />);
    });
    expect(dom.document.querySelector(".chalklee-output-pages-field")).toBeNull();
  });
});
