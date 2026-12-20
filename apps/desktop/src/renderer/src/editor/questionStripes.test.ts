import type { Editor } from "@tiptap/core";
import { Schema } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import { paperRange } from "./paperRange";
import {
  chalkLeeDocumentHasStripeChoice, ChalkLeeQuestionStripesExtension, chalkLeeQuestionStripes,
  observePaperQuestionViewport, setChalkLeeQuestionStripes, whenPaperQuestionNearby
} from "./questionStripes";

const schema = new Schema({
  nodes: {
    doc: { content: "block*" },
    text: { group: "inline" },
    heading: { group: "block", content: "inline*" },
    paragraph: { group: "block", content: "inline*" },
    box: { group: "block", content: "block*" },
    question: { group: "block", content: "block*", attrs: { id: { default: "" } } },
    questionGroup: { group: "block", content: "block*", attrs: { id: { default: "" } } }
  }
});

const text = (value: string) => ({ type: "text", text: value });
const heading = (value: string) => ({ type: "heading", content: [text(value)] });
const paragraph = (value: string) => ({ type: "paragraph", content: [text(value)] });
const question = (id: string) => ({ type: "question", attrs: { id }, content: [paragraph(id)] });
const group = (id: string, subIds: string[]) => ({
  type: "questionGroup",
  attrs: { id },
  content: subIds.map(question)
});

describe("question stripes", () => {
  it("alternates continuously across headings and boxes, keeping a flush top after non-question siblings", () => {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        heading("一、选择"),
        question("q1"),
        heading("二、计算"),
        question("q2"),
        question("q3"),
        { type: "box", content: [question("q4"), question("q5")] },
        group("g6", ["s1", "s2"]),
        paragraph("选做说明"),
        question("q7")
      ]
    });

    expect(chalkLeeDocumentHasStripeChoice(doc)).toBe(true);

    const shaded = [...chalkLeeQuestionStripes(doc)].map(([position, flush]) => ({ id: doc.nodeAt(position)?.attrs.id, flush }));
    expect(shaded).toEqual([
      { id: "q2", flush: true },
      { id: "q4", flush: true },
      { id: "g6", flush: true }
    ]);

    const backToBack = schema.nodeFromJSON({
      type: "doc",
      content: [question("q1"), question("q2")]
    });
    expect([...chalkLeeQuestionStripes(backToBack).values()]).toEqual([false]);
  });

  it("paints a newly mounted range before its first edit", () => {
    const doc = schema.nodeFromJSON({
      type: "doc", content: [group("g1", ["a", "b"]), question("q2")]
    });
    const editor = { state: { doc: paperRange(doc, 0, 1).doc } } as Editor;
    const plugin = ChalkLeeQuestionStripesExtension.config.addProseMirrorPlugins!.call({ editor } as never)[0];
    setChalkLeeQuestionStripes(editor, true);
    const { document } = parseHTML("<html></html>");
    const wrapper = document.createElement("div");
    const unregister = observePaperQuestionViewport(editor, wrapper, () => 0);
    expect(wrapper.hasAttribute("data-question-stripe")).toBe(false);
    plugin.spec.view!({ state: { doc: paperRange(doc, 1, 2).doc } } as EditorView);
    expect(wrapper.hasAttribute("data-question-stripe")).toBe(true);
    expect(wrapper.hasAttribute("data-stripe-top")).toBe(false);
    unregister?.();
  });

  it("holds back what a far question waits for until it comes near, once, and drops it when no longer wanted", () => {
    let seen: (entries: { target: unknown; isIntersecting: boolean }[]) => void = () => undefined;
    vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof seen) { seen = callback; } observe() {} unobserve() {} disconnect() {} });
    const editor = { state: { doc: schema.nodeFromJSON({ type: "doc", content: [question("q1"), question("q2")] }) } } as Editor;
    const { document } = parseHTML('<div class="chalklee-editor-scroll"><p></p><p></p></div>');
    const [first, second] = Array.from(document.querySelectorAll("p")) as unknown as HTMLElement[];
    const unregister = [first, second].map(wrapper => observePaperQuestionViewport(editor, wrapper, () => 0));
    const ran: string[] = [];
    whenPaperQuestionNearby(editor, first, () => ran.push("first"));
    whenPaperQuestionNearby(editor, second, () => ran.push("second"))?.();
    expect(ran).toEqual([]);
    seen([{ target: first, isIntersecting: true }, { target: second, isIntersecting: true }]);
    seen([{ target: first, isIntersecting: false }, { target: first, isIntersecting: true }]);
    expect(ran).toEqual(["first"]);
    whenPaperQuestionNearby(editor, second, () => ran.push("second, near"));
    expect(ran).toEqual(["first", "second, near"]);
    unregister.forEach(stop => stop?.());
    vi.unstubAllGlobals();
  });

  it("hides the toggle when fewer than two top-level questions exist", () => {
    const oneGroup = schema.nodeFromJSON({
      type: "doc",
      content: [group("g1", ["s1", "s2"])]
    });
    expect(chalkLeeDocumentHasStripeChoice(oneGroup)).toBe(false);
  });
});
