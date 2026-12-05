import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeIndentRulerTransaction, chalkLeeRulerAttributes, chalkLeeRulerDrag, chalkLeeRulerLabel, chalkLeeRulerReset, type ChalkLeeRulerGeometry } from "./indentRuler";

// A later stem line at 100%: its text lined up 18pt (24px) in, under 14px (10.5pt) characters.
const line: ChalkLeeRulerGeometry = { zeroLeft: 100, zeroRight: 700, left: 124, first: 124, right: 700, minLeft: 100, charPx: 14, pxPerPt: 4 / 3 };
const defaults = { left: 124, first: 124, right: 700 };

describe("indent ruler", () => {
  it("indents the first line by half characters from the later lines, past them as a hanging indent", () => {
    const indented = chalkLeeRulerDrag(line, "first", 153, defaults);
    expect(indented).toEqual({ left: 124, first: 152, right: 700 });
    expect(chalkLeeRulerAttributes(line, "first", indented, defaults)).toEqual({ firstLineIndentPt: 21 });
    expect(chalkLeeRulerLabel(line, "first", indented)).toBe("首行缩进 2 字符");
    const hanging = chalkLeeRulerDrag(line, "first", 111, defaults);
    expect(chalkLeeRulerAttributes(line, "first", hanging, defaults)).toEqual({ firstLineIndentPt: -10.5 });
    expect(chalkLeeRulerLabel(line, "first", hanging)).toBe("悬挂缩进 1 字符");
  });

  it("moves the later lines alone with the hanging marker and the whole paragraph with the indent marker", () => {
    const hanging = chalkLeeRulerDrag(line, "hanging", 150, defaults);
    expect(hanging).toEqual({ left: 152, first: 124, right: 700 });
    expect(chalkLeeRulerAttributes(line, "hanging", hanging, defaults)).toEqual({ indentLeftPt: 39, firstLineIndentPt: -21 });
    expect(chalkLeeRulerLabel(line, "hanging", hanging)).toBe("悬挂缩进 2 字符");
    const whole = chalkLeeRulerDrag({ ...line, first: 152 }, "indent", 150, {});
    expect(whole).toEqual({ left: 149, first: 177, right: 700 });
    expect(chalkLeeRulerAttributes({ ...line, first: 152 }, "indent", whole, {})).toEqual({ indentLeftPt: 36.75 });
    expect(chalkLeeRulerLabel(line, "indent", whole)).toBe("左缩进 3.5 字符");
  });

  it("leaves an indent to the document when it is dragged back onto its default", () => {
    expect(chalkLeeRulerAttributes(line, "first", chalkLeeRulerDrag(line, "first", 127, defaults), defaults)).toEqual({ firstLineIndentPt: null });
    expect(chalkLeeRulerAttributes(line, "right", chalkLeeRulerDrag(line, "right", 698, defaults), defaults)).toEqual({ indentRightPt: null });
    const explicit = { ...line, left: 149, first: 149 };
    expect(chalkLeeRulerAttributes(explicit, "indent", chalkLeeRulerDrag(explicit, "indent", 125, { left: 124 }), { left: 124 })).toEqual({ indentLeftPt: null });
  });

  it("keeps the text clear of a question number and two characters wide", () => {
    const opening = { ...line, minLeft: 124 };
    expect(chalkLeeRulerDrag(opening, "indent", 90, {}).left).toBe(124);
    expect(chalkLeeRulerDrag(opening, "first", 90, {}).first).toBe(124);
    expect(chalkLeeRulerDrag(line, "right", 130, {}).right).toBe(152);
    expect(chalkLeeRulerDrag(line, "hanging", 699, {}).left).toBe(672);
  });

  it("sets the selected paragraphs together in one step and puts an indent back on a double click", () => {
    const schema = getSchema([StarterKit.configure({ document: false, paragraph: false, heading: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode]);
    const doc = schema.nodes.doc.create(null, ["一", "二", "三"].map(text => schema.nodes.paragraph.create(null, schema.text(text))));
    let state = EditorState.create({ doc });
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2, 5)));
    state = state.apply(chalkLeeIndentRulerTransaction(state, { indentLeftPt: 21, firstLineIndentPt: -10.5 }));
    const indents = () => state.doc.content.content.map(node => [node.attrs.indentLeftPt, node.attrs.firstLineIndentPt]);
    expect(indents()).toEqual([[21, -10.5], [21, -10.5], [null, null]]);
    state = state.apply(chalkLeeIndentRulerTransaction(state, chalkLeeRulerReset("indent")));
    expect(indents()).toEqual([[null, -10.5], [null, -10.5], [null, null]]);
    expect(chalkLeeIndentRulerTransaction(state, chalkLeeRulerReset("indent")).docChanged).toBe(false);
  });
});
