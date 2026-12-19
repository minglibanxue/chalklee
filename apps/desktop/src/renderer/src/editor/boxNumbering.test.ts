import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeCategoryNumberText, chalkLeeCategoryNumbering, chalkLeeQuestionCounter, type ChalkLeeBoxStyle } from "@chalklee/format";
import { createQuestionTemplate } from "./editing";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeBoxNode, chalkLeeBoxStyleTransaction } from "./extensions/boxNodes";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeBoxSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeBoxNamedQuestionIds, chalkLeeBoxNumberFormatTransaction, chalkLeeBoxNumbering, chalkLeeBoxNumberingTransaction, chalkLeeBoxSolutionsTransaction } from "./boxNumbering";
import { chalkLeeBoxAppearance, type ChalkLeeEditorLayout } from "./layoutAppearance";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions]);
const example: ChalkLeeBoxStyle = { border: { style: "solid", widthPt: .75, color: "#1d4f91" }, frame: { label: "", design: "line", accentColor: "#1d4f91" } };
const note: ChalkLeeBoxStyle = { border: { style: "dashed", widthPt: .75, color: "#1d4f91" }, frame: { label: "注意" } };

const question = (id: string, mode = "auto") => {
  const node = createQuestionTemplate("free-response");
  node.attrs = { ...node.attrs, id, number: { mode } };
  return node;
};

/**
 * Examples in boxes titled as given, a 注意 box of the same style unless left out, then a practice question; with
 * `words`, the boxes hold a paragraph each in place of an example.
 */
function handoutState(titles: Array<string | null>, style: ChalkLeeBoxStyle = example, withTip = true, words = false) {
  const layout: ChalkLeeEditorLayout = { boxStyles: { "box.example": style } };
  const boxes = titles.map((title, index) => ({ type: "box", attrs: { id: `b${index + 1}`, styleRef: "box.example", label: title, ...chalkLeeBoxAppearance(layout, "box.example") },
    content: [words ? { type: "paragraph", attrs: { id: `m${index + 1}` } } : question(`e${index + 1}`)] }));
  const tip = { type: "box", attrs: { id: "tip", styleRef: "box.example", label: "注意", ...chalkLeeBoxAppearance(layout, "box.example") }, content: [{ type: "paragraph", attrs: { id: "tip_p" } }] };
  const doc = schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: layout }, content: [...boxes, ...withTip ? [tip] : [], question("p")] });
  return EditorState.create({ schema, doc, plugins: [history()] });
}
/** A change as the editor makes it: boxes then show their new style. */
const applied = (state: EditorState, transaction: ReturnType<typeof chalkLeeBoxNumberingTransaction> | ReturnType<typeof chalkLeeBoxSolutionsTransaction>) => {
  const next = state.apply(closeHistory(transaction!));
  const restyled = chalkLeeBoxStyleTransaction(next);
  return restyled ? next.apply(restyled) : next;
};
/** What the paper prints, in order: each numbered box's title, and each question's number or name. */
const printed = (state: EditorState) => {
  const styles = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;
  const counter = chalkLeeQuestionCounter({ styles });
  const counted = (node: { type: { name: string }; attrs: Record<string, unknown> }) => ({ type: node.type.name, attrs: node.attrs });
  const result: string[] = [];
  const take = (node: Parameters<typeof counted>[0]) => {
    const place = counter.next(counted(node)), named = counter.frame(counted(node)), category = counter.category(counted(node));
    const number = node.attrs.number as { mode?: string; label?: string } | null;
    const look = chalkLeeCategoryNumbering(styles, node.attrs.category);
    result.push(named ? `(${named.name})` : number?.mode === "fixed" ? String(number.label)
      : look && category ? chalkLeeCategoryNumberText(look, category.count, category.lead) : String(place));
  };
  state.doc.forEach(node => {
    if (node.type.name !== "box") return take(node);
    const content: Array<ReturnType<typeof counted>> = [];
    node.forEach(child => { content.push(counted(child)); });
    const own = counter.box(counted(node), content);
    result.push(own ? own.title : String(node.attrs.label ?? ""));
    node.forEach(child => { if (child.type.name === "question") take(child); });
  });
  return result;
};

