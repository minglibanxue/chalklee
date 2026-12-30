import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeClearManualNumbersTransaction } from "./clearManualNumbers";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { chalkLeePickedNumbers, chalkLeeSetPickedNumbersTransaction } from "./pickedNumbers";
import { chalkLeeSetQuestionsCategoryTransaction } from "./questionCategories";
import { chalkLeeMergeQuestionsPlan, chalkLeeSplitQuestionGroupTransaction } from "./questionMerging";
import { chalkLeeQuestionShownLabels } from "./questionNames";
import { chalkLeeContinueNumbersTransaction, chalkLeeNumberRestartOffer, chalkLeeRestartNumbersTransaction } from "./restartNumbers";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions]);
const auto = { mode: "auto" }, one = { mode: "auto", start: 1 };
const fixed = (label: string) => ({ mode: "fixed", label });
const paragraph = (id: string, text = "题干") => schema.nodes.paragraph.create({ id }, text ? schema.text(text) : null);
const heading = (id: string) => schema.nodes.heading.create({ level: 2 }, schema.text(id));
const question = (id: string, number: unknown = auto, attrs: Record<string, unknown> = {}) =>
  schema.nodes.question.create({ id, number, ...attrs }, schema.nodes.questionStem.create({ id: `${id}_stem` }, paragraph(`${id}_text`)));
const group = (id: string, number: unknown, ...questions: ProseMirrorNode[]) => schema.nodes.questionGroup.create({ id, number }, [
  schema.nodes.questionMaterial.create({ id: `${id}_material` }, paragraph(`${id}_text`, "材料")), schema.nodes.subQuestionList.create({ id: `${id}_list` }, questions)
]);

/** The paper as the editor keeps it: a heading, 第一节 a b c, a heading, 第二节 d e f, unless given otherwise. */
function paper(...content: ProseMirrorNode[]) {
  const doc = schema.nodes.doc.create({ runtimeLayout: {} }, content.length ? content
    : [heading("第一节"), question("a"), question("b"), question("c"), heading("第二节"), question("d"), question("e"), question("f"), heading("第三节"), question("g")]);
  let state = EditorState.create({ doc, plugins: [history(), chalkLeeFixedNumberRunsPlugin()] });
  const at = (id: string) => {
    let found = -1;
    state.doc.descendants((node, position) => { if (node.attrs.id === id) found = position; return found < 0; });
    return found;
  };
  const page = {
    at, get state() { return state; },
    node: (id: string) => state.doc.nodeAt(at(id))!,
    dispatch(transaction: Transaction | null) { if (!transaction) throw new Error("nothing to do"); state = state.applyTransaction(transaction).state; return page; },
    offer: (id: string) => chalkLeeNumberRestartOffer(state.doc, at(id)),
    restart: (id: string) => page.dispatch(chalkLeeRestartNumbersTransaction(state, at(id))),
    remove: (id: string) => page.dispatch(state.tr.delete(at(id), at(id) + page.node(id).nodeSize)),
    insert: (before: string, ...nodes: ProseMirrorNode[]) => page.dispatch(state.tr.insert(at(before), nodes)),
    insertAfter: (id: string, ...nodes: ProseMirrorNode[]) => page.dispatch(state.tr.insert(at(id) + page.node(id).nodeSize, nodes)),
    /** Moves a question before another in one edit, as dragging does. */
    move(id: string, before: string) {
      const node = page.node(id), from = at(id), transaction = state.tr.delete(from, from + node.nodeSize);
      return page.dispatch(transaction.insert(transaction.mapping.map(at(before)), node));
    },
    undo: () => { undo(state, transaction => { state = state.apply(transaction); }); return page; },
    /** What each question prints, as a1 b2. */
    get numbers() { return [...chalkLeeQuestionShownLabels(state.doc)].filter(([, label]) => label !== null).map(([id, label]) => `${id}${label}`).join(" "); }
  };
  return page;
}

