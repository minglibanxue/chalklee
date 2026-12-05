import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeQuestionCounter, type ChalkLeeBoxStyle } from "@chalklee/format";
import { createQuestionTemplate } from "./editing";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeBoxNode, chalkLeeBoxStyleTransaction } from "./extensions/boxNodes";
import { chalkLeeBoxNamedQuestionIds, chalkLeeBoxNumbering, chalkLeeBoxNumberingTransaction } from "./boxNumbering";
import { chalkLeeBoxAppearance, type ChalkLeeEditorLayout } from "./layoutAppearance";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions]);
const example: ChalkLeeBoxStyle = { border: { style: "solid", widthPt: .75, color: "#1d4f91" }, frame: { label: "", design: "line", accentColor: "#1d4f91" } };
const note: ChalkLeeBoxStyle = { border: { style: "dashed", widthPt: .75, color: "#1d4f91" }, frame: { label: "注意" } };

const question = (id: string, mode = "auto") => {
  const node = createQuestionTemplate("free-response");
  node.attrs = { ...node.attrs, id, number: { mode } };
  return node;
};

/** Examples in boxes titled as given, a 注意 box of the same style unless left out, then a practice question. */
function handoutState(titles: Array<string | null>, style: ChalkLeeBoxStyle = example, withTip = true) {
  const layout: ChalkLeeEditorLayout = { boxStyles: { "box.example": style } };
  const boxes = titles.map((title, index) => ({ type: "box", attrs: { id: `b${index + 1}`, styleRef: "box.example", label: title, ...chalkLeeBoxAppearance(layout, "box.example") },
    content: [question(`e${index + 1}`)] }));
  const tip = { type: "box", attrs: { id: "tip", styleRef: "box.example", label: "注意", ...chalkLeeBoxAppearance(layout, "box.example") }, content: [{ type: "paragraph", attrs: { id: "tip_p" } }] };
  const doc = schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: layout }, content: [...boxes, ...withTip ? [tip] : [], question("p")] });
  return EditorState.create({ schema, doc, plugins: [history()] });
}
/** A change as the editor makes it: boxes then show their new style. */
const applied = (state: EditorState, transaction: ReturnType<typeof chalkLeeBoxNumberingTransaction>) => {
  const next = state.apply(closeHistory(transaction!));
  const restyled = chalkLeeBoxStyleTransaction(next);
  return restyled ? next.apply(restyled) : next;
};
/** What the paper prints, in order: each numbered box's title, and each question's number or name. */
const printed = (state: EditorState) => {
  const counter = chalkLeeQuestionCounter();
  const counted = (node: { type: { name: string }; attrs: Record<string, unknown> }) => ({ type: node.type.name, attrs: node.attrs });
  const result: string[] = [];
  const take = (node: Parameters<typeof counted>[0]) => {
    const place = counter.next(counted(node)), named = counter.frame(counted(node));
    const number = node.attrs.number as { mode?: string; label?: string } | null;
    result.push(named ? `(${named.name})` : number?.mode === "fixed" ? String(number.label) : String(place));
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
    expect(chalkLeeBoxNumbering(initial, "b2")).toEqual({ on: false });
    const state = applied(initial, chalkLeeBoxNumberingTransaction(initial, "b2", true));
    // Each example is named by its box and takes no number; the 注意 box of the same style is left alone.
    expect(printed(state)).toEqual(["例1", "(例1)", "例2", "(例2)", "例3", "(例3)", "注意", "1"]);
    expect(state.doc.firstChild!.attrs.label).toBeNull();
    const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
    expect(layout.boxStyles[state.doc.firstChild!.attrs.styleRef].frame).toMatchObject({ label: "例", numbered: true });
    expect(state.doc.child(3).attrs.styleRef).toBe("box.example");
    expect(chalkLeeBoxNamedQuestionIds(state.doc)).toEqual(new Set(["e1", "e2", "e3"]));
    expect(chalkLeeBoxNumbering(state, "b1")).toEqual({ on: true });
    // Taking the second example out renumbers the third.
    const second = state.doc.firstChild!.nodeSize;
    const removed = state.apply(state.tr.delete(second, second + state.doc.child(1).nodeSize));
    expect(printed(removed)).toEqual(["例1", "(例1)", "例2", "(例2)", "注意", "1"]);
    let undone = state;
    undo(undone, transaction => { undone = undone.apply(transaction); });
    expect(undone.doc.eq(initial.doc)).toBe(true);
    expect(undone.doc.attrs.runtimeLayout).toEqual(initial.doc.attrs.runtimeLayout);
  });

  it("turned off, keeps the titles the boxes showed and the numbers the paper printed", () => {
    const initial = handoutState([null, null], { ...example, frame: { ...example.frame!, label: "例" } });
    const numbered = applied(initial, chalkLeeBoxNumberingTransaction(initial, "b1", true));
    expect(printed(numbered)).toEqual(["例1", "(例1)", "例2", "(例2)", "注意", "1"]);
    const plain = applied(numbered, chalkLeeBoxNumberingTransaction(numbered, "b1", false));
    expect([plain.doc.child(0).attrs.label, plain.doc.child(1).attrs.label]).toEqual(["例1", "例2"]);
    const layout = plain.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
    expect(layout.boxStyles[plain.doc.child(0).attrs.styleRef].frame).toMatchObject({ label: "例", numbered: false });
    // The examples take places among the paper's numbers again; the practice after them keeps printing 1.
    expect(plain.doc.child(3).attrs.number).toEqual({ mode: "fixed", label: "1" });
    expect(printed(plain).at(-1)).toBe("1");
  });

  it("changes the style itself when only these boxes use it, so the document lists it once", () => {
    const initial = handoutState(["例1", "例2"], example, false);
    const on = applied(initial, chalkLeeBoxNumberingTransaction(initial, "b1", true));
    expect(printed(on)).toEqual(["例1", "(例1)", "例2", "(例2)", "1"]);
    expect([on.doc.child(0).attrs.styleRef, on.doc.child(1).attrs.styleRef]).toEqual(["box.example", "box.example"]);
    expect((on.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles).toEqual({ "box.example": { ...example, frame: { ...example.frame, label: "例", numbered: true } } });
    const off = applied(on, chalkLeeBoxNumberingTransaction(on, "b1", false));
    expect((off.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles).toEqual({ "box.example": { ...example, frame: { ...example.frame, label: "例", numbered: false } } });
    expect([off.doc.child(0).attrs.label, off.doc.child(1).attrs.label]).toEqual(["例1", "例2"]);
  });

  it("is offered for a box holding questions or numbered, not for other boxes", () => {
    const state = handoutState(["例1"], note);
    expect(chalkLeeBoxNumbering(state, "tip")).toBeNull();
    expect(chalkLeeBoxNumbering(state, "b1")).toEqual({ on: false });
    expect(chalkLeeBoxNumberingTransaction(state, "missing", true)).toBeNull();
  });
});
