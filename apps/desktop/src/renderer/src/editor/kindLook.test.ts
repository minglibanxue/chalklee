import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeExtensions } from "./editorSchema";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import {
  chalkLeeKindLookOffer, chalkLeeKindLookRestoreTransaction, chalkLeeKindLookTransaction, chalkLeeKindLookWords, chalkLeeLevelStyleTransaction, chalkLeeOneHeadingLook, chalkLeeOneHeadingLookTransaction, chalkLeeParagraphKindAt
} from "./kindLook";

const schema = getSchema(chalkLeeExtensions);
const red = { type: "textStyle", attrs: { color: "#c00000", fontSizePt: 12 } };
const words = (value: string, marks: unknown[] = []) => ({ type: "text", text: value, ...(marks.length ? { marks } : {}) });
const paragraph = (id: string, content: unknown[], attrs: Record<string, unknown> = {}) => ({ type: "paragraph", attrs: { id, ...attrs }, content });
const heading = (id: string, level: number, content: unknown[], attrs: Record<string, unknown> = {}) => ({ type: "heading", attrs: { id, level, ...attrs }, content });
const question = (id: string, category: number | null, content: unknown[]) => ({
  type: "question", attrs: { id, number: { mode: "auto" }, category },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, content)] }]
});

function paper(content: unknown[], styles?: ChalkLeeEditorLayout["styles"]) {
  const doc = schema.nodeFromJSON({
    type: "doc", attrs: { runtimeLayout: { boxStyles: {}, ...(styles ? { styles } : {}) }, runtimeBody: { fontFamilies: ["Times New Roman", "Songti SC"], fontSizePt: 11 } }, content
  });
  return EditorState.create({ schema, doc });
}

/** The state with the caret inside the block whose id is given. */
function caretIn(state: EditorState, id: string) {
  let at = -1;
  state.doc.descendants((node, position) => { if (node.attrs.id === id) at = position; return at < 0; });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at + 1)));
}

const positionOf = (state: EditorState, id: string) => {
  let at = -1;
  state.doc.descendants((node, position) => { if (node.attrs.id === id) at = position; return at < 0; });
  return at;
};
const nodeOf = (state: EditorState, id: string) => state.doc.nodeAt(positionOf(state, id))!;
const stylesOf = (state: EditorState) => (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).styles;
const textMarks = (state: EditorState, id: string) => nodeOf(state, id).firstChild!.marks.map(mark => mark.type.name === "textStyle" ? { textStyle: mark.attrs } : mark.type.name);

describe("a paragraph's kind", () => {
  it("is its question part's, its class's part for 二类 and after, else its own", () => {
    const state = paper([
      paragraph("p", [words("正文")]), heading("h", 2, [words("标题")]),
      question("a", null, [words("第一题")]), question("b", 2, [words("例题")])
    ]);
    expect(["p", "h", "a_p", "b_p"].map(id => chalkLeeParagraphKindAt(state.doc, positionOf(state, id)))).toEqual(["body", "h2", "q.stem", "q.2.stem"]);
    expect(chalkLeeParagraphKindAt(state.doc, positionOf(state, "a"))).toBeNull();
  });
});

describe("所有正文都改成这样", () => {
  it("gives the letters and spacing of one 正文 to every 正文, each keeping where it sits", () => {
    const start = caretIn(paper([
      paragraph("one", [words("改好的一段", [red])], { textAlign: "center", lineHeight: 2 }),
      paragraph("two", [words("另一段", [{ type: "textStyle", attrs: { fontSizePt: 9 } }])], { textAlign: "right", indentLeftPt: 24 }),
      heading("h", 2, [words("标题", [red])])
    ]), "one");
    expect(chalkLeeKindLookOffer(start)).toMatchObject({ key: "body", label: "正文", spread: true });
    const result = chalkLeeKindLookTransaction(start, positionOf(start, "one"))!;
    expect(result.count).toBe(2);
    const next = start.apply(result.transaction);
    expect(stylesOf(next)?.paragraphs.body.look).toEqual({ color: "#c00000", fontSizePt: 12, lineHeight: 2 });
    // Where each line sits stays its own: the centred one is centred still, the other right and indented.
    expect(nodeOf(next, "one").attrs).toMatchObject({ textAlign: "center", lineHeight: null });
    expect(nodeOf(next, "two").attrs).toMatchObject({ textAlign: "right", indentLeftPt: 24 });
    expect(textMarks(next, "one")).toEqual([]);
    expect(textMarks(next, "two")).toEqual([]);
    // A heading is another kind.
    expect(textMarks(next, "h")).toEqual([{ textStyle: expect.objectContaining({ color: "#c00000" }) }]);
    // Now it looks as its kind does: nothing more to offer.
    expect(chalkLeeKindLookOffer(caretIn(next, "one"))).toBeNull();
    expect(chalkLeeKindLookWords("正文").done).toBe("已把所有正文都改成这样，可撤销");
  });

  it("offers nothing for a paragraph that looks as its kind does, and only going back for the only one of its kind", () => {
    const same = caretIn(paper([paragraph("one", [words("一段", [{ type: "textStyle", attrs: { fontSizePt: 12 } }])])],
      { version: 1, paragraphs: { body: { id: "body", name: "正文", look: { fontSizePt: 12 } } } }), "one");
    expect(chalkLeeKindLookOffer(same)).toBeNull();
    const alone = caretIn(paper([paragraph("one", [words("一段", [red])]), heading("h", 1, [words("标题")])]), "one");
    expect(chalkLeeKindLookOffer(alone)).toMatchObject({ key: "body", spread: false });
  });
});

