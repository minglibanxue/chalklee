import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FindPreset, FindPresetInput } from "../../../shared/settings/findPresets";
import { FindBar } from "./ChalkLeeFindBar";

let root: Root;
let presets: FindPreset[];
const listFindPresets = vi.fn(async () => presets);
const saveFindPreset = vi.fn(async (input: FindPresetInput) => {
  presets = [{ id: "new", query: input.query, regexp: input.regexp, savedAt: "2026-12-27T10:00:00.000Z" }, ...presets.filter(preset => preset.query !== input.query || preset.regexp !== input.regexp)];
  return presets;
});
const deleteFindPreset = vi.fn(async (id: string) => { presets = presets.filter(preset => preset.id !== id); return presets; });

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  // linkedom's input has neither focus nor select; the bar calls both when it opens.
  const inputProto = window.HTMLInputElement.prototype as unknown as Record<string, unknown>;
  inputProto.focus ??= () => undefined;
  inputProto.select ??= () => undefined;
  const matches = window.HTMLElement.prototype.matches;
  vi.spyOn(window.HTMLElement.prototype, "matches").mockImplementation(function (this: HTMLElement, selector) {
    return selector === ":popover-open" ? false : matches.call(this, selector);
  });
  window.HTMLElement.prototype.showPopover = () => {};
  vi.stubGlobal("CustomEvent", window.CustomEvent);
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);
  vi.stubGlobal("HTMLInputElement", window.HTMLInputElement);
  vi.stubGlobal("Node", window.Node);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.getElementById("root")!);
  presets = [{ id: "p1", query: "^第\\d+章", regexp: true, savedAt: "2026-12-26T10:00:00.000Z" }, { id: "p2", query: "故选", regexp: false, savedAt: "2026-12-25T10:00:00.000Z" }];
  listFindPresets.mockClear(); saveFindPreset.mockClear(); deleteFindPreset.mockClear();
  Object.assign(window, { chalkLee: { listFindPresets, saveFindPreset, deleteFindPreset } });
});

afterEach(() => { act(() => root.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const star = () => document.body.querySelector<HTMLButtonElement>(".chalklee-find-star");
const presetsButton = () => document.body.querySelector<HTMLButtonElement>(".chalklee-find-presets .app-select-trigger")!;
const menu = () => document.body.querySelector<HTMLElement>('.chalklee-find-presets [role="listbox"]');
const presetRows = () => [...document.body.querySelectorAll<HTMLButtonElement>('.chalklee-find-presets [role="option"]')];

async function renderBar(overrides: Partial<Parameters<typeof FindBar>[0]> = {}) {
  const props: Parameters<typeof FindBar>[0] = {
    query: "故选", regexp: false, focusRequest: 0, count: { total: 3, current: 0 }, types: { initial: "p", options: [], found: () => ({ change: 0, same: 0, fixed: 0 }), onSet: vi.fn(), fixedIn: "题目、外框或表格" },
    onQuery: vi.fn(), onStep: vi.fn(), onReplace: vi.fn(), onClose: vi.fn(), ...overrides
  };
  await act(async () => { root.render(<FindBar {...props} />); });
  return props;
}

describe("查找条的常用搜索", () => {
  it("saves the current condition, and shows the star filled once it is saved", async () => {
    await renderBar({ query: "【答案】" });
    expect(listFindPresets).toHaveBeenCalled();
    expect(star()!.disabled).toBe(false);
    expect(star()!.getAttribute("aria-pressed")).toBe("false");
    await act(async () => { star()!.click(); });
    expect(saveFindPreset).toHaveBeenCalledWith({ query: "【答案】", regexp: false });
    expect(star()!.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows the list after saving the first search and hides it after removing the last one", async () => {
    presets = [];
    await renderBar();
    expect(presetsButton()).toBeNull();
    await act(async () => { star()!.click(); });
    await act(async () => { presetsButton().click(); });
    expect(presetRows()).toHaveLength(1);
    await act(async () => { presetRows()[0].querySelector<HTMLElement>(".app-select-remove")!.click(); });
    expect(presetsButton()).toBeNull();
    expect(star()!.getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps a saved condition marked, and leaves saving off without usable words", async () => {
    await renderBar({ query: "故选", regexp: false });
    expect(star()!.getAttribute("aria-pressed")).toBe("true");
    await renderBar({ query: "故选", regexp: true });
    expect(star()!.getAttribute("aria-pressed")).toBe("false");
    await renderBar({ query: "  " });
    expect(star()!.disabled).toBe(true);
    await renderBar({ query: "x".repeat(501) });
    expect(star()!.disabled).toBe(true);
    await renderBar({ query: "(", regexp: true });
    expect(star()!.disabled).toBe(true);
    expect(star()!.title).toContain("写法有误");
  });

  it("lists the saved conditions, applies one with its regular-expression switch, and deletes one", async () => {
    const { onQuery } = await renderBar();
    expect(menu()).toBeNull();
    await act(async () => { presetsButton().click(); });
    expect(menu()!.getAttribute("aria-label")).toContain("常用搜索");
    expect(presetRows()).toHaveLength(2);
    expect(presetRows()[0].textContent).toContain("^第\\d+章");
    expect(presetRows()[0].textContent).toContain("正则");
    expect(presetRows()[1].textContent).toContain("故选");
    expect(presetRows()[1].textContent).not.toContain("正则");

    act(() => { presetRows()[0].click(); });
    expect(onQuery).toHaveBeenCalledWith("^第\\d+章", true);
    expect(menu()).toBeNull();

    await act(async () => { presetsButton().click(); });
    await act(async () => { presetRows()[1].querySelector<HTMLElement>(".app-select-remove")!.click(); });
    expect(deleteFindPreset).toHaveBeenCalledWith("p2");
    expect(presetRows()).toHaveLength(1);
  });

  it("closes the list on Escape before closing the find bar, and says why a save failed", async () => {
    const onClose = vi.fn();
    await renderBar({ onClose });
    await act(async () => { presetsButton().click(); });
    act(() => { presetsButton().dispatchEvent(Object.assign(new window.Event("keydown", { bubbles: true }), { key: "Escape" })); });
    expect(menu()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    saveFindPreset.mockRejectedValueOnce(new Error("磁盘已满"));
    await act(async () => { star()!.click(); });
    expect(document.body.querySelector(".chalklee-find-presets-error")?.textContent).toBe("磁盘已满");
  });

  it("uses the keyboard in read-only documents and keeps the list current across editors", async () => {
    const { onQuery } = await renderBar({ editable: false });
    const key = (key: string) => act(async () => {
      presetsButton().dispatchEvent(Object.assign(new window.Event("keydown", { bubbles: true }), { key }));
    });
    presets = [{ id: "other", query: "新条件", regexp: false, savedAt: "2026-12-28" }, ...presets];
    await key("ArrowDown");
    expect(presetRows()).toHaveLength(3);
    await key("Home");
    await key("Enter");
    expect(onQuery).toHaveBeenCalledWith("新条件", false);
    expect(menu()).toBeNull();
    await key("ArrowDown");
    await key("ArrowUp");
    await key("Delete");
    expect(deleteFindPreset).toHaveBeenCalledWith("p1");
    expect(presetRows()).toHaveLength(2);
  });

  it("hides the controls where the host keeps no saved conditions", async () => {
    Object.assign(window, { chalkLee: {} });
    await renderBar();
    expect(star()).toBeNull();
    expect(document.body.querySelector(".chalklee-find-presets .app-select-trigger")).toBeNull();
  });
});
