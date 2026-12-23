import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo, closeHistory } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, validateChalkLeeSemantics, type ChalkLeeRootNode } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { patchAgentQuestions } from "../../../shared/agent/editing";
import { createQuestionGroupTemplate, createQuestionTemplate, sanitizeChalkLeeEditorJson } from "./editing";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeDocumentHasQuestionNotes, chalkLeeQuestionNoteTransaction } from "./ChalkLeeQuestionNote";
import { keepChalkLeeNotesWithQuestions } from "./pagination";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions]);

function paperWithQuestion() {
  const question = createQuestionTemplate("free-response");
  question.attrs!.id = "q1";
  const document = createEmptyChalkLeeDocument("期中");
  document.content = sanitizeChalkLeeEditorJson({ type: "doc", content: [question] }) as ChalkLeeRootNode;
  return document;
}

describe("question notes", () => {
  it("keeps a note typed under a question in the saved file, undoes it with the paper and drops it when emptied", async () => {
    const document = paperWithQuestion();
    let state = EditorState.create({ schema, doc: schema.nodeFromJSON(document.content), plugins: [history()] });
    const original = state.doc;
    expect(chalkLeeDocumentHasQuestionNotes(state.doc)).toBe(false);
    for (const typed of ["3", "3 班错得多", "3 班错得多\n讲评时多讲符号 "]) {
      state = state.apply(chalkLeeQuestionNoteTransaction(state, "q1", typed)!);
    }
    state = state.apply(closeHistory(state.tr));
    expect(chalkLeeDocumentHasQuestionNotes(state.doc)).toBe(true);

    document.content = sanitizeChalkLeeEditorJson(state.doc.toJSON()) as ChalkLeeRootNode;
    const reopened = await readChalkLeeArchive(await createChalkLeeArchive(document));
    expect(validateChalkLeeSemantics(reopened.document)).toEqual([]);
    expect(reopened.document.content.content[0].attrs).toMatchObject({ note: "3 班错得多\n讲评时多讲符号 " });

    expect(undo(state, transaction => { state = state.apply(transaction); })).toBe(true);
    expect(state.doc.eq(original)).toBe(true);

    // Blank space alone is no note, in the editor as in the file.
    state = state.apply(chalkLeeQuestionNoteTransaction(state, "q1", "  ")!);
    expect(chalkLeeDocumentHasQuestionNotes(state.doc)).toBe(false);
    document.content = sanitizeChalkLeeEditorJson(state.doc.toJSON()) as ChalkLeeRootNode;
    expect(document.content.content[0].attrs).not.toHaveProperty("note");
    expect(chalkLeeQuestionNoteTransaction(state.apply(chalkLeeQuestionNoteTransaction(state, "q1", null)!), "q1", "")).toBeNull();
  });

  it("lets ChalkLee AI write and remove a whole question's note, not a subquestion's", () => {
    const group = createQuestionGroupTemplate();
    group.attrs!.id = "group";
    group.content!.find(region => region.type === "subQuestionList")!.content![0].attrs!.id = "child";
    const document = paperWithQuestion();
    document.content = sanitizeChalkLeeEditorJson({ type: "doc", content: [...document.content.content, group] as never }) as ChalkLeeRootNode;

    const noted = patchAgentQuestions(document, [{ questionId: "q1", patch: { attrs: { note: "  实验中学期中，均分 78  " } } }, { questionId: "group", patch: { attrs: { note: "完形第 3 空易错" } } }]);
    expect(noted.content.content[0].attrs).toMatchObject({ note: "实验中学期中，均分 78" });
    expect(noted.content.content[1].attrs).toMatchObject({ note: "完形第 3 空易错" });
    expect(patchAgentQuestions(noted, [{ questionId: "q1", patch: { attrs: { note: null } } }]).content.content[0].attrs).not.toHaveProperty("note");
    expect(patchAgentQuestions(noted, [{ questionId: "q1", patch: { attrs: { note: " " } } }]).content.content[0].attrs).not.toHaveProperty("note");
    expect(() => patchAgentQuestions(document, [{ questionId: "child", patch: { attrs: { note: "第 2 小题" } } }])).toThrow("小题不能单独加备注");
  });

  it("begins a section's numbers again when AI asks, leaving that alone when it changes anything else of the number", () => {
    const numbered = (number: unknown, from = paperWithQuestion()) => patchAgentQuestions(from, [{ questionId: "q1", patch: { attrs: { number: number as never } } }]);
    const numberOf = (document: ReturnType<typeof numbered>) => (document.content.content.find(block => (block.attrs as { id?: string }).id === "q1")!.attrs as { number: unknown }).number;
    const begun = numbered({ mode: "auto", start: 1 });
    expect(numberOf(begun)).toEqual({ mode: "auto", start: 1 });
    expect(numberOf(numbered({ mode: "none" }, begun))).toEqual({ mode: "none", start: 1 });
    expect(numberOf(numbered({ mode: "auto", start: null }, begun))).toEqual({ mode: "auto" });
  });

  it("lets ChalkLee AI give a whole question a title for its frame, and take it off", () => {
    const titled = patchAgentQuestions(paperWithQuestion(), [{ questionId: "q1", patch: { attrs: { title: "  整体代入  求值 " } } }]);
    expect(titled.content.content[0].attrs).toMatchObject({ title: "整体代入 求值" });
    expect(patchAgentQuestions(titled, [{ questionId: "q1", patch: { attrs: { title: "" } } }]).content.content[0].attrs).not.toHaveProperty("title");
    const long = patchAgentQuestions(paperWithQuestion(), [{ questionId: "q1", patch: { attrs: { title: "题".repeat(60) } } }]);
    expect(Array.from((long.content.content[0].attrs as { title?: string }).title ?? "")).toHaveLength(40);
  });

  it("keeps a note on the page with its question's last line", () => {
    const lines = [{ pos: 1, top: 0, bottom: 20 }, { pos: 8, top: 20, bottom: 40 }, { pos: 30, top: 70, bottom: 90 }];
    const kept = keepChalkLeeNotesWithQuestions(lines, [{ from: 0, to: 20, top: 46, bottom: 64 }]);
    expect(kept.map(line => line.bottom)).toEqual([20, 64, 90]);
    expect(lines[1].bottom).toBe(40);
  });
});
