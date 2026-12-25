import { describe, expect, it } from "vitest";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { whiteboardQuestionList, whiteboardStops } from "./questionList";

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
});