describe("所有标题 2 都改成这样", () => {
  it("takes a heading's alignment and face with it, the other script's face kept", () => {
    const kaiti = { type: "textStyle", attrs: { fontFamily: "Kaiti SC, KaiTi, STKaiti, serif" } };
    const start = caretIn(paper([
      heading("one", 2, [words("第一节", [{ type: "bold" }, kaiti])], { textAlign: "center" }),
      heading("two", 2, [words("第二节")], { textAlign: "right" }),
      heading("top", 1, [words("第一章")], { textAlign: "center" })
    ]), "one");
    const next = start.apply(chalkLeeKindLookTransaction(start, positionOf(start, "one"))!.transaction);
    // A heading is bold already: bold all over says nothing new.
    expect(stylesOf(next)?.paragraphs.h2.look).toEqual({ textAlign: "center", fontFamilies: ["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti"] });
    // Every 标题 2 follows the style now, its own alignment gone; 标题 1 is left as it was.
    expect(nodeOf(next, "one").attrs.textAlign).toBeNull();
    expect(nodeOf(next, "two").attrs.textAlign).toBeNull();
    expect(nodeOf(next, "top").attrs.textAlign).toBe("center");
    expect(textMarks(next, "one")).toEqual([]);
    // Nor is a heading bold all over, as a converted paper writes them, set apart from its kind.
    expect(chalkLeeKindLookOffer(caretIn(paper([heading("a", 2, [words("一、选择题", [{ type: "bold" }])]), heading("b", 2, [words("二、填空题")])]), "a"))).toBeNull();
  });
});

describe("a question part's look", () => {
  it("goes to the 题干 of its class only", () => {
    const start = caretIn(paper([
      question("a", 2, [words("例题一", [red])]), question("b", 2, [words("例题二", [red])]), question("c", null, [words("普通题", [red])])
    ]), "a_p");
    const offer = chalkLeeKindLookOffer(start);
    expect(offer).toMatchObject({ key: "q.2.stem", label: "例题的题干", spread: true });
    expect(chalkLeeKindLookWords(offer!.label)).toMatchObject({ spread: "所有例题的题干都改成这样", restore: "恢复成例题题干的样子" });
    const next = start.apply(chalkLeeKindLookTransaction(start, offer!.at)!.transaction);
    expect(stylesOf(next)?.paragraphs["q.2.stem"].look).toEqual({ color: "#c00000", fontSizePt: 12 });
    expect(textMarks(next, "b_p")).toEqual([]);
    expect(textMarks(next, "c_p")).toEqual([{ textStyle: expect.objectContaining({ color: "#c00000" }) }]);
  });
});

describe("恢复成正文的样子", () => {
  it("takes one paragraph's own formatting off, where it sits kept", () => {
    const start = caretIn(paper([
      paragraph("one", [words("一段", [red])], { lineHeight: 2, textAlign: "center" }), paragraph("two", [words("另一段", [red])])
    ]), "one");
    const next = start.apply(chalkLeeKindLookRestoreTransaction(start, positionOf(start, "one"))!);
    expect(nodeOf(next, "one").attrs).toMatchObject({ lineHeight: null, textAlign: "center" });
    expect(textMarks(next, "one")).toEqual([]);
    expect(textMarks(next, "two")).toEqual([{ textStyle: expect.objectContaining({ color: "#c00000" }) }]);
    expect(stylesOf(next)).toBeUndefined();
  });
});

