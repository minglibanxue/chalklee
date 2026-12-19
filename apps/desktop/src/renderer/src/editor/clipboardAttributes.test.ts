import { getSchema, type Editor, type JSONContent } from "@tiptap/core";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { chalkLeeClipboardAttributes } from "./clipboardAttributes";
import { chalkLeeExtensions } from "./editorSchema";
import { ChalkLeeStableIdExtension } from "./extensions/questionNodes";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { chalkLeeQuestionCategoryCursorPlugin } from "./questionCategoryCursor";

const schema = getSchema(chalkLeeExtensions as never);
const { document } = parseHTML("<html><body></body></html>");
const text = (value: string) => ({ type: "paragraph", content: [{ type: "text", text: value }] });
const question = (id: string, number: unknown, attrs: Record<string, unknown> = {}, content: JSONContent[] = []): JSONContent =>
  ({ type: "question", attrs: { id, number, ...attrs }, content: [{ type: "questionStem", content: [text(id)] }, ...content] });
const fixed = (label: string) => ({ mode: "fixed", label });
const AUTO = { mode: "auto" };

describe("questions on the clipboard", () => {
  const paper = (...content: JSONContent[]) => {
    const editor = {
      state: EditorState.create({
        doc: schema.nodeFromJSON({ type: "doc", content: [...content, { type: "paragraph", attrs: { id: "end" } }] }),
        plugins: [history(), ...ChalkLeeStableIdExtension.config.addProseMirrorPlugins!.call({ editor: {} } as never), chalkLeeFixedNumberRunsPlugin(), chalkLeeQuestionCategoryCursorPlugin()]
      }),
      dispatch(transaction: Transaction) { editor.state = editor.state.apply(closeHistory(transaction)); }
    };
    return { ...chalkLeeClipboardAttributes(editor as unknown as Editor, schema), editor };
  };
  type Paper = ReturnType<typeof paper>;
  const place = ({ editor }: Paper, id: string) => {
    let found = -1;
    editor.state.doc.descendants((node, position) => { if (node.attrs.id === id) found = position; });
    return found;
  };
  const write = (from: Paper, id: string, cut: boolean) => {
    const { editor, serializer, handleDOMEvents } = from;
    handleDOMEvents[cut ? "cut" : "copy"]!.call(undefined as never, undefined as unknown as EditorView, undefined as never);
    editor.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, place(from, id))));
    const wrap = document.createElement("div");
    wrap.appendChild(serializer.serializeFragment(editor.state.selection.content().content, { document: document as unknown as Document }));
    if (cut) editor.dispatch(editor.state.tr.deleteSelection());
    return wrap.innerHTML;
  };
  const paste = (into: Paper, html: string, at = "end") => {
    const { editor, clipboardParser } = into, line = place(into, at), wrap = document.createElement("div");
    wrap.innerHTML = html;
    const slice = clipboardParser.parseSlice(wrap as unknown as HTMLElement, { preserveWhitespace: true, context: editor.state.doc.resolve(line + 1) });
    const transaction = editor.state.tr.setSelection(TextSelection.create(editor.state.doc, line + 1));
    editor.dispatch(transaction.replaceSelectionWith(slice.content.firstChild!, false).setMeta("paste", true));
  };
  const questions = ({ editor }: Paper) => {
    const found: ProseMirrorNode[] = [];
    editor.state.doc.descendants(node => { if (node.type.name === "question" || node.type.name === "questionGroup") found.push(node); });
    return found;
  };
  const numbers = (paper: Paper) => questions(paper).map(node => `${node.firstChild!.textContent}:${node.attrs.number.label ?? node.attrs.number.mode}`);

  const all = { score: 3, difficulty: "easy", typeName: "选择题", tags: ["轴对称"], citation: "2026 期中", note: "讲评", answerSpace: "none", category: 2 };
  const parts = [
    { type: "optionGroup", attrs: { layout: "four" }, content: ["A", "B"].map(label => ({ type: "option", attrs: { label }, content: [text(label)] })) },
    { type: "questionAnswer", attrs: { origin: "ai" }, content: [{ ...text("甲"), attrs: { listType: "ordered", listStart: 2 } }] }
  ];

  it("moves a question cut and pasted with all it holds, its own number and its identity", () => {
    const page = paper(question("q", fixed("例1"), all, parts), question("other", AUTO));
    const before = page.editor.state.doc.firstChild!;
    paste(page, write(page, "q", true));
    const moved = questions(page)[1];
    expect(moved.attrs).toEqual(before.attrs);
    expect(moved.child(1).attrs.layout).toBe("four");
    expect(moved.child(1).content.content.map(option => option.attrs.label)).toEqual(["A", "B"]);
    expect(moved.child(2).attrs.origin).toBe("ai");
    expect(moved.child(2).firstChild!.attrs).toMatchObject({ listType: "ordered", listStart: 2 });
  });

  it("makes a copy a new question with an automatic number and everything else the same", () => {
    const page = paper(question("q", fixed("附加题"), all, parts), question("other", AUTO));
    paste(page, write(page, "q", false));
    const [original, , copy] = questions(page);
    expect(original.attrs.number).toEqual(fixed("附加题"));
    expect(copy.attrs).toMatchObject({ ...all, number: AUTO });
    expect(copy.attrs.id).not.toBe("q");
    expect(copy.child(2).attrs.origin).toBe("ai");
  });

  it("takes a second paste of what was cut as a copy, and a paste after undoing as the move again", () => {
    const page = paper(question("q", fixed("例1")), question("other", AUTO));
    const html = write(page, "q", true);
    paste(page, html);
    expect(numbers(page)).toEqual(["other:auto", "q:例1"]);
    undo(page.editor.state, page.editor.dispatch);
    expect(numbers(page)).toEqual(["other:auto"]);
    paste(page, html);
    expect(numbers(page)).toEqual(["other:auto", "q:例1"]);
    paste(page, html, String(page.editor.state.doc.lastChild!.attrs.id));
    expect(numbers(page)).toEqual(["other:auto", "q:例1", "q:例2"]);
    expect(new Set(questions(page).map(node => node.attrs.id)).size).toBe(3);
  });

  it("counts a question put among others numbered alike on from them, wherever it was cut", () => {
    const named = paper(question("a", fixed("例1")), question("b", fixed("例2")), question("c", fixed("例3")));
    paste(named, write(named, "a", true));
    expect(numbers(named)).toEqual(["b:例1", "c:例2", "a:例3"]);
    const excerpt = paper(question("a", fixed("4")), question("b", fixed("5")), { type: "paragraph", attrs: { id: "gap" } }, question("c", fixed("6")), question("d", fixed("7")));
    paste(excerpt, write(excerpt, "d", true), "gap");
    expect(numbers(excerpt)).toEqual(["a:4", "b:5", "d:6", "c:7"]);
  });

  it("keeps a name but not a place in the paper when a question is cut into another paper", () => {
    const from = paper(question("a", fixed("13")), question("b", fixed("例1")));
    const to = paper(question("x", AUTO));
    paste(to, write(from, "a", true));
    paste(to, write(from, "b", true), String(to.editor.state.doc.lastChild!.attrs.id));
    expect(numbers(to)).toEqual(["x:auto", "a:auto", "b:例1"]);
  });

  it("gives a question of no class the class around it only when it comes from another paper", () => {
    const page = paper(question("plain", AUTO), question("example", AUTO, { category: 2 }));
    const html = write(page, "plain", true);
    paste(page, html);
    expect(questions(page).map(node => node.attrs.category)).toEqual([2, null]);
    const handout = paper(question("example", AUTO, { category: 2 }));
    paste(handout, html);
    expect(questions(handout).map(node => node.attrs.category)).toEqual([2, 2]);
  });

  it("copies a group with its own numbers, and its questions still answer the blanks of its passage", () => {
    const group = (number: unknown): JSONContent => ({ type: "questionGroup", attrs: { id: "g", number, score: 10 }, content: [
      { type: "questionMaterial", content: [{ type: "paragraph", content: [{ type: "blank", attrs: { id: "blank" } }] }] },
      { type: "subQuestionList", content: [question("s", fixed("(1)"), { sourceBlankId: "blank", score: 2 })] }
    ] });
    const page = paper(group(AUTO));
    paste(page, write(page, "g", false));
    const [, , copy, sub] = questions(page);
    expect(copy.attrs).toMatchObject({ number: AUTO, score: 10 });
    expect(sub.attrs).toMatchObject({ number: fixed("(1)"), score: 2 });
    const blank = copy.firstChild!.firstChild!.firstChild!;
    expect(blank.attrs.id).not.toBe("blank");
    expect(sub.attrs.sourceBlankId).toBe(blank.attrs.id);
    // 31 and 32 are the paper's numbers, which the copy does not repeat.
    const running = paper({ ...group({ mode: "continue" }), content: [group(AUTO).content![0], { type: "subQuestionList", content: [question("s", fixed("31"))] }] });
    paste(running, write(running, "g", false));
    expect(questions(running).slice(2).map(node => node.attrs.number)).toEqual([{ mode: "continue" }, AUTO]);
  });

  it("leaves a picture and a blank in a line as they were", () => {
    const page = paper({ type: "question", attrs: { id: "q" }, content: [{ type: "questionStem", content: [{ type: "paragraph", content: [
      { type: "imageInline", attrs: { id: "figure", assetId: "a", widthPt: 69 } },
      { type: "imageInline", attrs: { id: "placed", assetId: "b", layout: "block" } }, { type: "blank", attrs: { id: "blank", widthPt: 40 } }
    ] }] }] });
    const line = () => questions(page)[0].firstChild!.firstChild!.content.toJSON();
    const before = line();
    paste(page, write(page, "q", true));
    expect(line()).toEqual(before);
  });

  it("puts nothing a teacher noted on a question into the clipboard", () => {
    const page = paper(question("q", AUTO, { note: "重点讲评", tags: ["轴对称"] }));
    expect(write(page, "q", false)).not.toMatch(/重点讲评|轴对称/);
  });
});
