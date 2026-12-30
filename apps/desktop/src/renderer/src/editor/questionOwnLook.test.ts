import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { CHALKLEE_BOX_PRESETS, chalkLeeBoxPresetStyleName } from "../../../shared/document/boxPresets";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeQuestionFrameName, type ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeSetQuestionsCategoryTransaction } from "./questionCategories";
import { chalkLeeClassFrameTransaction } from "./boxStyles";
import { chalkLeeOneQuestionLookOf, chalkLeeOneQuestionLookTransaction, chalkLeeOwnLooksIn, chalkLeeOwnLookOf, chalkLeeQuestionAt, chalkLeeQuestionLookForKindTransaction, chalkLeeQuestionOwnLookTransaction, chalkLeeRestoreQuestionLookTransaction, groupQuestionLooks } from "./questionOwnLook";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false, heading: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions]);
const question = (id: string, category: number | null = 2) => schema.nodes.question.create({ id, number: { mode: "auto" }, category },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, schema.nodes.paragraph.create({ id: `${id}_p` }, schema.text(`第 ${id} 题`))));
const state = (content: ReturnType<typeof question>[], layout = { boxStyles: {} } as ChalkLeeEditorLayout) => EditorState.create({ doc: schema.nodes.doc.create({ runtimeLayout: layout, runtimeBody: { fontFamilies: ["KaTeX_Main"], fontSizePt: 11, lineHeight: 1.5, color: "#111111" } }, content), plugins: [history()] });
const layoutOf = (current: EditorState) => current.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
const looks = (current: EditorState) => current.doc.content.content.map(node => node.attrs.ownLook);
const preset = (id: string) => { const found = CHALKLEE_BOX_PRESETS.find(item => item.id === id)!; return { name: chalkLeeBoxPresetStyleName(found.id), style: found.style }; };

