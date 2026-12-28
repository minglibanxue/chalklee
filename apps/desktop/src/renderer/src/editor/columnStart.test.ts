import { getSchema, type Editor } from "@tiptap/core";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeColumnSnapshot, chalkLeeColumnStartPlugin, chalkLeeJoinColumnTransaction, chalkLeeOnlyMovedColumnCaret, chalkLeeStartColumnTransaction, setChalkLeeColumnStart } from "./columnStart";
import { chalkLeeExtensions } from "./editorSchema";
import { moveQuestion, questionMoveAvailability } from "./extensions/questionCommands";

const schema = getSchema(chalkLeeExtensions);
const line = (id: string, words = "") => ({ type: "paragraph", attrs: { id }, ...(words ? { content: [{ type: "text", text: words }] } : {}) });
const question = (id: string) => ({ type: "question", attrs: { id, number: { mode: "auto" } }, content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [line(`${id}_p`, `题干${id}`)] }] });
const right = { type: "pageBreak", attrs: { id: "right", column: 2 } };

function paper(...content: unknown[]) {
  let state = EditorState.create({ doc: schema.nodeFromJSON({ type: "doc", content }), plugins: [history(), chalkLeeColumnStartPlugin()] });
  let edits = 0;
  const dispatch = (transaction: Transaction) => {
    const applied = state.applyTransaction(transaction);
    if (!state.doc.eq(applied.state.doc) && !chalkLeeOnlyMovedColumnCaret(transaction, applied.transactions.slice(1))) edits++;
    state = applied.state;
  };
  const editor = { get state() { return state; }, schema, view: { get state() { return state; }, dispatch } } as unknown as Editor;
  const at = (id: string) => {
    let found = -1;
    state.doc.descendants((node, pos) => { if (node.attrs.id === id) found = pos; });
    return found;
  };
  const block = (node: ProseMirrorNode) => node.type.name === "pageBreak" ? `|${node.attrs.column ?? ""}` : node.textContent || "空行";
  return {
    editor, dispatch, at,
    get state() { return state; },
    get edits() { return edits; },
    snapshot: () => chalkLeeColumnSnapshot(state),
    shown: () => state.doc.content.content.map(block).join(" "),
    caret: (id: string, offset = 0) => dispatch(state.tr.setSelection(TextSelection.create(state.doc, at(id) + 1 + offset))),
    undo: () => undo(state, dispatch), redo: () => redo(state, dispatch)
  };
}

