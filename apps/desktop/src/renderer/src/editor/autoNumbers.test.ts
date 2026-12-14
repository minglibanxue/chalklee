import { EditorView } from "@tiptap/pm/view";
import { EditorState, Plugin } from "@tiptap/pm/state";
import { history, undo } from "@tiptap/pm/history";
import { parseHTML } from "linkedom";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it, vi } from "vitest";
import { chalkLeeAutoNumberDecorations } from "./autoNumbers";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions, plainQuestionStemEdit } from "./extensions/questionNodes";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false }),
  ChalkLeeDocumentNode,
  ChalkLeeParagraphNode,
  ...chalkLeeStructuralExtensions
]);

const text = (id: string, value: string) => schema.nodes.paragraph.create({ id }, schema.text(value));
const question = (id: string, number: Record<string, unknown> = { mode: "auto" }, category?: string) => schema.nodes.question.create(
  { id, number, ...(category ? { category } : {}) },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, text(`${id}_body`, id))
);

function numbers(doc: ReturnType<typeof schema.nodes.doc.create>) {
  const found: Record<string, string> = {};
  for (const decoration of chalkLeeAutoNumberDecorations(doc).find()) {
    if (decoration.spec.autoNumber === undefined) continue;
    const node = doc.nodeAt(decoration.from);
    found[String(node?.attrs.id)] = `${decoration.spec.autoNumber}.`;
  }
  return found;
}

describe("ChalkLee automatic question numbers", () => {
  it("follow each question's position, skipping fixed and unnumbered questions but counting them", () => {
    const doc = schema.nodes.doc.create(null, [
      text("title", "试卷"),
      question("a"),
      question("b", { mode: "fixed", label: "2" }),
      question("c", { mode: "none" }),
      question("d")
    ]);
    expect(numbers(doc)).toEqual({ a: "1.", d: "4." });
  });

  it("counts each category on its own, leaving the paper's numbers where they were", () => {
    const doc = schema.nodes.doc.create(null, [
      question("a", { mode: "auto" }, "example"),
      question("b", { mode: "auto" }, "example"),
      question("c"),
      question("d", { mode: "auto" }, "practice")
    ]);
    const counts: Record<string, string> = {};
    for (const decoration of chalkLeeAutoNumberDecorations(doc).find()) {
      if (!decoration.spec || decoration.from === undefined) continue;
      const found = (decoration as unknown as { type: { attrs?: Record<string, string> } }).type?.attrs?.["data-chalklee-category-count"];
      if (found) counts[String(doc.nodeAt(decoration.from)?.attrs.id)] = found;
    }
    expect(counts).toEqual({ a: "1", b: "2", d: "1" });
    // 全卷编号照旧数着：例题仍占第 1、2 题的位置，练习是第 4 题。
    expect(numbers(doc)).toEqual({ a: "1.", b: "2.", c: "3.", d: "4." });
  });

  it("keeps displayed numbers and question spacing in sync across edits, deletion and undo", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("innerHeight", 0);
    vi.stubGlobal("document", document);
    Object.defineProperty(document, "getSelection", { value: () => null });
    const doc = schema.nodes.doc.create(null, [question("first"), question("second"), schema.nodes.heading.create({ level: 2 })]);
    const state = EditorState.create({ schema, doc, plugins: [history(), new Plugin({
      props: { decorations: state => chalkLeeAutoNumberDecorations(state.doc) }
    })] });
    let view: EditorView | undefined;
    try {
      view = new EditorView(document.querySelector("main"), { state });
      const first = document.querySelector('[data-node-id="first"]')!;
      const second = document.querySelector('[data-node-id="second"]')!;
      expect(first.getAttribute("data-following-block")).toBe("question");
      expect(second.getAttribute("data-following-block")).toBe("heading");
      const number = () => document.querySelector('[data-node-id="second"]')?.getAttribute("data-chalklee-auto-number");
      expect(number()).toBe("2");
      const position = doc.firstChild!.nodeSize;
      view.dispatch(view.state.tr.insertText("edited", position + 3));
      expect(number()).toBe("2");
      view.dispatch(view.state.tr.delete(0, position));
      expect(number()).toBe("1");
      expect(undo(view.state, view.dispatch)).toBe(true);
      expect(number()).toBe("2");
      expect(view.state.doc.firstChild?.attrs.id).toBe("first");
    } finally {
      view?.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("keeps the wrapper only for text edits in a nonempty stem, not structure or attribute changes", () => {
    const state = EditorState.create({ schema, doc: schema.nodes.doc.create(null, [question("first")]) });
    const before = state.doc.firstChild!;
    const edited = state.apply(state.tr.insertText("abc", 4)).doc.firstChild!;
    expect(plainQuestionStemEdit(before, edited)).toBe(true);
    expect(plainQuestionStemEdit(edited, before)).toBe(true);
    const empty = state.apply(state.tr.delete(3, 8)).doc.firstChild!;
    expect(plainQuestionStemEdit(before, empty)).toBe(false);
    expect(plainQuestionStemEdit(before, before.type.create({ ...before.attrs, score: 2 }, before.content))).toBe(false);
    const next = state.apply(state.tr.split(4)).doc.firstChild!;
    expect(plainQuestionStemEdit(before, next)).toBe(false);
  });

  it("number subquestions within their group and keep counting top-level questions after it", () => {
    const group = schema.nodes.questionGroup.create({ id: "group", number: { mode: "auto" } }, [
      schema.nodes.questionMaterial.create({ id: "material" }, text("material_body", "材料")),
      schema.nodes.subQuestionList.create({ id: "children" }, [question("sub1"), question("sub2")])
    ]);
    const doc = schema.nodes.doc.create(null, [question("first"), group, question("last")]);
    expect(numbers(doc)).toEqual({ first: "1.", group: "2.", sub1: "1.", sub2: "2.", last: "3." });
  });

  it("lets a reading passage's subquestions run on from the paper's numbers, the passage taking none", () => {
    const group = schema.nodes.questionGroup.create({ id: "group", number: { mode: "continue" } }, [
      schema.nodes.questionMaterial.create({ id: "material" }, text("material_body", "材料")),
      schema.nodes.subQuestionList.create({ id: "children" }, [question("sub1"), question("sub2")])
    ]);
    const doc = schema.nodes.doc.create(null, [question("first"), question("second"), group, question("last")]);
    expect(numbers(doc)).toEqual({ first: "1.", second: "2.", sub1: "3.", sub2: "4.", last: "5." });
  });
});
