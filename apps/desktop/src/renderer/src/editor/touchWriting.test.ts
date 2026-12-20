import type { Editor } from "@tiptap/core";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { touchWriting } from "./touchWriting";

let dom: HTMLElement, page: Document, stop: () => void;

beforeEach(() => {
  const { window, document } = parseHTML(`<html><body><div id="paper">
    <h1>标题</h1>
    <section class="chalklee-question-object" id="q1"><p>第一题</p><img /></section>
    <section class="chalklee-question-object" id="q2"><p>第二题</p></section>
  </div></body></html>`);
  vi.stubGlobal("window", window);
  vi.stubGlobal("Element", window.Element);
  // The printed number is measured, which linkedom cannot do: none of these presses is on one.
  vi.stubGlobal("getComputedStyle", () => ({ width: "0", marginRight: "0", paddingLeft: "0", lineHeight: "20", fontSize: "16" }));
  page = document;
  page.createRange = () => ({ selectNodeContents: () => {}, getClientRects: () => [] }) as unknown as Range;
  vi.stubGlobal("document", page);
  window.Element.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
  dom = page.getElementById("paper")!;
  const title = page.querySelector("h1")!;
  const editor = { isEditable: true, isDestroyed: false, view: { dom, nodeDOM: () => title }, state: { selection: { $from: { depth: 1, before: () => 0 } } } };
  stop = touchWriting(editor as unknown as Editor, dom);
});
afterEach(() => { stop(); vi.unstubAllGlobals(); });

const keyboard = () => dom.getAttribute("inputmode") !== "none";
const send = (type: string, target: Element, at: { x?: number; y?: number; pointerType?: string } = {}) => {
  const event = new window.Event(type, { bubbles: true });
  for (const [key, value] of Object.entries({ pointerId: 1, isPrimary: true, pointerType: at.pointerType ?? "touch", clientX: at.x ?? 100, clientY: at.y ?? 100 })) Object.defineProperty(event, key, { value });
  target.dispatchEvent(event);
};
const tap = (target: Element) => { send("pointerdown", target); send("pointerup", target); };
const frame = (id: string) => page.querySelectorAll("section").forEach(question => question.classList.toggle("is-editing", question.id === id));

describe("writing on a touch screen", () => {
  it("picks a question with the first tap and opens the keyboard with the next", () => {
    const words = page.querySelector("#q1 p")!;
    expect(keyboard()).toBe(false);
    tap(words);
    expect(keyboard()).toBe(false);
    frame("q1");
    tap(words);
    expect(keyboard()).toBe(true);
    // Moving on to another question while writing keeps it.
    tap(page.querySelector("#q2 p")!);
    expect(keyboard()).toBe(true);
    dom.dispatchEvent(new window.Event("blur"));
    expect(keyboard()).toBe(false);
  });

  it("keeps the keyboard away while scrolling over the question picked or tapping its picture", () => {
    frame("q1");
    const words = page.querySelector("#q1 p")!;
    send("pointerdown", words);
    send("pointercancel", words);
    send("pointerdown", words);
    send("pointerup", words, { y: 160 });
    tap(page.querySelector("#q1 img")!);
    expect(keyboard()).toBe(false);
  });

  it("writes in a line outside the questions once the caret is there", () => {
    const title = page.querySelector("h1")!;
    tap(title);
    expect(keyboard()).toBe(false);
    dom.dispatchEvent(new window.Event("focus"));
    tap(title);
    expect(keyboard()).toBe(true);
  });

  it("types at once with a mouse or trackpad", () => {
    send("pointerdown", page.querySelector("#q1 p")!, { pointerType: "mouse" });
    expect(keyboard()).toBe(true);
  });
});
