import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo, undoDepth } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeTidyFindings, chalkLeeTidyTransaction, chalkLeeWritingKinds } from "./tidyFindings";
import type { ChalkLeeStyleTable } from "@chalklee/format";
import { chalkLeeQuestionNumbers } from "../../../shared/document/numbering";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, words ? schema.text(words) : undefined);
const question = (id: string, words: string, number: Record<string, unknown> = { mode: "auto" }) => schema.nodes.question.create({ id, number },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, text(`${id}_body`, words)));

const stateOf = (content: ProseMirrorNode[]) =>
  EditorState.create({ doc: schema.nodes.doc.create(null, content), plugins: [history()] });

describe("整理的发现", () => {
  it("finds the spaces, blank lines, heading-like paragraphs and printed kinds, in the order of the paper", () => {
    const state = stateOf([
      text("p1", "　　先复习上节课学过的函数概念。"),
      text("p2", "一、知识梳理"),
      text("e1", ""), text("e2", ""),
      question("a", "例1．计算下列各式的值"),
      question("b", "例2．化简")
    ]);
    const found = chalkLeeTidyFindings(state.doc);
    expect(found.map(item => item.group)).toEqual(["space", "heading", "blank", "kind", "kind"]);
    const kinds = found.filter(item => item.group === "kind");
    expect(kinds.map(item => item.group === "kind" && [item.writing, item.category])).toEqual([["例1．", "例题"], ["例1．", "例题"]]);
  });

  it("tidies everything in one step that a single undo takes back whole", () => {
    let state = stateOf([
      text("p1", "　　先复习上节课学过的函数概念。"),
      text("p2", "一、知识梳理"),
      text("e1", ""), text("e2", ""),
      question("a", "例1．计算下列各式的值")
    ]);
    const before = state.doc;
    state = state.apply(chalkLeeTidyTransaction(state, chalkLeeTidyFindings(state.doc))!);
    expect(state.doc.child(0).textContent).toBe("先复习上节课学过的函数概念。");
    expect(state.doc.child(1).type.name).toBe("heading");
    expect(state.doc.child(1).textContent).toBe("一、知识梳理");
    expect(state.doc.childCount).toBe(before.childCount - 1);
    const tidied = state.doc.lastChild!;
    expect(tidied.attrs.category).toBe(2);
    expect(tidied.textContent).toBe("计算下列各式的值");
    expect(undoDepth(state)).toBe(1);
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(before)).toBe(true);
  });

  it("makes questions of those still in plain words, along with the spaces and blank lines in them", () => {
    let state = stateOf([text("p", "先复习。"), text("q1", "1．下列各数最大的是（　）"), text("o", "A．一 B．二"), text("e1", ""), text("e2", ""), text("q2", "2．计算 1+1=____")]);
    const before = state.doc, found = chalkLeeTidyFindings(state.doc);
    expect(found.filter(item => item.group === "question").map(item => item.group === "question" && item.label)).toEqual(["1", "2"]);
    state = state.apply(chalkLeeTidyTransaction(state, found)!);
    // One blank line between two questions stays.
    expect(state.doc.content.content.map(node => node.type.name)).toEqual(["paragraph", "question", "paragraph", "question"]);
    expect(state.doc.child(1).childCount).toBe(2);
    expect(chalkLeeTidyFindings(state.doc)).toEqual([]);
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(before)).toBe(true);
  });

  it("keeps every word when spaces sit inside the writing it takes out", () => {
    let state = stateOf([question("a", "例1．  计算  下列各式的值")]);
    state = state.apply(chalkLeeTidyTransaction(state, chalkLeeTidyFindings(state.doc))!);
    expect(state.doc.firstChild!.textContent.replace(/\s/g, "")).toBe("计算下列各式的值");
    expect(state.doc.firstChild!.attrs.category).toBe(2);
  });

  it("hands a typed number over to the kind's own count, and shows the one it takes out of an unnumbered question's words", () => {
    let state = stateOf([question("a", "例1．计算", { mode: "fixed", label: "1" }), question("b", "例2．化简", { mode: "none" })]);
    state = state.apply(chalkLeeTidyTransaction(state, chalkLeeTidyFindings(state.doc))!);
    expect([0, 1].map(index => [state.doc.child(index).attrs.number, state.doc.child(index).textContent])).toEqual([
      [{ mode: "auto" }, "计算"], [{ mode: "auto" }, "化简"]
    ]);
  });

  it("leaves a writing whose kind nobody said as it is", () => {
    let state = stateOf([question("a", "A1．计算"), question("b", "A2．化简")]);
    const kinds = chalkLeeTidyFindings(state.doc).filter(item => item.group === "kind");
    expect(kinds).toHaveLength(2);
    expect(kinds.every(item => item.group === "kind" && item.category === null)).toBe(true);
    expect(chalkLeeTidyTransaction(state, kinds)).toBeNull();
    const said = chalkLeeTidyFindings(state.doc, { categories: new Map([["A1．", "练习"]]) });
    state = state.apply(chalkLeeTidyTransaction(state, said)!);
    expect([...Array(state.doc.childCount).keys()].map(index => state.doc.child(index).attrs.category)).toEqual([3, 3]);
  });

  /** A question numbered with a label, its group the same. */
  const fixed = (id: string, label: string, words = "解方程组") => question(id, words, { mode: "fixed", label });
  const printedOf = (state: EditorState) => {
    const layout = state.doc.attrs.runtimeLayout as { styles?: ChalkLeeStyleTable } | null;
    const counts = chalkLeeQuestionNumbers(state.doc.toJSON().content, { styles: layout?.styles });
    return [...Array(state.doc.childCount).keys()].map(index => {
      const { id, number } = state.doc.child(index).attrs;
      return number.mode === "fixed" ? number.label : number.mode === "auto" ? counts.names.get(id) ?? String(counts.places.get(id)) : "";
    });
  };
  const withLayout = (content: ProseMirrorNode[]) => EditorState.create({ doc: schema.nodes.doc.create({ runtimeLayout: {} }, content), plugins: [history()] });

  it("reads 【例1】 and 【变式1-1】 as their kinds, and numbers them by it just as they were printed", () => {
    let state = withLayout([
      fixed("a", "【例1】"), fixed("b", "【变式1-1】"), fixed("c", "【变式1-2】"), fixed("d", "【例2】"), question("e", "【变式2-1】 计算下列各式的值")
    ]);
    const was = ["【例1】", "【变式1-1】", "【变式1-2】", "【例2】", "【变式2-1】"];
    const found = chalkLeeTidyFindings(state.doc);
    expect(found.map(item => item.group === "kind" && [item.writing, item.category])).toEqual([
      ["【例1】", "例题"], ["【变式1】", "变式"], ["【变式1】", "变式"], ["【例1】", "例题"], ["【变式1】", "变式"]
    ]);
    state = state.apply(chalkLeeTidyTransaction(state, found)!);
    expect(state.doc.child(4).textContent).toBe("计算下列各式的值");
    expect(printedOf(state)).toEqual(was);
    // 自己数出来与印的一致，编号就交给这一类，以后加一道也接着数。
    expect([...Array(5).keys()].map(index => state.doc.child(index).attrs.number.mode)).toEqual(Array(5).fill("auto"));
    expect(chalkLeeTidyFindings(state.doc)).toEqual([]);
  });

  it("keeps the number a question is printed with where its kind would count another", () => {
    let state = withLayout([fixed("a", "例3"), fixed("b", "例4"), question("c", "5．化简")]);
    state = state.apply(chalkLeeTidyTransaction(state, chalkLeeTidyFindings(state.doc))!);
    expect([0, 1].map(index => [state.doc.child(index).attrs.category, state.doc.child(index).attrs.number])).toEqual([
      [2, { mode: "fixed", label: "例3" }], [2, { mode: "fixed", label: "例4" }]
    ]);
  });

  it("keeps the way a kind the teacher already uses numbers its questions", () => {
    const own = schema.nodes.question.create({ id: "own", number: { mode: "auto" }, category: 2 }, schema.nodes.questionStem.create({ id: "own_stem" }, text("own_body", "原有的一道")));
    let state = withLayout([own, fixed("a", "【例2】")]);
    state = state.apply(chalkLeeTidyTransaction(state, chalkLeeTidyFindings(state.doc))!);
    expect(printedOf(state)).toEqual(["例1", "【例2】"]);
  });

  it("takes a question's own opening words for no writing", () => {
    const state = stateOf([
      question("a", "解方程：x＋1＝3"), question("b", "已知：如图，点D在BC上"), question("c", "有下列方程：其中分式方程有"), question("d", "例如：3＋2"),
      question("e", "步骤1：先去分母"), question("f", "练习：化简")
    ]);
    expect(chalkLeeTidyFindings(state.doc).map(item => item.group === "kind" && [item.writing, item.category])).toEqual([["练习：", "练习"]]);
  });
});

