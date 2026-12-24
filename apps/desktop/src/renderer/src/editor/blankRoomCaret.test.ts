import { getSchema } from "@tiptap/core";
import { EditorState, Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeAnswerLineBackspaceTransaction, chalkLeeAnswerLineEnterTransaction } from "./answerLineKeys";
import { chalkLeeBlankRowCaretTransaction } from "./blankRoomCaret";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeRoomAt, chalkLeeRoomRuledTransaction } from "./questionRoom";

const schema = getSchema(chalkLeeExtensions);
const text = (id: string, words = "") => ({ type: "paragraph", attrs: { id }, ...(words ? { content: [{ type: "text", text: words }] } : {}) });
const rows = (style: "blank" | null, ...words: string[]) => ({ type: "answerLines", attrs: { id: "rows", style }, content: words.map(word => ({ type: "answerLine", ...(word ? { content: [{ type: "text", text: word }] } : {}) })) });
const question = (id: string, ...more: unknown[]) => ({ type: "question", attrs: { id, number: { mode: "auto" } }, content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [text(`${id}_p`, `题干${id}`), ...more] }] });

let onward = false;
const paper = (...content: unknown[]) => EditorState.create({ doc: schema.nodeFromJSON({ type: "doc", content }), plugins: [new Plugin({
  appendTransaction: (transactions, before, state) => chalkLeeBlankRowCaretTransaction(transactions, before, state, onward)
})] });
const apply = (state: EditorState, transaction: Transaction | null) => state.applyTransaction(transaction!).state;
const rowStart = (state: EditorState, index: number) => {
  let at = 0;
  state.doc.descendants((node, pos) => { if (node.type.name === "answerLines") { at = pos + 1; for (let row = 0; row < index; row++) at += node.child(row).nodeSize; } });
  return at + 1;
};
const inRow = (state: EditorState, index: number) => apply(state, state.tr.setSelection(TextSelection.create(state.doc, rowStart(state, index))));
const inText = (state: EditorState, id: string) => {
  let at = 0;
  state.doc.descendants((node, pos) => { if (node.attrs.id === id) at = pos + 1; });
  return apply(state, state.tr.setSelection(TextSelection.create(state.doc, at)));
};
const caret = (state: EditorState) => { const { $from } = state.selection; return `${$from.parent.type.name === "answerLine" ? "row " : ""}${$from.parent.textContent}@${$from.parentOffset}`; };

describe("the caret and room without lines", () => {
  it("goes past blank rows with a key that moves on, and to the text above otherwise", () => {
    const start = inText(paper(question("甲", rows("blank", "", "", "")), question("乙")), "甲_p");
    onward = true;
    expect(caret(inRow(start, 0))).toBe("题干乙@0");
    onward = false;
    expect(caret(inRow(start, 0))).toBe("题干甲@3");
    expect(caret(inRow(inText(start, "乙_p"), 2))).toBe("题干甲@3");
  });

  it("stops on a blank row that has words, and on any ruled line", () => {
    onward = false;
    expect(caret(inRow(inText(paper(question("甲", rows("blank", "解：", "")), question("乙")), "乙_p"), 1))).toBe("row 解：@2");
    expect(caret(inRow(paper(question("甲", rows("blank", "解：", ""))), 0))).toBe("row 解：@0");
    expect(caret(inRow(paper(question("甲", rows(null, "", ""))), 1))).toBe("row @0");
  });

  it("stays on a row being written on, from Enter or once its words are deleted", () => {
    onward = false;
    let state = paper(question("甲", rows("blank", "解：")));
    state = apply(state, state.tr.setSelection(TextSelection.create(state.doc, rowStart(state, 0) + 2)));
    const entered = apply(state, chalkLeeAnswerLineEnterTransaction(state));
    expect(caret(entered)).toBe("row @0");
    expect(caret(apply(entered, entered.tr.insertText("移项")))).toBe("row 移项@2");
    const cleared = apply(state, state.tr.delete(rowStart(state, 0), rowStart(state, 0) + 2));
    expect(caret(cleared)).toBe("row @0");
  });

  it("leaves the rows once their lines are taken away, and does not come back to them with Backspace", () => {
    onward = false;
    const ruled = inRow(paper(question("甲", rows(null, "", ""))), 1);
    const room = chalkLeeRoomAt(ruled.doc, { kind: "question", id: "甲" }, "room")!;
    expect(caret(apply(ruled, chalkLeeRoomRuledTransaction(ruled, room, false)))).toBe("题干甲@3");
    const below = inText(paper(text("p", "上文"), rows("blank", "", ""), text("q")), "q");
    expect(caret(apply(below, chalkLeeAnswerLineBackspaceTransaction(below)))).toBe("上文@2");
  });

  it("keeps blank rows in a selection of the text around them", () => {
    const state = paper(question("甲", rows("blank", "", "")), question("乙"));
    const range = apply(state, state.tr.setSelection(TextSelection.create(state.doc, 3, rowStart(state, 1))));
    expect(range.selection.to).toBe(rowStart(state, 1));
  });
});
