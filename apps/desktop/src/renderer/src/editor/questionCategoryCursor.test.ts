import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, redo, undo } from "@tiptap/pm/history";
import { EditorState, Selection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import {
  chalkLeeCategoryCursor, chalkLeeCategoryFromHeading, chalkLeeCategoryStampTransaction, chalkLeeQuestionCategoryCursorPlugin
} from "./questionCategoryCursor";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words));
const heading = (id: string, words: string) => schema.nodes.heading.create({ id, level: 2 }, schema.text(words));
const question = (id: string, category?: number) => schema.nodes.question.create(
  { id, number: { mode: "auto" }, ...(category ? { category } : {}) },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, text(`${id}_body`, `第 ${id} 题`))
);
/** The classes these handouts number apart, by what they print: 二类 例 and 三类 练习 as every document has them. */
const KIND: Record<string, number> = { 例: 2, 练习: 3, 作业: 4, 跟踪训练: 7 };
/** A handout with 例、练习 and a 四类 printing 作业, or the classes given. */
const doc = (content: Parameters<typeof schema.nodes.doc.create>[1], listed = ["例", "练习", "作业"]) => schema.nodes.doc.create({
  runtimeLayout: { styles: { version: 1, paragraphs: {}, categories: Object.fromEntries(listed.filter(name => KIND[name] > 3).map(name => [KIND[name], { label: name }])) } }
}, content);
const stateOf = (document: ReturnType<typeof doc>) => EditorState.create({
  doc: document, selection: Selection.atStart(document), plugins: [chalkLeeQuestionCategoryCursorPlugin()]
});
/** 一段内容的末尾，也就是往里再写一道题的位置。 */
const end = (document: ReturnType<typeof doc>) => document.content.size;
const categories = (document: ReturnType<typeof doc>) => {
  const found: unknown[] = [];
  document.descendants(node => { if (node.type.name === "question" || node.type.name === "questionGroup") found.push(node.attrs.category); });
  return found;
};

describe("a new question's kind", () => {
  it("is the kind the section's heading says", () => {
    // Every document has 二类 printing 例 and 三类 printing 练习.
    expect(chalkLeeCategoryFromHeading("二、随堂练习")).toBe(3);
    expect(chalkLeeCategoryFromHeading("例题精讲")).toBe(2);
    expect(chalkLeeCategoryFromHeading("变式训练 2")).toBe(3);
    // Homework is practice until a class prints 作业.
    expect(chalkLeeCategoryFromHeading("三、课后作业")).toBe(3);
    expect(chalkLeeCategoryFromHeading("课堂检测", [{ category: 3, name: "练习" }, { category: 4, name: "作业" }])).toBe(4);
    // 说的是别的事的一节，不说什么类。
    expect(chalkLeeCategoryFromHeading("一、知识梳理")).toBeNull();
    expect(chalkLeeCategoryFromHeading("")).toBeNull();
    // 文档自己的类按印的前缀认，长的先认；文档没有的类不猜。
    expect(chalkLeeCategoryFromHeading("二、跟踪训练", [{ category: 2, name: "例" }, { category: 7, name: "跟踪训练" }])).toBe(7);
    expect(chalkLeeCategoryFromHeading("三、课后作业", [{ category: 2, name: "例" }])).toBeNull();
  });

  it("follows the question written before it", () => {
    const document = doc([question("a", 2), question("b")]);
    expect(chalkLeeCategoryCursor(document, end(document) > 0 ? document.child(0).nodeSize + document.child(1).nodeSize : 0)).toBe(2);
  });

  it("takes the kind of the section it is in, even under a heading about something else", () => {
    const withExample = doc([heading("h", "一、知识梳理"), question("a", 2)]);
    expect(chalkLeeCategoryCursor(withExample, end(withExample))).toBe(2);
    const practice = doc([heading("h", "二、变式训练"), question("a")]);
    expect(chalkLeeCategoryCursor(practice, end(practice))).toBe(3);
    const homework = doc([question("a", 2), heading("h", "三、课后作业"), question("b")]);
    expect(chalkLeeCategoryCursor(homework, end(homework))).toBe(4);
    // A handout no class of which prints 作业 takes its homework for 练习.
    const without = doc([question("a", 2), heading("h", "三、课后作业"), question("b")], ["例"]);
    expect(chalkLeeCategoryCursor(without, end(without))).toBe(3);
  });

  it("says nothing when nothing before it does", () => {
    const document = doc([text("p", "第一道题还没写")]);
    expect(chalkLeeCategoryCursor(document, end(document))).toBeNull();
    // 上一道题自己没设题类，也不把游标清空。
    const unset = doc([question("a", 2), question("b")]);
    expect(chalkLeeCategoryCursor(unset, end(unset))).toBe(2);
  });

  it("reads a box's first question from where the box sits", () => {
    const document = doc([heading("h", "三、课后作业"), schema.nodes.box.create({ id: "box", label: "随堂练习" }, [question("in")])]);
    const boxStart = document.child(0).nodeSize;
    // 盒子自己写着「随堂练习」，装的题就是练习；没写题类的盒子就看这一节的标题。
    expect(chalkLeeCategoryCursor(document, boxStart + 1)).toBe(3);
    const unnamed = doc([heading("h", "三、课后作业"), schema.nodes.box.create({ id: "box", label: "阅读材料" }, [question("in")])]);
    expect(chalkLeeCategoryCursor(unnamed, boxStart + 1)).toBe(4);
  });
});

