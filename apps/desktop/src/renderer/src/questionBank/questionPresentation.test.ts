import { expect, it } from "vitest";
import { questionCardTags } from "./questionPresentation";

it("shows a question's own tags, then those of its subquestions under their numbers", () => {
  const sub = (number: string, tags?: string[]) => ({ number, text: "", ...(tags ? { tags } : {}) });
  expect(questionCardTags({ number: "16", tags: ["力学", "2024年"], subQuestions: [sub("1", ["动能定理", "力学"]), sub("2"), sub("(3)", ["动能定理", "初三", "易错"])] }))
    .toEqual([{ tag: "力学", numbers: "" }, { tag: "动能定理", numbers: "(1)(3)" }, { tag: "易错", numbers: "(3)" }]);
  // A passage whose subquestions take the paper's numbers.
  expect(questionCardTags({ number: "41–43", tags: [], subQuestions: [sub("41", ["主旨题"]), sub("42", ["细节题"]), sub("43", ["细节题"]), sub("", ["推断题"])] }))
    .toEqual([{ tag: "主旨题", numbers: "41" }, { tag: "细节题", numbers: "42、43" }, { tag: "推断题", numbers: "" }]);
});
