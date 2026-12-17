import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo, undoDepth } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeTidyFindings, chalkLeeTidyTransaction } from "./tidyFindings";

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
    expect(kinds.map(item => item.group === "kind" && [item.writing, item.category])).toEqual([["例1．", "二类题"], ["例1．", "二类题"]]);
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

  it("keeps every word when spaces sit inside the writing it takes out", () => {
    let state = stateOf([question("a", "例1．  计算  下列各式的值")]);
    state = state.apply(chalkLeeTidyTransaction(state, chalkLeeTidyFindings(state.doc))!);
    expect(state.doc.firstChild!.textContent.replace(/\s/g, "")).toBe("计算下列各式的值");
    expect(state.doc.firstChild!.attrs.category).toBe(2);
  });

  it("hands a typed number over to the kind's own count, and leaves an unnumbered question unnumbered", () => {
    let state = stateOf([question("a", "例1．计算", { mode: "fixed", label: "1" }), question("b", "例2．化简", { mode: "none" })]);
    state = state.apply(chalkLeeTidyTransaction(state, chalkLeeTidyFindings(state.doc))!);
    expect([0, 1].map(index => [state.doc.child(index).attrs.number, state.doc.child(index).textContent])).toEqual([
      [{ mode: "auto" }, "计算"], [{ mode: "none" }, "化简"]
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
});
