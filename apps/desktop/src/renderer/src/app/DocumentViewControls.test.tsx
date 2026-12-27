import { act } from "react";
import type { Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import type { PreviewController, PreviewState } from "../viewers/types";

// React decides how to detect typing when react-dom loads, so the DOM must exist first.
const { window, document } = parseHTML("<html><body><div id='paper'></div></body></html>");
Object.assign(document, { oninput: null });
vi.stubGlobal("window", window); vi.stubGlobal("document", document);
const { createRoot } = await import("react-dom/client");
const { DocumentViewControls } = await import("./DocumentViewControls");

let root: Root;
let host: HTMLElement;
const paper = document.getElementById("paper")!;
const goToPage = vi.fn(), setZoom = vi.fn();
const file = { kind: "file", id: "a", fileId: "a", path: "/w/a.pdf", name: "a.pdf", extension: "pdf", size: 1, modifiedAt: 1, status: "editable" } as WorkspaceFileNode;
let controller: PreviewController;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  controller = { zoomIn() {}, zoomOut() {}, beginZoomGesture() {}, endZoomGesture() {}, fitWidth() {}, goToOutline() {}, setZoom, goToPage, scrollElement: () => paper };
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const show = (state: Partial<PreviewState>) => act(() => root.render(
  <DocumentViewControls file={file} controller={controller} state={{ zoom: 100, zoomMode: "manual", currentPage: 1, pageCount: 34, ...state }} />));
const field = (label = "页码") => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const fire = (target: Element, type: string, extra: object = {}) => act(() => { target.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), extra)); });
function type(text: string, leave: "Enter" | "Escape" | "blur", input = field()) {
  input.blur = () => { input.dispatchEvent(new window.Event("focusout", { bubbles: true })); };
  fire(input, "focusin");
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, text);
  fire(input, "input");
  if (leave === "blur") fire(input, "focusout"); else fire(input, "keydown", { key: leave });
}

describe("the page number in the bar", () => {
  it("goes to the page typed in on Enter or on leaving the field", () => {
    show({ currentPage: 3 });
    type("12", "Enter");
    expect(goToPage).toHaveBeenLastCalledWith(12);
    expect(field().value).toBe("12");
    show({ currentPage: 12 });
    type("２０", "blur");
    expect(goToPage).toHaveBeenLastCalledWith(20);
  });

  it("stays on the page after Esc, without a number, or when nothing was typed", () => {
    show({ currentPage: 3 });
    type("12", "Escape");
    type("abc", "Enter");
    fire(field(), "focusin"); fire(field(), "focusout");
    expect(goToPage).not.toHaveBeenCalled();
    expect(field().value).toBe("3");
  });

  it("shows the last page for a number past it", () => {
    show({});
    type("999", "Enter");
    expect(goToPage).toHaveBeenCalledOnce();
    expect(field().value).toBe("34");
  });

  it("waits for a page a long paper has not reached yet, unless the teacher goes on reading", () => {
    show({ pageCount: 5, partialPages: true });
    type("30", "Enter");
    expect(goToPage).not.toHaveBeenCalled();
    expect(field().value).toBe("30");
    show({ pageCount: 34 });
    expect(goToPage).toHaveBeenCalledExactlyOnceWith(30);

    show({ pageCount: 5, partialPages: true, currentPage: 30 });
    show({ pageCount: 5, partialPages: true });
    type("31", "Enter");
    fire(paper, "wheel");
    show({ pageCount: 34 });
    expect(goToPage).toHaveBeenCalledOnce();
  });

  it("keeps the zoom field within its range and unchanged when only visited", () => {
    show({});
    const zoom = field("缩放比例（%）");
    fire(zoom, "focusin"); fire(zoom, "focusout");
    expect(setZoom).not.toHaveBeenCalled();
    type("500", "Enter", zoom);
    expect(setZoom).toHaveBeenCalledExactlyOnceWith(200);
    expect(goToPage).not.toHaveBeenCalled();
  });
});
