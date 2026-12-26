import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeRulerAttributes, chalkLeeRulerDrag, chalkLeeRulerLabel, chalkLeeRulerReset, chalkLeeRulerTabLabel, chalkLeeRulerTabStop, chalkLeeRulerTransaction, type ChalkLeeRulerGeometry } from "./ruler";

// A 400px line of 14px characters, zoomed so a point is 1.4 pixels.
const plain: ChalkLeeRulerGeometry = { zeroLeft: 100, zeroRight: 500, left: 100, first: 100, right: 500, minLeft: 100, charPx: 14, pxPerPt: 1.4 };
const plainDefaults = { left: 100, first: 100, right: 500 };

describe("dragging an indent on the ruler", () => {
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

it("sets a first line only where 首行缩进 would, and the other indents in every line but an option", () => {
  const schema = getSchema(chalkLeeExtensions);
  const p = (id: string, attrs = {}) => ({ type: "paragraph", attrs: { id, ...attrs }, content: [{ type: "text", text: id }] });
  const doc = schema.nodeFromJSON({ type: "doc", content: [p("a"), p("listed", { listType: "bullet" })] });
  const base = EditorState.create({ doc }), state = base.apply(base.tr.setSelection(TextSelection.create(doc, 1, doc.content.size - 1)));
  const own = (attributes: Parameters<typeof chalkLeeRulerTransaction>[1]) => state.apply(chalkLeeRulerTransaction(state, attributes)).doc.content.content.map(node => [node.attrs.firstLineIndentChars, node.attrs.indentRightPt]);
  expect(own({ firstLineIndentPt: 20, firstLineIndentChars: 2 })).toEqual([[2, null], [null, null]]);
  expect(own({ indentRightPt: 20 })).toEqual([[null, 20], [null, 20]]);
});
