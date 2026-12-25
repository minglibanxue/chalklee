import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuestionPickBar, type QuestionPickBarProps } from "./QuestionPickBar";

let root: Root;
let container: HTMLElement;

const props = () => ({
  count: 3, documents: 1, pickAll: null as { count: number; title: string } | null, invertible: 8, pickScope: "library" as const,
  insertInto: null, removal: null, busy: false,
  onPickAll: vi.fn(), onInvert: vi.fn(), onCategory: vi.fn() as ((choice: { category: number | null; name: string } | null) => void) | null,
  onAsk: vi.fn(), onBasket: vi.fn(), onInsert: vi.fn(), onRemoval: vi.fn(), onCompose: vi.fn(), onClear: vi.fn()
});

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // linkedom has no popover: the menu is shown as a popover in the browser, and as a plain element here.
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.showPopover = () => {};
  proto.hidePopover = () => {};
  const elementMatches = window.Element.prototype.matches;
  proto.matches = function matches(this: Element, selector: string) { return selector === ":popover-open" ? false : elementMatches.call(this, selector); };
  // Events must be the ones this window dispatches; the editor's "only one menu open" one included.
  vi.stubGlobal("CustomEvent", (window as unknown as { CustomEvent?: unknown }).CustomEvent ?? window.Event);
  // The bar measures the room it has; there is no layout here, so it is told there is plenty.
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  container = document.getElementById("root")!;
  root = createRoot(container);
});

afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const buttons = () => [...document.body.querySelectorAll<HTMLButtonElement>(".question-pick-bar button")];
const button = (label: string) => buttons().find(item => item.textContent === label);
const press = (element: Element | undefined) => act(() => { (element as HTMLElement).click(); });

function show(overrides: Partial<ReturnType<typeof props> & Pick<QuestionPickBarProps, "categories" | "onColumns" | "columnSelection">> = {}) {
  const merged = { ...props(), ...overrides };
  act(() => root.render(<QuestionPickBar {...merged} />));
  return merged;
}

describe("选题条", () => {
  it("offers 反选 beside 全选, and inverts what is listed", () => {
    const bar = show();
    const invert = button("反选");
    expect(invert?.title).toContain("列出的 8 题");
    press(invert);
    expect(bar.onInvert).toHaveBeenCalledTimes(1);
    // Nothing listed to invert: no 反选 to press.
    show({ invertible: 0 });
    expect(button("反选")).toBeUndefined();
  });

  it("sets ticked questions to 普通题, 例题 or 练习 at once, 普通题 making them plain again", () => {
    const bar = show();
    const trigger = document.body.querySelector<HTMLButtonElement>(".question-pick-category .app-select-trigger");
    expect(trigger?.textContent).toBe("设为");
    press(trigger ?? undefined);
    const options = () => [...document.body.querySelectorAll<HTMLButtonElement>(".app-select-menu .app-select-option")];
    // With no document to go by, the three every document has: each document sets the same class.
    expect(options().map(option => option.textContent)).toEqual(["普通题", "例题", "练习"]);
    press(options().find(option => option.textContent === "练习"));
    expect(bar.onCategory).toHaveBeenLastCalledWith({ category: 3, name: "练习" });
    press(document.body.querySelector(".question-pick-category .app-select-trigger") ?? undefined);
    press(options().find(option => option.textContent === "普通题"));
    expect(bar.onCategory).toHaveBeenLastCalledWith(null);
  });

  it("offers the open document's classes, each with what it prints", () => {
    const bar = show({ categories: [{ category: 1, name: "一类题", meta: "1." }, { category: 2, name: "二类题", meta: "例1" }, { category: 4, name: "四类题", meta: "变式1-1" }] });
    press(document.body.querySelector<HTMLButtonElement>(".question-pick-category .app-select-trigger") ?? undefined);
    const options = [...document.body.querySelectorAll<HTMLButtonElement>(".app-select-menu .app-select-option")];
    expect(options.map(option => option.textContent)).toEqual(["一类题1.", "二类题例1", "四类题变式1-1"]);
    press(options.find(option => option.textContent?.startsWith("四类题")));
    expect(bar.onCategory).toHaveBeenLastCalledWith({ category: 4, name: "四类题" });
  });

  it("sets ticked questions of the open document in columns, and offers it only there", () => {
    show();
    const trigger = () => document.body.querySelector<HTMLButtonElement>('.question-pick-bar .app-select-trigger[aria-label^="分栏"]');
    expect(trigger()).toBeNull();
    const onColumns = vi.fn();
    show({ onColumns });
    press(trigger() ?? undefined);
    const options = [...document.body.querySelectorAll<HTMLButtonElement>(".app-select-menu .app-select-option")];
    expect(options.map(option => option.textContent)).toEqual(["一栏", "两栏", "三栏", "四栏"]);
    press(options[1]);
    expect(onColumns).toHaveBeenLastCalledWith(2);
  });

  it("leaves 题类 out where the questions cannot be written", () => {
    show({ onCategory: null });
    expect(document.body.querySelector(".question-pick-category")).toBeNull();
  });

  it("explains which questions can be grouped before applying columns and permits removing them individually", () => {
    const onColumns = vi.fn();
    show({ onColumns, columnSelection: { total: 3, together: 2, boxed: 0 } });
    const columns = () => container.querySelector<HTMLButtonElement>('[aria-label="分栏"]')!;
    press(columns());
    expect(container.textContent).toContain("相邻的 2 道题");
    press(columns());
    show({ onColumns, columnSelection: { total: 3, together: 0, boxed: 0 } });
    press(columns());
    const options = [...container.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options.map(option => option.disabled)).toEqual([false, true, true, true]);
    press(options[0]);
    expect(onColumns).toHaveBeenCalledWith(1);
  });
});
