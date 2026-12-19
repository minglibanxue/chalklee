import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { undo, history } from "@tiptap/pm/history";
import { describe, expect, it } from "vitest";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeFramedChoiceTransaction, chalkLeeFramedTypeOptions } from "./framedTypeChoice";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words));
const layout = { boxStyles: { "box.note": { frame: { label: "注意" } } } } as unknown as ChalkLeeEditorLayout;
function paper(held: ReturnType<typeof text>[]) {
  const doc = schema.nodes.doc.create({ runtimeLayout: layout }, [text("a", "前一段"), schema.nodes.box.create({ id: "n", styleRef: "box.note", label: "注意" }, held)]);
  const at = doc.child(0).nodeSize;
  return { state: EditorState.create({ doc, selection: TextSelection.create(doc, at + 3), plugins: [history()] }), at };
}

describe("a framed block's tag", () => {
  it("lists every paragraph type, as any paragraph's tag does, its own framed type among them", () => {
    const { state, at } = paper([text("p", "开方时不要漏掉负根。")]);
    const labels = chalkLeeFramedTypeOptions(state, at).map(option => option.label);
    expect(labels).toEqual(expect.arrayContaining(["正文", "大标题", "副标题", "标题 1", "一类题", "二类题", "学习目标", "注意", "方法"]));
    expect(chalkLeeFramedTypeOptions(state, at).find(option => option.value === "paragraph")?.title).toBe("去掉栏目，内容留在原处");
  });

  it("makes what the frame holds a 标题 or 副标题, the frame going, in one undo step", () => {
    const { state, at } = paper([text("p", "开方时不要漏掉负根。"), text("q", "配方时两边同加一次项系数一半的平方。")]);
    const after = state.apply(chalkLeeFramedChoiceTransaction(state, at, "heading-2")!.transaction);
    expect(after.doc.childCount).toBe(3);
    expect([after.doc.child(1).type.name, after.doc.child(1).attrs.level, after.doc.child(2).type.name]).toEqual(["heading", 2, "heading"]);
    let back = after;
    undo(back, tr => { back = back.apply(tr); });
    expect(back.doc.eq(state.doc)).toBe(true);
  });

  it("keeps the frame for a list, a way of writing 正文", () => {
    const { state, at } = paper([text("p", "先移项"), text("q", "再配方")]);
    const after = state.apply(chalkLeeFramedChoiceTransaction(state, at, "ordered")!.transaction);
    expect(after.doc.child(1).type.name).toBe("box");
    expect(after.doc.child(1).textContent).toBe("先移项再配方");
  });
});
