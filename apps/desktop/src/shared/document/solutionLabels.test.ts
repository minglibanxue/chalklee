import { describe, expect, it } from "vitest";
import { chalkLeeSolutionLabelsSettled, chalkLeeSolutionLabelVariables, chalkLeeUnsetSolutionLabels } from "./solutionLabels";

describe("what answers and analyses are marked with", () => {
  it("keeps what differs from 答案 and 解析 and can be printed", () => {
    const plain = chalkLeeUnsetSolutionLabels(undefined);
    expect(chalkLeeSolutionLabelsSettled({ answer: "答案", analysis: " 解： " }, plain)).toEqual({ analysis: "解：" });
    expect(chalkLeeSolutionLabelsSettled({ answer: "", analysis: null }, plain)).toBeUndefined();
    // Where the document's own CSS writes 解：, 解析 is a label like any other.
    const written = chalkLeeUnsetSolutionLabels('[data-chalklee-region="analysis"] > p:first-of-type::before { content: "解："; }');
    expect(written).toEqual({ answer: "答案", analysis: "解：" });
    expect(chalkLeeSolutionLabelsSettled({ analysis: "解析" }, written)).toEqual({ analysis: "解析" });
    expect(chalkLeeSolutionLabelsSettled({ analysis: "解：" }, written)).toBeUndefined();
    expect(chalkLeeSolutionLabelsSettled({ answer: '答"\\\n>' })).toEqual({ answer: "答" });
  });

  it("keeps where they stand while their words change", () => {
    expect(chalkLeeSolutionLabelsSettled({ place: "number", analysis: "解析" })).toEqual({ analysis: "解析", place: "number" });
    expect(chalkLeeSolutionLabelsSettled({ place: "number", analysis: null })).toEqual({ place: "number" });
    expect(chalkLeeSolutionLabelsSettled({ place: null })).toBeUndefined();
  });

  it("puts ChalkLee AI's mark before a colon", () => {
    expect(chalkLeeSolutionLabelVariables({ analysis: "解：" })).toEqual({ "--chalklee-analysis-label": '"解："', "--chalklee-analysis-label-ai": '"解（AI）："' });
    expect(chalkLeeSolutionLabelVariables({ answer: "答" })["--chalklee-answer-label-ai"]).toBe('"答（AI）"');
  });
});
