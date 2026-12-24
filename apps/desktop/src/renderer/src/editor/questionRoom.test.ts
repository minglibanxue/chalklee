import { getSchema } from "@tiptap/core";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import { EditorState, type Plugin, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, chalkLeeSchemaErrors, type ChalkLeeDocument, type ChalkLeeRootNode } from "@chalklee/format";
import { studentAnswerRooms } from "../../../shared/document/answerSpace";
import { chalkLeeContentForLayout, sanitizeChalkLeeEditorJson } from "./editing";
import { chalkLeeExtensions } from "./editorSchema";
import {
  chalkLeeAddRoomTransaction, chalkLeePreviousRoomPt, chalkLeeQuestionOffersRoom, chalkLeeRoomAt, chalkLeeRoomDefaultTransaction, chalkLeeRoomFillTransaction, chalkLeeRoomPreviewTransaction,
  chalkLeeRoomRemoveTransaction, chalkLeeRoomRestoreTransaction, chalkLeeRoomRowsTransaction, chalkLeeRoomRuledTransaction, chalkLeeRoomsBackTransaction, chalkLeeRoomsBefore, chalkLeeRoomSpacingTransaction, chalkLeeSameRooms,
  chalkLeeSectionQuestionIds, chalkLeeSetRoomHeight, type ChalkLeeRoom
} from "./questionRoom";
import { chalkLeeRoomGapFill } from "./questionRoomStyle";
import { ChalkLeeTransientAnswerSpaceExtension, chalkLeeTransientRoomsChoice, chalkLeeTransientRoomsTransaction, type ChalkLeeTransientRooms } from "./transientAnswerSpace";
import type { QuestionRoomView } from "../../../shared/document/questionRoom";

const schema = getSchema(chalkLeeExtensions);
const date = "2026-12-24T00:00:00.000Z";
const text = (id: string, words = "") => ({ type: "paragraph", attrs: { id }, ...(words ? { content: [{ type: "text", text: words }] } : {}) });
const line = (words = "") => ({ type: "answerLine", ...(words ? { content: [{ type: "text", text: words }] } : {}) });
const lines = (count: number, attrs = {}, first = "") => ({ type: "answerLines", attrs: { id: "lines", ...attrs }, content: Array.from({ length: count }, (_, index) => line(index ? "" : first)) });
const question = (id: string, attrs = {}, ...more: unknown[]) => ({ type: "question", attrs: { id, number: { mode: "auto" }, ...attrs }, content: [
  { type: "questionStem", attrs: { id: `${id}_stem` }, content: [text(`${id}_p`, "下列说法正确的是"), ...more] }] });
const heading = (id: string) => ({ type: "heading", attrs: { id, level: 2 }, content: [{ type: "text", text: id }] });
const worked = (id: string) => question(id, { typeName: "解答题" });
const stateOf = (...content: unknown[]) => EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", content }), plugins: [history()] });
const roomAt = (state: EditorState, id = "q", view: QuestionRoomView = "room") => chalkLeeRoomAt(state.doc, { kind: "question", id }, view)!;
const shape = (room: ChalkLeeRoom) => [room.rows ? `${room.rows.count}${room.rows.fill ? " fill" : room.rows.ruled ? " ruled" : " blank"}` : "none", room.blankPt];
const drag = (state: EditorState, pt: number, view: QuestionRoomView = "room") => state.apply(closeHistory(chalkLeeSetRoomHeight(state.tr, roomAt(state, "q", view), pt)));
const undone = (state: EditorState) => { let next = state; undo(state, tr => { next = state.apply(tr); }); return next; };

/** The student's paper, on which worked questions are given room by themselves. */
function studentPaper(...content: unknown[]) {
  const document = { schemaVersion: "chalklee/0.3", id: "doc", metadata: { title: "测试", createdAt: date, updatedAt: date }, appearance: structuredClone(CHALKLEE_STANDARD_APPEARANCE) };
  const rooms: ChalkLeeTransientRooms = doc => studentAnswerRooms({ ...document, content: chalkLeeContentForLayout(doc) as ChalkLeeRootNode } as unknown as ChalkLeeDocument, { answers: false, analysis: false });
  const plugins = (ChalkLeeTransientAnswerSpaceExtension.config.addProseMirrorPlugins as unknown as (this: unknown) => Plugin[]).call({});
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: { boxStyles: {} } }, content }), plugins: [history(), ...plugins] });
  return settled(state.applyTransaction(chalkLeeTransientRoomsChoice(state.tr, rooms)).state);
}
const applied = (state: EditorState, tr: Transaction | null) => settled(state.applyTransaction(tr!).state);
function settled(state: EditorState): EditorState {
  const tr = chalkLeeTransientRoomsTransaction(state);
  return tr ? state.applyTransaction(tr).state : state;
}
const saved = (state: EditorState) => JSON.stringify(sanitizeChalkLeeEditorJson(state.doc.toJSON()));

