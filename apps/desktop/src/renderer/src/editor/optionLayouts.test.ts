import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeOptionLayoutIn, chalkLeeOptionLayoutTransaction, chalkLeeQuestionOptionLayoutOf, chalkLeeQuestionOptionLayoutTransaction } from "./optionLayouts";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions]);
const line = (id: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text: id }] });
const choices = (id: string, layout?: string) => ({ type: "optionGroup", attrs: { id, ...layout ? { layout } : {} }, content: ["A", "B"].map(label => ({ type: "option", attrs: { id: `${id}_${label}`, label }, content: [line(`${id}_${label}_p`)] })) });
const question = (id: string, category: number | null, layout?: string) => ({ type: "question", attrs: { id, category }, content: [{ type: "questionStem", attrs: { id: `${id}_s` }, content: [line(`${id}_p`)] }, choices(`${id}_o`, layout)] });
const group = { type: "questionGroup", attrs: { id: "g", category: 2 }, content: [
  { type: "questionMaterial", attrs: { id: "g_m" }, content: [line("g_p")] }, { type: "subQuestionList", attrs: { id: "g_l" }, content: [question("g1", null, "inline")] }
] };
const paper = () => EditorState.create({ doc: schema.nodeFromJSON({ type: "doc", content: [question("a", null), question("b", 2, "two-column"), group] }), plugins: [history()] });
const layouts = (state: EditorState) => {
  const found: Record<string, string> = {};
  state.doc.descendants(node => { if (node.type.name === "optionGroup") found[node.attrs.id] = node.attrs.layout; });
  return found;
};

describe("选项排列 for many questions at once", () => {
  it("reads what the options have in common, whole, by kind and by question", () => {
    const { doc } = paper();
    expect([{}, { category: 1 }, { category: 2 }, { category: 3 }, { id: "g" }, { id: "b" }].map(scope => chalkLeeOptionLayoutIn(doc, scope))).toEqual(["mixed", "auto", "mixed", null, "inline", "two-column"]);
  });

  it("lays out one kind's, the parts of its questions with them, and is undone in one step", () => {
    const before = paper();
    let state = before.apply(chalkLeeOptionLayoutTransaction(before, { category: 2 }, "four-column")!);
    expect(layouts(state)).toEqual({ a_o: "auto", b_o: "four-column", g1_o: "four-column" });
    expect(chalkLeeOptionLayoutTransaction(state, { category: 2 }, "four-column")).toBeNull();
    expect(undo(state, transaction => { state = state.apply(transaction); })).toBe(true);
    expect(state.doc.eq(before.doc)).toBe(true);
  });

  it("lays out every question's, and nothing for a way there is none of", () => {
    const before = paper();
    expect(layouts(before.apply(chalkLeeOptionLayoutTransaction(before, {}, "one-column")!))).toEqual({ a_o: "one-column", b_o: "one-column", g1_o: "one-column" });
    expect(chalkLeeOptionLayoutTransaction(before, {}, "five-column")).toBeNull();
  });
});

describe("选项排列 on a question's own bar", () => {
  const at = (state: EditorState, id: string) => { let found = -1; state.doc.descendants((node, position) => { if (node.attrs.id === id) found = position; }); return found; };
  const pair = { ...group, content: [group.content[0], { ...group.content[1], content: [question("g1", null, "inline"), question("g2", null)] }] };
  const paired = () => EditorState.create({ doc: schema.nodeFromJSON({ type: "doc", content: [question("a", null), pair] }), plugins: [history()] });

  it("changes a subquestion alone, or all of them from their group, and leaves the other questions", () => {
    let state = paired();
    expect(chalkLeeQuestionOptionLayoutOf(state.doc.nodeAt(at(state, "g"))!)).toBe("mixed");
    state = state.apply(chalkLeeQuestionOptionLayoutTransaction(state, at(state, "g2"), "two-column")!);
    expect(layouts(state)).toEqual({ a_o: "auto", g1_o: "inline", g2_o: "two-column" });
    const before = state = paired();
    state = state.apply(chalkLeeQuestionOptionLayoutTransaction(state, at(state, "g"), "four-column")!);
    expect(layouts(state)).toEqual({ a_o: "auto", g1_o: "four-column", g2_o: "four-column" });
    expect(chalkLeeQuestionOptionLayoutOf(state.doc.nodeAt(at(state, "g"))!)).toBe("four-column");
    expect(chalkLeeQuestionOptionLayoutTransaction(state, at(state, "g"), "four-column")).toBeNull();
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(before.doc)).toBe(true);
  });

  it("is not offered where there are no options", () => {
    const empty = schema.nodeFromJSON({ type: "question", attrs: { id: "e" }, content: [{ type: "questionStem", attrs: { id: "e_s" }, content: [line("e_p")] }, { type: "optionGroup", attrs: { id: "e_o" } }] });
    expect(chalkLeeQuestionOptionLayoutOf(empty)).toBeNull();
  });
});