describe("单独编号 for a box", () => {
  it("numbers the boxes of its style and title from 1, taking titles written with their number, in one undoable step", () => {
    const initial = handoutState(["例1", "例2", "例3"]);
    expect(printed(initial)).toEqual(["例1", "1", "例2", "2", "例3", "3", "注意", "4"]);
    expect(chalkLeeBoxNumbering(initial, "b2")).toEqual({ on: false, questions: 1, category: null });
    const state = applied(initial, chalkLeeBoxNumberingTransaction(initial, "b2", true));
    // Each example is of 二类 now, whose number its box prints; the 注意 box of the same style is left alone.
    expect(printed(state)).toEqual(["例1", "(例1)", "例2", "(例2)", "例3", "(例3)", "注意", "1"]);
    expect([0, 1, 2].map(index => state.doc.child(index).firstChild!.attrs.category)).toEqual([2, 2, 2]);
    expect(state.doc.firstChild!.attrs.label).toBeNull();
    const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
    expect(layout.boxStyles[state.doc.firstChild!.attrs.styleRef].frame).toMatchObject({ label: "例", numbered: true });
    expect(state.doc.child(3).attrs.styleRef).toBe("box.example");
    expect(chalkLeeBoxNamedQuestionIds(state.doc)).toEqual(new Set(["e1", "e2", "e3"]));
    expect(chalkLeeBoxNumbering(state, "b1")).toEqual({ on: true, questions: 1, category: 2 });
    // Taking the second example out renumbers the third.
    const second = state.doc.firstChild!.nodeSize;
    const removed = state.apply(state.tr.delete(second, second + state.doc.child(1).nodeSize));
    expect(printed(removed)).toEqual(["例1", "(例1)", "例2", "(例2)", "注意", "1"]);
    let undone = state;
    undo(undone, transaction => { undone = undone.apply(transaction); });
    expect(undone.doc.eq(initial.doc)).toBe(true);
    expect(undone.doc.attrs.runtimeLayout).toEqual(initial.doc.attrs.runtimeLayout);
  });

  it("turned off, leaves the number to the question, the box showing no title", () => {
    const initial = handoutState([null, null], { ...example, frame: { ...example.frame!, label: "例" } });
    const numbered = applied(initial, chalkLeeBoxNumberingTransaction(initial, "b1", true));
    expect(printed(numbered)).toEqual(["例1", "(例1)", "例2", "(例2)", "注意", "1"]);
    const plain = applied(numbered, chalkLeeBoxNumberingTransaction(numbered, "b1", false));
    expect([plain.doc.child(0).attrs.label, plain.doc.child(1).attrs.label]).toEqual(["", ""]);
    const layout = plain.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
    expect(layout.boxStyles[plain.doc.child(0).attrs.styleRef].frame).toMatchObject({ label: "例", numbered: false });
    // The examples print 例1 and 例2 themselves; the practice after them prints 1 as it did.
    expect(printed(plain)).toEqual(["", "例1", "", "例2", "注意", "1"]);
    expect(plain.doc.child(3).attrs.number).toEqual({ mode: "auto" });
  });

  it("numbers boxes holding no question by their title, as 方法1 and 方法2", () => {
    const initial = handoutState(["方法1", "方法2"], example, false, true);
    const numbered = applied(initial, chalkLeeBoxNumberingTransaction(initial, "b1", true));
    expect(printed(numbered)).toEqual(["方法1", "方法2", "1"]);
    expect(chalkLeeBoxNumbering(numbered, "b1")).toEqual({ on: true, questions: 0, category: null });
    expect((numbered.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).styles).toBeUndefined();
  });

  it("leaves the template's style as it is, the boxes taking one copy that goes back to it", () => {
    const initial = handoutState(["例1", "例2"], example, false);
    const on = applied(initial, chalkLeeBoxNumberingTransaction(initial, "b1", true));
    expect(printed(on)).toEqual(["例1", "(例1)", "例2", "(例2)", "1"]);
    expect([on.doc.child(0).attrs.styleRef, on.doc.child(1).attrs.styleRef]).toEqual(["box.example.numbered", "box.example.numbered"]);
    expect((on.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles).toEqual({ "box.example": example,
      "box.example.numbered": { ...example, basedOn: "box.example", frame: { ...example.frame, label: "例", numbered: true } } });
    const off = applied(on, chalkLeeBoxNumberingTransaction(on, "b1", false));
    expect((off.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles).toEqual({ "box.example": example,
      "box.example.numbered": { ...example, basedOn: "box.example", frame: { ...example.frame, label: "例", numbered: false } } });
    expect([off.doc.child(0).attrs.label, off.doc.child(1).attrs.label]).toEqual(["", ""]);
  });

  it("is offered for a box holding questions or numbered, not for other boxes", () => {
    const state = handoutState(["例1"], note);
    expect(chalkLeeBoxNumbering(state, "tip")).toBeNull();
    expect(chalkLeeBoxNumbering(state, "b1")).toEqual({ on: false, questions: 1, category: null });
    expect(chalkLeeBoxNumberingTransaction(state, "missing", true)).toBeNull();
  });
});

describe("编号 and 答案解析 of a box's style", () => {
  const styleOf = (state: EditorState, index: number) => (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles[state.doc.child(index).attrs.styleRef];

  it("write the number of the boxes with its title another way, in one undoable step", () => {
    const initial = handoutState(["例1", "例2"], example, true, true);
    const numbered = applied(initial, chalkLeeBoxNumberingTransaction(initial, "b1", true));
    const bracketed = applied(numbered, chalkLeeBoxNumberFormatTransaction(numbered, "b2", { numberBrackets: true }));
    expect(printed(bracketed)).toEqual(["【例1】", "【例2】", "注意", "1"]);
    // The numbered style is the examples' own, so it changes in place; the 注意 box keeps its style.
    expect(bracketed.doc.child(0).attrs.styleRef).toBe(numbered.doc.child(0).attrs.styleRef);
    expect(styleOf(bracketed, 2)).toEqual(example);
    const chinese = applied(bracketed, chalkLeeBoxNumberFormatTransaction(bracketed, "b1", { numberStyle: "chinese" }));
    expect(printed(chinese).slice(0, 2)).toEqual(["例一", "例二"]);
    expect(styleOf(chinese, 0).frame).toEqual({ ...example.frame, label: "例", numbered: true, numberStyle: "chinese" });
    // Back to 例1, the style is as numbering left it.
    const plain = applied(chinese, chalkLeeBoxNumberFormatTransaction(chinese, "b1", {}));
    expect(styleOf(plain, 0)).toEqual(styleOf(numbered, 0));
    expect(chalkLeeBoxNumberFormatTransaction(plain, "b1", {})).toBeNull();
    let undone = bracketed;
    undo(undone, transaction => { undone = undone.apply(transaction); });
    expect(printed(undone)).toEqual(printed(numbered));
  });

  it("is not written for a box its title does not number", () => {
    const initial = handoutState(["例1"]);
    expect(chalkLeeBoxNumberFormatTransaction(initial, "b1", { numberBrackets: true })).toBeNull();
  });

  it("give the questions in the boxes with its title their own answers and analyses, the other boxes of the style keeping theirs", () => {
    const initial = handoutState(["例1", "例2"]);
    const red = applied(initial, chalkLeeBoxSolutionsTransaction(initial, "b1", CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === "red")!));
    expect([0, 1].map(index => chalkLeeBoxSolutionPreset(styleOf(red, index).css))).toEqual([expect.objectContaining({ id: "red" }), expect.objectContaining({ id: "red" })]);
    expect(styleOf(red, 2)).toEqual(example);
    // Following the document again, the boxes are back on the style they shared.
    const back = applied(red, chalkLeeBoxSolutionsTransaction(red, "b2", null));
    expect([0, 1, 2].map(index => back.doc.child(index).attrs.styleRef)).toEqual(["box.example", "box.example", "box.example"]);
    expect(chalkLeeBoxSolutionsTransaction(back, "b1", null)).toBeNull();
  });
});
