import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeFirstLineIndentCss } from "./extensions/editableBlockView";
import { chalkLeeFirstLineIndentTransaction, chalkLeeFirstLines } from "./firstLineIndent";
import { chalkLeeBlockIndentTransaction } from "./textFormatting";

const schema = getSchema(chalkLeeExtensions);
const text = (words: string, fontSizePt?: number) => ({ type: "text", text: words, ...(fontSizePt ? { marks: [{ type: "textStyle", attrs: { fontSizePt } }] } : {}) });
const p = (id: string, attrs: Record<string, unknown> = {}, words = text(id)) => ({ type: "paragraph", attrs: { id, ...attrs }, content: [words] });
function open(content: unknown[]) {
  const doc = schema.nodeFromJSON({ type: "doc", content });
  const state = EditorState.create({ doc });
  return state.apply(state.tr.setSelection(TextSelection.between(doc.resolve(0), doc.resolve(doc.content.size))));
}
const lines = (state: EditorState) => chalkLeeFirstLines(state).map(line => String(line.node.attrs.id));
const own = (state: EditorState) => state.doc.content.content.map(node => [node.attrs.firstLineIndentPt, node.attrs.firstLineIndentChars]);

describe("first-line indent from the toolbar", () => {
  it("moves numbered lines from their text edge and restores the default number columns", () => {
    const question = { type: "question", attrs: { id: "q", number: { mode: "auto" } },
      content: [{ type: "questionStem", content: [p("opening", { indentLeftPt: 0 }), p("later")] }] };
    const group = { type: "questionGroup", attrs: { id: "g", number: { mode: "auto" } }, content: [
      { type: "questionMaterial", content: [p("material")] }, { type: "subQuestionList", content: [question] }
    ] };
    const indents = (state: EditorState) => {
      const values: (number | null)[] = [];
      state.doc.descendants(node => { if (node.type.name === "paragraph") values.push(node.attrs.indentLeftPt); });
      return values;
    };
    let state = open([group]);
    state = state.apply(chalkLeeBlockIndentTransaction(state, 18));
    expect(indents(state)).toEqual([36, 40, 40]);
    state = state.apply(chalkLeeBlockIndentTransaction(state, -18));
    expect(indents(state)).toEqual([null, null, null]);
    state = state.apply(state.tr.setDocAttribute("runtimeLayout", { questionNumbering: { slotPt: 30, subStyle: "circle" } }));
    expect(indents(state.apply(chalkLeeBlockIndentTransaction(state, 18)))).toEqual([48, 36, 36]);
  });

  it("is for running text, and for headings and questions where nothing else is selected, never a list, a centred line or one after a number", () => {
    const heading = { type: "heading", attrs: { id: "h", level: 2 }, content: [text("标题")] };
    const question = { type: "question", attrs: { id: "q", number: { mode: "auto" } }, content: [{ type: "questionStem", content: [p("opening"), p("later")] }] };
    expect(lines(open([heading, p("running"), p("listed", { listType: "bullet" }), p("centred", { textAlign: "center" }), question]))).toEqual(["running"]);
    expect(lines(open([heading, question]))).toEqual(["later"]);
    const passage = (mode: string) => ({ type: "questionGroup", attrs: { id: "g", number: { mode } }, content: [{ type: "questionMaterial", content: [p("first"), p("second")] }, { type: "subQuestionList", content: [question] }] });
    expect(lines(open([passage("continue")]))).toEqual(["first", "second"]);
    // A numbered group's material is its stem.
    expect(lines(open([p("running"), passage("auto")]))).toEqual(["running"]);
    expect(lines(open([heading]))).toEqual(["h"]);
    expect(lines(open([p("listed", { listType: "ordered" })]))).toEqual([]);
  });

  it("sets several in by two characters in one step, leaving those that are, and goes by their kind where that agrees", () => {
    let state = open([p("plain"), p("converted", { firstLineIndentPt: 21 }), p("taken off", { firstLineIndentPt: 0 })]);
    const shown = (marks: Array<[indented: boolean, byKind: boolean]>) => chalkLeeFirstLines(state).map((line, index) => ({ ...line, indented: marks[index][0], byKind: marks[index][1], sizePt: 10.5 }));
    state = state.apply(chalkLeeFirstLineIndentTransaction(state, shown([[false, false], [true, false], [false, true]]), true));
    expect(own(state)).toEqual([[21, 2], [21, null], [null, null]]);
    // Off again: nothing is left where the kind sets no indent, and where 正文 does this one line says it has none.
    state = state.apply(chalkLeeFirstLineIndentTransaction(state, shown([[true, false], [true, false], [true, true]]), false));
    expect(own(state)).toEqual([[null, null], [null, null], [0, null]]);
  });

  it("stays two characters when the words are made larger", () => {
    const node = (attrs: Record<string, unknown>, size?: number) => schema.nodeFromJSON(p("a", attrs, text("春天来了", size)));
    expect(chalkLeeFirstLineIndentCss(node({ firstLineIndentPt: 21, firstLineIndentChars: 2 }))).toBe("2em");
    expect(chalkLeeFirstLineIndentCss(node({ firstLineIndentPt: 21, firstLineIndentChars: 2 }, 16))).toBe("32pt");
    expect(chalkLeeFirstLineIndentCss(node({ firstLineIndentPt: 21 }, 16))).toBe("21pt");
    expect(chalkLeeFirstLineIndentCss(node({}))).toBeNull();
  });

  it("takes a hanging indent off with the left indent it hangs from", () => {
    let state = open([p("hung", { indentLeftPt: 18, firstLineIndentPt: -18 }), p("set in", { indentLeftPt: 18, firstLineIndentPt: 21, firstLineIndentChars: 2 })]);
    state = state.apply(chalkLeeBlockIndentTransaction(state, -18));
    expect(state.doc.content.content.map(node => node.attrs.indentLeftPt)).toEqual([null, null]);
    expect(own(state)).toEqual([[null, null], [21, 2]]);
  });
});
