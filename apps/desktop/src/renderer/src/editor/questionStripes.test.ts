import { Schema } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { chalkLeeDocumentHasStripeChoice, chalkLeeQuestionStripes } from "./questionStripes";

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

  it("hides the toggle when fewer than two top-level questions exist", () => {
    const oneGroup = schema.nodeFromJSON({
      type: "doc",
      content: [group("g1", ["s1", "s2"])]
    });
    expect(chalkLeeDocumentHasStripeChoice(oneGroup)).toBe(false);
  });
});