describe("dragging the room under a question", () => {
  it("leaves blank height under any question, in one step to undo, and none once dragged to nothing", () => {
    let state = drag(stateOf(question("q")), 80);
    expect(shape(roomAt(state))).toEqual(["none", 80]);
    expect(roomAt(undone(state)).totalPt).toBe(0);
    state = drag(state, 0);
    expect(state.doc.child(0).attrs.roomPt).toBeNull();
  });

  it("follows the height with lines that fill it, and takes up blank before lines whose number was chosen", () => {
    let state = drag(stateOf(question("q", {}, lines(4, { fill: true }))), 200);
    expect(shape(roomAt(state))).toEqual(["8 fill", 0]);
    state = drag(state, 52);
    expect(shape(roomAt(state))).toEqual(["2 fill", 0]);

    state = drag(stateOf(question("q", {}, lines(4))), 180);
    expect(shape(roomAt(state))).toEqual(["4 ruled", 80]);
    state = drag(state, 110);
    expect(shape(roomAt(state))).toEqual(["4 ruled", 10]);
    state = drag(state, 60);
    expect(shape(roomAt(state))).toEqual(["2 ruled", 8]);
  });

  it("never takes away a line with words on it", () => {
    const state = drag(stateOf(question("q", {}, lines(4, { fill: true }, "Dear Chris,"))), 0);
    expect(shape(roomAt(state))).toEqual(["1 fill", 0]);
    expect(state.doc.textContent).toContain("Dear Chris,");
  });

  it("shows each frame of a drag without an edit to undo, and puts everything back", () => {
    for (const content of [question("q"), question("q", { roomPt: 40 }, lines(3)), question("q", {}, lines(5, { fill: true }))]) {
      const before = stateOf(content), room = roomAt(before);
      let state = before;
      for (const height of [150, 40, 0, 90, 300, 0]) {
        const tr = chalkLeeRoomPreviewTransaction(state, room, height);
        if (!tr) continue;
        expect(tr.getMeta("addToHistory")).toBe(false);
        state = state.apply(tr);
      }
      const restore = chalkLeeRoomRestoreTransaction(state, room);
      if (restore) state = state.apply(restore);
      expect(state.doc.toJSON()).toEqual(before.doc.toJSON());
    }
  });

  it("makes room the paper gave the question's own, and gives it again when put back", () => {
    let state = studentPaper(worked("q"), text("end"));
    const given = roomAt(state);
    expect(given.rows?.auto).toBe(true);
    const unsaved = saved(state);
    state = applied(state, chalkLeeSetRoomHeight(state.tr, given, given.totalPt + 72));
    expect(roomAt(state).rows?.auto).toBe(false);
    expect(roomAt(state).totalPt).toBeCloseTo(given.totalPt + 72, 0);
    expect(saved(state)).not.toBe(unsaved);
    state = applied(state, chalkLeeRoomDefaultTransaction(state, roomAt(state)));
    expect(roomAt(state).rows?.auto).toBe(true);
    expect(roomAt(state).totalPt).toBe(given.totalPt);
    expect(saved(state)).toBe(unsaved);
  });

  it("does not give a question its room back once dragged to nothing, even between frames", () => {
    let state = studentPaper(worked("q"), text("end"));
    const given = roomAt(state);
    state = applied(state, chalkLeeRoomPreviewTransaction(state, given, 0));
    expect(roomAt(state).rows).toBeNull();
    state = applied(state, chalkLeeRoomPreviewTransaction(state, given, 100));
    expect(roomAt(state).totalPt).toBeGreaterThan(0);
    state = applied(state, chalkLeeRoomRestoreTransaction(state, given));
    expect(roomAt(state).rows?.auto).toBe(true);
    state = applied(state, chalkLeeSetRoomHeight(state.tr, roomAt(state), 0));
    expect(roomAt(state).totalPt).toBe(0);
    expect(state.doc.child(0).attrs.answerSpace).toBe("none");
  });

  it("keeps room left on the teacher's paper at least as high on the students', without adding to more", () => {
    const state = drag(stateOf(question("q")), 90, "solved");
    expect(state.doc.child(0).attrs).toMatchObject({ roomPt: null, solvedRoomPt: 90 });
    expect(roomAt(state).totalPt).toBe(90);
    const ruled = drag(stateOf(question("q", {}, lines(8))), 90, "solved");
    expect(shape(roomAt(ruled))).toEqual(["8 ruled", 0]);
    // Taken away for students only, the teacher's stays.
    const without = drag(state, 0);
    expect(roomAt(without).totalPt).toBe(0);
    expect(roomAt(without, "q", "solved").totalPt).toBe(90);
  });
});

