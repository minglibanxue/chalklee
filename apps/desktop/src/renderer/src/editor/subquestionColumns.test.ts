import { getSchema } from "@tiptap/core";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, chalkLeeSchemaErrors } from "@chalklee/format";
import { patchAgentQuestions } from "../../../shared/agent/editing";
import { sanitizeChalkLeeEditorJson } from "./editing";
import { chalkLeeExtensions } from "./editorSchema";
import { findChalkLeeQuestionContext } from "./editorContext";
import { chalkLeeArrangedRoomsTransaction, chalkLeeRoomAt, chalkLeeRoomPreviewTransaction, chalkLeeRoomRemoveTransaction, chalkLeeRoomRestoreTransaction, chalkLeeRoomRuledTransaction, chalkLeeRoomsAlike, chalkLeeRoomsTransaction, chalkLeeSameRooms, chalkLeeSetRoomHeight } from "./questionRoom";
import { chalkLeeArrangedWith, chalkLeeStemLineKeyTransaction, chalkLeeSubquestionLayoutOf, chalkLeeSubquestionLayoutTransaction, chalkLeeSubquestionsBesideStem, chalkLeeSubquestionStemTransaction } from "./subquestionColumns";

const schema = getSchema(chalkLeeExtensions);
const date = "2026-12-24T00:00:00.000Z";
const text = (id: string, words: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text: words }] });
const written = { type: "question", attrs: { id: "q", number: { mode: "auto" }, score: 8 }, content: [
  { type: "questionStem", attrs: { id: "stem" }, content: [text("p", "计算：（1）3+4 （2）5+6 （3）7+8 （4）9-1")] },
  { type: "questionAnswer", attrs: { id: "answer" }, content: [text("a", "（1）7（2）11（3）15（4）8")] }] };
const stateOf = (...content: unknown[]) => EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", content }), plugins: [history()] });
const applied = (state: EditorState, tr: Transaction | null) => state.apply(closeHistory(tr!));
const undone = (state: EditorState) => { let next = state; undo(state, tr => { next = state.apply(tr); }); return next; };
const at = (state: EditorState, id = "q") => findChalkLeeQuestionContext(state.doc, id)!;
const arrange = (state: EditorState, columns: 1 | 2 | 3 | 4) => applied(state, chalkLeeSubquestionLayoutTransaction(state, at(state).position, columns));
const partIds = (state: EditorState) => { const ids: string[] = []; at(state).node.descendants(node => { if (node.type.name === "question") ids.push(String(node.attrs.id)); }); return ids; };
const room = (state: EditorState, id: string) => chalkLeeRoomAt(state.doc, { kind: "question", id }, "room")!;
const saved = (state: EditorState): any => ({ schemaVersion: "chalklee/0.3", id: "doc", metadata: { title: "测试", createdAt: date, updatedAt: date }, appearance: structuredClone(CHALKLEE_STANDARD_APPEARANCE), content: sanitizeChalkLeeEditorJson(state.doc.toJSON()) });

