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
import { chalkLeeOwnLooksIn, chalkLeeQuestionAt, chalkLeeQuestionLookForKindTransaction, chalkLeeQuestionOwnLookTransaction, chalkLeeRestoreQuestionLookTransaction } from "./questionOwnLook";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false, heading: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions]);
const question = (id: string, category: number | null = 2) => schema.nodes.question.create({ id, number: { mode: "auto" }, category },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, schema.nodes.paragraph.create({ id: `${id}_p` }, schema.text(`第 ${id} 题`))));
const state = (content: ReturnType<typeof question>[], layout = { boxStyles: {} } as ChalkLeeEditorLayout) => EditorState.create({ doc: schema.nodes.doc.create({ runtimeLayout: layout }, content), plugins: [history()] });
const layoutOf = (current: EditorState) => current.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
const looks = (current: EditorState) => current.doc.content.content.map(node => node.attrs.ownLook);
const preset = (id: string) => { const found = CHALKLEE_BOX_PRESETS.find(item => item.id === id)!; return { name: chalkLeeBoxPresetStyleName(found.id), style: found.style }; };

describe("只这一道", () => {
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

  it("goes when the question is given another kind, and a place in a question finds the question", () => {
    const before = state([question("a"), question("b")]);
    const own = before.apply(chalkLeeQuestionOwnLookTransaction(before, "a", { color: "#aa0000" })!);
    expect(looks(own.apply(chalkLeeSetQuestionsCategoryTransaction(own, new Set(["a"]), 3)!.transaction))).toEqual([null, null]);
    expect(chalkLeeQuestionAt(own.doc, 5)?.node.attrs.id).toBe("a");
    expect(chalkLeeQuestionAt(own.doc, own.doc.firstChild!.nodeSize)?.node.attrs.id).toBe("b");
  });
});
