import { getSchema } from "@tiptap/core";
import { history, undo } from "@tiptap/pm/history";
import { Slice } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Plugin, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeDocument, type ChalkLeeRootNode } from "@chalklee/format";
import { studentAnswerRooms } from "../../../shared/document/answerSpace";
import { chalkLeeContentForLayout, sanitizeChalkLeeEditorJson } from "./editing";
import { paperRange } from "./paperRange";
import { chalkLeeExtensions } from "./editorSchema";
import {
  ChalkLeeTransientAnswerSpaceExtension, chalkLeeAutoAnswerSpaceStyle, chalkLeeAutoAnswerSpaceStyleTransaction, chalkLeeTransientRoomsChoice, chalkLeeTransientRoomsTransaction, initialPaperWithRooms, isChalkLeeTransientRoom,
  setChalkLeeAnswerSpaceSubject, type ChalkLeeTransientRooms
} from "./transientAnswerSpace";

const schema = getSchema(chalkLeeExtensions);
const date = "2026-12-09T00:00:00.000Z";
const text = (id: string, words: string) => ({ type: "paragraph", attrs: { id }, ...(words ? { content: [{ type: "text", text: words }] } : {}) });
const worked = (id: string, words: string, answer = "f(2)=4") => ({
  type: "question", attrs: { id, number: { mode: "auto" }, typeName: "解答题" }, content: [
    { type: "questionStem", attrs: { id: `${id}_stem` }, content: [text(`${id}_p`, words)] },
    { type: "questionAnswer", attrs: { id: `${id}_answer` }, content: [text(`${id}_answer_p`, answer)] }]
});
const content = [worked("q1", "已知函数 f(x)=x²，求 f(2) 的值。"), worked("q2", "证明：三角形内角和为 180°。"), text("end", "")];
const document = { schemaVersion: "chalklee/0.3", id: "doc", metadata: { title: "测试", createdAt: date, updatedAt: date },
  appearance: structuredClone(CHALKLEE_STANDARD_APPEARANCE), content: { type: "doc", content } } as unknown as ChalkLeeDocument;
/** As the editor asks: the student's paper, the document as it would be saved. */
const rooms: ChalkLeeTransientRooms = doc => studentAnswerRooms({ ...document, content: chalkLeeContentForLayout(doc) as ChalkLeeRootNode }, { answers: false, analysis: false });

const plugins = (ChalkLeeTransientAnswerSpaceExtension.config.addProseMirrorPlugins as unknown as (this: unknown) => Plugin[]).call({});
const apply = (state: EditorState, transaction: Transaction) => state.applyTransaction(transaction).state;
/** The paper turned to the student's, with the room it gives put in, as the editor does just after. */
function studentPaper(blocks: unknown[] = content) {
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: { boxStyles: {} } }, content: blocks }), plugins: [history(), ...plugins] });
  state = apply(state, chalkLeeTransientRoomsChoice(state.tr, rooms));
  return apply(state, chalkLeeTransientRoomsTransaction(state)!);
}
const roomsIn = (state: EditorState) => {
  const found: { pos: number; rows: number; transient: boolean }[] = [];
  state.doc.descendants((node, pos) => { if (node.type.name === "answerLines") found.push({ pos, rows: node.childCount, transient: isChalkLeeTransientRoom(node) }); });
  return found;
};
const saved = (state: EditorState) => JSON.stringify(sanitizeChalkLeeEditorJson(state.doc.toJSON()));
const styles = (state: EditorState) => {
  const found: string[] = [];
  state.doc.descendants(node => { if (node.type.name === "answerLines") found.push(`${isChalkLeeTransientRoom(node) ? "auto" : "own"} ${node.attrs.style === "blank" ? "blank" : "lines"}`); });
  return found;
};
/** The paper puts its room right again, as its view does just after a change. */
const settled = (state: EditorState) => { const transaction = chalkLeeTransientRoomsTransaction(state); return transaction ? apply(state, transaction) : state; };

