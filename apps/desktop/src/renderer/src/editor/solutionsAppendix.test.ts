import { getSchema } from "@tiptap/core";
import { Slice } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Plugin, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeDocument, type ChalkLeeRootNode } from "@chalklee/format";
import { outputSolutionEntries, outputSolutionsTitle } from "../../../shared/document/output";
import { sanitizeChalkLeeEditorJson } from "./editing";
import { chalkLeeExtensions } from "./editorSchema";
import { CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID, ChalkLeeSolutionsAppendixExtension, chalkLeeSolutionsAppendixChoice, chalkLeeSolutionsAppendixTransaction, type ChalkLeeSolutionsAppendixSource } from "./solutionsAppendix";
import { buildChalkLeeOutline } from "./outline";

const schema = getSchema(chalkLeeExtensions);
const date = "2026-12-09T00:00:00.000Z";
const text = (id: string, words: string) => ({ type: "paragraph", attrs: { id }, ...(words ? { content: [{ type: "text", text: words }] } : {}) });
const region = (type: string, id: string, words: string) => ({ type, attrs: { id }, content: [text(`${id}_p`, words)] });
const question = (id: string, words: string, answer: string | null, analysis: string | null) => ({
  type: "question", attrs: { id, number: { mode: "auto" } }, content: [
    region("questionStem", `${id}_stem`, words),
    ...answer === null ? [] : [region("questionAnswer", `${id}_answer`, answer)],
    ...analysis === null ? [] : [region("questionAnalysis", `${id}_analysis`, analysis)]]
});
const content = [
  { type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "一、解答题" }] },
  question("q1", "求 f(2) 的值。", "4", "代入得 4。"), question("q2", "化简。", null, null), question("q3", "证明。", "略", null), text("end", "")
];
const document = { schemaVersion: "chalklee/0.3", id: "doc", metadata: { title: "测试", createdAt: date, updatedAt: date },
  appearance: structuredClone(CHALKLEE_STANDARD_APPEARANCE), content: { type: "doc", content } } as unknown as ChalkLeeDocument;
const source = (answers = true, analysis = true): ChalkLeeSolutionsAppendixSource => doc => {
  const options = { solutionPlacement: "end" as const, answers, analysis };
  const current = { ...document, content: sanitizeChalkLeeEditorJson(doc.toJSON()) as ChalkLeeRootNode };
  return { title: outputSolutionsTitle(options), answers, analysis,
    entries: outputSolutionEntries(current, options).map(({ question, label, section }) => ({ questionId: question.attrs.id, label, section })) };
};

const plugins = (ChalkLeeSolutionsAppendixExtension.config.addProseMirrorPlugins as unknown as (this: unknown) => Plugin[]).call({});
const apply = (state: EditorState, transaction: Transaction) => state.applyTransaction(transaction).state;
function collected(choice = source()) {
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", content }), plugins });
  state = apply(state, chalkLeeSolutionsAppendixChoice(state.tr, choice));
  return apply(state, chalkLeeSolutionsAppendixTransaction(state)!);
}
const saved = (state: EditorState) => JSON.stringify(sanitizeChalkLeeEditorJson(state.doc.toJSON()));
const appendix = (state: EditorState) => state.doc.lastChild!;

