import { getSchema } from "@tiptap/core";
import { history, redo, undo } from "@tiptap/pm/history";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeRulerAttributes, chalkLeeRulerDrag, chalkLeeRulerLabel, chalkLeeRulerReset, chalkLeeRulerTabLabel, chalkLeeRulerTabStop, chalkLeeRulerTransaction, dispatchChalkLeeRulerChange, type ChalkLeeRulerGeometry } from "./ruler";
import { chalkLeeTabStopsTransaction } from "./tabStops";

// A 400px line of 14px characters, zoomed so a point is 1.4 pixels.
const plain: ChalkLeeRulerGeometry = { zeroLeft: 100, zeroRight: 500, left: 100, first: 100, right: 500, minLeft: 100, charPx: 14, pxPerPt: 1.4 };
const plainDefaults = { left: 100, first: 100, right: 500 };

describe("dragging an indent on the ruler", () => {
  it("keeps the first half-character reachable at reduced zoom", () => {
    for (const charPx of [7, 3.5]) {
      const small = { ...plain, charPx };
      const x = plain.left + charPx / 2;
      expect(chalkLeeRulerDrag(small, "first", x, plainDefaults).first).toBe(x);
      expect(chalkLeeRulerDrag(small, "indent", x, plainDefaults).left).toBe(x);
      expect(chalkLeeRulerDrag(small, "right", plain.right - charPx / 2, plainDefaults).right).toBe(plain.right - charPx / 2);
    }
  });

  it("moves the first line by half characters and keeps it in characters", () => {
    const next = chalkLeeRulerDrag(plain, "first", 130, plainDefaults);
    expect(next).toEqual({ left: 100, first: 128, right: 500 });
    expect(chalkLeeRulerAttributes(plain, "first", next, plainDefaults)).toEqual({ firstLineIndentPt: 20, firstLineIndentChars: 2 });
    expect(chalkLeeRulerLabel(plain, "first", next)).toBe("首行缩进 2 字符");
  });

  it("goes back to none of its own near where the document has it", () => {
    const indented = { ...plain, first: 128 };
    expect(chalkLeeRulerAttributes(indented, "first", chalkLeeRulerDrag(indented, "first", 103, { left: 100, first: 100 }), { left: 100, first: 100 }))
      .toEqual({ firstLineIndentPt: null, firstLineIndentChars: null });
    expect(chalkLeeRulerReset("first")).toEqual({ firstLineIndentPt: null, firstLineIndentChars: null });
  });

  it("hangs the later lines with the first staying, and moves both by the left indent", () => {
    const hanging = chalkLeeRulerDrag(plain, "hanging", 128, plainDefaults);
    expect(hanging).toEqual({ left: 128, first: 100, right: 500 });
    expect(chalkLeeRulerAttributes(plain, "hanging", hanging, plainDefaults)).toEqual({ indentLeftPt: 20, firstLineIndentPt: -20, firstLineIndentChars: -2 });
    expect(chalkLeeRulerLabel(plain, "hanging", hanging)).toBe("悬挂缩进 2 字符");
    const both = chalkLeeRulerDrag({ ...plain, first: 128 }, "indent", 142, {});
    expect(both).toEqual({ left: 142, first: 170, right: 500 });
    expect(chalkLeeRulerAttributes({ ...plain, first: 128 }, "indent", both)).toEqual({ indentLeftPt: 30 });
  });

  it("stays clear of the edges, a question's number and the other side", () => {
    expect(chalkLeeRulerDrag(plain, "right", 700).right).toBe(500);
    expect(chalkLeeRulerDrag(plain, "right", 0).right).toBe(128);
    expect(chalkLeeRulerDrag({ ...plain, left: 128, first: 128, minLeft: 120 }, "indent", 40).left).toBe(120);
  });
});

