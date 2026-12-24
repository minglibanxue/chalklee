import { act } from "react";
import type { Root } from "react-dom/client";
import { getSchema, type Editor } from "@tiptap/core";
import { history } from "@tiptap/pm/history";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChalkLeeImageRedraw } from "@chalklee/format";
import { chalkLeeRedrawSvg } from "@chalklee/format";
import { removeTikzPart, renderTikz, tikzParts } from "@chalklee/tikz";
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

function createEditorAndRedraws() {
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
    "fig-1": [{ id: "s1", at: 1, assetId: "asset-1", kind: "draw", from: null, redraw: drawn("M0", 160, 120), waits: true }],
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

describe("FigureRedrawPanel hand edits", () => {
  async function setupSingleFigure() {
    const source = "\\begin{tikzpicture}\\draw (0,0)--(4,0);\\draw (0,1)--(4,1);\\end{tikzpicture}";
    const redraw: ChalkLeeImageRedraw = { tikz: source, svg: chalkLeeRedrawSvg(renderTikz(source).svg, { width: 200, height: 120 }) };
    const doc = schema.nodeFromJSON({ type: "doc", content: [{ type: "image", attrs: { id: "fig-1", assetId: "asset-1", widthPt: 180, redraw } }] });
    const editorDom = dom.document.createElement("div");
    const listeners = new Set<() => void>();
    const view = {
      dom: editorDom,
      state: EditorState.create({ schema, doc, plugins: [history()] }),
      dispatch(tr: Transaction) { view.state = view.state.apply(tr); for (const listener of listeners) listener(); },
      focus: vi.fn()
    };
    const editor = {
      view, isEditable: true,
      get state() { return view.state; },
      on(_name: string, fn: () => void) { listeners.add(fn); },
      off(_name: string, fn: () => void) { listeners.delete(fn); }
    } as unknown as Editor;
    const steps: FigureStep[] = [{ id: "s1", at: 1, assetId: "asset-1", kind: "draw", from: null, redraw }];
    const api = { redraw: vi.fn(), cancel: vi.fn(async () => {}), readSteps: vi.fn(async () => steps), recorded: vi.fn(async () => ["fig-1"]), addStep: vi.fn(async () => {}) };
    const pictures = { png: vi.fn(async () => ({ dataUrl: "data:image/png;base64,AA", width: 200, height: 120 })), difference: vi.fn(async () => null), align: vi.fn(async () => null) };
    const redraws = new FigureRedraws(editor, api, pictures, () => "blob:original", vi.fn());
    await redraws.restore();
    act(() => {
      root.render(<FigureRedrawPanel editor={editor} redraws={redraws} original={() => "blob:original"} />);
      redraws.open("fig-1");
    });
    return { source, redraw, editor, redraws };
  }

  it("shows a deleted part gone at once with no difference laid over it, and undo brings it back", async () => {
    const { source, redraw, editor, redraws } = await setupSingleFigure();
    const picture = () => dom.document.querySelector<HTMLImageElement>('.figure-redraw-picture img[alt="重画后"]')!;
    const gone = () => dom.document.querySelector("img.figure-redraw-changed");
    const before = picture().src;
    expect(gone()).toBeNull();

    const after = removeTikzPart(source, tikzParts(source, redraw)[0], redraw)!;
    await act(async () => { await redraws.change("fig-1", redraw, after, "删除一处"); });
    // The new drawing is on screen at once, with no red difference drawn back over the deleted line.
    expect((editor.state.doc.firstChild!.attrs.redraw as ChalkLeeImageRedraw).tikz).toBe(after);
    expect(picture().src).not.toBe(before);
    expect(gone()).toBeNull();
    expect(dom.document.querySelector(".figure-redraw-part-tools")).toBeNull();

    await act(async () => { redraws.undo("fig-1"); });
    expect(picture().src).toBe(before);
    expect(gone()).toBeNull();
  });

  it("deletes the part selected on the drawing with the Delete key, unless typing in a field", async () => {
    const { source, redraw, editor } = await setupSingleFigure();
    const surface = dom.document.querySelector<HTMLElement>('.figure-redraw-picture img[alt="重画后"]')!.closest<HTMLElement>(".figure-redraw-picture")!;
    const box = () => ({ left: 0, top: 0, right: 200, bottom: 120, width: 200, height: 120, x: 0, y: 0 });
    Object.defineProperty(surface, "getBoundingClientRect", { value: box, configurable: true });
    Object.defineProperty(surface, "setPointerCapture", { value: () => {}, configurable: true });
    const vb = /viewBox="([^"]+)"/.exec(redraw.svg)![1].split(" ").map(Number);
    const [px, py] = tikzParts(source, redraw)[0].shapes[0].points[0];
    const at = { button: 0, pointerId: 1, clientX: (px - vb[0]) * 200 / vb[2], clientY: (py - vb[1]) * 120 / vb[3] };
    const pointer = (type: string) => Object.assign(new dom.window.Event(type, { bubbles: true, cancelable: true }), at);
    const key = (name: string, target?: EventTarget) => {
      const event = Object.assign(new dom.window.Event("keydown", { bubbles: true, cancelable: true }), { key: name, isComposing: false });
      if (target) Object.defineProperty(event, "target", { get: () => target, set: () => {}, configurable: true });
      return event;
    };
    const press = async (name: string, target?: EventTarget) => act(async () => { dom.window.dispatchEvent(key(name, target)); });

    await act(async () => { surface.dispatchEvent(pointer("pointerover")); });
    await vi.waitFor(async () => {
      await act(async () => { surface.dispatchEvent(pointer("pointermove")); });
      expect(surface.getAttribute("data-pointed")).toBe("part");
    });
    await act(async () => { surface.dispatchEvent(pointer("pointerdown")); surface.dispatchEvent(pointer("pointerup")); });
    expect(dom.document.querySelector(".figure-redraw-part-tools")).toBeTruthy();

    // Typing Delete or Backspace in the prompt box leaves the drawing alone.
    const prompt = dom.document.querySelector<HTMLTextAreaElement>(".figure-redraw-ask textarea")!;
    await press("Delete", prompt);
    await press("Backspace", prompt);
    expect((editor.state.doc.firstChild!.attrs.redraw as ChalkLeeImageRedraw).tikz).toBe(source);
    expect(dom.document.querySelector(".figure-redraw-part-tools")).toBeTruthy();

    // Delete pressed while the paper's own editor has focus removes the selected part too, not the paper's text.
    const paper = dom.document.createElement("div");
    paper.setAttribute("contenteditable", "true");
    dom.document.body.appendChild(paper);
    const after = removeTikzPart(source, tikzParts(source, redraw)[0], redraw)!;
    await press("Delete", paper);
    await vi.waitFor(() => expect((editor.state.doc.firstChild!.attrs.redraw as ChalkLeeImageRedraw).tikz).toBe(after));
    await vi.waitFor(() => expect(dom.document.querySelector(".figure-redraw-part-tools")).toBeNull());
    expect(dom.document.querySelector("img.figure-redraw-changed")).toBeNull();
  });
});
