import { getSchema } from "@tiptap/core";
import { history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { ChalkLeeBlankNode, ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeTypeOrder, chalkLeeTypeOrderTransaction } from "./typeOrder";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeBlankNode, ...chalkLeeStructuralExtensions
]);
let ids = 0;
const paragraph = (text = "", id = `p${ids++}`) => schema.nodes.paragraph.create({ id }, text ? schema.text(text) : undefined);
const heading = (text: string, level = 2) => schema.nodes.heading.create({ id: `h${ids++}`, level }, schema.text(text));
const options = () => schema.nodes.optionGroup.create(null, ["A", "B", "C", "D"].map(label => schema.nodes.option.create({ label }, paragraph(label))));
/** 选择 with options, 填空 with a blank, 解答 with neither; a type set on it as `typeName`. */
const question = (id: string, kind: "选择" | "填空" | "解答", attrs: Record<string, unknown> = {}) => schema.nodes.question.create({ id, number: { mode: "auto" }, ...attrs }, [
  schema.nodes.questionStem.create(null, schema.nodes.paragraph.create(null, kind === "填空" ? [schema.text(id), schema.nodes.blank.create()] : schema.text(id))),
  ...(kind === "选择" ? [options()] : [])
]);
const stateOf = (...content: ProseMirrorNode[]) => EditorState.create({ doc: schema.nodes.doc.create(null, content), plugins: [history()] });
/** The paper as a list: headings and paragraphs by their words, questions by their ids. */
const read = (doc: ProseMirrorNode) => {
  const out: string[] = [];
  doc.forEach(node => { out.push(node.type.name.startsWith("question") ? String(node.attrs.id) : node.textContent); });
  return out;
};
const sorted = (state: EditorState, course: string | null = null) => {
  let id = 0;
  const transaction = chalkLeeTypeOrderTransaction(state, course, null, [], () => `new${id++}`);
  return transaction ? state.apply(transaction) : null;
};

