import { Editor, type JSONContent } from "@tiptap/core";
import { DOMSerializer, Slice } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChalkLeePageBreakNode } from "./extensions/nodes";
import { trackChalkLeeQuestionSelection } from "./questionSelection";

const paragraph = (text: string) => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] });
const marker = (id: string) => ({ type: "pageBreak", attrs: { id } });
let dispose: () => void;

function paper(...blocks: JSONContent[]) {
  const { window, document } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("innerHeight", 0);
  Object.defineProperty(document, "getSelection", { value: () => null });
  const editor = new Editor({
    element: document.querySelector("main")!, injectCSS: false,
    extensions: [StarterKit.configure({ trailingNode: false }), ChalkLeePageBreakNode],
    content: { type: "doc", content: [paragraph("上页"), ...blocks, paragraph("下页")] }
  });
  const stop = trackChalkLeeQuestionSelection(editor, () => null, () => {});
  dispose = () => { stop(); editor.destroy(); };
  const { view } = editor;
  vi.spyOn(view, "focus").mockImplementation(() => {});
  const click = (selector: string) => {
    const target = view.dom.querySelector(selector)!;
    for (const name of ["pointerdown", "mousedown", "click"]) {
      const event = Object.assign(new window.Event(name, { bubbles: true, cancelable: true }), { button: 0 });
      target.dispatchEvent(event);
      if (name === "pointerdown") expect(event.defaultPrevented).toBe(false);
    }
  };
  const key = (key: string) => view.dom.dispatchEvent(Object.assign(new window.Event("keydown", { bubbles: true }), {
    key, keyCode: key === "Backspace" ? 8 : 46
  }));
  return { editor, click, key, before: editor.state.doc };
}

afterEach(() => { dispose?.(); vi.unstubAllGlobals(); });

describe("manual page breaks", () => {
  it.each([["[data-chalklee-page-break] span", "Backspace"], ["[data-chalklee-page-break]", "Delete"]])("selects %s and removes it with %s", (target, keyName) => {
    const { editor, click, key, before } = paper(marker("a"));
    click(target);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    expect((editor.state.selection as NodeSelection).node.attrs.id).toBe("a");
    key(keyName);
    expect(editor.getJSON().content).toEqual([paragraph("上页"), paragraph("下页")]);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it("removes only the clicked break, even with another selected, and keeps editing tools out of copies", () => {
    const { editor, click, before } = paper(marker("a"), marker("b"));
    click('[data-node-id="a"]');
    click('[data-node-id="b"] button svg');
    expect(editor.state.doc.childCount).toBe(3);
    expect(editor.state.doc.child(1).attrs.id).toBe("a");
    const copy = DOMSerializer.fromSchema(editor.schema).serializeFragment(editor.state.doc.content);
    expect(copy.querySelector("button")).toBeNull();
    editor.commands.undo();
    expect(editor.state.doc.eq(before)).toBe(true);
    editor.commands.redo();
    expect(editor.state.doc.childCount).toBe(3);
  });

  it.each(["Backspace", "Delete"])("keeps both paragraphs including a blank line when using %s beside the break", keyName => {
    const { editor, key, before } = paper(marker("a"), paragraph(""));
    const from = before.firstChild!.nodeSize;
    editor.commands.setTextSelection(keyName === "Backspace" ? from + 2 : from - 1);
    key(keyName);
    expect(editor.state.doc.eq(before.replace(from, from + 1, Slice.empty))).toBe(true);
    expect(editor.state.selection.from).toBe(keyName === "Backspace" ? from + 1 : from - 1);
    editor.commands.undo();
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it("excludes column starts and generated breaks and leaves read-only content intact", () => {
    const { editor, before } = paper({ type: "pageBreak", attrs: { column: 2 } },
      { type: "pageBreak", attrs: { runtimeAuto: true } }, marker("manual"));
    expect(editor.view.dom.querySelectorAll("button")).toHaveLength(1);
    editor.setEditable(false);
    editor.view.dom.querySelector("button")!.dispatchEvent(Object.assign(new window.Event("click", { bubbles: true }), { button: 0 }));
    expect(editor.state.doc.eq(before)).toBe(true);
  });
});