describe("只这一道", () => {
  it("shares identical overrides without mixing kinds or separate numbering choices", () => {
    const own = { color: "#336699" };
    const groups = groupQuestionLooks([
      { id: "a", category: 2, own }, { id: "b", category: 3, own },
      { id: "c", category: 2, own: { ...own, brackets: true } }, { id: "d", category: 2, own: { ...own } }
    ]);
    expect(groups.map(group => group.ids)).toEqual([["a", "d"], ["b"], ["c"]]);
  });

  it("draws one question its own way, the rest of its kind untouched and later changes of the kind passing it by", () => {
    const before = state([question("a"), question("b")]);
    const framed = before.apply(chalkLeeQuestionOwnLookTransaction(before, "a", { color: "#aa0000" }, preset("grid"))!);
    expect(looks(framed)).toEqual([{ color: "#aa0000", boxStyleRef: "box.preset-grid" }, null]);
    expect(framed.doc.firstChild!.attrs.category).toBe(2);
    const kind = framed.apply(chalkLeeClassFrameTransaction(framed, 2, preset("sticky"))!);
    const frame = (index: number) => chalkLeeQuestionFrameName(layoutOf(kind), 2, kind.doc.child(index).attrs.ownLook);
    expect([frame(0), frame(1)]).toEqual(["box.preset-grid", "box.preset-sticky"]);
    expect(chalkLeeOwnLooksIn(kind.doc)).toEqual([{ id: "a", category: 2, own: { color: "#aa0000", boxStyleRef: "box.preset-grid" } }]);
    // No frame at all is a look of its own too.
    const bare = kind.apply(chalkLeeQuestionOwnLookTransaction(kind, "a", {}, null)!);
    expect(looks(bare)[0]).toEqual({ color: "#aa0000", boxStyleRef: "" });
    expect(chalkLeeQuestionFrameName(layoutOf(bare), 2, bare.doc.firstChild!.attrs.ownLook)).toBeNull();
    expect(Object.keys(layoutOf(bare).boxStyles)).toEqual(["box.preset-sticky"]);
  });

  it("takes its kind's look again, one setting at a time or all at once", () => {
    const before = state([question("a")]);
    const own = before.apply(chalkLeeQuestionOwnLookTransaction(before, "a", { color: "#aa0000", spaceBeforePt: 20 })!);
    const less = own.apply(chalkLeeQuestionOwnLookTransaction(own, "a", { color: null })!);
    expect(looks(less)).toEqual([{ spaceBeforePt: 20 }]);
    expect(looks(less.apply(chalkLeeQuestionOwnLookTransaction(less, "a", { spaceBeforePt: null })!))).toEqual([null]);
    expect(looks(own.apply(chalkLeeRestoreQuestionLookTransaction(own, "a")!))).toEqual([null]);
    expect(chalkLeeRestoreQuestionLookTransaction(before, "a")).toBeNull();
  });

  it("gives a 普通题's look to every 普通题 and to no other kind", () => {
    const before = state([question("a", null), question("b", null), question("c", 2)]);
    const own = before.apply(chalkLeeQuestionOwnLookTransaction(before, "a", { numberLook: "pill", spaceBeforePt: 20, text: { italic: true } }, preset("grid"))!);
    const all = own.apply(chalkLeeQuestionLookForKindTransaction(own, "a")!), table = layoutOf(all).styles;
    expect(looks(all)).toEqual([null, null, null]);
    expect(table?.categories).toEqual({ 1: { numberLook: "pill", boxStyleRef: "box.preset-grid", apart: { spaceBeforePt: 20 } } });
    expect(Object.keys(table?.paragraphs ?? {})).toEqual(["q.1"]);
    expect(chalkLeeQuestionFrameName(layoutOf(all), 2, null)).toBeNull();
  });

  it("gives its look to every question of its kind, in one step to undo", () => {
    const before = state([question("a"), question("b"), question("c", 3)]);
    const own = before.apply(chalkLeeQuestionOwnLookTransaction(before, "a", { numberLook: "duo", spaceBeforePt: 20 }, preset("grid"))!);
    const other = own.apply(chalkLeeQuestionOwnLookTransaction(own, "b", { color: "#aa0000" })!);
    const practice = other.apply(chalkLeeQuestionOwnLookTransaction(other, "c", { color: "#00aa00" })!);
    const all = practice.apply(chalkLeeQuestionLookForKindTransaction(practice, "a")!);
    expect(looks(all)).toEqual([null, null, { color: "#00aa00" }]);
    expect(layoutOf(all).styles?.categories?.["2"]).toMatchObject({ numberLook: "duo", spaceBeforePt: 20, boxStyleRef: "box.preset-grid" });
    expect(Object.keys(layoutOf(all).boxStyles)).toEqual(["box.preset-grid"]);
    const single = EditorState.create({ doc: practice.doc, plugins: [history()] });
    let back = single.apply(chalkLeeQuestionLookForKindTransaction(single, "a")!);
    undo(back, tr => { back = back.apply(tr); });
    expect(back.doc.eq(practice.doc)).toBe(true);
  });

  it("takes a look of the template for itself, whatever its kind had, and its kind's again", () => {
    const grid = preset("grid"), sticky = preset("sticky"), style = (key: string, fontSizePt: number) => ({ id: key, name: key, look: { fontSizePt } });
    const template = {
      boxStyles: { [grid.name]: grid.style, [sticky.name]: sticky.style },
      styles: { version: 1 as const, paragraphs: { "q.2": style("q.2", 14) }, categories: { "2": { numberLook: "duo" as const, color: "#aa0000", boxStyleRef: grid.name, spaceBeforePt: 20 }, "3": { boxStyleRef: sticky.name } } }
    };
    const before = state([question("a"), question("b")], { boxStyles: { [grid.name]: grid.style }, styles: structuredClone(template.styles) } as ChalkLeeEditorLayout);
    const look = (current: EditorState) => chalkLeeOneQuestionLookOf(current.doc, 2, chalkLeeOwnLookOf(current.doc.firstChild), template, "例题");
    expect(look(before)).toBe(2);
    expect(chalkLeeOneQuestionLookTransaction(before, "a", template, 2)).toBeNull();
    const third = before.apply(chalkLeeOneQuestionLookTransaction(before, "a", template, 3)!);
    // What 例题 says and the taken look does not is said too: words in the number's place, in the paper's colour and size.
    expect(looks(third)).toEqual([{ boxStyleRef: sticky.name, numberLook: "none", color: "#113264", spaceBeforePt: 6, text: { fontSizePt: expect.any(Number) } }, null]);
    expect([look(third), layoutOf(third).styles]).toEqual([3, template.styles]);
    const plain = third.apply(chalkLeeOneQuestionLookTransaction(third, "a", template, 1)!);
    expect([looks(plain)[0]!.boxStyleRef, look(plain)]).toEqual(["", 1]);
    const changed = plain.apply(chalkLeeQuestionOwnLookTransaction(plain, "a", { color: "#0000aa" })!);
    expect(look(changed)).toBeNull();
    expect(looks(changed.apply(chalkLeeOneQuestionLookTransaction(changed, "a", template, 2)!))).toEqual([null, null]);
  });

  it("gives its words to every question of its kind too", () => {
    const before = state([question("a"), question("b")]);
    const own = before.apply(chalkLeeQuestionOwnLookTransaction(before, "a", { text: { fontSizePt: 14, fontWeight: "bold" } })!);
    const all = own.apply(chalkLeeQuestionLookForKindTransaction(own, "a")!);
    expect([looks(all), layoutOf(all).styles?.paragraphs["q.2"].look]).toEqual([[null, null], { fontSizePt: 14, fontWeight: "bold" }]);
  });

  it("goes when the question is given another kind, and a place in a question finds the question", () => {
    const before = state([question("a"), question("b")]);
    const own = before.apply(chalkLeeQuestionOwnLookTransaction(before, "a", { color: "#aa0000" })!);
    expect(looks(own.apply(chalkLeeSetQuestionsCategoryTransaction(own, new Set(["a"]), 3)!.transaction))).toEqual([null, null]);
    expect(chalkLeeQuestionAt(own.doc, 5)?.node.attrs.id).toBe("a");
    expect(chalkLeeQuestionAt(own.doc, own.doc.firstChild!.nodeSize)?.node.attrs.id).toBe("b");
  });
});