describe("按题型排", () => {
  it("leaves a paper whose questions already stand by type as it is", () => {
    const state = stateOf(heading("一、选择题"), question("q1", "选择"), question("q2", "选择"), heading("二、解答题"), question("q3", "解答"));
    expect(chalkLeeTypeOrder(state.doc, null)).toEqual({ types: [{ type: "选择题", count: 2 }, { type: "解答题", count: 1 }], moved: 0, added: 0 });
    expect(sorted(state)).toBeNull();
  });

  it("does not ask for headings where the questions of each type already stand together", () => {
    const state = stateOf(question("q1", "选择"), question("q2", "填空"), question("q3", "解答"));
    expect(chalkLeeTypeOrder(state.doc, null)?.moved).toBe(0);
  });

  it("moves a question set to another type to the end of that type's section", () => {
    const state = stateOf(
      heading("一、选择题"), paragraph("本题共 2 小题"), question("q1", "选择"), question("q2", "选择"), paragraph(""),
      heading("二、解答题"), question("q3", "解答"), question("q4", "选择", { typeName: "选择题" }), question("q5", "解答")
    );
    expect(chalkLeeTypeOrder(state.doc, null)).toMatchObject({ moved: 1, added: 0 });
    const next = sorted(state)!;
    expect(read(next.doc)).toEqual(["一、选择题", "本题共 2 小题", "q1", "q2", "q4", "", "二、解答题", "q3", "q5"]);
  });

  it("keeps the sections a paper has in their order, and the questions in them that its heading says more of", () => {
    const state = stateOf(
      heading("一、解答题"), question("q1", "解答"), question("q2", "解答", { typeName: "综合题" }),
      heading("二、阅读理解"), question("q3", "选择"), question("q4", "选择"),
      heading("三、选择题"), question("q5", "选择")
    );
    expect(chalkLeeTypeOrder(state.doc, null)?.moved).toBe(0);
  });

  it("takes a choice question out of the worked questions, as one put at the end of a paper from the question basket", () => {
    const state = stateOf(heading("一、选择题"), question("q1", "选择"), heading("二、填空题"), question("q2", "填空"), heading("三、解答题"), question("q3", "解答"), question("q4", "选择"));
    expect(read(sorted(state)!.doc)).toEqual(["一、选择题", "q1", "q4", "二、填空题", "q2", "三、解答题", "q3"]);
  });

  it("adds a section before the first that papers print after it, and numbers the sections again", () => {
    const state = stateOf(heading("一、填空题"), question("q1", "填空"), heading("二、解答题"), question("q2", "解答"), question("q3", "选择"));
    expect(read(sorted(state)!.doc)).toEqual(["一、选择题", "q3", "二、填空题", "q1", "三、解答题", "q2"]);
  });

  it("leaves a question a model set as 填空题 among the worked questions its heading puts it in", () => {
    const state = stateOf(heading("一、填空题"), question("q1", "填空"), heading("二、解答题"), question("q2", "解答"), question("q3", "填空", { typeName: "填空题" }));
    expect(chalkLeeTypeOrder(state.doc, null)?.moved).toBe(0);
  });

  it("keeps the types of questions under no section in the order they first came, but for those the course orders", () => {
    const typed = (id: string, typeName: string) => question(id, "解答", { typeName });
    const state = stateOf(typed("q1", "完形填空"), typed("q2", "阅读理解"), typed("q3", "阅读理解"), typed("q4", "书面表达"), typed("q5", "完形填空"));
    expect(read(sorted(state, "初中英语")!.doc)).toEqual(["一、完形填空", "q1", "q5", "二、阅读理解", "q2", "q3", "三、书面表达", "q4"]);
  });

  it("leaves worked questions and groups under no section together", () => {
    const group = schema.nodes.questionGroup.create({ id: "g1", number: { mode: "auto" } }, [
      schema.nodes.questionMaterial.create(null, paragraph("材料")),
      schema.nodes.subQuestionList.create(null, [question("s1", "解答")])
    ]);
    const state = stateOf(heading("二、非选择题"), question("q1", "解答"), group, question("q2", "解答"));
    expect(chalkLeeTypeOrder(state.doc, "高中历史")?.moved).toBe(0);
  });

  it("adds a heading for each type to a paper without sections, typed with its number", () => {
    const state = stateOf(heading("练习", 1), question("q1", "填空"), question("q2", "解答"), question("q3", "填空"), question("q4", "选择"));
    expect(chalkLeeTypeOrder(state.doc, null)).toMatchObject({ types: [{ type: "选择题", count: 1 }, { type: "填空题", count: 2 }, { type: "解答题", count: 1 }], moved: 2, added: 3 });
    const next = sorted(state)!;
    expect(read(next.doc)).toEqual(["练习", "一、选择题", "q4", "二、填空题", "q1", "q3", "三、解答题", "q2"]);
    const added = next.doc.child(1);
    expect(added.type.name).toBe("heading");
    expect(added.attrs).toMatchObject({ level: 2, id: "new0" });
  });

  it("writes a new section as the paper writes the others", () => {
    const state = stateOf(heading("一、填空题", 3), question("q1", "填空"), heading("二、解答题", 3), question("q2", "解答"), question("q3", "选择"));
    expect(sorted(state)!.doc.child(0).attrs).toMatchObject({ level: 3, id: "new0" });
  });

  it("does not type numbers into headings that number themselves", () => {
    const doc = schema.nodes.doc.create({ runtimeLayout: { boxStyles: {}, headingNumbering: { style: "chinese", fromLevel: 2 } } },
      [question("q1", "解答"), question("q2", "选择")]);
    const state = EditorState.create({ doc });
    expect(read(sorted(state)!.doc)).toEqual(["选择题", "q2", "解答题", "q1"]);
  });

  it("brings the words just before a question along, and leaves a heading below the sections in its place", () => {
    const state = stateOf(
      heading("一、选择题"), question("q1", "选择"),
      heading("二、解答题"), heading("（一）必考题", 3), question("q2", "解答"),
      paragraph("阅读下面的材料"), question("q3", "选择", { typeName: "选择题" }),
      heading("（二）选考题", 3), question("q4", "解答")
    );
    expect(read(sorted(state)!.doc)).toEqual(["一、选择题", "q1", "阅读下面的材料", "q3", "二、解答题", "（一）必考题", "q2", "（二）选考题", "q4"]);
  });

  it("moves nothing from one part of the paper to another", () => {
    const state = stateOf(
      heading("第Ⅰ卷"), heading("一、选择题"), question("q1", "选择"),
      heading("第Ⅱ卷"), heading("二、填空题"), question("q2", "填空"), heading("三、解答题"), question("q3", "解答"), question("q4", "选择")
    );
    expect(read(sorted(state)!.doc)).toEqual(["第Ⅰ卷", "一、选择题", "q1", "第Ⅱ卷", "二、选择题", "q4", "三、填空题", "q2", "四、解答题", "q3"]);
  });

  it("reads a short numbered line as a section heading", () => {
    const state = stateOf(paragraph("一、选择题：本题共 1 小题"), question("q1", "选择"), paragraph("二、解答题：本题共 2 小题"), question("q2", "解答"), question("q3", "选择"));
    expect(read(sorted(state)!.doc)).toEqual(["一、选择题：本题共 1 小题", "q1", "q3", "二、解答题：本题共 2 小题", "q2"]);
  });

  it("keeps choice questions that do not say how many are correct in one 选择题 section", () => {
    const state = stateOf(question("q1", "解答"), question("q2", "选择", { typeName: "多选题" }), question("q3", "选择"), question("q4", "选择", { typeName: "单选题" }));
    expect(read(sorted(state, "高中数学")!.doc)).toEqual(["一、选择题", "q2", "q3", "q4", "二、解答题", "q1"]);
  });

  it("reads a heading numbered as the sections are as a section whose questions stay", () => {
    const state = stateOf(heading("四、五单元练习", 1), heading("一、填一填"), question("q1", "填空"), heading("二、填数与算式谜"), question("q2", "填空"), question("q3", "解答"), question("q4", "填空"));
    expect(chalkLeeTypeOrder(state.doc, "小学数学")?.moved).toBe(0);
  });

  it("keeps a lecture in the order of its lesson", () => {
    const state = stateOf(question("q1", "解答", { category: 2 }), question("q2", "选择"));
    expect(chalkLeeTypeOrder(state.doc, null)).toBeNull();
  });

  it("still sorts a paper that sets a few of its questions apart with a kind of their own", () => {
    const state = stateOf(
      heading("一、选择题"), question("q1", "选择", { category: 2 }), question("q2", "选择"),
      heading("二、解答题"), question("q3", "解答"), question("q4", "选择")
    );
    expect(chalkLeeTypeOrder(state.doc, null)).toMatchObject({ moved: 1, added: 0 });
  });

  it("keeps a lecture with its knowledge in its lessons, and sorts a paper with a note among its questions", () => {
    const lesson = stateOf(paragraph("知识要点", "k1"), question("q1", "解答"), question("q2", "选择"));
    expect(chalkLeeTypeOrder(lesson.doc, null, null, [{ id: "k1", lastId: "k1" }])).toBeNull();
    const paper = stateOf(
      heading("一、选择题"), question("q1", "选择"), paragraph("注意", "k2"), question("q2", "选择"),
      heading("二、解答题"), question("q3", "解答"), question("q4", "选择")
    );
    expect(chalkLeeTypeOrder(paper.doc, null, null, [{ id: "k2", lastId: "k2" }])).toMatchObject({ moved: 1 });
  });

  it("is one step that a single undo takes back, with the caret still in its question", () => {
    let state = stateOf(question("q1", "解答"), question("q2", "选择"));
    let caret = 0;
    state.doc.forEach((node, at) => { if (node.attrs.id === "q1") caret = at + 3; });
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, caret)));
    const next = sorted(state)!;
    expect(next.selection.$head.node(1).attrs.id).toBe("q1");
    let undone = next;
    undo(undone, transaction => { undone = undone.apply(transaction); });
    expect(read(undone.doc)).toEqual(["q1", "q2"]);
  });
});
