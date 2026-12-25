import { act } from "react";
import type { Root } from "react-dom/client";
import { getSchema, type Editor } from "@tiptap/core";
import { history } from "@tiptap/pm/history";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { chalkLeeRedrawSvg, type ChalkLeeImageRedraw } from "@chalklee/format";
import { renderTikz, tikzParts } from "@chalklee/tikz";
import type { FigureStep } from "../../../shared/redraw/figureHistory";
import { endFigureEdit, hasFigureEdit } from "./figureEdits";
import { chalkLeeExtensions } from "./editorSchema";
import { FigureRedraws } from "./figureRedraws";
import { FIGURE_ZOOM_MAX, FIGURE_ZOOM_MIN, fittedFigureSize, stepFigureZoom, wheelFigureZoom } from "./figureZoom";

const dom = parseHTML("<html><body><div id='mount'></div></body></html>");
Object.assign(dom.document, { oninput: null });
vi.stubGlobal("window", dom.window);
vi.stubGlobal("document", dom.document);
vi.stubGlobal("Node", dom.window.Node);
vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
vi.stubGlobal("HTMLInputElement", dom.window.HTMLInputElement);
vi.stubGlobal("HTMLTextAreaElement", dom.window.HTMLTextAreaElement);
vi.stubGlobal("Event", dom.window.Event);
vi.stubGlobal("KeyboardEvent", dom.window.KeyboardEvent);
vi.stubGlobal("WheelEvent", dom.window.WheelEvent ?? dom.window.Event);
vi.stubGlobal("CSS", { escape: (value: string) => value });
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 1; });
vi.stubGlobal("cancelAnimationFrame", () => {});
dom.window.requestAnimationFrame = (callback: FrameRequestCallback) => { callback(0); return 1; };
Object.defineProperty(dom.window, "innerWidth", { value: 1280, configurable: true });
Object.defineProperty(dom.window, "innerHeight", { value: 840, configurable: true });

const { createRoot } = await import("react-dom/client");
const { FigureRedrawPanel } = await import("./FigureRedrawPanel");

const schema = getSchema(chalkLeeExtensions);
const drawn = (mark: string, width = 160, height = 120): ChalkLeeImageRedraw => ({
  tikz: `\\draw ${mark};`,
  svg: `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><path d="${mark}"/></svg>`
});

let root: Root;

beforeEach(() => {
  dom.document.body.innerHTML = "<div id='mount'></div>";
  root = createRoot(dom.document.getElementById("mount") as unknown as HTMLElement);
});

afterEach(() => {
  act(() => { root.unmount(); });
});

function createEditorAndRedraws(first: ChalkLeeImageRedraw = drawn("M0", 160, 120)) {
  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [
      { type: "image", attrs: { id: "fig-1", assetId: "asset-1", widthPt: 180 } },
      { type: "image", attrs: { id: "fig-2", assetId: "asset-2", widthPt: 180 } }
    ]
  });
  const editorDom = dom.document.createElement("div");
  const listeners = new Set<() => void>();
  const view = {
    dom: editorDom,
    state: EditorState.create({ schema, doc, plugins: [history()] }),
    dispatch(tr: Transaction) {
      view.state = view.state.apply(tr);
      for (const listener of listeners) listener();
    },
    focus: vi.fn()
  };
  const editor = {
    view,
    isEditable: true,
    get state() { return view.state; },
    on(_name: string, fn: () => void) { listeners.add(fn); },
    off(_name: string, fn: () => void) { listeners.delete(fn); }
  } as unknown as Editor;

  const stepsByFigure: Record<string, FigureStep[]> = {
    "fig-1": [{ id: "s1", at: 1, assetId: "asset-1", kind: "draw", from: null, redraw: first, waits: true }],
    "fig-2": [{ id: "s2", at: 2, assetId: "asset-2", kind: "draw", from: null, redraw: drawn("M1", 200, 100), waits: true }]
  };
  const api = {
    redraw: vi.fn(),
    cancel: vi.fn(async () => {}),
    readSteps: vi.fn(async (id: string) => stepsByFigure[id] ?? []),
    recorded: vi.fn(async () => Object.keys(stepsByFigure)),
    addStep: vi.fn(async () => {})
  };
  const pictures = {
    png: vi.fn(async () => ({ dataUrl: "data:image/png;base64,AA", width: 160, height: 120 })),
    difference: vi.fn(async () => null),
    align: vi.fn(async () => null),
    pixels: vi.fn(async () => ({ width: 1, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255]) }))
  };
  const original = (assetId: string) => `blob:${assetId}`;
  const redraws = new FigureRedraws(editor, api, pictures, original, vi.fn());
  return { editor, redraws, original };
}

