import { getSchema } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { DecorationSet, type EditorView } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { editableBlockView } from "./editableBlockView";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./nodes";
import { chalkLeeStructuralExtensions } from "./questionNodes";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions]);
const paragraph = (id: string | null, textAlign = "center") => schema.nodes.paragraph.create({ id, textAlign }, schema.text("正文"));
function mount(node: ProseMirrorNode) {
  const { document } = parseHTML("<html><body></body></html>");
  const view = editableBlockView({ node, view: { dom: document.body } as unknown as EditorView });
  return { element: view.dom as HTMLElement, accepts: (next: ProseMirrorNode) => view.update!(next, [], DecorationSet.empty) };
}

describe("editable paragraph and question region views", () => {
  it("preserves the paragraph holding an IME composition when typing starts above a page break", () => {
    const blank = schema.nodes.paragraph.create({ id: "p" });
    const { element, accepts } = mount(blank);
    const composing = schema.nodes.paragraph.create({ id: "p", separateFromQuestion: true }, schema.text("shu"));
    expect(accepts(composing)).toBe(true);
    expect(element.dataset.separateFromQuestion).toBe("true");
    expect(accepts(blank)).toBe(true);
    expect(element.hasAttribute("data-separate-from-question")).toBe(false);
  });

  it("updates both paragraph identifiers without losing formatting or decorations", () => {
    const { element, accepts } = mount(paragraph(null));
    const style = element.getAttribute("style");
    element.classList.add("active-decoration");
    expect(accepts(paragraph("next"))).toBe(true);
    expect([element.id, element.dataset.nodeId, element.getAttribute("style")]).toEqual(["next", "next", style]);
    expect(element.classList.contains("active-decoration")).toBe(true);
    expect(accepts(paragraph(null))).toBe(true);
    expect([element.hasAttribute("id"), element.hasAttribute("data-node-id")]).toEqual([false, false]);
    expect(accepts(schema.nodes.paragraph.create({ id: "other", textAlign: "center", lineHeight: 2 }, schema.text("正文")))).toBe(false);
    expect(element.hasAttribute("data-node-id")).toBe(false);
  });

  it("takes another alignment without being drawn again, so what is selected in it stays", () => {
    const { element, accepts } = mount(paragraph("p"));
    expect(accepts(paragraph("p", "right"))).toBe(true);
    expect(element.style.textAlign).toBe("right");
    expect(accepts(schema.nodes.paragraph.create({ id: "p" }, schema.text("正文")))).toBe(true);
    expect(element.style.textAlign || "").toBe("");
  });

  it("keeps the empty state and accessible label of an answer in sync", () => {
    const answer = schema.nodes.questionAnswer;
    const { element, accepts } = mount(answer.create({ id: "a" }));
    expect(element.dataset.empty).toBe("true");
    expect(accepts(answer.create({ id: "b" }, paragraph("p")))).toBe(true);
    expect([element.dataset.nodeId, element.hasAttribute("id"), element.hasAttribute("data-empty")]).toEqual(["b", false, false]);
    expect(accepts(answer.create({ id: "b" }))).toBe(true);
    expect(element.dataset.empty).toBe("true");
    expect(accepts(answer.create({ id: "b", runtimeLabel: "参考答案" }))).toBe(false);
    expect(accepts(schema.nodes.questionAnalysis.create({ id: "b" }))).toBe(false);
  });
});
