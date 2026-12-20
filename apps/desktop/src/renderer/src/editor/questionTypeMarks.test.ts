import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { splitBlock } from "@tiptap/pm/commands";
import type { DecorationSet } from "@tiptap/pm/view";
import { describe, expect, it } from "vitest";
import { setQuestionNumbers } from "./questionNumberStep";
import { createQuestionTemplate } from "./editing";
import { chalkLeeDropImageTransaction, findChalkLeeImage } from "./imageLayout";
import { ChalkLeeTableCellNode, ChalkLeeTableNode, ChalkLeeTableRowNode } from "./extensions/tableNodes";
import { ChalkLeeBlankNode, ChalkLeeDocumentNode, ChalkLeeInlineImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeQuestionTypeMark, chalkLeeQuestionTypePlugin } from "./questionTypeMarks";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false }),
  ChalkLeeDocumentNode,
  ChalkLeeParagraphNode, ChalkLeeBlankNode, ChalkLeeInlineImageNode, ChalkLeeTableNode, ChalkLeeTableRowNode, ChalkLeeTableCellNode,
  ...chalkLeeStructuralExtensions
]);

function question(id: string) {
  const node = createQuestionTemplate("single-choice");
  node.attrs = { ...node.attrs, id };
  return node;
}

function paper() {
  return EditorState.create({ schema, plugins: [chalkLeeQuestionTypePlugin()], doc: schema.nodeFromJSON({ type: "doc", content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "一、单选题" }] },
    question("first"),
    question("second")
  ] }) });
}

/** Each question's type mark on the page, as the editor keeps it and as reading the whole document again gives it. */
function marks(state: EditorState) {
  const read = (current: EditorState) => {
    const plugin = current.plugins[0];
    return (plugin.props.decorations!.call(plugin, current) as DecorationSet).find()
      .map(decoration => [decoration.from, decoration.to, decoration.spec.questionType, decoration.spec.questionRole]);
  };
  return { kept: read(state), read: read(EditorState.create({ schema, doc: state.doc, plugins: [chalkLeeQuestionTypePlugin()] })) };
}

const position = (doc: ProseMirrorNode, found: (node: ProseMirrorNode, parent: ProseMirrorNode | null) => boolean) => {
  let at = -1;
  doc.descendants((node, pos, parent) => {
    if (at < 0 && found(node, parent)) at = pos;
    return at < 0;
  });
  return at;
};

