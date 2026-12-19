import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeIsKnowledgeBox, chalkLeeKnowledgeRangeAt, chalkLeeUnwrapKnowledge, chalkLeeWrapKnowledge } from "./knowledgeBoxes";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words));
const heading = (id: string, words: string) => schema.nodes.heading.create({ id, level: 2 }, schema.text(words));
const layout = { boxStyles: { "box.note": { frame: { label: "注意" } } }, styles: {} } as unknown as ChalkLeeEditorLayout;
const stateOf = (blocks: ReturnType<typeof text>[]) => EditorState.create({ doc: schema.nodes.doc.create({ runtimeLayout: layout }, blocks) });
const shape = (state: EditorState) => {
  const out: string[] = [];
  state.doc.forEach(node => out.push(node.type.name === "box" ? `box(${node.content.content.map(child => child.textContent).join("|")})` : `${node.type.name}:${node.textContent}`));
  return out;
};

describe("knowledge as a 知识 栏目", () => {
  it("puts the words between headings in 知识 栏目, the headings left above them, as the paper looked", () => {
    const state = stateOf([heading("h", "一、一元二次方程"), text("a", "形如 ax²+bx+c=0 的方程。"), text("b", "a 不能为 0。"), heading("i", "二、解法"), text("c", "配方法。"), text("d", "后一段")]);
    const transaction = state.tr;
    const ends = chalkLeeWrapKnowledge(transaction, "h", "c");
    const after = state.apply(transaction);
    expect(shape(after)).toEqual(["heading:一、一元二次方程", "box(形如 ax²+bx+c=0 的方程。|a 不能为 0。)", "heading:二、解法", "box(配方法。)", "paragraph:后一段"]);
    // The first block is still the heading; the last is now the 栏目 holding 配方法。
    expect(ends?.firstId).toBe("h");
    expect(ends?.lastId).toBe(String(after.doc.child(3).attrs.id));
    expect(chalkLeeIsKnowledgeBox(after.doc, after.doc.child(1))).toBe(true);
    // 不加框: its look is in the document, and its title is not printed.
    const box = after.doc.child(1);
    const styles = (after.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles;
    expect(styles[String(box.attrs.styleRef)]?.border?.style).toBe("none");
    expect(styles[String(box.attrs.styleRef)]?.spaceBeforePt).toBe(0);
  });

  it("gives a 知识 栏目 the paper has its look to the next, so they stay one kind", () => {
    const state = stateOf([text("a", "定义"), text("b", "中间"), text("c", "定理")]);
    const first = state.tr;
    chalkLeeWrapKnowledge(first, "a", "a");
    const once = state.apply(first);
    const second = once.tr;
    chalkLeeWrapKnowledge(second, "c", "c");
    const twice = once.apply(second);
    expect(twice.doc.child(0).attrs.styleRef).toBe(twice.doc.child(2).attrs.styleRef);
    expect(Object.keys((twice.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles).length).toBe(2);
  });

  it("leaves another 栏目 in the knowledge as it is, or makes it 知识 when asked", () => {
    const state = stateOf([text("a", "定义"), schema.nodes.box.create({ id: "n", styleRef: "box.note", label: "注意" }, [text("p", "不要漏掉负根。")])]);
    const kept = state.tr;
    chalkLeeWrapKnowledge(kept, "a", "n");
    const after = state.apply(kept);
    expect(after.doc.child(1).attrs.styleRef).toBe("box.note");
    const retyped = state.tr;
    chalkLeeWrapKnowledge(retyped, "n", "n", true);
    const made = state.apply(retyped);
    expect(chalkLeeIsKnowledgeBox(made.doc, made.doc.child(1))).toBe(true);
    expect(made.doc.child(1).attrs.id).toBe("n");
  });

  it("takes the 知识 栏目 off and leaves the words where they were", () => {
    const state = stateOf([heading("h", "一、定义"), text("a", "形如"), text("b", "a 不能为 0。"), text("c", "后一段")]);
    const wrap = state.tr;
    const ends = chalkLeeWrapKnowledge(wrap, "h", "b")!;
    const wrapped = state.apply(wrap);
    const unwrap = wrapped.tr;
    chalkLeeUnwrapKnowledge(unwrap, ends.firstId, ends.lastId);
    const back = wrapped.apply(unwrap);
    expect(shape(back)).toEqual(shape(state));
    expect(back.doc.child(1).attrs.id).toBe("a");
  });

  it("takes the paragraph the caret is in as 知识, as it does 方法", () => {
    const state = stateOf([text("a", "定义"), text("b", "后一段")]);
    const at = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2)));
    expect(chalkLeeKnowledgeRangeAt(at)).toEqual({ firstId: "a", lastId: "a" });
  });
});