describe("小题排列", () => {
  it("makes subquestions of what is written on in a stem, in one step to undo, and saves them", () => {
    const before = stateOf(written);
    expect(chalkLeeSubquestionLayoutOf(at(before).node)).toBe("written");
    const state = arrange(before, 2), document = saved(state);
    expect(chalkLeeSubquestionLayoutOf(at(state).node)).toBe(2);
    expect(chalkLeeSchemaErrors(document)).toEqual([]);
    const list = document.content.content[0].content.find((part: any) => part.type === "subQuestionList");
    expect(list.attrs.columns).toBe(2);
    expect(list.content.map((part: any) => part.content[1].content[0].content[0].text)).toEqual(["7", "11", "15", "8"]);
    expect(undone(state).doc.eq(before.doc)).toBe(true);
  });

  it("changes only the columns once they are subquestions", () => {
    const two = arrange(stateOf(written), 2), four = arrange(two, 4), one = arrange(four, 1);
    expect(partIds(four)).toEqual(partIds(two));
    expect(saved(one).content.content[0].content[1].attrs).not.toHaveProperty("columns");
    expect(chalkLeeSubquestionLayoutTransaction(one, at(one).position, 1)).toBeNull();
  });

  it("keeps the first row on the line of the stem it was written on, until the teacher puts it below", () => {
    const beside = arrange(stateOf(written), 2), attrs = (state: EditorState) => saved(state).content.content[0].content.find((part: any) => part.type === "subQuestionList").attrs;
    expect(chalkLeeSubquestionsBesideStem(at(beside).node)).toBe(true);
    expect(attrs(beside)).toMatchObject({ columns: 2, besideStem: true });
    expect(chalkLeeSubquestionStemTransaction(beside, at(beside).position, true)).toBeNull();
    const below = applied(beside, chalkLeeSubquestionStemTransaction(beside, at(beside).position, false));
    expect(attrs(below)).not.toHaveProperty("besideStem");
    expect(chalkLeeSchemaErrors(saved(below))).toEqual([]);
    expect(undone(below).doc.eq(beside.doc)).toBe(true);
    // One under another there is no row to put beside it.
    expect(chalkLeeSubquestionsBesideStem(at(arrange(beside, 1)).node)).toBeNull();
  });

  it("goes to a line of its own on Enter after the stem, and back up on Backspace before the first", () => {
    const beside = arrange(stateOf(written), 2), start = (state: EditorState, id: string) => { let found = -1; state.doc.descendants((node, position) => { if (node.attrs.id === id) found = position + 2; }); return found; };
    const caret = (state: EditorState, position: number) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, position)));
    const material = start(beside, String(at(beside).node.child(0).attrs.id)), first = start(beside, partIds(beside)[0]) + 1;
    const after = caret(beside, material + 3), key = (state: EditorState, name: "Enter" | "Backspace", shown = true) => chalkLeeStemLineKeyTransaction(state, name, () => shown);
    const below = applied(after, key(after, "Enter"));
    expect(chalkLeeSubquestionsBesideStem(at(below).node)).toBe(false);
    expect(at(below).node.child(0).eq(at(beside).node.child(0))).toBe(true);
    expect(below.selection.from).toBe(first);
    expect(undone(below).doc.eq(beside.doc)).toBe(true);
    expect(applied(below, key(below, "Backspace")).doc.eq(beside.doc)).toBe(true);
    expect(key(caret(beside, first), "Enter")).not.toBeNull();
    // Elsewhere, and where the stem has its own line already, the keys are what they are in any text.
    expect([key(caret(beside, material + 1), "Enter"), key(after, "Enter", false), key(after, "Backspace"), key(caret(beside, first + 1), "Enter"), key(below, "Enter")]).toEqual([null, null, null, null, null]);
    const emptied = caret(below.apply(below.tr.delete(first, below.doc.resolve(first).end())), first);
    expect(key(emptied, "Backspace")).toBeNull();
  });

  it("gives subquestions side by side one height of room, dragged, ruled or taken away", () => {
    const state = arrange(stateOf(written), 2), [first, second, third, fourth] = partIds(state);
    expect(chalkLeeArrangedWith(state.doc, at(state, second).position)).toEqual([first, third, fourth]);
    const start = room(state, first), rooms = [start, ...chalkLeeRoomsAlike(state.doc, start)];
    const preview = state.apply(chalkLeeRoomsTransaction(state, rooms, (current, before) => chalkLeeRoomPreviewTransaction(current, before, 80))!);
    expect(partIds(preview).map(id => room(preview, id).totalPt)).toEqual([80, 80, 80, 80]);
    expect(preview.apply(chalkLeeRoomsTransaction(preview, rooms, chalkLeeRoomRestoreTransaction)!).doc.eq(state.doc)).toBe(true);
    const dragged = applied(state, chalkLeeSameRooms(chalkLeeSetRoomHeight(state.tr, start, 80), rooms.slice(1).map(other => other.target.id), 80, "room"));
    const ruled = applied(dragged, chalkLeeArrangedRoomsTransaction(dragged, room(dragged, third), (current, own) => chalkLeeRoomRuledTransaction(current, own, true)));
    expect(partIds(ruled).map(id => room(ruled, id).rows?.count)).toEqual([3, 3, 3, 3]);
    expect(chalkLeeSchemaErrors(saved(ruled))).toEqual([]);
    const bare = applied(ruled, chalkLeeArrangedRoomsTransaction(ruled, room(ruled, second), chalkLeeRoomRemoveTransaction));
    expect(partIds(bare).map(id => room(bare, id).totalPt)).toEqual([0, 0, 0, 0]);
    expect(undone(bare).doc.eq(ruled.doc)).toBe(true);
  });

  it("leaves the others alone where they are one under another", () => {
    const state = arrange(stateOf(written), 1);
    expect(chalkLeeRoomsAlike(state.doc, room(state, partIds(state)[0]))).toEqual([]);
  });

  it("is what ChalkLee AI sets as well", () => {
    const document = saved(stateOf(written));
    const arranged = patchAgentQuestions(document, [{ questionId: "q", patch: { subquestionColumns: 2 } }]);
    expect(arranged.content.content[0]).toMatchObject({ type: "questionGroup", attrs: { id: "q", score: 8 } });
    expect(chalkLeeSchemaErrors(arranged)).toEqual([]);
    const besideOf = (patch: object) => (patchAgentQuestions(arranged, [{ questionId: "q", patch }]).content.content[0] as any).content[1].attrs.besideStem;
    expect([besideOf({ subquestionColumns: 4 }), besideOf({ subquestionsBesideStem: false }), besideOf({ subquestionsBesideStem: true })]).toEqual([true, undefined, true]);
    expect(() => patchAgentQuestions(saved(stateOf({ ...written, content: [{ type: "questionStem", attrs: { id: "stem" }, content: [text("p", "只有一问")] }] })), [{ questionId: "q", patch: { subquestionColumns: 2 } }])).toThrow("小题");
  });
});