describe("solutions collected at the end of the paper", () => {
  it("collects solutions kept under individual subquestions without moving them in the original group", () => {
    const group = { type: "questionGroup", attrs: { id: "group", number: { mode: "auto" } }, content: [
      region("questionMaterial", "prompt", "解下列方程。"),
      { type: "subQuestionList", attrs: { id: "list", columns: 2 }, content: [
        question("first", "2x + 3 = 7", "x = 2", "两边减去 3。"),
        question("second", "3x - 5 = 10", "x = 5", "两边加上 5。")
      ] }
    ] };
    const doc = schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: { subquestionSolutions: "each" } }, content: [group] });
    const original = EditorState.create({ schema, doc, plugins });
    for (const [answers, analysis] of [[true, true], [true, false], [false, true]]) {
      const selected = apply(original, chalkLeeSolutionsAppendixChoice(original.tr, source(answers, analysis)));
      const result = apply(selected, chalkLeeSolutionsAppendixTransaction(selected)!);
      const parts = appendix(result).child(0).children;
      expect(parts.map(part => [part.attrs.questionId, part.textContent])).toEqual([
        ...(answers ? [["first", "x = 2"], ["second", "x = 5"]] : []),
        ...(analysis ? [["first", "两边减去 3。"], ["second", "两边加上 5。"]] : [])
      ]);
      expect(saved(result)).toEqual(saved(original));
      expect(result.doc.child(0).eq(doc.child(0))).toBe(true);
      expect(chalkLeeSolutionsAppendixTransaction(result)).toBeNull();
    }
  });

  it("follow everything else after a page break, each question's under its number, and are never saved", () => {
    const original = EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", content }) });
    const state = collected();
    const last = appendix(state), before = state.doc.child(state.doc.childCount - 2);
    expect(last.type.name).toBe("outputAppendix");
    expect(last.attrs.title).toBe("参考答案与解析");
    expect(before.type.name).toBe("pageBreak");
    expect(last.childCount).toBe(2);
    expect([last.child(0).attrs.label, last.child(0).attrs.section, last.child(1).attrs.section]).toEqual(["第 1 题", "一、解答题", null]);
    expect(last.child(0).textContent).toBe("4代入得 4。");
    // Copies with ids of their own.
    expect(JSON.stringify(last.toJSON())).not.toContain('"q1_answer"');
    expect(saved(state)).toBe(saved(original));
    expect(chalkLeeSolutionsAppendixTransaction(state)).toBeNull();
  });

  it("leave out what the paper does not print, and go when the paper shows them under the questions", () => {
    const answersOnly = collected(source(true, false));
    expect(appendix(answersOnly).textContent).toBe("4略");
    const state = apply(answersOnly, chalkLeeSolutionsAppendixChoice(answersOnly.tr, null));
    const removed = apply(state, chalkLeeSolutionsAppendixTransaction(state)!);
    expect(removed.doc.eq(EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", content }) }).doc)).toBe(true);
  });

  it("cannot be edited in part, follow the solutions as they change and stay at the end", () => {
    let state = collected();
    const inside = state.doc.content.size - 4;
    const typed = state.tr.insertText("x", inside);
    expect(state.applyTransaction(typed).state).toBe(state);
    // An answer changed under its question: the end of the paper follows.
    let at = 0;
    state.doc.descendants((node, pos) => { if (node.attrs.id === "q3_answer_p") at = pos + 1; });
    state = apply(state, state.tr.insertText("证", at));
    // Something added after them: they move to the end again.
    state = apply(state, state.tr.insert(state.doc.content.size, schema.nodes.paragraph.create({ id: "after" }, schema.text("后来"))));
    state = apply(state, chalkLeeSolutionsAppendixTransaction(state)!);
    expect(appendix(state).type.name).toBe("outputAppendix");
    expect(appendix(state).child(1).textContent).toBe("证略");
    expect(saved(state)).toContain("后来");
  });

  it("keep the caret out, and give only their words when copied", () => {
    let state = collected();
    state = apply(state, state.tr.setSelection(TextSelection.create(state.doc, state.doc.content.size - 3)));
    expect(state.selection.from).toBeLessThan(state.doc.content.size - appendix(state).nodeSize);
    let copiedSlice = state.doc.slice(0, state.doc.content.size);
    state.plugins.forEach(plugin => { const transform = plugin.props.transformCopied; if (transform) copiedSlice = transform.call(plugin, copiedSlice, {} as never) as Slice; });
    const json = JSON.stringify(copiedSlice.toJSON());
    expect(json).not.toContain("outputAppendix");
    expect(json).not.toContain("runtimeAuto");
  });

  it("appears at the end of the document outline for quick navigation", () => {
    const state = collected();
    const outline = buildChalkLeeOutline(state.doc);
    expect(outline.at(-1)).toMatchObject({ id: CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID, label: "参考答案与解析", level: 1, kind: "heading", target: CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID });
  });
});
