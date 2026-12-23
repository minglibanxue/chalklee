import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, Plugin } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeeParagraphNode, ChalkLeeInlineMathNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeFindReplaceExtension, chalkLeeFindKey, chalkLeeFindMatches, chalkLeeFindStepTransaction, chalkLeeFindTransaction, chalkLeeFoundParagraphs, chalkLeeFoundParagraphsTransaction, chalkLeeReplaceTransaction } from "./findReplace";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false, heading: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeInlineMathNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ...chalkLeeStructuralExtensions]);
const findPlugin = (ChalkLeeFindReplaceExtension.config.addProseMirrorPlugins as () => Plugin[]).call({})[0];

function state() {
  const bold = schema.marks.bold.create();
  const doc = schema.nodes.doc.create(null, [
    schema.nodes.paragraph.create({ id: "title" }, [schema.text("2025 学年"), schema.text("期中", [bold])]),
    schema.nodes.question.create({ id: "q", number: { mode: "auto" } }, [
      schema.nodes.questionStem.create({ id: "stem" }, schema.nodes.paragraph.create({ id: "p" }, [
        schema.text("２０２５年 "), schema.nodes.mathInline.create({ latex: "x" }), schema.text("2025")
      ]))
    ])
  ]);
  return EditorState.create({ schema, doc, plugins: [findPlugin, history()] });
}

describe("find and replace in a paper", () => {
  it("steps through consecutive hits inside a drawing, preserving other copies", () => {
    const attrs = { id: "a", assetId: "original", svgText: ["甲甲", "乙甲"] };
    const doc = schema.nodes.doc.create(null, [schema.nodes.image.create(attrs), schema.nodes.image.create({ ...attrs, id: "b" })]);
    let s = EditorState.create({ schema, doc, plugins: [findPlugin, history()] });
    s = s.apply(chalkLeeFindTransaction(s, "甲"));
    expect(chalkLeeFoundParagraphs(s, "heading1", true)).toEqual({ change: [], same: 0, fixed: 2 });
    s = s.apply(chalkLeeReplaceTransaction(s, "甲组", false)!);
    expect(chalkLeeFindKey.getState(s)).toMatchObject({ current: 1 });
    expect(s.doc.child(0).attrs.svgText).toEqual(["甲组甲", "乙甲"]);
    expect(s.doc.child(1).attrs.svgText).toEqual(["甲甲", "乙甲"]);
    expect(undo(s, tr => { s = s.apply(tr); })).toBe(true);
    expect(s.doc.eq(doc)).toBe(true);
  });

  it("replaces a variable in a diagram formula without converting it to plain text", () => {
    const figure = schema.nodes.image.create({ id: "g", assetId: "a", svgText: ["x", { latex: "\\frac{x}{x+1}" }] });
    const doc = schema.nodes.doc.create(null, [figure]);
    let s = EditorState.create({ schema, doc, plugins: [findPlugin, history()] });
    s = s.apply(chalkLeeFindTransaction(s, "x"));
    expect(chalkLeeFindKey.getState(s)?.matches).toHaveLength(3);
    s = s.apply(chalkLeeReplaceTransaction(s, "y", true)!);
    expect(s.doc.firstChild!.attrs.svgText).toEqual(["y", { latex: "\\frac{y}{y+1}" }]);
    expect(undo(s, tr => { s = s.apply(tr); })).toBe(true);
    expect(s.doc.eq(doc)).toBe(true);
  });

  it("replaces text and inline labels with captures in reading order in one undo", () => {
    const figure = schema.nodes.imageInline.create({ id: "a", assetId: "original", svgText: ["题2题3", "题4"] });
    const doc = schema.nodes.doc.create(null, [schema.nodes.paragraph.create({ id: "p" }, [schema.text("题1"), figure, schema.text("题5")])]);
    let s = EditorState.create({ schema, doc, plugins: [findPlugin, history()] });
    s = s.apply(chalkLeeFindTransaction(s, "题([0-9])", true));
    expect(chalkLeeFindKey.getState(s)?.matches.map(hit => hit.label?.index)).toEqual([undefined, 0, 0, 1, undefined]);
    s = s.apply(chalkLeeReplaceTransaction(s, "第$1题", true)!);
    expect(s.doc.textContent).toBe("第1题第5题");
    expect(s.doc.child(0).child(1).attrs.svgText).toEqual(["第2题第3题", "第4题"]);
    expect(undo(s, tr => { s = s.apply(tr); })).toBe(true);
    expect(s.doc.eq(doc)).toBe(true);
    expect(chalkLeeFindMatches(doc, ".+", true)).toHaveLength(1);
  });

  it("finds text across formatting and full-width digits, but not across a formula", () => {
    const doc = state().doc;
    expect(chalkLeeFindMatches(doc, "2025").map(match => doc.textBetween(match.from, match.to))).toEqual(["2025", "２０２５", "2025"]);
    expect(chalkLeeFindMatches(doc, "学年期中")).toHaveLength(1);
    expect(chalkLeeFindMatches(doc, "年 2025")).toHaveLength(0);
  });

  it("steps through matches and selects the current one", () => {
    let current = state();
    current = current.apply(chalkLeeFindTransaction(current, "2025"));
    expect(chalkLeeFindKey.getState(current)).toMatchObject({ current: 0 });
    current = current.apply(chalkLeeFindStepTransaction(current, -1)!);
    expect(chalkLeeFindKey.getState(current)?.current).toBe(2);
    expect(current.doc.textBetween(current.selection.from, current.selection.to)).toBe("2025");
  });

  it("replaces one match keeping its formatting, then all remaining matches in one undo step", () => {
    let current = state();
    current = current.apply(chalkLeeFindTransaction(current, "期中"));
    current = current.apply(chalkLeeReplaceTransaction(current, "期末", false)!);
    expect(current.doc.firstChild!.textContent).toBe("2025 学年期末");
    expect(current.doc.firstChild!.lastChild!.marks.map(mark => mark.type.name)).toEqual(["bold"]);

    current = current.apply(chalkLeeFindTransaction(current, "2025"));
    const before = current.doc;
    current = current.apply(chalkLeeReplaceTransaction(current, "2026", true)!);
    expect(chalkLeeFindMatches(current.doc, "2026")).toHaveLength(3);
    expect(chalkLeeFindKey.getState(current)?.matches).toHaveLength(0);
    expect(undo(current, transaction => { current = current.apply(transaction); })).toBe(true);
    expect(current.doc.eq(before)).toBe(true);
  });

  it("deleting a match by replacing it with nothing keeps the paragraph", () => {
    let current = state();
    current = current.apply(chalkLeeFindTransaction(current, "2025 学年期中"));
    current = current.apply(chalkLeeReplaceTransaction(current, "", true)!);
    expect(current.doc.firstChild!.type.name).toBe("paragraph");
    expect(current.doc.firstChild!.attrs.id).toBe("title");
  });
});

