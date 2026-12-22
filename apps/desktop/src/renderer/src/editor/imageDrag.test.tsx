import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { getSchema, type Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { history, undo } from "@tiptap/pm/history";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeImageNode, ChalkLeeInlineImageNode } from "./extensions/nodes";
import { useChalkLeeImageDrag } from "./imageDrag";
import { createImageDropPreview, imageDropPreviewPlugin } from "./imageDropPreview";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeImageNode, ChalkLeeInlineImageNode]);
let root: Root;
let events: EventTarget;
const PointerEventBase = Event;
beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div><div id='paper'></div></body></html>");
  events = new EventTarget();
  // Use browser-style abortable listeners, which linkedom does not implement.
  void window.addEventListener;
  window.addEventListener = events.addEventListener.bind(events);
  window.removeEventListener = events.removeEventListener.bind(events);
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => { act(() => root?.unmount()); vi.unstubAllGlobals(); });

function fixture() {
  let state = EditorState.create({ schema, plugins: [history()], doc: schema.nodes.doc.create(null, [
    schema.nodes.paragraph.create(null, [schema.text("甲"), schema.nodes.imageInline.create({ id: "figure", assetId: "diagram" })]),
    schema.nodes.paragraph.create(null, schema.text("destination"))
  ]) });
  const original = state.doc;
  const dispatch = vi.fn((tr: Transaction) => { state = state.apply(tr); });
  const dom = document.getElementById("paper")!;
  dom.getBoundingClientRect = () => ({ left: 0, right: 500, top: 0, bottom: 500 }) as DOMRect;
  document.elementFromPoint = () => dom;
  const editor = { isEditable: true, isDestroyed: false, get state() { return state; }, view: {
    dom, dispatch, focus: vi.fn(), hasFocus: () => false, posAtCoords: () => ({ pos: 6, inside: 4 }), coordsAtPos: () => ({ left: 80, top: 80, bottom: 100 })
  } } as unknown as Editor;
  let drag: ReturnType<typeof useChalkLeeImageDrag>;
  function Harness() { drag = useChalkLeeImageDrag(editor, "figure"); return null; }
  act(() => root.render(<Harness />));
  const handle = Object.assign(document.createElement("img"), {
    setPointerCapture: vi.fn(), hasPointerCapture: () => false, releasePointerCapture: vi.fn()
  });
  const editing = document.createElement("div");
  editing.className = "chalklee-question-object is-editing";
  dom.append(editing);
  const down = () => drag.onPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 1, currentTarget: handle,
    preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as Parameters<typeof drag.onPointerDown>[0]);
  const pointer = (type: string, buttons: number) => events.dispatchEvent(Object.assign(new PointerEventBase(type, { cancelable: true }), {
    pointerId: 1, clientX: 100, clientY: 100, buttons
  }));
  return { down, pointer, original, dispatch, editing, get state() { return state; }, undo: () => undo(state, dispatch) };
}

describe("image pointer dragging", () => {
  it("restores a text selection when a direct picture preview is cancelled", () => {
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    const image = schema.nodes.image.create({ id: "figure", assetId: "diagram" });
    const doc = schema.nodes.doc.create(null, [image, schema.nodes.paragraph.create(null, schema.text("destination"))]);
    const selection = TextSelection.create(doc, 6, 3);
    const state = EditorState.create({ doc, selection, plugins: [history(), imageDropPreviewPlugin] });
    const view = new EditorView(document.getElementById("paper"), { state });
    try {
      const editor = { get state() { return view.state; }, view } as Editor;
      const source = view.nodeDOM(0) as HTMLElement;
      const preview = createImageDropPreview(editor, source, source.querySelector("img")!, false);
      preview.show({ kind: "place", pos: 0, placement: {
        layout: "wrap-left", textAlign: "left", free: true, insetPt: 0, offsetYPt: 0,
        anchor: { side: "left", insetPt: 0, offsetPt: 0 }
      } }, { widthPt: 72 }, 10, 0);
      expect(view.state.selection.eq(NodeSelection.create(doc, 0))).toBe(true);
      preview.clear();
      expect(view.state.selection.eq(selection)).toBe(true);
      expect(view.state.doc).toBe(doc);
      expect(undo(view.state, view.dispatch)).toBe(false);
    } finally { view.destroy(); }
  });

  it("keeps one preview while returning to a remounted source and cancels without an edit", () => {
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, schema.text("destination")));
    const state = EditorState.create({ doc, plugins: [history(), imageDropPreviewPlugin] });
    const view = new EditorView(document.getElementById("paper"), { state });
    try {
      const editor = { get state() { return view.state; }, view } as Editor;
      const source = document.createElement("figure");
      const image = document.createElement("img");
      source.append(image);
      document.body.append(source);
      const preview = createImageDropPreview(editor, source, image, false);
      preview.show({ kind: "place", pos: 0, placement: {
        layout: "wrap-left", textAlign: "left", free: true, insetPt: 0, offsetYPt: 0,
        anchor: { side: "left", insetPt: 0, offsetPt: 0 }
      } }, { widthPt: 72 }, 10);
      const carried = view.dom.querySelector("img");
      expect(carried).not.toBeNull();
      source.remove();
      const next = document.createElement("figure");
      next.append(document.createElement("img"));
      document.body.append(next);
      preview.mount(next);
      expect(document.querySelectorAll("figure:not(.is-drag-previewing) img")).toHaveLength(1);
      expect(view.dom.querySelector("img")).toBe(carried);
      preview.clear();
      expect(view.dom.querySelector("img")).toBeNull();
      expect(next.classList.contains("is-drag-previewing")).toBe(false);
      expect(view.state.doc).toBe(doc);
      expect(undo(view.state, view.dispatch)).toBe(false);
    } finally { view.destroy(); }
  });

  it.each([false, true])("cancels a missed release before the next click (drag started: %s)", started => {
    const f = fixture();
    f.down();
    if (started) {
      f.pointer("pointermove", 1);
      vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0](16);
      expect(document.querySelector(".chalklee-image-drag-ghost")).not.toBeNull();
      expect(f.editing.classList.contains("is-image-drag-origin")).toBe(true);
    }
    f.pointer("pointermove", 0);
    f.pointer("pointerup", 0);
    expect(f.dispatch).not.toHaveBeenCalled();
    expect(f.state.doc.eq(f.original)).toBe(true);
    expect(document.querySelector(".chalklee-image-drop-hint")).toBeNull();
    expect(f.editing.classList.contains("is-image-drag-origin")).toBe(false);
  });

  it("leaves a click unchanged and permits a deliberate drag with one-step undo", () => {
    const f = fixture();
    f.down();
    f.pointer("pointerup", 0);
    expect(f.dispatch).not.toHaveBeenCalled();
    f.down();
    f.pointer("pointermove", 1);
    f.pointer("pointerup", 0);
    expect(f.state.doc.firstChild?.textContent).toBe("甲");
    expect(f.state.doc.firstChild?.childCount).toBe(1);
    expect(f.state.doc.lastChild?.child(1).attrs.assetId).toBe("diagram");
    expect(document.querySelector(".chalklee-image-drag-ghost")).toBeNull();
    expect(f.undo()).toBe(true);
    expect(f.state.doc.eq(f.original)).toBe(true);
  });
});