describe("kind stamped as a question is written", () => {
  it("gives a newly written question the cursor's kind, in the same step", () => {
    const document = doc([question("a", 2)]);
    const state = stateOf(document);
    const next = state.apply(state.tr.insert(end(document), question("b")));
    expect(categories(next.doc)).toEqual([2, 2]);
  });

  it("leaves a question that already says its kind, and one that was already there", () => {
    const document = doc([question("a", 2)]);
    const state = stateOf(document);
    const explicit = state.apply(state.tr.insert(end(document), question("b", 3)));
    expect(categories(explicit.doc)).toEqual([2, 3]);
    // 老师把老题的题类清掉，不会被填回来。
    const cleared = state.apply(state.tr.setNodeMarkup(0, undefined, { ...document.child(0).attrs, category: null }));
    expect(categories(cleared.doc)).toEqual([null]);
  });

  it("stamps the questions a box gains, and a group as one question", () => {
    const box = schema.nodes.box.create({ id: "box", label: "随堂练习" }, [question("in", 3)]);
    const document = doc([box]);
    const state = stateOf(document);
    const group = schema.nodes.questionGroup.create({ id: "g", number: { mode: "auto" } }, [
      schema.nodes.questionMaterial.create({ id: "g_m" }, text("g_m_p", "材料")),
      schema.nodes.subQuestionList.create({ id: "g_s" }, [question("s1"), question("s2")])
    ]);
    const next = state.apply(state.tr.insert(end(document), group));
    // 盒子里新写的题跟着盒子，盒外的题组跟着盒子写的「随堂练习」；题组的小题由题组编号，不设题类。
    expect(categories(next.doc)).toEqual([3, 3, null, null]);
    const boxEnd = 1 + next.doc.child(0).content.size;
    const inside = stateOf(next.doc).apply(stateOf(next.doc).tr.insert(boxEnd, question("in2")));
    expect(categories(inside.doc)).toEqual([3, 3, 3, null, null]);
  });

  it("leaves the questions of a paper that sets no kinds as they are", () => {
    // 普通试卷没有一道题设题类：标题里的「月考」不让新题变成作业，前面什么都没说也不默认成例题。
    const document = doc([heading("h", "九年级数学月考"), question("a")]);
    const state = stateOf(document);
    const next = state.apply(state.tr.insert(end(document), question("b")));
    expect(categories(next.doc)).toEqual([null, null]);
  });

  it("leaves a new question unset where nothing before it says a kind", () => {
    const document = doc([text("p", "开头"), question("a", 2)]);
    const state = stateOf(document);
    const next = state.apply(state.tr.insert(document.child(0).nodeSize, question("first")));
    expect(categories(next.doc)).toEqual([null, 2]);
  });

  it("is part of the step that writes the question, not an edit of its own", () => {
    const document = doc([question("a", 2)]);
    const bare = EditorState.create({ doc: document, selection: Selection.atStart(document) });
    const written = bare.apply(bare.tr.insert(end(document), question("b")));
    expect(chalkLeeCategoryStampTransaction(bare, written)?.getMeta("addToHistory")).toBe(false);
    expect(chalkLeeCategoryStampTransaction(bare, bare)).toBeNull();
  });

  it("leaves a deleted question as it was when the deletion is undone, and a new one its kind when redone", () => {
    const document = doc([question("a", 2), question("b")]);
    let state = EditorState.create({ doc: document, selection: Selection.atStart(document), plugins: [history(), chalkLeeQuestionCategoryCursorPlugin()] });
    const dispatch = (transaction: Transaction) => { state = state.apply(transaction); };
    dispatch(state.tr.delete(document.child(0).nodeSize, end(document)));
    undo(state, dispatch);
    expect(categories(state.doc)).toEqual([2, null]);
    redo(state, dispatch);
    dispatch(state.tr.insert(end(state.doc), question("c")));
    undo(state, dispatch);
    redo(state, dispatch);
    expect(categories(state.doc)).toEqual([2, 2]);
  });
});
