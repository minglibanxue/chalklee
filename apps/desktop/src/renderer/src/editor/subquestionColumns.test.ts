import { getSchema } from "@tiptap/core";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, chalkLeeSchemaErrors, createChalkLeeArchive, readChalkLeeArchive, chalkLeeRequiredCapabilities } from "@chalklee/format";
import { patchAgentQuestions } from "../../../shared/agent/editing";
import { sanitizeChalkLeeEditorJson } from "./editing";
import { chalkLeeExtensions } from "./editorSchema";
import { findChalkLeeQuestionContext } from "./editorContext";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { chalkLeeQuestionShownLabels } from "./questionNames";
import { chalkLeeRegionStartBackspaceTransaction, deleteSupplementTransaction } from "./regionExit";
import { addSubquestionTransaction, addSupplementTransaction, subquestionAction } from "./subquestionEditing";
import { chalkLeeDeleteQuestionInTransaction } from "./extensions/questionCommands";
import { projectChalkLeeGroupSolutions } from "./groupSolutionContent";
import { chalkLeeQuestionNumbers } from "../../../shared/document/numbering";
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

describe("手动添加小题", () => {
  const plain = { ...written, attrs: { ...written.attrs, note: "提示", number: { mode: "fixed", label: "17" } },
    content: [{ ...written.content[0], content: [text("p", "已知函数。")] }, written.content[1]] };
  const add = (state: EditorState, id = "q") => applied(state, addSubquestionTransaction(state, id));
  const remove = (state: EditorState, id: string) => {
    const tr = state.tr;
    expect(chalkLeeDeleteQuestionInTransaction(state, tr, at(state, id).position)).toBe(true);
    return applied(state, tr);
  };

  it("interleaves conditions, continuing at the caret, and reopens the paper without losing any part", async () => {
    const one = add(stateOf(plain)), first = partIds(one)[0];
    const two = add(one, first), last = partIds(two)[1];
    const empty = applied(two, addSupplementTransaction(two, first));
    expect(undone(empty).doc.eq(two.doc)).toBe(true);
    expect(applied(empty, chalkLeeRegionStartBackspaceTransaction(empty)).doc.eq(two.doc)).toBe(true);
    const condition = empty.apply(empty.tr.insertText("再给一个条件。"));
    expect(deleteSupplementTransaction(condition, at(condition).position + 1)).toBeNull();
    const deleted = applied(condition, deleteSupplementTransaction(condition, condition.selection.$from.before(-1)));
    expect(deleted.doc.eq(two.doc)).toBe(true);
    expect(undone(deleted).doc.eq(condition.doc)).toBe(true);
    const three = add(condition);
    const ids = partIds(three);
    expect(ids).toEqual([first, three.selection.$from.node(-2).attrs.id, last]);
    const labels = chalkLeeQuestionShownLabels(three.doc);
    expect(ids.map(id => labels.get(id))).toEqual(["1", "2", "3"]);
    expect(chalkLeeRequiredCapabilities(saved(one))).toEqual([]);
    const file = saved(three);
    expect(chalkLeeSchemaErrors(file)).toEqual([]);
    const reopened = await readChalkLeeArchive(await createChalkLeeArchive(file));
    expect(reopened.manifest.requires).toContain("interleaved-material");
    const restored = stateOf(...reopened.document.content.content);
    expect(restored.doc.firstChild!.child(1).children.map(item => item.textContent)).toEqual(["", "再给一个条件。", "", ""]);
    const withoutParts = remove(remove(remove(three, last), first), ids[1]);
    expect(withoutParts.doc.firstChild!.type.name).toBe("question");
    expect(withoutParts.doc.firstChild!.firstChild!.textContent).toBe("已知函数。再给一个条件。");
    expect(chalkLeeRequiredCapabilities(saved(withoutParts))).toEqual([]);
  });

  it.each([["(1)", "(2)", "(3)"], ["（1）", "（2）", "（3）"]])("continues printed numbers %s, %s across added material", (first, second, third) => {
    const part = (id: string, label: string) => ({ type: "question", attrs: { id, number: { mode: "fixed", label } },
      content: [{ type: "questionStem", attrs: { id: id + "stem" }, content: [text(id + "p", "求长度。")] }] });
    const { doc } = stateOf({ type: "questionGroup", attrs: { id: "q" }, content: [
      { ...plain.content[0], type: "questionMaterial" },
      { type: "subQuestionList", attrs: { id: "list" }, content: [part("one", first), part("two", second)] }] });
    const start = EditorState.create({ doc, plugins: [history(), chalkLeeFixedNumberRunsPlugin()] });
    const empty = applied(start, addSupplementTransaction(start, "one"));
    const condition = empty.apply(empty.tr.insertText("再给一个条件。"));
    const inserted = add(condition), ids = partIds(inserted);
    expect(ids.map(id => at(inserted, id).node.attrs.number.label)).toEqual([first, second, third]);
    expect(undone(inserted).doc.eq(condition.doc)).toBe(true);
    expect(remove(inserted, ids[1]).doc.eq(condition.doc)).toBe(true);
  });

  it("moves selected whole paragraphs out of a part without changing the solution order", () => {
    const part = (id: string) => ({ type: "question", attrs: { id }, content: [
      { type: "questionStem", attrs: { id: id + "stem" }, content: [text(id + "p", "求长度。"), text(id + "more", "新增条件。")] },
      { type: "questionAnswer", attrs: { id: id + "a" }, content: [text(id + "ans", "80")] }] });
    const start = stateOf({ type: "questionGroup", attrs: { id: "q" }, content: [
      { ...plain.content[0], type: "questionMaterial" }, { type: "subQuestionList", attrs: { id: "list" }, content: [part("one"), part("two")] }] });
    const from = at(start, "one").position + 3 + at(start, "one").node.firstChild!.firstChild!.nodeSize;
    const opening = start.apply(start.tr.setSelection(TextSelection.create(start.doc, at(start, "one").position + 3, from)));
    const beforeFirst = applied(opening, addSupplementTransaction(opening, "one", true));
    expect(beforeFirst.doc.firstChild!.child(1).firstChild!.textContent).toBe("求长度。");
    expect(at(beforeFirst, "one").node.firstChild!.textContent).toBe("新增条件。");
    const selected = start.apply(start.tr.setSelection(TextSelection.create(start.doc, from, from + 5)));
    const after = applied(selected, addSupplementTransaction(selected, "one", true));
    expect(at(after, "one").node.firstChild!.textContent).toBe("求长度。");
    expect(after.doc.firstChild!.child(1).child(1).textContent).toBe("新增条件。");
    expect(undone(after).doc.eq(start.doc)).toBe(true);
    const projected = projectChalkLeeGroupSolutions(after.doc.firstChild!.toJSON());
    expect(projected.content!.filter(item => item.type === "questionSolution").map(item => item.attrs?.label)).toEqual(["(1)", "(2)"]);
    expect(saved(stateOf(projected)).content).toEqual(saved(after).content);
  });

  it("keeps the stem, metadata and common answer, inserting after the selected part without nesting", () => {
    const before = stateOf(plain), first = add(before), firstId = partIds(first)[0];
    expect(first.selection.$from.parent.type.name).toBe("paragraph");
    expect(first.selection.$from.node(-2).attrs.id).toBe(firstId);
    expect(undone(first).doc.eq(before.doc)).toBe(true);
    const second = add(first.apply(first.tr.insertText("求单调区间。"))), secondId = partIds(second)[1];
    const third = add(second, firstId), ids = partIds(third);
    expect(ids).toEqual([firstId, third.selection.$from.node(-2).attrs.id, secondId]);
    const file = saved(third), group = file.content.content[0];
    expect(chalkLeeSchemaErrors(file)).toEqual([]);
    expect(group.attrs).toMatchObject(plain.attrs);
    expect(group.content[0].content[0].content[0].text).toBe("已知函数。");
    expect(group.content[1].content[0].content[0].content[0].content[0].text).toBe("求单调区间。");
    expect(group.content[2].attrs.id).toBe("answer");
    expect(group.content[1].content.map((part: any) => part.attrs.number.mode)).toEqual(["auto", "auto", "auto"]);
    const numbered = chalkLeeQuestionNumbers(file.content.content);
    expect(ids.map(id => numbered.places.get(id))).toEqual([1, 2, 3]);
    expect(undone(third).doc.eq(second.doc)).toBe(true);
    const removed = remove(third, ids[1]);
    expect(partIds(removed)).toEqual([firstId, secondId]);
    expect(chalkLeeQuestionNumbers(saved(removed).content.content).places.get(secondId)).toBe(2);
  });

  it("leaves the parent and its own answer when deleting the last part, including summary answers", () => {
    const before = stateOf(plain), one = add(before);
    const shown = stateOf(projectChalkLeeGroupSolutions(one.doc.firstChild!.toJSON()));
    const after = remove(shown, partIds(shown)[0]);
    expect(after.doc.eq(before.doc)).toBe(true);
    expect(undone(after).doc.eq(shown.doc)).toBe(true);
  });

  it("keeps the teacher's writing on the answer lines through adding and removing the first part", () => {
    const lines = { type: "answerLines", attrs: { id: "r", spacingPt: 24 }, content: [
      { type: "answerLine", attrs: { id: "r1" }, content: [{ type: "text", text: "解：" }] }] };
    const before = stateOf({ ...plain, content: [{ ...plain.content[0], content: [...plain.content[0].content, lines] }, plain.content[1]] });
    const one = add(before);
    expect(chalkLeeSchemaErrors(saved(one))).toEqual([]);
    expect(at(one, partIds(one)[0]).node.textContent).toBe("解：");
    expect(remove(one, partIds(one)[0]).doc.eq(before.doc)).toBe(true);
  });

  it("turns written parts and empty numbered lines into editable parts only on request", () => {
    for (const source of [written, { ...plain, content: [{ ...plain.content[0], content: [text("p", "题干"), text("p1", "(1)"), text("p2", "（2）")] }] }]) {
      const before = stateOf(source), after = add(before);
      expect(subquestionAction(before.doc, 0)).toBe("split");
      expect(partIds(after)).toHaveLength(source === written ? 4 : 2);
      expect(chalkLeeSchemaErrors(saved(after))).toEqual([]);
      expect(after.selection.$from.node(-2).attrs.id).toBe(partIds(after)[0]);
      expect(undone(after).doc.eq(before.doc)).toBe(true);
    }
  });

  it("does not change choices, questions linked to blanks or groups numbered across the paper", () => {
    const choices = { ...plain, content: [plain.content[0], { type: "optionGroup", attrs: { id: "options" } }] };
    const linked = { ...plain, attrs: { ...plain.attrs, sourceBlankId: "blank" } };
    const passage = add(stateOf(plain));
    const continued = passage.apply(passage.tr.setNodeAttribute(0, "number", { mode: "continue" }));
    for (const state of [stateOf(choices), stateOf(linked), continued]) expect(addSubquestionTransaction(state, "q")).toBeNull();
    expect(addSubquestionTransaction(continued, partIds(continued)[0])).toBeNull();
  });
});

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
