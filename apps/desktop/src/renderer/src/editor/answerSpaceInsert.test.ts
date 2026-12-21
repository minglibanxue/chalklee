import { getSchema, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeAddAnswerSpaceTransaction } from "./answerSpaceInsert";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode,
  ...chalkLeeStructuralExtensions
]);
const paragraph = (id: string, text?: string): JSONContent => ({ type: "paragraph", attrs: { id }, ...(text ? { content: [{ type: "text", text }] } : {}) });
const stem = (id: string, ...blocks: JSONContent[]): JSONContent => ({ type: "questionStem", attrs: { id: `${id}-stem` }, content: blocks });
const question = (id: string, ...regions: JSONContent[]): JSONContent => ({ type: "question", attrs: { id, number: { mode: "auto" } }, content: regions });
const options: JSONContent = { type: "optionGroup", attrs: { id: "options" }, content: ["A", "B"].map(label => ({
  type: "option", attrs: { id: `option-${label}`, label }, content: [paragraph(`option-${label}-text`, label)] })) };
const answer: JSONContent = { type: "questionAnswer", attrs: { id: "answer" }, content: [paragraph("answer-text", "x=2")] };
const stateFor = (...content: JSONContent[]) => EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", content }) });

describe("room to write in added beside a question", () => {
  it("goes at the end of the stem, before the answer, looking like the paper's other areas, with the caret on its first row", () => {
    const state = stateFor(
      question("q1", stem("q1", paragraph("q1-text", "解方程 2x+3=7。"), { type: "answerLines", attrs: { id: "room", style: "blank" }, content: [{ type: "answerLine" }] })),
      question("q2", stem("q2", paragraph("q2-a", "已知抛物线。"), paragraph("q2-b", "(1) 求顶点；(2) 求面积。")), answer)
    );
    const next = state.apply(chalkLeeAddAnswerSpaceTransaction(state, "q2")!);
    const added = next.doc.child(1);
    expect(added.child(0).lastChild?.type.name).toBe("answerLines");
    expect(added.child(0).lastChild?.attrs.style).toBe("blank");
    expect(added.child(0).lastChild?.childCount).toBe(4);
    expect(added.child(1).type.name).toBe("questionAnswer");
    expect(next.selection.$from.parent.type.name).toBe("answerLine");
    expect(next.selection.$from.node(-1)).toBe(added.child(0).lastChild);
  });

  it("goes after a choice question's options, before its answer, where its students work it out", () => {
    const state = stateFor(question("choice", stem("choice", paragraph("choice-text", "下列计算正确的是")), options, answer));
    const next = state.apply(chalkLeeAddAnswerSpaceTransaction(state, "choice")!);
    const added = next.doc.child(0);
    expect(Array.from({ length: added.childCount }, (_, index) => added.child(index).type.name))
      .toEqual(["questionStem", "optionGroup", "answerLines", "questionAnswer"]);
    expect(added.child(2).childCount).toBe(4);
    expect(next.selection.$from.node(-1)).toBe(added.child(2));
    // It has its room now.
    expect(chalkLeeAddAnswerSpaceTransaction(next, "choice")).toBeNull();
  });

  it("is not offered to a question that already has room or lines, or to a group", () => {
    const state = stateFor(
      question("ruled", stem("ruled", paragraph("ruled-text", "写一封信。"), { type: "answerLines", attrs: { id: "lines" }, content: [{ type: "answerLine" }] })),
      question("worked", stem("worked", paragraph("worked-text", "下列说法正确的是"), { type: "answerLines", attrs: { id: "room", style: "blank" }, content: [{ type: "answerLine" }] }), options),
      { type: "questionGroup", attrs: { id: "group", number: { mode: "auto" } }, content: [
        { type: "questionMaterial", attrs: { id: "material" }, content: [paragraph("material-text", "阅读材料。")] },
        { type: "subQuestionList", attrs: { id: "list" }, content: [question("sub", stem("sub", paragraph("sub-text", "概括主要内容。")))] }
      ] }
    );
    expect(["ruled", "worked", "group"].map(id => chalkLeeAddAnswerSpaceTransaction(state, id))).toEqual([null, null, null]);
    // A group's subquestions are written out one by one, each with room of its own.
    expect(chalkLeeAddAnswerSpaceTransaction(state, "sub")).not.toBeNull();
  });
});
