import { describe, expect, it } from "vitest";
import { questionsOutOfOrder } from "./questionOrder";

const question = (label: string, type = "question") => ({ type, attrs: { number: { mode: "fixed", label } } });

describe("questions out of the original's order", () => {
  it("finds a question put before one numbered lower, but not a new chapter starting again at 1", () => {
    const blocks = [question("8"), question("10"), question("9"), question("11"), { type: "heading" }, question("1"), question("2"),
      { type: "box", content: [question("（4）", "questionGroup")] }, question("3"), { type: "question", attrs: { number: { mode: "auto" } } }];
    expect(questionsOutOfOrder(blocks)).toEqual([{ first: "10", second: "9" }, { first: "4", second: "3" }]);
  });
});