describe("只这一处的标题", () => {
  const start = () => paper([heading("one", 2, [words("要点"), words("梳理", [{ type: "textStyle", attrs: { color: "#c00000" } }])]), heading("two", 2, [words("例题")])],
    { version: 1, paragraphs: { h2: { id: "h2", name: "标题 2", look: { fontSizePt: 14, color: "#1f5fbf" } } } });
  const change = (state: EditorState, patch: Parameters<typeof chalkLeeOneHeadingLookTransaction>[2]) => state.apply(chalkLeeOneHeadingLookTransaction(state, positionOf(state, "one"), patch)!);

  it("formats the one heading, its level and the others staying as they are", () => {
    const state = start();
    // A word set apart is not the heading's own look.
    expect(chalkLeeOneHeadingLook(state, positionOf(state, "one"))).toEqual({ look: { fontSizePt: 14, color: "#1f5fbf" }, changed: false });
    const next = change(state, { fontSizePt: 18, fontWeight: "normal", textAlign: "center", spaceBeforePt: 12 });
    expect(chalkLeeOneHeadingLook(next, positionOf(next, "one"))).toEqual({
      look: { fontSizePt: 18, color: "#1f5fbf", fontWeight: "normal", textAlign: "center", spaceBeforePt: 12 }, changed: true
    });
    expect(nodeOf(next, "two").eq(nodeOf(state, "two"))).toBe(true);
    expect(stylesOf(next)).toEqual(stylesOf(state));
    expect(nodeOf(next, "one").lastChild!.marks[0].attrs).toMatchObject({ color: "#c00000", fontSizePt: 18 });
  });

  it("changes one script's face and keeps the other, and takes a setting off again", () => {
    const kai = change(start(), { fontFamilies: ["Times New Roman", "Kaiti SC", "KaiTi"] });
    expect(chalkLeeOneHeadingLook(kai, positionOf(kai, "one"))!.look.fontFamilies).toEqual(["Times New Roman", "Kaiti SC", "KaiTi"]);
    const back = change(kai, { fontFamilies: ["Times New Roman", "Songti SC"] });
    expect(chalkLeeOneHeadingLook(back, positionOf(back, "one"))!.changed).toBe(false);
  });

  it("goes back to its level's look, or gives it to every heading of the level", () => {
    const own = change(start(), { fontSizePt: 18, textAlign: "center" });
    const restored = own.apply(chalkLeeKindLookRestoreTransaction(own, positionOf(own, "one"))!);
    expect(chalkLeeOneHeadingLook(restored, positionOf(restored, "one"))).toMatchObject({ look: { fontSizePt: 14 }, changed: false });
    const spread = own.apply(chalkLeeKindLookTransaction(own, positionOf(own, "one"))!.transaction);
    expect(stylesOf(spread)?.paragraphs.h2.look).toEqual({ fontSizePt: 18, color: "#1f5fbf", textAlign: "center" });
    expect(chalkLeeOneHeadingLook(spread, positionOf(spread, "two"))).toMatchObject({ look: { fontSizePt: 18 }, changed: false });
    expect(chalkLeeOneHeadingLook(spread, 999)).toBeNull();
  });
});

describe("a heading level set on its page", () => {
  const big = { type: "textStyle", attrs: { fontSizePt: 18 } };

  it("takes the place of what every heading of the level carries alike", () => {
    const before = paper([heading("t", 1, [words("勾股定理", [big])], { textAlign: "center", lineHeight: 1.95 }), heading("a", 2, [words("一")], { textAlign: "center" })]);
    const after = before.apply(chalkLeeLevelStyleTransaction(before, "h1", { textAlign: "right", fontSizePt: 22 })!);
    expect(stylesOf(after)?.paragraphs.h1.look).toEqual({ textAlign: "right", fontSizePt: 22 });
    expect(nodeOf(after, "t").attrs).toMatchObject({ textAlign: null, lineHeight: 1.95 });
    expect(textMarks(after, "t")).toEqual([]);
    expect(nodeOf(after, "a").attrs.textAlign).toBe("center");
  });

  it("keeps a heading formatted apart from the others", () => {
    const before = paper([heading("a", 2, [words("一")], { textAlign: "center" }), heading("b", 2, [words("二")])]);
    const after = before.apply(chalkLeeLevelStyleTransaction(before, "h2", { textAlign: "right" })!);
    expect(nodeOf(after, "a").attrs.textAlign).toBe("center");
  });

  it("does nothing where the level already looks so", () => {
    const before = paper([heading("a", 2, [words("一")])]);
    const after = before.apply(chalkLeeLevelStyleTransaction(before, "h2", { textAlign: "right" })!);
    expect(chalkLeeLevelStyleTransaction(after, "h2", { textAlign: "right" })).toBeNull();
  });
});