describe("figureZoom helpers", () => {
  it("scales small originals up to fit the enlarged stage and multiplies by zoom", () => {
    expect(fittedFigureSize({ width: 160, height: 120 }, { width: 520, height: 480 }, 1)).toEqual({ width: 520, height: 390 });
    expect(fittedFigureSize({ width: 160, height: 120 }, { width: 520, height: 480 }, 2)).toEqual({ width: 1040, height: 780 });
    // Very tiny inline symbols are capped so they do not become blurry giant blocks at 100% fit.
    expect(fittedFigureSize({ width: 30, height: 20 }, { width: 520, height: 480 }, 1)).toEqual({ width: 150, height: 100 });
  });

  it("steps and clamps zoom levels cleanly", () => {
    expect(stepFigureZoom(1, 1)).toBe(1.25);
    expect(stepFigureZoom(1.25, 1)).toBe(1.5);
    expect(stepFigureZoom(1, -1)).toBe(0.75);
    expect(stepFigureZoom(FIGURE_ZOOM_MAX, 1)).toBe(FIGURE_ZOOM_MAX);
    expect(stepFigureZoom(FIGURE_ZOOM_MIN, -1)).toBe(FIGURE_ZOOM_MIN);
    expect(wheelFigureZoom(1, -60)).toBeGreaterThan(1);
    expect(wheelFigureZoom(1, 60)).toBeLessThan(1);
    expect(wheelFigureZoom(FIGURE_ZOOM_MAX, -120)).toBe(FIGURE_ZOOM_MAX);
    expect(wheelFigureZoom(FIGURE_ZOOM_MIN, 120)).toBe(FIGURE_ZOOM_MIN);
  });
});