describe("question type marks while editing", () => {
  it("follows a picture moved into a table and still detects a new blank in the same cell", () => {
    const { nodes } = schema;
    const image = nodes.imageInline.create({ id: "picture", assetId: "asset" });
    const line = nodes.paragraph.create({ id: "figure" }, image);
    const cell = nodes.tableCell.create(null, nodes.paragraph.create({ id: "cell-text" }, schema.text("内容")));
    const table = nodes.table.create(null, nodes.tableRow.create(null, cell));
    const stem = nodes.questionStem.create(null, [nodes.paragraph.create(), line, table]);
    const doc = nodes.doc.create(null, [nodes.question.create({ id: "first" }, stem), schema.nodeFromJSON(question("next"))]);
    let state = EditorState.create({ schema, doc, plugins: [chalkLeeQuestionTypePlugin()] });
    const target = position(doc, node => node.attrs.id === "cell-text");
    state = state.apply(chalkLeeDropImageTransaction(state, "picture", { kind: "line", pos: target })!);
    const at = findChalkLeeImage(state.doc, "picture")!.pos;
    expect(state.doc.resolve(at).node(-1).type.name).toBe("tableCell");
    expect(marks(state).kept).toEqual(marks(state).read);
    const before = chalkLeeQuestionTypeMark(state, "first");
    state = state.apply(state.tr.replaceWith(at, at + 1, nodes.blank.create({ id: "blank" })));
    expect(findChalkLeeImage(state.doc, "picture")).toBeNull();
    expect(chalkLeeQuestionTypeMark(state, "first")).not.toEqual(before);
    expect(marks(state).kept).toEqual(marks(state).read);
  });

  it("drops a deleted question from the type map and keeps the following question under its heading", () => {
    const first = paper();
    const start = first.doc.child(0).nodeSize, question = first.doc.child(1);
    const removed = first.apply(first.tr.delete(start, start + question.nodeSize));
    expect(chalkLeeQuestionTypeMark(removed, "first")).toBeNull();
    expect(chalkLeeQuestionTypeMark(removed, "second")).toEqual(chalkLeeQuestionTypeMark(first, "second"));
    expect(marks(removed).kept).toEqual(marks(removed).read);
    const restored = removed.apply(removed.tr.insert(start, question));
    expect(marks(restored).kept).toEqual(marks(first).read);
  });

  it("retains section types across deletion and bulk renumbering, and applies a simultaneous type edit", () => {
    const questions = Array.from({ length: 350 }, (_, i) => question("q" + i));
    const state = EditorState.create({ schema, plugins: [chalkLeeQuestionTypePlugin()], doc: schema.nodeFromJSON({
      type: "doc", content: [paper().doc.firstChild!.toJSON(), ...questions]
    }) });
    const start = state.doc.firstChild!.nodeSize;
    const tr = state.tr.delete(start, start + state.doc.child(1).nodeSize);
    const changes: Array<{ pos: number; number: unknown }> = [];
    tr.doc.forEach((node, pos) => {
      if (node.type.name === "question") changes.push({ pos, number: { mode: "fixed", label: String(101 + changes.length) } });
    });
    setQuestionNumbers(tr, changes);
    const removed = state.apply(tr);
    expect(chalkLeeQuestionTypeMark(removed, "q0")).toBeNull();
    expect(marks(removed).kept).toEqual(marks(removed).read);
    tr.setNodeAttribute(start, "typeName", "判断题");
    const changed = state.apply(tr);
    expect(chalkLeeQuestionTypeMark(changed, "q1")?.type).toBe("判断题");
    expect(marks(changed).kept).toEqual(marks(changed).read);
  });

  it("retains the types of grouped questions when the preceding question is removed", () => {
    const state = EditorState.create({ schema, plugins: [chalkLeeQuestionTypePlugin()], doc: schema.nodeFromJSON({
      type: "doc", content: [
        ...Array.from({ length: 330 }, (_, i) => question("q" + i)),
        { type: "questionGroup", attrs: { id: "group" }, content: [
          { type: "questionMaterial", content: [{ type: "paragraph" }] },
          { type: "subQuestionList", content: [question("sub")] }
        ] }
      ]
    }) });
    const groupStart = state.doc.content.size - state.doc.lastChild!.nodeSize;
    const removed = state.apply(state.tr.delete(groupStart - state.doc.child(329).nodeSize, groupStart));
    expect(chalkLeeQuestionTypeMark(removed, "q329")).toBeNull();
    expect(chalkLeeQuestionTypeMark(removed, "sub")).toEqual(chalkLeeQuestionTypeMark(state, "sub"));
    expect(marks(removed).kept).toEqual(marks(removed).read);
    const noGroup = removed.apply(removed.tr.delete(removed.doc.content.size - removed.doc.lastChild!.nodeSize, removed.doc.content.size));
    expect(chalkLeeQuestionTypeMark(noGroup, "sub")).toBeNull();
    expect(marks(noGroup).kept).toEqual(marks(noGroup).read);
  });

  it("keep each question's mark in place while text is typed and deleted in a question", () => {
    let state = paper();
    const stem = position(state.doc, (node, parent) => node.isTextblock && parent?.type.name === "questionStem") + 1;
    state = state.apply(state.tr.insertText("小明有几个苹果", stem));
    expect(marks(state).kept).toEqual(marks(state).read);
    state = state.apply(state.tr.delete(stem + 2, stem + 4));
    expect(marks(state).kept).toEqual(marks(state).read);
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, stem + 2)));
    splitBlock(state, transaction => { state = state.apply(transaction); });
    expect(marks(state).kept).toEqual(marks(state).read);
  });

  it("follow an answer's letters, the instructions over a section and the numbers they go by", () => {
    const doc = (...content: unknown[]) => EditorState.create({ schema, plugins: [chalkLeeQuestionTypePlugin()], doc: schema.nodeFromJSON({ type: "doc", content }) });
    const heading = (text: string) => ({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] });
    const line = (text: string) => ({ type: "paragraph", attrs: { id: "line" }, content: [{ type: "text", text }] });
    const answered = (id: string, answer: string) => { const node = question(id); node.content!.push({ type: "questionAnswer", content: [{ type: "paragraph", attrs: { id: `${id}-answer` }, content: [{ type: "text", text: answer }] }] }); return node; };
    const type = (state: EditorState, id: string) => chalkLeeQuestionTypeMark(state, id)?.type;
    const edited = (state: EditorState, transaction: typeof state.tr) => {
      const next = state.apply(transaction);
      expect(marks(next).kept).toEqual(marks(next).read);
      return next;
    };

    let state = doc(heading("一、选择题"), answered("first", "B"), question("second"));
    expect([type(state, "first"), type(state, "second")]).toEqual(["单选题", "选择题"]);
    const letter = position(state.doc, node => node.isText && node.text === "B") + 1;
    state = edited(state, state.tr.insertText("D", letter));
    expect([type(state, "first"), chalkLeeQuestionTypeMark(state, "first")?.role]).toEqual(["多选题", "multiple-answer"]);
    state = edited(state, state.tr.delete(letter, letter + 1));
    expect(type(state, "first")).toBe("单选题");

    state = doc(heading("选择题"), line("每小题只有一个选项正确"), question("first"));
    expect(type(state, "first")).toBe("单选题");
    const one = position(state.doc, node => node.isText && node.text === "每小题只有一个选项正确") + 3;
    state = edited(state, state.tr.insertText("有多", one, one + 3));
    expect(type(state, "first")).toBe("多选题");

    state = doc(heading("选择题：第1题只有一项符合题目要求，第2～3题有多项符合题目要求"), question("first"), question("second"));
    expect([type(state, "first"), type(state, "second")]).toEqual(["单选题", "多选题"]);
    // Its number alone changes, and then the question before it goes.
    const first = position(state.doc, node => node.attrs.id === "first");
    const renumbered = edited(state, state.tr.setNodeAttribute(first, "number", { mode: "fixed", label: "3" }));
    expect(type(renumbered, "first")).toBe("多选题");
    state = edited(state, state.tr.delete(first, first + state.doc.nodeAt(first)!.nodeSize));
    expect(type(state, "second")).toBe("单选题");
  });

  it("follow a section heading typed over the questions", () => {
    let state = paper();
    const before = chalkLeeQuestionTypeMark(state, "second");
    const single = position(state.doc, node => node.isText && node.text === "一、单选题") + 2;
    state = state.apply(state.tr.insertText("多", single, single + 1));
    expect(chalkLeeQuestionTypeMark(state, "second")).not.toEqual(before);
    expect(marks(state).kept).toEqual(marks(state).read);
  });
});