describe("the tools beside a room", () => {
  it("draws lines over the whole room, fewer when asked with the rest left blank, and over all of it again", () => {
    let state = drag(stateOf(question("q")), 200);
    state = state.apply(chalkLeeRoomRuledTransaction(state, roomAt(state), true)!);
    expect(shape(roomAt(state))).toEqual(["8 fill", 0]);
    state = state.apply(chalkLeeRoomRowsTransaction(state, roomAt(state), -1)!);
    state = state.apply(chalkLeeRoomRowsTransaction(state, roomAt(state), -1)!);
    expect(shape(roomAt(state))).toEqual(["6 ruled", 48]);
    state = drag(state, 250);
    expect(shape(roomAt(state))).toEqual(["6 ruled", 102]);
    state = state.apply(chalkLeeRoomFillTransaction(state, roomAt(state))!);
    expect(shape(roomAt(state))).toEqual(["10 fill", 0]);
    state = state.apply(chalkLeeRoomSpacingTransaction(state, roomAt(state), 1)!);
    expect(roomAt(state).rows).toMatchObject({ spacingPt: 28, count: 8, fill: true });
    state = state.apply(chalkLeeRoomRuledTransaction(state, roomAt(state), false)!);
    expect(shape(roomAt(state))).toEqual(["8 blank", 0]);
  });

  it("takes the room away and offers it again", () => {
    let state = drag(stateOf(question("q", {}, lines(3))), 200);
    expect(chalkLeeQuestionOffersRoom(state.doc, "q", "room")).toBe(false);
    state = state.apply(chalkLeeRoomRemoveTransaction(state, roomAt(state))!);
    expect(roomAt(state).totalPt).toBe(0);
    expect(chalkLeeQuestionOffersRoom(state.doc, "q", "room")).toBe(true);
    state = state.apply(chalkLeeAddRoomTransaction(state, "q", "room")!);
    expect(roomAt(state).totalPt).toBeGreaterThan(0);
  });

  it("adds ruled room where the paper's is ruled, but blank under options", () => {
    const options = { type: "optionGroup", attrs: { id: "o" }, content: ["A", "B"].map(label => ({ type: "option", attrs: { id: `o${label}`, label }, content: [text(`o${label}p`, label)] })) };
    const choice = question("c");
    let state = stateOf(question("essay", {}, lines(6)), question("q"), { ...choice, content: [...choice.content, options] });
    for (const id of ["q", "c"]) state = state.apply(chalkLeeAddRoomTransaction(state, id, "room")!);
    expect(shape(roomAt(state, "q"))).toEqual(["3 fill", 0]);
    expect(shape(roomAt(state, "c"))).toEqual(["none", 96]);
  });

  it("gives a section's questions, or those ticked, the same height, and lines a drag up with the last", () => {
    let state = stateOf(heading("一"), question("a"), question("q"), question("b", {}, lines(2, { fill: true })), heading("二"), question("c"));
    expect(chalkLeeSectionQuestionIds(state.doc, "q")).toEqual(["a", "b"]);
    state = state.apply(chalkLeeSameRooms(state.tr, ["a", "b", "q"], 124, "room"));
    expect(["a", "q", "b", "c"].map(id => roomAt(state, id).totalPt)).toEqual([124, 124, 124, 0]);
    expect(chalkLeePreviousRoomPt(state.doc, "q", "room")).toBe(124);
    expect(chalkLeePreviousRoomPt(state.doc, "a", "room")).toBeNull();
  });
});

