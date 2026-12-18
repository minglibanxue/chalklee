import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";

let editor: Editor | undefined;
afterEach(() => { editor?.destroy(); editor = undefined; vi.unstubAllGlobals(); });

const open = (words: string, attrs: Record<string, unknown> = {}) => {
  const { window, document } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("innerHeight", 0);
  Object.defineProperty(document, "getSelection", { value: () => null });
  editor = new Editor({
    element: document.querySelector("main")!, injectCSS: false,
    extensions: [StarterKit.configure({ document: false, paragraph: false, heading: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode],
    content: { type: "doc", content: [{ type: "heading", attrs: { id: "h", level: 1, ...attrs }, content: [{ type: "text", text: words }] }, { type: "paragraph", attrs: { id: "p" } }] }
  });
  return editor;
};
const number = () => [...editor!.view.dom.querySelectorAll("[data-chalklee-heading-number]")].map(element => element.textContent).join("|");
const split = () => editor!.state.doc.child(0).attrs.numberLength;
const set = (length: number | null) => editor!.view.dispatch(editor!.state.tr.setNodeAttribute(0, "numberLength", length));

describe("标题分成两块", () => {
  it("draws a number typed at the start apart, or the words the teacher split off, or none", () => {
    open("第 1 讲 平面向量（9大题型）");
    expect(number()).toBe("第 1 讲");
    set(5);
    expect(number()).toBe("第 1 讲");
    set(2);
    expect(number()).toBe("第");
    set(0);
    expect(number()).toBe("");
  });

  it("keeps the split where the teacher put it as words are typed or taken away", () => {
    open("专题复习 平面向量", { numberLength: 4 });
    expect(number()).toBe("专题复习");
    // Before the split, the first part grows; after it, the second.
    editor!.view.dispatch(editor!.state.tr.insertText("一轮", 1));
    expect([split(), number()]).toEqual([6, "一轮专题复习"]);
    editor!.view.dispatch(editor!.state.tr.insertText("与解析", editor!.state.doc.child(0).nodeSize - 1));
    expect([split(), number()]).toEqual([6, "一轮专题复习"]);
    // Words typed over the first part are still the first part.
    editor!.view.dispatch(editor!.state.tr.insertText("二轮复习", 1, 7));
    expect([split(), number()]).toEqual([4, "二轮复习"]);
    // With the first part gone, the heading goes back to finding a number of its own.
    editor!.view.dispatch(editor!.state.tr.delete(1, 5));
    expect(split()).toBeNull();
    // Undone, the split is back with the words, as before they were typed over.
    expect(editor!.commands.undo()).toBe(true);
    expect([split(), number()]).toEqual([6, "一轮专题复习"]);
  });
});