describe("FigureRedrawPanel enlarge and zoom", () => {
  it("expands to a large view with zoom controls, persists across next figure, and restores on Escape", async () => {
    const { editor, redraws, original } = createEditorAndRedraws();
    await redraws.restore();
    act(() => {
      root.render(<FigureRedrawPanel editor={editor} redraws={redraws} original={original} />);
      redraws.reviewNext();
    });

    const panel = () => dom.document.querySelector<HTMLElement>(".figure-redraw-panel");
    expect(panel()).toBeTruthy();
    expect(panel()?.hasAttribute("data-expanded")).toBe(false);
    expect(dom.document.querySelector(".figure-redraw-backdrop")).toBeNull();
    expect(dom.document.querySelector(".figure-redraw-zoom")).toBeNull();

    // Expand the panel to view figures much larger.
    const expandButton = dom.document.querySelector<HTMLButtonElement>('button[aria-label="放大查看"]')!;
    expect(expandButton).toBeTruthy();
    act(() => { expandButton.click(); });

    expect(panel()?.hasAttribute("data-expanded")).toBe(true);
    expect(dom.document.querySelector(".figure-redraw-backdrop")).toBeTruthy();
    expect(dom.document.querySelector(".figure-redraw-zoom-value")?.textContent).toBe("100%");

    // Step zoom in and reset.
    const zoomIn = dom.document.querySelector<HTMLButtonElement>('button[aria-label="放大"]')!;
    const zoomOut = dom.document.querySelector<HTMLButtonElement>('button[aria-label="缩小"]')!;
    act(() => { zoomIn.click(); });
    expect(dom.document.querySelector(".figure-redraw-zoom-value")?.textContent).toBe("125%");
    act(() => { zoomIn.click(); });
    expect(dom.document.querySelector(".figure-redraw-zoom-value")?.textContent).toBe("150%");
    act(() => { zoomOut.click(); });
    expect(dom.document.querySelector(".figure-redraw-zoom-value")?.textContent).toBe("125%");

    // Navigating to the next figure in batch review keeps expanded mode and resets zoom to 100%.
    const nextButton = Array.from(dom.document.querySelectorAll<HTMLButtonElement>(".figure-redraw-nav-button"))
      .find(button => button.textContent?.includes("下一张"))!;
    act(() => { nextButton.click(); });
    expect(redraws.opened()).toBe("fig-2");
    expect(panel()?.hasAttribute("data-expanded")).toBe(true);
    expect(dom.document.querySelector(".figure-redraw-zoom-value")?.textContent).toBe("100%");

    // First Escape exits expanded mode without closing the review session; second Escape closes the panel.
    act(() => {
      const event = Object.assign(new dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Escape", isComposing: false });
      panel()!.dispatchEvent(event);
    });
    expect(redraws.opened()).toBe("fig-2");
    expect(panel()?.hasAttribute("data-expanded")).toBe(false);
    expect(dom.document.querySelector(".figure-redraw-backdrop")).toBeNull();

    act(() => {
      const event = Object.assign(new dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Escape", isComposing: false });
      panel()!.dispatchEvent(event);
    });
    expect(redraws.opened()).toBeNull();
    expect(panel()).toBeNull();
  });

  it("expands on pinch/Ctrl+wheel zoom-in from compact view and resets expanded state after closing", async () => {
    const { editor, redraws, original } = createEditorAndRedraws();
    await redraws.restore();
    act(() => {
      root.render(<FigureRedrawPanel editor={editor} redraws={redraws} original={original} />);
      redraws.reviewNext();
    });

    const stage = dom.document.querySelector<HTMLElement>(".figure-redraw-stage")!;
    act(() => {
      const wheel = Object.assign(new dom.window.Event("wheel", { bubbles: true, cancelable: true }), { ctrlKey: true, deltaY: -60 });
      stage.dispatchEvent(wheel);
    });
    expect(dom.document.querySelector(".figure-redraw-panel")?.hasAttribute("data-expanded")).toBe(true);

    // Closing while expanded resets to compact on next open.
    act(() => { redraws.close(); });
    act(() => { redraws.reviewNext(); });
    expect(dom.document.querySelector(".figure-redraw-panel")?.hasAttribute("data-expanded")).toBe(false);
  });
});

describe("changing the drawing by hand", () => {
  const source = "\\begin{tikzpicture}\n\\coordinate (A) at (0,0);\n\\draw (A) -- (4,0) -- (4,3) -- cycle;\n\\node at (1,2) {$G$};\n\\end{tikzpicture}";
  const { svg } = renderTikz(source), [, , width, height] = /viewBox="([^"]+)"/.exec(svg)![1].split(" ").map(Number);
  const redraw = { tikz: source, svg: chalkLeeRedrawSvg(svg, { width: width * 2, height: height * 2 }) };
  const $ = <T extends HTMLElement>(selector: string) => dom.document.querySelector<T>(selector);
  const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 5)); });
  const press = (key: string, more: Record<string, unknown> = {}) => act(() => { $(".figure-editor")!.dispatchEvent(Object.assign(new dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key, isComposing: false, ...more })); });
  const tikz = (redraws: FigureRedraws) => redraws.drawing("fig-1")!.redraw.tikz;
  const all = tikzParts(source).length;

  async function opened() {
    const { editor, redraws, original } = createEditorAndRedraws(redraw);
    await redraws.restore();
    act(() => { root.render(<FigureRedrawPanel editor={editor} redraws={redraws} original={original} />); redraws.reviewNext(); });
    await settle();
    return redraws;
  }

  it("opens over the paper from the comparison, and has nothing to write down when all was taken back", async () => {
    const redraws = await opened();
    act(() => { $<HTMLButtonElement>(".figure-redraw-by-hand")!.click(); });
    await vi.waitFor(async () => { await settle(); expect($(".figure-editor-done")).toBeTruthy(); }, { timeout: 5000 });
    press("a", { metaKey: true });
    press("Delete");
    const asks = () => $(".figure-editor textarea")!.getAttribute("placeholder");
    expect(asks()).not.toContain("选中");
    press("z", { metaKey: true });
    // What was selected is so again, to try something else with it.
    expect(asks()).toContain("选中");
    expect(tikz(redraws)).toBe(source);
    act(() => { $<HTMLButtonElement>(".figure-editor-done")!.click(); });
    await settle();
    expect([$(".figure-editor"), redraws.opened(), tikz(redraws)]).toEqual([null, "fig-1", source]);
  });

  it("writes everything down as one step, also when it is closed another way", async () => {
    const redraws = await opened();
    act(() => { redraws.close(); });
    act(() => { redraws.edit("fig-1"); });
    await vi.waitFor(async () => { await settle(); expect($(".figure-editor-done")).toBeTruthy(); }, { timeout: 5000 });
    press("a", { metaKey: true });
    press("d", { metaKey: true });
    press("d", { metaKey: true });
    act(() => { redraws.endEdit(); });
    await settle();
    expect(tikzParts(tikz(redraws))).toHaveLength(3 * all);
    // It was asked for on the page, so the comparison does not stay open.
    expect(redraws.opened()).toBeNull();
    redraws.undo("fig-1");
    expect(tikz(redraws)).toBe(source);
  });

  /** Gives the stage and its bar a size for one test. */
  const sized = () => {
    const sides = ["clientWidth", "clientHeight", "offsetWidth", "offsetHeight"], { prototype } = dom.window.HTMLElement;
    for (const side of sides) Object.defineProperty(prototype, side, { configurable: true, get: () => 600 });
    prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 600, width: 600, height: 600, x: 0, y: 0 }) as DOMRect;
    onTestFinished(() => { for (const side of [...sides, "getBoundingClientRect"]) Reflect.deleteProperty(prototype, side); });
  };

  it("goes back to selecting once a curve is drawn, unless there is more to draw", async () => {
    sized();
    const redraws = await opened(), tool = () => $(".figure-editor-tools [aria-pressed=true]")!.textContent, point = (type: string, x: number, y: number) => act(() => { $(".figure-editor-stage")!.dispatchEvent(Object.assign(new dom.window.Event(type, { bubbles: true, cancelable: true }), { clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: "mouse", altKey: false, shiftKey: false })); });
    const stroke = (from: number) => { point("pointerdown", from, 60); for (let i = 1; i <= 12; i++) point("pointermove", from + 12 * i, 60 - 40 * Math.sin(i / 12 * Math.PI)); point("pointerup", from + 144, 60); };
    act(() => { $<HTMLButtonElement>(".figure-redraw-by-hand")!.click(); });
    await vi.waitFor(async () => { await settle(); expect($(".figure-editor-done")).toBeTruthy(); }, { timeout: 5000 });
    press("c");
    stroke(60);
    expect([tool(), dom.document.querySelectorAll(".figure-editor-overlay > .is-hold").length]).toEqual(["选择", 3]);
    press("c");
    act(() => { [...dom.document.querySelectorAll<HTMLButtonElement>("button")].find(one => one.textContent === "连着画")!.click(); });
    stroke(240);
    stroke(420);
    expect(tool()).toBe("曲线");
    act(() => { $<HTMLButtonElement>(".figure-editor-done")!.click(); });
    await settle();
    expect(tikzParts(tikz(redraws))).toHaveLength(all + 3);
  });

  it("draws an arrow from where it begins and a box between two corners", async () => {
    sized();
    const redraws = await opened(), at = (type: string, x: number, y: number) => act(() => { $(".figure-editor-stage")!.dispatchEvent(Object.assign(new dom.window.Event(type, { bubbles: true, cancelable: true }), { clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: "mouse", altKey: true, shiftKey: false })); });
    const pull = (from: [number, number], to: [number, number]) => { at("pointerdown", ...from); at("pointermove", ...to); at("pointerup", ...to); };
    act(() => { $<HTMLButtonElement>(".figure-redraw-by-hand")!.click(); });
    await vi.waitFor(async () => { await settle(); expect($(".figure-editor-done")).toBeTruthy(); }, { timeout: 5000 });
    press("a");
    pull([200, 40], [80, 40]);
    press("r");
    pull([200, 30], [500, 330]);
    expect(dom.document.querySelectorAll(".figure-editor-overlay > .is-frame")).toHaveLength(1);
    act(() => { $<HTMLButtonElement>(".figure-editor-done")!.click(); });
    await settle();
    const [arrow, ...box] = tikzParts(tikz(redraws)).slice(-5);
    expect(arrow.arrows).toEqual({ start: false, end: true });
    expect(arrow.path[0].to.x).toBeGreaterThan(arrow.path[1].to.x);
    expect(new Set(box.map(({ shape }) => shape)).size).toBe(1);
  });

  it("colors lines and words together, and is done with the colors once one is picked", async () => {
    sized();
    const redraws = await opened(), named = (name: string) => [...dom.document.querySelectorAll<HTMLButtonElement>("button")].find(one => one.getAttribute("aria-label") === name)!, colors = () => tikzParts(tikz(redraws)).map(({ color }) => color);
    act(() => { $<HTMLButtonElement>(".figure-redraw-by-hand")!.click(); });
    await vi.waitFor(async () => { await settle(); expect($(".figure-editor-done")).toBeTruthy(); }, { timeout: 5000 });
    press("a", { metaKey: true });
    act(() => { named("颜色").click(); });
    act(() => { named("标准颜色 #C00000").click(); });
    expect($(".figure-editor-palette")).toBeNull();
    act(() => { $<HTMLButtonElement>(".figure-editor-done")!.click(); });
    await settle();
    expect(colors()).toEqual(Array.from({ length: all }, () => "#c00000"));
  });

  it("restores the previous comparison mode when the original is shown again", async () => {
    const redraws = await opened();
    act(() => { redraws.edit("fig-1"); });
    await vi.waitFor(async () => { await settle(); expect($(".figure-editor-done")).toBeTruthy(); }, { timeout: 5000 });
    const modes = () => [...dom.document.querySelectorAll<HTMLButtonElement>('[aria-label="怎样对照原图"] button')];
    const choose = (name: string) => act(() => { modes().find(button => button.textContent === name)!.click(); });
    const pressed = () => modes().filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.textContent);
    expect(pressed()).toEqual(["原图衬底"]);
    choose("原图并排");
    expect(pressed()).toEqual(["原图并排"]);
    choose("隐藏原图");
    expect(pressed()).toEqual(["隐藏原图"]);
    choose("隐藏原图");
    expect(pressed()).toEqual(["原图并排"]);
    choose("原图衬底");
    press("h");
    expect(pressed()).toEqual(["隐藏原图"]);
    press("h");
    expect(pressed()).toEqual(["原图衬底"]);
  });

  it("writes down what was done when the window is asked to close", async () => {
    const redraws = await opened();
    act(() => { redraws.close(); });
    act(() => { redraws.edit("fig-1"); });
    await vi.waitFor(async () => { await settle(); expect($(".figure-editor-done")).toBeTruthy(); }, { timeout: 5000 });
    press("a", { metaKey: true });
    press("d", { metaKey: true });
    let ended = false;
    await act(async () => { ended = await endFigureEdit(); });
    await settle();
    expect([ended, hasFigureEdit(), $(".figure-editor"), redraws.opened()]).toEqual([true, false, null, null]);
    expect(tikzParts(tikz(redraws))).toHaveLength(2 * all);
  });
});