describe("多选题号", () => {
  it("shows missing numbers in paper order, keeping section starts and undoing the whole change at once", () => {
    const hidden = { mode: "none" };
    const page = paper(question("a"), question("b", hidden), question("c", hidden), heading("第二节"),
      question("d", { ...hidden, start: 1 }), question("e", hidden), question("f"));
    const before = page.state.doc, ids = ["e", "b", "a", "d"];
    expect(chalkLeePickedNumbers(before, ids)).toEqual({ auto: 1, none: 3 });
    const show = chalkLeeSetPickedNumbersTransaction(page.state, ids, "auto")!;
    expect(show.changed).toBe(3);
    page.dispatch(show.transaction);
    expect(page.numbers).toBe("a1 b2 d1 e2 f3");
    expect(chalkLeeSetPickedNumbersTransaction(page.state, ids, "auto")).toBeNull();
    page.undo();
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("hides only automatic numbers and preserves written labels, frames, and subquestion numbering", () => {
    const box = schema.nodes.box.create({ id: "box", runtimeFrame: { label: "例", numbered: true } }, question("boxed"));
    const page = paper(question("a"), question("b", fixed("A1")), box, group("g", one, question("s")),
      group("passage", { mode: "continue" }, question("t")));
    const keep = ["b", "boxed", "passage"];
    const before = page.state.doc;
    expect(chalkLeePickedNumbers(before, keep)).toBeNull();
    const hide = chalkLeeSetPickedNumbersTransaction(page.state, [...keep, "a", "g"], "none")!;
    expect(hide.changed).toBe(2);
    page.dispatch(hide.transaction);
    expect(page.node("g").attrs.number).toEqual({ mode: "none", start: 1 });
    expect(page.node("a").attrs.number).toEqual({ mode: "none" });
    expect(page.node("b").attrs.number).toEqual(fixed("A1"));
    expect(page.node("passage").attrs.number).toEqual({ mode: "continue" });
    for (const id of ["boxed", "s", "t"]) expect(page.node(id).attrs.number).toEqual(auto);
    page.undo();
    expect(page.state.doc.eq(before)).toBe(true);
  });
});

describe("从 1 重新编号", () => {
  it("numbers a section from 1 up to the next that begins again, one undo taking it back", () => {
    const page = paper();
    expect([page.offer("a"), page.offer("d")]).toEqual([null, "restart"]);
    page.restart("d");
    expect(page.numbers).toBe("a1 b2 c3 d1 e2 f3 g4");
    page.restart("g");
    expect(page.numbers).toBe("a1 b2 c3 d1 e2 f3 g1");
    expect(page.offer("d")).toBe("continue");
    page.undo();
    expect(page.numbers).toBe("a1 b2 c3 d1 e2 f3 g4");
    page.dispatch(chalkLeeContinueNumbersTransaction(page.state, page.at("d")));
    expect(page.numbers).toBe("a1 b2 c3 d4 e5 f6 g7");
  });

  it("counts the numbers written by hand that ran on from its own, not one that breaks off", () => {
    const page = paper(question("a", fixed("5")), question("b", fixed("6")), heading("二"), question("c", fixed("7")), question("d", fixed("8")), question("e"), question("f", fixed("20")), question("g", fixed("21")));
    page.restart("c");
    expect(page.numbers).toBe("a5 b6 c1 d2 e3 f20 g21");
    expect(page.node("d").attrs.number).toEqual(auto);
  });

  it("begins again at a passage whose subquestions take the paper's numbers", () => {
    const page = paper(question("a"), question("b"), heading("二"), group("g", { mode: "continue" }, question("s"), question("t")), question("c"));
    page.restart("g");
    expect(page.numbers).toBe("a1 b2 s1 t2 c3");
    expect(page.node("g").attrs.number).toEqual({ mode: "continue", start: 1 });
  });

  it("begins 例1 again apart from the paper's numbers", () => {
    const page = paper(question("x", auto, { category: 2 }), question("a"), heading("二"), question("y", auto, { category: 2 }), question("b"));
    page.restart("y");
    expect(page.numbers).toBe("x例1 a1 y例1 b2");
  });

  it("is not offered to a question without a number, a subquestion or 变式1-1", () => {
    const page = paper(question("a"), question("b", { mode: "none" }), group("g", auto, question("s"), question("t")));
    expect([page.offer("b"), page.offer("g"), page.offer("t")]).toEqual([null, "restart", null]);
  });

  it("keeps the section starting at 1 when 取消手动编号 takes back its numbers", () => {
    const page = paper(question("a"), heading("二"), question("b", { ...fixed("3"), start: 1 }), question("c"));
    page.dispatch(chalkLeeClearManualNumbersTransaction(page.state, [{ node: page.node("b"), position: page.at("b") }])!.transaction);
    expect(page.numbers).toBe("a1 b1 c2");
  });
});

describe("a section numbered from 1 as its questions change", () => {
  const sections = () => paper().restart("d");

  it("starts at the next question when its first is deleted, and undoes together", () => {
    const page = sections().remove("d");
    expect(page.numbers).toBe("a1 b2 c3 e1 f2 g3");
    expect(page.undo().numbers).toBe("a1 b2 c3 d1 e2 f3 g4");
  });

  it("goes with its questions when the whole section does, up to the next that begins again", () => {
    const page = sections().restart("g");
    page.dispatch(page.state.tr.delete(page.at("d"), page.at("f") + page.node("f").nodeSize));
    expect(page.numbers).toBe("a1 b2 c3 g1");
    expect(page.node("c").attrs.number).toEqual(auto);
  });

  it("takes in a question put under its heading, and leaves one put at the end of the section above there", () => {
    expect(sections().insert("d", question("n")).numbers).toBe("a1 b2 c3 n1 d2 e3 f4 g5");
    expect(sections().insertAfter("c", question("n")).numbers).toBe("a1 b2 c3 n4 d1 e2 f3 g4");
    // With no heading between the two, a question put there counts on from the one above it.
    const plain = paper(question("a"), question("b"), question("c")).restart("c");
    expect(plain.insert("c", question("n")).numbers).toBe("a1 b2 n3 c1");
  });

  it("follows questions moved within, out of and into it", () => {
    expect(sections().move("d", "f").numbers).toBe("a1 b2 c3 e1 d2 f3 g4");
    expect(sections().move("f", "d").numbers).toBe("a1 b2 c3 f1 d2 e3 g4");
    expect(sections().move("d", "b").numbers).toBe("a1 d2 b3 c4 e1 f2 g3");
    expect(sections().move("a", "e").numbers).toBe("b1 c2 d1 a2 e3 f4 g5");
  });

  it("goes with the section when that is moved whole", () => {
    const page = sections().restart("g"), from = page.at("d") - page.state.doc.resolve(page.at("d")).nodeBefore!.nodeSize, to = page.at("f") + page.node("f").nodeSize;
    const moved = page.state.doc.slice(from, to).content, transaction = page.state.tr.delete(from, to);
    page.dispatch(transaction.insert(0, moved));
    expect(page.numbers).toBe("d1 e2 f3 a1 b2 c3 g1");
  });

  it("stays with the paper's questions when its first becomes 例题", () => {
    const page = sections();
    page.dispatch(chalkLeeSetQuestionsCategoryTransaction(page.state, new Set(["d"]), 2)!.transaction);
    expect(page.numbers).toBe("a1 b2 c3 d例1 e1 f2 g3");
  });

  it("goes to the question made of its first ones, and back when that is taken apart", () => {
    const page = sections();
    page.dispatch(page.state.tr.setSelection(TextSelection.create(page.state.doc, page.at("d_text") + 1, page.at("e_text") + 2)));
    const merged = chalkLeeMergeQuestionsPlan(page.state)!;
    page.dispatch("transaction" in merged ? merged.transaction : null);
    expect(page.numbers).toBe("a1 b2 c3 d1 e2 f3 g4");
    let made = -1;
    page.state.doc.forEach((node, position) => { if (node.type.name === "questionGroup") made = position; });
    expect(page.state.doc.nodeAt(made)!.attrs.number).toEqual({ mode: "continue", start: 1 });
    page.dispatch(chalkLeeSplitQuestionGroupTransaction(page.state, made));
    expect(page.numbers).toBe("a1 b2 c3 d1 e2 f3 g4");
    expect(page.node("d").attrs.number).toEqual(one);
  });

  it("stays with a question put in the place of its first, as 替换 does", () => {
    const page = sections();
    page.dispatch(page.state.tr.replaceWith(page.at("d"), page.at("d") + page.node("d").nodeSize, Fragment.from(question("n", one))));
    expect(page.numbers).toBe("a1 b2 c3 n1 e2 f3 g4");
  });
});
