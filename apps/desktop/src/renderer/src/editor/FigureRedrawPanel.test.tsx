import { act } from "react";
import type { Root } from "react-dom/client";
import { getSchema, type Editor } from "@tiptap/core";
import { history } from "@tiptap/pm/history";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chalkLeeRedrawSvg, type ChalkLeeImageRedraw } from "@chalklee/format";
import { renderTikz, tikzGuides } from "@chalklee/tikz";
import type { FigureStep } from "../../../shared/redraw/figureHistory";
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
    align: vi.fn(async () => null)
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
  const $ = <T extends HTMLElement>(selector: string) => dom.document.querySelector<T>(selector)!;
  const button = (text: string) => Array.from(dom.document.querySelectorAll<HTMLButtonElement>(".figure-redraw-panel button")).find(item => item.textContent === text);
  const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
  /** At a place in the units of the drawing; the picture is shown twice as large. */
  const pointer = (type: string, target: Element, x: number, y: number) => act(() => {
    target.dispatchEvent(Object.assign(new dom.window.Event(type, { bubbles: true, cancelable: true }), { button: 0, pointerId: 1, clientX: x * 2, clientY: y * 2 }));
  });
  const press = (key: string, more: Record<string, unknown> = {}) => act(() => { $(".figure-redraw-panel").dispatchEvent(Object.assign(new dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key, isComposing: false, ...more })); });
  const cm = 72.27 / 2.54, at = (x: number, y: number) => [0.8 + x * cm + own.x, 0.8 + own.y - y * cm] as const;
  // Where the drawing's own origin is, from the point that is there by name.
  const origin = tikzGuides(source).points.find(({ name }) => name === "A")!, own = { x: origin.x - 0.8, y: origin.y - 0.8 };

  async function opened() {
    // linkedom lays nothing out and follows no pointer.
    Object.defineProperty(dom.window.Element.prototype, "setPointerCapture", { configurable: true, value: () => {} });
    Object.defineProperty(dom.window.HTMLTextAreaElement.prototype, "select", { configurable: true, value: () => {} });
    Object.defineProperty(dom.window.Element.prototype, "getBoundingClientRect", { configurable: true, value: () => ({ left: 0, top: 0, right: width * 2, bottom: height * 2, x: 0, y: 0, width: width * 2, height: height * 2 }) });
    const { editor, redraws, original } = createEditorAndRedraws(redraw);
    await redraws.restore();
    act(() => { root.render(<FigureRedrawPanel editor={editor} redraws={redraws} original={original} />); redraws.reviewNext(); });
    await settle();
    return redraws;
  }
  const tikz = (redraws: FigureRedraws) => redraws.drawing("fig-1")!.redraw.tikz;

  it("draws a line with a tool, keeps the tool and selects what was drawn, and takes it back with the keys", async () => {
    const redraws = await opened();
    act(() => { button("线")!.click(); });
    const layer = $(".figure-redraw-draw");
    expect([button("线")!.getAttribute("aria-pressed"), dom.document.querySelectorAll(".figure-redraw-stage").length]).toEqual(["true", 1]);
    pointer("pointerdown", layer, ...at(0.05, 0.05));
    pointer("pointermove", layer, ...at(1, 1.5));
    pointer("pointerup", layer, ...at(1, 1.5));
    await settle();
    expect(tikz(redraws)).toContain("\\draw (A) -- (1,1.5);\n\\end{tikzpicture}");
    expect([button("线")!.getAttribute("aria-pressed"), button("改成虚线"), button("删除")].map(Boolean)).toEqual([true, true, true]);
    act(() => { button("改成虚线")!.click(); });
    await settle();
    expect(tikz(redraws)).toContain("\\draw[dashed] (A) -- (1,1.5);");
    press("z", { metaKey: true });
    press("z", { metaKey: true });
    await settle();
    expect(tikz(redraws)).toBe(source);
    // The tool goes first, then the panel.
    press("Escape");
    expect([Boolean($(".figure-redraw-draw")), redraws.opened()]).toEqual([false, "fig-1"]);
    press("Escape");
    expect(redraws.opened()).toBeNull();
  });

  it("goes through the places clicked for a curve, and drops it half drawn on Escape", async () => {
    const redraws = await opened();
    act(() => { button("曲线")!.click(); });
    const layer = $(".figure-redraw-draw"), click = (x: number, y: number) => { pointer("pointerdown", layer, ...at(x, y)); pointer("pointerup", layer, ...at(x, y)); };
    click(0.5, 2.5); click(1, 1.4);
    press("Escape");
    expect([Boolean($(".figure-redraw-draw")), tikz(redraws)]).toEqual([true, source]);
    click(0.5, 2.5); click(1, 1.4); click(2, 2.4); click(2, 2.4);
    await settle();
    expect(tikz(redraws)).toContain("\\draw plot[smooth] coordinates {(0.5,2.5) (1,1.4) (2,2.4)};");
  });

  it("takes out one side with Delete, and changes a letter clicked with the text tool", async () => {
    const redraws = await opened(), picture = Array.from(dom.document.querySelectorAll(".figure-redraw-picture")).at(-1)!;
    pointer("pointerover", picture, ...at(3, 0));
    await settle();
    pointer("pointerdown", picture, ...at(3, 0));
    pointer("pointerup", picture, ...at(3, 0));
    press("Delete");
    await settle();
    expect(tikz(redraws)).toContain("\\draw (4,0) -- (4,3) -- (A);");
    act(() => { button("文字")!.click(); });
    await settle();
    const layer = $(".figure-redraw-draw");
    pointer("pointerdown", layer, ...at(1, 2));
    pointer("pointerup", layer, ...at(1, 2));
    const field = $<HTMLTextAreaElement>(".figure-redraw-words");
    expect(field.textContent || field.value).toBe("G");
  });
});
