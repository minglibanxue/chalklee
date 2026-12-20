import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IconTooltipLayer } from "./IconTooltipLayer";

let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  const { window, document } = parseHTML('<html><body><header class="app-titlebar"><div class="app-titlebar-left"><button title="文档"><span>文档图标</span></button></div><div class="app-titlebar-right"><button title="属性" aria-pressed="true"><span>属性图标</span></button></div></header><div id="root"></div></body></html>');
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("Element", window.Element);
  vi.stubGlobal("Node", window.Node);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(window, { innerWidth: 800, innerHeight: 600 });
  window.HTMLElement.prototype.getBoundingClientRect = () => ({ left: 100, right: 200, top: 42, bottom: 70, width: 100, height: 28 }) as DOMRect;
  root = createRoot(document.getElementById("root")!);
  act(() => root.render(<IconTooltipLayer />));
});

afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("title bar icon tooltips", () => {
  it.each([
    { side: "left", event: "pointerover", label: "文档", left: 90 },
    { side: "right", event: "focusin", label: "属性", left: 650 }
  ])("shows the $side icon's name below it on $event and restores its native label when dismissed", ({ side, event, label, left }) => {
    const button = document.querySelector<HTMLButtonElement>(`.app-titlebar-${side} button`)!;
    const bounds = { left, right: left + 28, top: 6, bottom: 34, width: 28, height: 28 };
    button.getBoundingClientRect = () => bounds as DOMRect;
    act(() => {
      button.firstElementChild!.dispatchEvent(new window.Event(event, { bubbles: true }));
      vi.advanceTimersByTime(400);
    });
    const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip.textContent).toBe(label);
    expect(Number.parseFloat(tooltip.style.top)).toBeGreaterThan(bounds.bottom);
    expect(Number.parseFloat(tooltip.style.left)).toBe(left + bounds.width / 2);
    expect(button.hasAttribute("title")).toBe(false);
    act(() => { button.dispatchEvent(new window.Event(event === "focusin" ? "focusout" : "pointerout", { bubbles: true })); });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(button.title).toBe(label);
  });

  it("keeps the hover delay and follows the control during scrolling without reopening the popover", () => {
    const showPopover = vi.fn(), hidePopover = vi.fn();
    Object.assign(window.HTMLElement.prototype, { showPopover, hidePopover });
    const button = document.querySelector<HTMLButtonElement>(".app-titlebar-left button")!;
    act(() => { button.dispatchEvent(new window.Event("pointerover", { bubbles: true })); });
    act(() => { window.dispatchEvent(new window.Event("scroll")); });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    act(() => { vi.advanceTimersByTime(320); });
    const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!;
    button.getBoundingClientRect = () => ({ left: 200, right: 240, top: 16, bottom: 44, width: 40, height: 28 }) as DOMRect;
    act(() => { window.dispatchEvent(new window.Event("scroll")); });
    expect(tooltip.style.left).toBe("220px");
    act(() => { document.body.dispatchEvent(new window.Event("pointerout", { bubbles: true })); });
    expect(document.querySelector('[role="tooltip"]')).toBe(tooltip);
    expect(showPopover).toHaveBeenCalledTimes(1);
    expect(hidePopover).not.toHaveBeenCalled();
    act(() => { button.dispatchEvent(new window.Event("pointerout", { bubbles: true })); });
    expect(hidePopover).toHaveBeenCalledTimes(1);
  });

  it("keeps task details to the left and preserves newer progress when focus leaves", () => {
    const task = document.createElement("button");
    task.className = "conversion-task-file";
    task.title = "正在识别题目";
    document.body.append(task);
    act(() => { task.dispatchEvent(new window.Event("focusin", { bubbles: true })); });
    act(() => { vi.advanceTimersByTime(320); });
    const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip.textContent).toBe("正在识别题目");
    expect(Number.parseFloat(tooltip.style.left)).toBeLessThan(task.getBoundingClientRect().left);
    task.title = "正在保存文档";
    act(() => { task.dispatchEvent(new window.Event("focusout", { bubbles: true })); });
    expect(task.title).toBe("正在保存文档");
  });

  it("shows overflow tooltips for vertically clamped task notes only when they overflow", () => {
    const task = document.createElement("button");
    task.className = "conversion-task-file";
    const note = document.createElement("span");
    note.dataset.overflowTooltip = "第 1、2、3、4、5 题请检查";
    Object.defineProperties(note, {
      scrollWidth: { value: 180, configurable: true },
      clientWidth: { value: 180, configurable: true },
      scrollHeight: { value: 34, configurable: true },
      clientHeight: { value: 34, configurable: true }
    });
    task.append(note);
    document.body.append(task);
    act(() => { note.dispatchEvent(new window.Event("pointerover", { bubbles: true })); vi.advanceTimersByTime(320); });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    Object.defineProperty(note, "scrollHeight", { value: 52, configurable: true });
    act(() => { note.dispatchEvent(new window.Event("pointerover", { bubbles: true })); vi.advanceTimersByTime(320); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("第 1、2、3、4、5 题请检查");
  });

  it("names a cut-short suggestion from anywhere on its row, and lets go when typing takes the row away", () => {
    Object.assign(window, { requestAnimationFrame: (run: () => void) => { run(); return 1; } });
    const menu = document.createElement("span");
    menu.className = "app-select-menu";
    menu.innerHTML = '<button class="app-select-option" data-overflow-tooltip="二次函数与一元二次方程"><span>二次函数与一元二次方程</span><small>20 题</small></button>';
    document.body.append(menu);
    const name = menu.querySelector("span")!, count = menu.querySelector("small")!;
    Object.defineProperties(name, { scrollWidth: { value: 90, configurable: true }, clientWidth: { value: 90 }, scrollHeight: { value: 17 }, clientHeight: { value: 17 } });
    act(() => { count.dispatchEvent(new window.Event("pointerover", { bubbles: true })); vi.advanceTimersByTime(320); });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    Object.defineProperty(name, "scrollWidth", { value: 132, configurable: true });
    act(() => { count.dispatchEvent(new window.Event("pointerover", { bubbles: true })); vi.advanceTimersByTime(320); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("二次函数与一元二次方程");
    act(() => { document.body.dispatchEvent(new window.Event("input", { bubbles: true })); });
    expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
    menu.remove();
    act(() => { document.body.dispatchEvent(new window.Event("input", { bubbles: true })); });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it("opens a tooltip below a control when above it would reach into the title bar", () => {
    const titlebar = document.querySelector<HTMLElement>(".app-titlebar")!;
    titlebar.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 40, width: 800, height: 40 }) as DOMRect;
    const save = document.createElement("button");
    save.title = "保存（⌘/Ctrl+S）";
    save.getBoundingClientRect = () => ({ left: 20, right: 52, top: 52, bottom: 84, width: 32, height: 32 }) as DOMRect;
    document.body.append(save);
    window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return (this.dataset.placement === "top" ? { left: 0, right: 72, top: 18, bottom: 44, width: 72, height: 26 } : { left: 0, right: 72, top: 92, bottom: 118, width: 72, height: 26 }) as DOMRect;
    };
    act(() => { save.dispatchEvent(new window.Event("pointerover", { bubbles: true })); vi.advanceTimersByTime(320); });
    const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip.dataset.placement).toBe("bottom");
    expect(Number.parseFloat(tooltip.style.top)).toBe(92);
    act(() => { save.dispatchEvent(new window.Event("pointerout", { bubbles: true })); });

    const lower = document.createElement("button");
    lower.title = "插入题目";
    lower.getBoundingClientRect = () => ({ left: 200, right: 232, top: 300, bottom: 332, width: 32, height: 32 }) as DOMRect;
    document.body.append(lower);
    window.HTMLElement.prototype.getBoundingClientRect = () => ({ left: 180, right: 252, top: 266, bottom: 292, width: 72, height: 26 }) as DOMRect;
    act(() => { lower.dispatchEvent(new window.Event("pointerover", { bubbles: true })); vi.advanceTimersByTime(320); });
    expect(document.querySelector<HTMLElement>('[role="tooltip"]')!.dataset.placement).toBe("top");
  });

  it("places dropdown option tooltips beside the menu and promotes them to the top layer", () => {
    const showPopover = vi.fn();
    const hidePopover = vi.fn();
    Object.assign(window.HTMLElement.prototype, { showPopover, hidePopover });
    const menu = document.createElement("span");
    menu.className = "app-select-menu";
    menu.getBoundingClientRect = () => ({ left: 520, right: 704, top: 88, bottom: 160, width: 184, height: 72 }) as DOMRect;
    const option = document.createElement("button");
    option.className = "app-select-option";
    option.title = "在题目卡片中默认显示答案与解析";
    option.getBoundingClientRect = () => ({ left: 526, right: 698, top: 124, bottom: 154, width: 172, height: 30 }) as DOMRect;
    menu.append(option);
    document.body.append(menu);

    act(() => {
      option.dispatchEvent(new window.Event("pointerover", { bubbles: true }));
      vi.advanceTimersByTime(400);
    });
    const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip.dataset.placement).toBe("left");
    expect(Number.parseFloat(tooltip.style.left)).toBe(512);
    expect(showPopover).toHaveBeenCalledTimes(1);
    act(() => { option.dispatchEvent(new window.Event("pointerout", { bubbles: true })); });
    expect(hidePopover).toHaveBeenCalledTimes(1);
  });
});