describe("a later column started by hand", () => {
  it("puts a line to type on there, and takes it out again when nothing was written", () => {
    const doc = paper(question("甲"), line("end"));
    const before = doc.state.doc;
    doc.dispatch(chalkLeeStartColumnTransaction(doc.state, before.content.size, 2));
    expect(doc.shown()).toBe("题干甲 空行 |2 空行");
    expect(doc.state.selection.$from.parentOffset).toBe(0);
    expect(doc.edits).toBe(0);
    expect(doc.snapshot().eq(before)).toBe(true);
    doc.caret("甲_p");
    expect(doc.state.doc.eq(before)).toBe(true);
    expect(doc.edits).toBe(0);
    // Looking at a column is no step to undo.
    expect(doc.undo()).toBe(false);
  });

  it("saves a pending edit without moving the caret or saving an unused column", () => {
    const doc = paper(question("甲"), line("end"));
    doc.caret("甲_p");
    doc.dispatch(doc.state.tr.insertText("改"));
    const edited = doc.state.doc;
    doc.dispatch(chalkLeeStartColumnTransaction(doc.state, edited.content.size, 2));
    expect(doc.snapshot().eq(edited)).toBe(true);
    expect(doc.edits).toBe(1);
    doc.dispatch(closeHistory(doc.state.tr.insertText("右栏")));
    expect(doc.edits).toBe(2);
    expect(doc.shown()).toBe("改题干甲 空行 |2 右栏");
    expect(doc.snapshot()).toBe(doc.state.doc);
    doc.undo();
    expect(doc.snapshot().eq(edited)).toBe(true);
    doc.redo();
    expect(doc.snapshot()).toBe(doc.state.doc);
  });

  it("counts an edit that also takes the caret out of the empty column", () => {
    const doc = paper(line("a", "正文"));
    doc.dispatch(chalkLeeStartColumnTransaction(doc.state, doc.state.doc.content.size, 2));
    const edit = doc.state.tr.insertText("新", 1);
    doc.dispatch(edit.setSelection(TextSelection.create(edit.doc, 2)));
    expect(doc.edits).toBe(1);
    expect(doc.shown()).toBe("新正文");
  });

  it("moves between empty columns without leaving a marker behind", () => {
    const doc = paper(line("a", "正文"));
    const before = doc.state.doc;
    doc.dispatch(chalkLeeStartColumnTransaction(doc.state, before.content.size, 2));
    doc.dispatch(chalkLeeStartColumnTransaction(doc.state, doc.state.doc.content.size, 3));
    expect(doc.shown()).toBe("正文 |3 空行");
    expect(doc.snapshot().eq(before)).toBe(true);
    doc.caret("a");
    expect(doc.state.doc.eq(before)).toBe(true);
    expect(doc.edits).toBe(0);
    expect(doc.undo()).toBe(false);
  });

  it("puts one in a first or a middle column left empty, and takes only that out again", () => {
    const later = { type: "pageBreak", attrs: { id: "later", column: 3 } };
    const doc = paper(later, question("甲"));
    const before = doc.state.doc;
    doc.dispatch(chalkLeeStartColumnTransaction(doc.state, 0, 1));
    expect(doc.shown()).toBe("空行 |3 题干甲");
    expect(doc.snapshot().eq(before)).toBe(true);
    expect(doc.state.selection.$from.pos).toBe(1);
    doc.caret("甲_p");
    expect(doc.state.doc.eq(before)).toBe(true);
    doc.dispatch(chalkLeeStartColumnTransaction(doc.state, 0, 2));
    expect(doc.shown()).toBe("|2 空行 |3 题干甲");
    expect(doc.snapshot().eq(before)).toBe(true);
    doc.caret("甲_p");
    expect(doc.state.doc.eq(before)).toBe(true);
  });

  it("keeps what was written there, and undoes only that", () => {
    const doc = paper(question("甲"), line("end"));
    doc.dispatch(chalkLeeStartColumnTransaction(doc.state, doc.state.doc.content.size, 2));
    doc.dispatch(closeHistory(doc.state.tr.insertText("右栏")));
    doc.caret("甲_p");
    expect(doc.shown()).toBe("题干甲 空行 |2 右栏");
    doc.dispatch(closeHistory(doc.state.tr.insertText("新")));
    expect(doc.shown()).toBe("新题干甲 空行 |2 右栏");
    doc.undo(); doc.undo();
    expect(doc.shown()).toBe("题干甲 空行 |2 空行");
    doc.redo();
    expect(doc.shown()).toBe("题干甲 空行 |2 右栏");
  });

  it("puts a question inserted under the empty line at the top, and gives the line back with undo", () => {
    const doc = paper(question("甲"), line("end"));
    doc.dispatch(chalkLeeStartColumnTransaction(doc.state, doc.state.doc.content.size, 2));
    const insert = doc.state.tr.insert(doc.state.doc.content.size, schema.nodeFromJSON(question("乙")));
    doc.dispatch(insert.setSelection(TextSelection.near(insert.doc.resolve(insert.doc.content.size), -1)));
    expect(doc.shown()).toBe("题干甲 空行 |2 题干乙");
    expect(doc.snapshot()).toBe(doc.state.doc);
    expect(doc.edits).toBe(1);
    doc.undo();
    expect(doc.shown()).toBe("题干甲 空行 |2 空行");
    // A line left blank on purpose, with words under it, stays.
    doc.dispatch(doc.state.tr.split(doc.state.selection.from).insertText("下一行"));
    expect(doc.shown()).toBe("题干甲 空行 |2 空行 下一行");
    expect(doc.snapshot()).toBe(doc.state.doc);
  });

  it("uses the start left behind when what followed it was deleted", () => {
    const doc = paper(question("甲"), right, { type: "pageBreak", attrs: { id: "page" } }, question("乙"));
    const before = doc.state.doc;
    doc.dispatch(chalkLeeStartColumnTransaction(doc.state, doc.at("right"), 2));
    expect(doc.shown()).toBe("题干甲 |2 空行 | 题干乙");
    expect(doc.snapshot().eq(before)).toBe(true);
    doc.caret("甲_p");
    expect(doc.state.doc.eq(before)).toBe(true);
  });

  it("goes on after the text before it with Backspace at its start or Delete at the end of that text", () => {
    const content = [question("甲"), right, question("乙"), line("end", "尾")];
    const back = paper(...content);
    back.caret("乙_p", 1);
    expect(chalkLeeJoinColumnTransaction(back.state, -1)).toBeNull();
    back.caret("乙_p");
    back.dispatch(chalkLeeJoinColumnTransaction(back.state, -1)!);
    expect(back.shown()).toBe("题干甲 题干乙 尾");
    back.undo();
    expect(back.shown()).toBe("题干甲 |2 题干乙 尾");
    const onward = paper(...content);
    onward.caret("甲_p", 3);
    onward.dispatch(chalkLeeJoinColumnTransaction(onward.state, 1)!);
    expect(onward.shown()).toBe("题干甲 题干乙 尾");
    // A break to a new page is shown, and selected first like before.
    const page = paper(question("甲"), { type: "pageBreak", attrs: { id: "page" } }, question("乙"));
    page.caret("乙_p");
    expect(chalkLeeJoinColumnTransaction(page.state, -1)).toBeNull();
  });

  it("cannot be selected, as nothing shows it", () => {
    const doc = paper(question("甲"), right, line("乙", "右栏"));
    doc.caret("甲_p", 3);
    doc.dispatch(doc.state.tr.setSelection(NodeSelection.create(doc.state.doc, doc.at("right"))));
    expect(doc.state.selection.$from.parent.textContent).toBe("右栏");
    doc.dispatch(doc.state.tr.setSelection(NodeSelection.create(doc.state.doc, doc.at("right"))));
    expect(doc.state.selection.$from.parent.textContent).toBe("题干甲");
  });

  it("is set and taken back for a question as one step each", () => {
    const doc = paper(question("甲"), question("乙"));
    setChalkLeeColumnStart(doc.editor.view, doc.at("乙"), 2);
    expect(doc.shown()).toBe("题干甲 |2 题干乙");
    setChalkLeeColumnStart(doc.editor.view, doc.at("乙"), 3);
    expect(doc.shown()).toBe("题干甲 |3 题干乙");
    expect(setChalkLeeColumnStart(doc.editor.view, doc.at("甲"), null)).toBe(false);
    setChalkLeeColumnStart(doc.editor.view, doc.at("乙"), null);
    expect(doc.shown()).toBe("题干甲 题干乙");
    doc.undo(); doc.undo(); doc.undo();
    expect(doc.shown()).toBe("题干甲 题干乙");
    expect(doc.undo()).toBe(false);
  });

  it("stays where it is when the questions on either side change places", () => {
    const doc = paper(question("甲"), right, question("乙"), question("丙"));
    expect(questionMoveAvailability(doc.editor, doc.at("乙"))).toEqual({ up: true, down: true });
    moveQuestion(doc.editor, doc.at("乙"), -1);
    expect(doc.shown()).toBe("题干乙 |2 题干甲 题干丙");
    expect(doc.state.selection.$from.parent.textContent).toBe("题干乙");
    moveQuestion(doc.editor, doc.at("乙"), 1);
    expect(doc.shown()).toBe("题干甲 |2 题干乙 题干丙");
    // A new page still ends the row of questions that change places.
    const pages = paper(question("甲"), { type: "pageBreak", attrs: { id: "page" } }, question("乙"));
    expect(questionMoveAvailability(pages.editor, pages.at("乙"))).toEqual({ up: false, down: false });
  });
});