describe("room the student's paper gives worked questions", () => {
  it("opens a long paper with the same rooms, keeps them out of saved content and tracks a changed heading through undo", () => {
    const heading = { type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "一、解答题" }] };
    const question = { ...worked("q", "求 f(2) 的值。"), attrs: { id: "q", number: { mode: "auto" } } };
    const blocks = [heading, question, ...content];
    const doc = schema.nodeFromJSON({ type: "doc", content: blocks });
    let state = initialPaperWithRooms(doc, [history(), ...plugins], rooms, "英语");
    expect(roomsIn(state)).toEqual(roomsIn(studentPaper(blocks)));
    expect(styles(state)).toEqual(["auto lines", "auto lines", "auto lines"]);
    expect(chalkLeeTransientRoomsTransaction(state)).toBeNull();
    expect(undo(state)).toBe(false);
    expect(chalkLeeContentForLayout(state.doc)).toEqual(sanitizeChalkLeeEditorJson(doc.toJSON()));
    state = settled(apply(state, state.tr.insertText("一、选择题", 1, 1 + doc.firstChild!.content.size)));
    expect(roomsIn(state)).toHaveLength(2);
    expect(chalkLeeContentForLayout(state.doc)).toEqual(sanitizeChalkLeeEditorJson(state.doc.toJSON()));
    undo(state, transaction => { state = apply(state, transaction); });
    state = settled(state);
    expect(styles(state)).toEqual(["auto lines", "auto lines", "auto lines"]);
    expect(chalkLeeContentForLayout(state.doc)).toEqual(sanitizeChalkLeeEditorJson(doc.toJSON()));
  });

  it("is on the paper, paginated with it, but never saved or undone", () => {
    const original = EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", content }) });
    const state = studentPaper();
    expect(roomsIn(state).map(room => [room.rows, room.transient])).toEqual([[6, true], [6, true]]);
    expect(saved(state)).toBe(saved(original));
    expect(undo(state)).toBe(false);
    // Asked again with nothing changed: nothing to do.
    expect(chalkLeeTransientRoomsTransaction(state)).toBeNull();
    // The teacher's paper: gone again.
    const teacher = apply(state, chalkLeeTransientRoomsChoice(state.tr, null));
    expect(roomsIn(apply(teacher, chalkLeeTransientRoomsTransaction(teacher)!))).toEqual([]);
  });

  it("is left out of what is copied", () => {
    const state = studentPaper();
    const slice = state.doc.slice(0, state.doc.content.size);
    let copied = slice;
    state.plugins.forEach(plugin => { const transform = plugin.props.transformCopied; if (transform) copied = transform.call(plugin, copied, {} as never) as Slice; });
    expect(JSON.stringify(copied.toJSON())).not.toContain("runtimeAuto");
    expect(copied.content.childCount).toBe(slice.content.childCount);
  });

  it("becomes the question's own once the teacher writes in it, and is saved with it", () => {
    let state = studentPaper();
    const [room] = roomsIn(state);
    state = apply(state, state.tr.insertText("解：", room.pos + 2));
    expect(roomsIn(state).map(found => found.transient)).toEqual([false, true]);
    expect(saved(state)).toContain("解：");
    expect((saved(state).match(/"answerLines"/g) ?? []).length).toBe(1);
    // Undone, it is the paper's again.
    undo(state, transaction => { state = apply(state, transaction); });
    expect(roomsIn(state).map(found => found.transient)).toEqual([true, true]);
    expect(saved(state)).not.toContain("answerLines");
  });

  it("is not given again where the teacher took it away, until that is undone", () => {
    let state = studentPaper();
    const [, room] = roomsIn(state);
    const node = state.doc.nodeAt(room.pos)!;
    state = apply(state, state.tr.delete(room.pos, room.pos + node.nodeSize));
    expect(saved(state)).toContain('"answerSpace":"none"');
    expect(chalkLeeTransientRoomsTransaction(state)).toBeNull();
    expect(roomsIn(state).map(found => found.rows)).toEqual([6]);
    undo(state, transaction => { state = apply(state, transaction); });
    expect(saved(state)).not.toContain("answerSpace");
    expect(roomsIn(state).map(found => found.transient)).toEqual([true, true]);
  });

  it("follows the question when the whole question is deleted, leaving no mark", () => {
    let state = studentPaper();
    let first = { pos: 0, size: 0 };
    state.doc.forEach((node, pos) => { if (node.attrs.id === "q2") first = { pos, size: node.nodeSize }; });
    state = apply(state, state.tr.delete(first.pos, first.pos + first.size));
    expect(saved(state)).not.toContain("answerSpace");
    expect(roomsIn(state)).toHaveLength(1);
  });

  it("goes with typing into its stem, and the paper sizes it again", () => {
    let state = studentPaper();
    let end = 0;
    state.doc.descendants((node, pos) => { if (node.attrs.id === "q1_p") end = pos + node.nodeSize - 1; });
    state = apply(state, state.tr.setSelection(TextSelection.create(state.doc, end)).insertText("（1）求 f(1)；（2）求 f(3)。"));
    expect(roomsIn(state).map(found => found.transient)).toEqual([true, true]);
    const resized = chalkLeeTransientRoomsTransaction(state);
    expect(resized).not.toBeNull();
    state = apply(state, resized!);
    expect(roomsIn(state)[0].rows).toBe(10);
    expect(saved(state)).not.toContain("answerLines");
  });

  it("is drawn one way throughout: chosen on any of it, all of it follows, in one step that undoes", () => {
    let state = studentPaper();
    expect(styles(state)).toEqual(["auto blank", "auto blank"]);
    const [room] = roomsIn(state);
    state = apply(state, state.tr.setSelection(TextSelection.create(state.doc, room.pos + 2)));
    state = settled(apply(state, chalkLeeAutoAnswerSpaceStyleTransaction(state, "lines")!));
    expect(styles(state)).toEqual(["auto lines", "auto lines"]);
    expect(state.doc.attrs.runtimeLayout).toMatchObject({ answerSpaceStyle: "lines" });
    // Only its look changed: the caret is still in it, and none of it became a question's own.
    expect(state.selection.from).toBe(room.pos + 2);
    expect(saved(state)).not.toContain("answerLines");
    expect(chalkLeeAutoAnswerSpaceStyleTransaction(state, "lines")).toBeNull();
    undo(state, transaction => { state = apply(state, transaction); });
    state = settled(state);
    expect(styles(state)).toEqual(["auto blank", "auto blank"]);
    expect(state.doc.attrs.runtimeLayout).not.toHaveProperty("answerSpaceStyle");
  });

  it("is ruled like the paper's own areas, else for subjects answered in sentences", () => {
    const composition = { type: "question", attrs: { id: "q3", number: { mode: "auto" }, typeName: "书面表达" }, content: [
      { type: "questionStem", attrs: { id: "q3_stem" }, content: [text("q3_p", "以 My School 为题写一篇短文。"),
        { type: "answerLines", attrs: { id: "q3_lines" }, content: [{ type: "answerLine", attrs: { id: "q3_l1" } }] }] }] };
    expect(styles(studentPaper([...content, composition]))).toEqual(["auto lines", "auto lines", "own lines"]);
    let state = studentPaper();
    const view = { isDestroyed: false, get state() { return state; }, view: { dispatch: (transaction: Transaction) => { state = apply(state, transaction); } } };
    setChalkLeeAnswerSpaceSubject(view as never, "英语");
    expect(styles(settled(state))).toEqual(["auto lines", "auto lines"]);
    setChalkLeeAnswerSpaceSubject(view as never, "数学");
    expect(styles(settled(state))).toEqual(["auto blank", "auto blank"]);
    // Holding only part of a long paper, the editor still counts the areas of the rest.
    const whole = schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: { boxStyles: {} } }, content: [...content, composition] });
    const shown = EditorState.create({ schema, doc: paperRange(whole, 0, 2).doc });
    expect(chalkLeeAutoAnswerSpaceStyle(shown)).toBe("lines");
  });
});
