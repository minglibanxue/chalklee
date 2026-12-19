import { Editor, type JSONContent } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";
import { createEmptyChalkLeeDocument, sanitizeChalkLeeEditorJson } from "./editing";
import { prepareEditorContent } from "./editorContent";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeEmphasisActive, chalkLeeUnderlineActive, toggleChalkLeeEmphasis, toggleChalkLeeWavyUnderline } from "./textFormatting";
import { chalkLeeSchemaErrors, type ChalkLeeDocument } from "@chalklee/format";

let editor: Editor | null = null;
afterEach(() => { editor?.destroy(); editor = null; });
const saved = () => sanitizeChalkLeeEditorJson(editor!.getJSON());
const marks = () => (saved().content![0].content ?? []).map(node => [node.text, node.marks ?? []]);
/** The editor as it is on the page, where the paper takes the focus back after a button. */
const shown = (): Editor => Object.create(editor, { view: { value: { dispatch: (transaction: Transaction) => editor!.view.dispatch(transaction), focus() {} } } });
function open(content: JSONContent[]) {
  const document = createEmptyChalkLeeDocument("语文练习");
  document.content.content = [{ type: "paragraph", attrs: { id: "p" }, content }, { type: "paragraph", attrs: { id: "end" } }] as ChalkLeeDocument["content"]["content"];
  expect(chalkLeeSchemaErrors(document)).toEqual([]);
  editor = new Editor({ element: null, extensions: chalkLeeExtensions, content: prepareEditorContent(document) });
  return document;
}

describe("波浪线 and 着重号 in the editor", () => {
  it("are saved as they were read", () => {
    const content = [
      { type: "text", text: "词语", marks: [{ type: "textStyle", attrs: { color: "#C00000", emphasis: "dot" } }] },
      { type: "text", text: "句子", marks: [{ type: "underline", attrs: { style: "wavy" } }] },
      { type: "text", text: "这句", marks: [{ type: "underline" }] }
    ];
    const document = open(content);
    expect(saved().content).toEqual(document.content.content);
  });

  it("take turns with the straight line under the same words, and come off when pressed again", () => {
    open([{ type: "text", text: "画线的句子" }]);
    editor!.commands.setTextSelection({ from: 1, to: 3 });
    toggleChalkLeeWavyUnderline(editor!);
    expect(marks()).toEqual([["画线", [{ type: "underline", attrs: { style: "wavy" } }]], ["的句子", []]]);
    expect([chalkLeeUnderlineActive(editor!, true), chalkLeeUnderlineActive(editor!, false)]).toEqual([true, false]);
    editor!.commands.toggleUnderline();
    expect(marks()[0]).toEqual(["画线", [{ type: "underline" }]]);
    editor!.commands.toggleUnderline();
    expect(marks()).toEqual([["画线的句子", []]]);
    toggleChalkLeeWavyUnderline(editor!);
    toggleChalkLeeWavyUnderline(editor!);
    expect(marks()).toEqual([["画线的句子", []]]);
  });

  it("puts dots under the selected words beside their colour, and takes only the dots off", () => {
    open([{ type: "text", text: "会当凌", marks: [{ type: "textStyle", attrs: { color: "#C00000" } }] }, { type: "text", text: "绝顶" }]);
    editor!.commands.setTextSelection({ from: 3, to: 5 });
    toggleChalkLeeEmphasis(shown());
    expect(marks()).toEqual([
      ["会当", [{ type: "textStyle", attrs: { color: "#C00000" } }]],
      ["凌", [{ type: "textStyle", attrs: { color: "#C00000", emphasis: "dot" } }]],
      ["绝", [{ type: "textStyle", attrs: { emphasis: "dot" } }]], ["顶", []]
    ]);
    expect(chalkLeeEmphasisActive(editor!)).toBe(true);
    toggleChalkLeeEmphasis(shown());
    expect(marks()).toEqual([["会当凌", [{ type: "textStyle", attrs: { color: "#C00000" } }]], ["绝顶", []]]);
  });
});