describe("按老师写的字设种类", () => {
  const printed = (state: EditorState) => {
    const numbers = chalkLeeQuestionNumbers((state.doc.toJSON().content ?? []) as unknown[], { styles: (state.doc.attrs.runtimeLayout as { styles?: ChalkLeeStyleTable } | null)?.styles });
    return { labels: (state.doc.attrs.runtimeLayout as { styles?: ChalkLeeStyleTable } | null)?.styles?.categories, counts: [...numbers.categories.values()].map(item => item.count) };
  };
  const withLayout = (content: ProseMirrorNode[]) => EditorState.create({ doc: schema.nodes.doc.create({ runtimeLayout: {} }, content), plugins: [history()] });

  it("finds a writing with the brackets, marks and numbers printed round it, and takes them off whole", () => {
    let state = withLayout([
      question("a", "真题再现 已知函数"), question("b", "【真题再现】化简"), question("c", "真题再现：求值"), question("d", "这是真题再现")
    ]);
    const before = state.doc;
    const found = chalkLeeWritingKinds(state.doc, "真题再现", "真题再现");
    expect(found.map(item => item.words)).toEqual(["已知函数", "化简", "求值"]);
    state = state.apply(chalkLeeTidyTransaction(state, found)!);
    expect(state.doc.children.map(node => node.textContent)).toEqual(["已知函数", "化简", "求值", "这是真题再现"]);
    expect(printed(state)).toMatchObject({ labels: { 4: { label: "真题再现" } }, counts: [1, 2, 3] });
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(before)).toBe(true);
  });

  it("takes a number after the words for the writing's, but not one that belongs to the question", () => {
    const state = stateOf([question("a", "真题1．已知"), question("b", "真题2 化简"), question("c", "已知", { mode: "fixed", label: "真题3" }), question("d", "真题2x=3")]);
    const found = chalkLeeWritingKinds(state.doc, "真题", "真题");
    expect(found.map(item => [item.words, item.autoNumber])).toEqual([["已知", true], ["化简", true], ["已知", true], ["2x=3", false]]);
  });

  it("leaves words kept in their questions as they are, and out of the kind's number", () => {
    let state = withLayout([question("a", "解方程：x=1")]);
    const items = chalkLeeWritingKinds(state.doc, "解方程", "练习").map(item => ({ ...item, remove: null, keepWords: true as const }));
    state = state.apply(chalkLeeTidyTransaction(state, items)!);
    expect(state.doc.child(0).textContent).toBe("解方程：x=1");
    expect(state.doc.child(0).attrs.category).toBe(3);
    expect(printed(state).labels?.["3"]?.label).toBeUndefined();
  });

  it("numbers a kind by a bracketed word without the bracket or colon after it", () => {
    for (const [words, look] of [["【例题】化简", { label: "例题", brackets: true }], ["练习：化简", undefined]] as const) {
      const state = withLayout([question("a", words)]);
      const after = state.apply(chalkLeeTidyTransaction(state, chalkLeeTidyFindings(state.doc))!);
      const own = printed(after).labels?.[String(after.doc.child(0).attrs.category)];
      if (look) expect(own).toMatchObject(look); else expect(own?.label ?? "练习").toBe("练习");
    }
  });
});
