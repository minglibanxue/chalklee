import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { keymap } from "@tiptap/pm/keymap";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeBlockStyleKeysExtension } from "./blockStyleKeys";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);
const paragraph = (id: string, text = "", attrs: Record<string, unknown> = {}) => schema.nodes.paragraph.create({ id, ...attrs }, text ? schema.text(text) : undefined);
const heading = (id: string, level: number, text: string) => schema.nodes.heading.create({ id, level }, schema.text(text));

/** The keys exactly as the editor asks the extension for them, against a state the test can read back. */
function keys(content: ProseMirrorNode[], selection: number | [number, number] = 1) {
  const doc = schema.nodes.doc.create(null, content);
  let state = EditorState.create({
    doc, selection: Array.isArray(selection) ? TextSelection.create(doc, selection[0], selection[1]) : TextSelection.create(doc, selection),
    plugins: [history()]
  });
  const config = ChalkLeeBlockStyleKeysExtension as unknown as {
    config: { addKeyboardShortcuts(this: unknown): Record<string, () => boolean> };
  };
  const editor = { get state() { return state; }, view: { dispatch(transaction: Transaction) { state = state.apply(transaction); } } };
  return {
    shortcuts: config.config.addKeyboardShortcuts.call({ editor }),
    get doc() { return state.doc; },
    get state() { return state; },
    undo() { let restored = state; undo(state, transaction => { restored = state.apply(transaction); }); state = restored; }
  };
}

const blocks = (doc: ProseMirrorNode) => doc.content.content.map(node => `${node.type.name}${node.type.name === "heading" ? node.attrs.level : ""}:${node.attrs.id}:${node.textContent}`);

describe("段落类型快捷键", () => {
  it("⌥⌘1 把选中的段落设为标题 1（大标题下的第一级），⌥⌘0 设回正文，一步可撤销", () => {
    const editor = keys([paragraph("a", "一、知识梳理"), paragraph("b", "正文")]);
    expect(editor.shortcuts["Mod-Alt-1"]()).toBe(true);
    expect(blocks(editor.doc)).toEqual(["heading2:a:一、知识梳理", "paragraph:b:正文"]);
    // 同一段再按 3 是换成标题 3，id 不变，全文按模板里标题 3 的样子排。
    expect(editor.shortcuts["Mod-Alt-3"]()).toBe(true);
    expect(blocks(editor.doc)).toEqual(["heading4:a:一、知识梳理", "paragraph:b:正文"]);
    // 大标题一份文档只写一次，没有快捷键。
    expect(editor.shortcuts["Mod-Alt-6"]).toBeUndefined();
    expect(editor.shortcuts["Mod-Alt-0"]()).toBe(true);
    expect(blocks(editor.doc)).toEqual(["paragraph:a:一、知识梳理", "paragraph:b:正文"]);
    editor.undo();
    expect(editor.doc.firstChild?.type.name).toBe("heading");
  });

  it("一次给选中的几段设同一级标题", () => {
    const editor = keys([paragraph("a", "甲"), paragraph("b", "乙"), paragraph("c", "丙")], [2, 8]);
    expect(editor.shortcuts["Mod-Alt-2"]()).toBe(true);
    expect(blocks(editor.doc).map(block => block.split(":")[0])).toEqual(["heading3", "heading3", "heading3"]);
  });

  it("题目的题干里没有标题可言，按键不接管、文档不动", () => {
    const question = schema.nodes.question.create({ id: "q", number: { mode: "auto" } },
      schema.nodes.questionStem.create({ id: "s" }, paragraph("p", "解方程")));
    const editor = keys([question], 4);
    expect(editor.shortcuts["Mod-Alt-1"]()).toBe(false);
    expect(editor.shortcuts["Mod-Alt-0"]()).toBe(false);
    expect(blocks(editor.doc).map(block => block.split(":")[0])).toEqual(["question"]);
  });
});

describe("快捷键的写法编辑器认得", () => {
  it("⌥⌘1／Ctrl+Alt+1 落到 Mod-Alt-1 上", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    Object.defineProperty(document, "getSelection", { value: () => null });
    let fired = 0;
    const doc = schema.nodes.doc.create(null, [paragraph("a", "正文")]);
    const state = EditorState.create({ doc, plugins: [history(), keymap({ "Mod-Alt-1": () => { fired += 1; return true; } })] });
    const view = new EditorView(document.querySelector("main"), { state });
    try {
      // linkedom 没有 KeyboardEvent：造一个 keydown，把按键与修饰键照浏览器那样放上去。Mod 在 Mac 上是 ⌘，别处是 Ctrl，
      // 和 prosemirror-keymap 一样按 navigator.platform 认；Mac 上按着 ⌥ 时浏览器报的是 ⌥1 打出的「¡」。
      const mac = typeof navigator !== "undefined" && /Mac|iP(hone|[oa]d)/.test(navigator.platform);
      const event = Object.assign(new window.Event("keydown", { bubbles: true }), { key: mac ? "¡" : "1", code: "Digit1", keyCode: 49, altKey: true, ...(mac ? { metaKey: true } : { ctrlKey: true }) });
      view.dom.dispatchEvent(event);
      expect(fired).toBe(1);
    } finally {
      view.destroy();
      vi.unstubAllGlobals();
    }
  });
});
