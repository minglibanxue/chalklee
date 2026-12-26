import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeBoxWrapDragWidth, chalkLeeBoxWrapTransaction, chalkLeeBoxWrapWidthTransaction } from "./boxWrap";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions]);
const state = (attrs: Record<string, unknown>) => EditorState.create({ doc: schema.nodes.doc.create(null, [
  schema.nodes.box.create({ id: "note", ...attrs }, schema.nodes.paragraph.create({ id: "p" }, schema.text("旁注"))), schema.nodes.paragraph.create({ id: "after" }, schema.text("正文"))
]) });

describe("the width of a block beside the text", () => {
  it("follows the edge facing the text, between the narrowest and the room there is", () => {
    expect(chalkLeeBoxWrapDragWidth("wrap-right", 120, -30, 300)).toBe(150);
    expect(chalkLeeBoxWrapDragWidth("wrap-left", 120, -30, 300)).toBe(90);
    expect(chalkLeeBoxWrapDragWidth("wrap-left", 120, 500, 300)).toBe(300);
    expect(chalkLeeBoxWrapDragWidth("wrap-right", 120, 500, 300)).toBe(60);
    expect(chalkLeeBoxWrapDragWidth("wrap-right", 40, 500, 300)).toBe(40);
  });

  it("is set, given back to the words, and goes with the wrapping", () => {
    const before = state({ layout: "wrap-right" });
    const set = before.apply(chalkLeeBoxWrapWidthTransaction(before, "note", 113)!);
    expect(set.doc.firstChild!.attrs).toMatchObject({ layout: "wrap-right", widthPt: 113 });
    expect(chalkLeeBoxWrapWidthTransaction(set, "note", 113)).toBeNull();
    expect(set.apply(chalkLeeBoxWrapWidthTransaction(set, "note", null)!).doc.firstChild!.attrs.widthPt).toBeNull();
    expect(set.apply(chalkLeeBoxWrapTransaction(set, "note", null)!).doc.firstChild!.attrs).toMatchObject({ layout: null, widthPt: null });
    expect(chalkLeeBoxWrapWidthTransaction(state({}), "note", 113)).toBeNull();
  });
});
