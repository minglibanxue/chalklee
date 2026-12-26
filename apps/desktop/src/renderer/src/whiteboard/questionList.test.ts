import { describe, expect, it } from "vitest";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { whiteboardQuestionInView, whiteboardQuestionList, whiteboardStops } from "./questionList";

const question = (id: string, attrs: Record<string, unknown> = {}) => ({ type: "question", attrs: { id, number: { mode: "auto" }, ...attrs }, content: [] });

describe("the whiteboard's questions", () => {
  it("go by the numbers the paper prints", () => {
    const document = createEmptyChalkLeeDocument("卷");
    document.content.content = [
      question("example", { category: 2 }), question("first"),
      { type: "box", attrs: { id: "box" }, content: [question("boxed")] },
      question("written", { number: { mode: "fixed", label: "A1" } }), question("bare", { number: { mode: "none" } }),
      { type: "questionGroup", attrs: { id: "reading", number: { mode: "continue" } }, content: [{ type: "subQuestionList", content: [question("s1"), question("s2")] }] },
      question("last")
    ] as never;
    expect(whiteboardQuestionList(document).map(each => [each.questionId, each.number])).toEqual([
      ["example", "例1"], ["first", "1"], ["boxed", "2"], ["written", "A1"], ["bare", undefined], ["reading", "5–6"], ["last", "7"]
    ]);
  });

  it("come after a blank board, which a document without questions has too", () => {
    const document = createEmptyChalkLeeDocument("新课");
    expect(whiteboardStops(document).map(each => each.questionId)).toEqual(["blank"]);
    document.content.content = [question("first")] as never;
    expect(whiteboardStops(document).map(each => each.questionId)).toEqual(["blank", "first"]);
  });

  it("open at the one being read", () => {
    const view = { top: 100, bottom: 900 };
    const past = { id: "past", top: -400, bottom: 160 }, first = { id: "first", top: 180, bottom: 400 }, second = { id: "second", top: 420, bottom: 700 };
    expect(whiteboardQuestionInView([past, first, second], view, null)).toBe("first");
    expect(whiteboardQuestionInView([past, first, second], view, "second")).toBe("second");
    // The caret was left in one scrolled past.
    expect(whiteboardQuestionInView([past, first, second], view, "past")).toBe("first");
    // Two long ones, neither half shown.
    expect(whiteboardQuestionInView([{ id: "a", top: -900, bottom: 440 }, { id: "b", top: 520, bottom: 2000 }], view, null)).toBe("b");
    // Notes, with the edge of a question under them.
    expect(whiteboardQuestionInView([{ id: "below", top: 860, bottom: 1400 }], view, null)).toBeNull();
    expect(whiteboardQuestionInView([], view, null)).toBeNull();
  });
});