describe("room kept and paged", () => {
  it("is written to the file as the question's own, valid by the schema", () => {
    let state = drag(stateOf(question("q"), text("end")), 80);
    state = state.apply(chalkLeeRoomRuledTransaction(state, roomAt(state), true)!);
    state = drag(state, 80, "solved");
    const content = sanitizeChalkLeeEditorJson(state.doc.toJSON()) as unknown as ChalkLeeRootNode;
    const document = { schemaVersion: "chalklee/0.3", id: "doc", metadata: { title: "测试", createdAt: date, updatedAt: date }, appearance: structuredClone(CHALKLEE_STANDARD_APPEARANCE), content } as unknown as ChalkLeeDocument;
    expect(chalkLeeSchemaErrors(document)).toEqual([]);
    expect(JSON.stringify(content)).toContain('"solvedRoomPt":80');
    expect(JSON.stringify(content)).toContain('"fill":true');
    expect(schema.nodeFromJSON(content).child(0).attrs.solvedRoomPt).toBe(80);
  });

  it("undoes one drag after another, also where the second takes away the rows the paper gave", () => {
    const start = studentPaper(worked("q"));
    const rows = roomAt(start).rows!.count;
    const dragged = (state: EditorState, ...heights: number[]) => {
      const room = roomAt(state), before = chalkLeeRoomsBefore(state, [room]);
      let next = state;
      for (const pt of heights) {
        const preview = chalkLeeRoomPreviewTransaction(next, room, pt);
        if (preview) next = next.applyTransaction(preview).state;
      }
      const back = chalkLeeRoomsBackTransaction(next, before);
      if (back) next = next.applyTransaction(back).state;
      expect(next.doc.eq(state.doc)).toBe(true);
      return applied(next, closeHistory(chalkLeeSetRoomHeight(next.tr, roomAt(next), heights.at(-1)!)));
    };
    const first = dragged(start, 150, 100), second = dragged(first, 60, 0);
    expect(shape(roomAt(second))).toEqual(["none", 0]);
    const once = settled(undone(second)), twice = settled(undone(once));
    expect(shape(roomAt(once))).toEqual(shape(roomAt(first)));
    expect(shape(roomAt(twice))).toEqual(shape(roomAt(start)));
    expect(roomAt(twice).rows!.count).toBe(rows);
  });

  it("keeps an edit made elsewhere while the room was dragged", () => {
    const start = studentPaper(worked("q"), question("next")), room = roomAt(start), before = chalkLeeRoomsBefore(start, [room]);
    let state = start.applyTransaction(chalkLeeRoomPreviewTransaction(start, room, 0)!).state;
    state = state.applyTransaction(state.tr.setNodeAttribute(state.doc.child(0).nodeSize, "roomPt", 40)).state;
    state = state.applyTransaction(chalkLeeRoomsBackTransaction(state, before)!).state;
    expect(shape(roomAt(state))).toEqual(shape(room));
    expect(roomAt(state, "next").blankPt).toBe(40);
    expect(roomAt(undone(state), "next").blankPt).toBe(0);
  });

  it("draws back at the foot of a page only what the room runs past it", () => {
    const state = stateOf(question("q", { roomPt: 90 }), question("next"));
    const pos = state.doc.child(0).nodeSize;
    expect(chalkLeeRoomGapFill(state.doc, { pos, fillPx: 30 }, 60, "room")).toEqual({ fillPx: 30 });
    expect(chalkLeeRoomGapFill(state.doc, { pos, fillPx: -100 }, 60, "room")).toEqual({ fillPx: -52, roomOverflow: { from: 0, to: pos, px: 48 } });
    expect(chalkLeeRoomGapFill(state.doc, { pos, fillPx: -300 }, 60, "room")).toMatchObject({ roomOverflow: { px: 120 } });
    expect(chalkLeeRoomGapFill(state.doc, { pos, fillPx: -100 }, 60, "off")).toEqual({ fillPx: -52 });
    // A frame printed around the room closes on the page, not in its margin.
    const framed = stateOf(question("q", { roomPt: 90, runtimeClassFrame: { name: "box.default" } }), question("next"));
    expect(chalkLeeRoomGapFill(framed.doc, { pos, fillPx: 30 }, 60, "room")).toEqual({ fillPx: 30 });
    expect(chalkLeeRoomGapFill(framed.doc, { pos, fillPx: -100 }, 60, "room")).toMatchObject({ fillPx: 0, roomOverflow: { from: 0, to: pos, px: 100 } });
    expect(chalkLeeRoomGapFill(framed.doc, { pos, fillPx: -140 }, 60, "room")).toMatchObject({ fillPx: -20, roomOverflow: { px: 120 } });
    // What a group's last subquestion leaves ends the group's frame as well.
    const group = stateOf({ type: "questionGroup", attrs: { id: "g", roomPt: 30, runtimeClassFrame: { name: "box.default" } }, content: [
      { type: "questionMaterial", content: [{ type: "paragraph" }] }, { type: "subQuestionList", content: [question("a", { roomPt: 300 }), question("b", { roomPt: 60 })] }] }, question("next"));
    const after = group.doc.child(0).nodeSize;
    expect(chalkLeeRoomGapFill(group.doc, { pos: after, fillPx: -100 }, 60, "room")).toEqual({ fillPx: 0, roomOverflow: { from: 0, to: after, px: 100 } });
    expect(chalkLeeRoomGapFill(group.doc, { pos: after, fillPx: -150 }, 60, "room")).toMatchObject({ fillPx: -30, roomOverflow: { px: 120 } });
  });
});