describe("a tab stop on the ruler", () => {
  it("is put in by half characters, inside the lines, and catches on their right end", () => {
    expect(chalkLeeRulerTabStop(plain, 171)).toEqual({ positionPt: 50 });
    expect(chalkLeeRulerTabStop(plain, 498, "right")).toEqual({ positionPt: 285.71, align: "right" });
    expect(chalkLeeRulerTabStop(plain, 900)).toEqual({ positionPt: 285.71 });
    expect(chalkLeeRulerTabStop(plain, 60)).toBeNull();
    expect(chalkLeeRulerTabLabel(plain, { positionPt: 55 })).toBe("制表位 5.5 字符");
  });
});

const schema = getSchema(chalkLeeExtensions);
const p = (id: string, attrs = {}) => ({ type: "paragraph", attrs: { id, ...attrs }, content: [{ type: "text", text: id }] });
function selectAll(content: unknown[]) {
  const doc = schema.nodeFromJSON({ type: "doc", content });
  return EditorState.create({ doc, selection: TextSelection.between(doc.resolve(0), doc.resolve(doc.content.size)), plugins: [history()] });
}

it("sets a first line only where 首行缩进 would, and the other indents in every line but an option", () => {
  const state = selectAll([p("a"), p("listed", { listType: "bullet" })]);
  const own = (attributes: Parameters<typeof chalkLeeRulerTransaction>[1]) => state.apply(chalkLeeRulerTransaction(state, attributes)).doc.content.content.map(node => [node.attrs.firstLineIndentChars, node.attrs.indentRightPt]);
  expect(own({ firstLineIndentPt: 20, firstLineIndentChars: 2 })).toEqual([[2, null], [null, null]]);
  expect(own({ indentRightPt: 20 })).toEqual([[null, 20], [null, 20]]);
});

it("keeps the number on the paper when a body paragraph determines the selected lines' left indent", () => {
  const question = { type: "question", attrs: { id: "q", number: { mode: "auto" } }, content: [{ type: "questionStem", content: [p("stem", { indentLeftPt: 36 })] }] };
  const state = selectAll([question, p("body")]);
  const stem = { ...plain, minLeft: 128, left: 150.4, first: 150.4 };
  const next = state.apply(chalkLeeRulerTransaction(state, { indentLeftPt: 5 }, position => state.doc.nodeAt(position)?.attrs.id === "stem" ? stem : plain));
  expect(next.doc.child(0).child(0).child(0).attrs.indentLeftPt).toBe(20);
  expect(next.doc.child(1).attrs.indentLeftPt).toBe(5);
  undo(next, tr => expect(next.apply(tr).doc.eq(state.doc)).toBe(true));
});

it("releases the hanging indent on a left reset without losing an independent first-line indent", () => {
  const state = selectAll([p("a", { indentLeftPt: 20, firstLineIndentPt: -20, firstLineIndentChars: -2 }), p("b", { indentLeftPt: 20, firstLineIndentPt: 20, firstLineIndentChars: 2 })]);
  const next = state.apply(chalkLeeRulerTransaction(state, chalkLeeRulerReset("indent")));
  expect(next.doc.content.content.map(n => [n.attrs.indentLeftPt, n.attrs.firstLineIndentPt, n.attrs.firstLineIndentChars])).toEqual([[null, null, null], [null, 20, 2]]);
});

it("undoes each ruler action separately from typing on either side of it", () => {
  let state = selectAll([p("a")]);
  const view = { get state() { return state; }, dispatch: (tr: Transaction) => { state = state.apply(tr); } };
  view.dispatch(state.tr.insertText("姓名"));
  const typed = state.doc;
  dispatchChalkLeeRulerChange(view, chalkLeeTabStopsTransaction(state, { to: { positionPt: 72 } }));
  const stopped = state.doc;
  dispatchChalkLeeRulerChange(view, chalkLeeRulerTransaction(state, { indentLeftPt: 18 }));
  const indented = state.doc;
  view.dispatch(state.tr.insertText("甲"));
  for (const doc of [indented, stopped, typed]) {
    expect(undo(state, view.dispatch)).toBe(true);
    expect(state.doc.eq(doc)).toBe(true);
  }
  expect(redo(state, view.dispatch)).toBe(true);
  expect(state.doc.eq(stopped)).toBe(true);
});