describe("finding by a regular expression", () => {
  const paragraph = (id: string, ...content: Parameters<typeof schema.nodes.paragraph.create>[1][]) => schema.nodes.paragraph.create({ id }, content.flat() as never);
  const math = (latex: string) => schema.nodes.mathInline.create({ latex });
  const open = (...blocks: ReturnType<typeof paragraph>[]) => EditorState.create({ schema, doc: schema.nodes.doc.create(null, blocks), plugins: [findPlugin, history()] });
  const handout = () => open(
    paragraph("a", schema.text("专题一：数轴")), paragraph("b", schema.text("见专题一：数轴")), paragraph("c", schema.text("专题２: "), math("x"), schema.text("与相反数")),
    schema.nodes.question.create({ id: "q", number: { mode: "auto" } }, [schema.nodes.questionStem.create({ id: "s" }, paragraph("d", schema.text("专题三：题干")))])
  );
  const found = (state: EditorState, query: string) => chalkLeeFindMatches(state.doc, query, true).map(match => state.doc.textBetween(match.from, match.to, "", "□"));
  const search = (state: EditorState, query: string) => state.apply(chalkLeeFindTransaction(state, query, true));

  it("matches each paragraph from start to end, through a formula and either width", () => {
    const state = handout();
    expect(found(state, "^专题.*$")).toEqual(["专题一：数轴", "专题２: □与相反数", "专题三：题干"]);
    expect(found(state, "专题[一1-9]：")).toEqual(["专题一：", "专题一：", "专题２:"]);
    expect(found(state, "专题(")).toEqual([]);
    expect(found(state, "x*")).toEqual([]);
  });

  it("puts what a group matched back with its formatting and formulas", () => {
    let state = open(paragraph("a", schema.text("第1章 ", [schema.marks.bold.create()]), math("x"), schema.text("的值")), paragraph("b", schema.text("第2章 圆")));
    state = search(state, "^第(\\d)章 (.*)$");
    const before = state.doc;
    state = state.apply(chalkLeeReplaceTransaction(state, "$1. $2", true)!);
    expect(state.doc.child(0).toJSON().content).toEqual([
      { type: "text", marks: [{ type: "bold" }], text: "1. " }, { type: "mathInline", attrs: { latex: "x" } }, { type: "text", text: "的值" }
    ]);
    expect(state.doc.child(1).textContent).toBe("2. 圆");
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(before)).toBe(true);
  });

  it("sets the whole paragraphs found to a heading in one undo step, leaving a question's alone", () => {
    let state = search(handout(), "^专题.*");
    const before = state.doc;
    expect(chalkLeeFoundParagraphs(state, "heading-2", true)).toMatchObject({ change: [{}, {}], same: 0, fixed: 1 });
    state = state.apply(chalkLeeFoundParagraphsTransaction(state, "heading-2", true)!);
    expect(state.doc.content.content.map(node => node.type.name === "heading" ? node.attrs.level : node.type.name)).toEqual([2, "paragraph", 2, "question"]);
    expect(state.doc.child(2).content.eq(before.child(2).content)).toBe(true);
    expect(chalkLeeFindKey.getState(state)).toMatchObject({ current: 0, matches: [{}, {}, {}] });
    expect(chalkLeeFoundParagraphsTransaction(state, "heading-2", true)).toBeNull();
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(before)).toBe(true);
  });

  it("sets the current match's paragraph, then goes on to the next", () => {
    let state = search(handout(), "专题");
    state = state.apply(chalkLeeFoundParagraphsTransaction(state, "heading-3", false)!);
    expect(state.doc.child(0).type.name).toBe("heading");
    expect(state.doc.child(1).type.name).toBe("paragraph");
    expect(chalkLeeFindKey.getState(state)?.current).toBe(1);
  });
});
