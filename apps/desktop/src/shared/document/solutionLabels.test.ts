import { describe, expect, it } from "vitest";
import { chalkLeeSolutionLabelsSettled, chalkLeeSolutionLabelVariables, chalkLeeSolutionLabelWordsSet, chalkLeeUnsetSolutionLabels } from "./solutionLabels";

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

  it("writes them in words of their own, with room after the longest", () => {
    const labels = chalkLeeSolutionLabelsSettled({ analysis: "【解析】", place: "number", words: { color: "#ff0000", fontSizePt: 10, fontWeight: "normal", fontFamilies: ["Microsoft YaHei"], italic: null } })!;
    expect(labels.words).toEqual({ color: "#ff0000", fontSizePt: 10, fontWeight: "normal", fontFamilies: ["Microsoft YaHei"] });
    expect(chalkLeeSolutionLabelWordsSet(labels)).toBe("face size weight color");
    // 【 and 】 are blank on their outer halves, which hang in the margin and need no room.
    expect(chalkLeeSolutionLabelVariables(labels)).toMatchObject({
      "--chalklee-solution-label-face": '"Microsoft YaHei"', "--chalklee-solution-label-size": "10pt", "--chalklee-solution-label-weight": "400",
      "--chalklee-solution-label-color": "#ff0000", "--chalklee-analysis-label-hang": "-.5em", "--chalklee-solution-label-least": "33.5pt"
    });
    expect(chalkLeeSolutionLabelsSettled({ words: { color: null } })).toBeUndefined();
    expect(chalkLeeSolutionLabelWordsSet({ analysis: "解：" })).toBeUndefined();
  });

  it("sets the words right after the label, half of a closing colon being blank", () => {
    const labels = chalkLeeSolutionLabelsSettled({ analysis: "解：", place: "close" })!;
    expect(labels).toEqual({ analysis: "解：", place: "close" });
    expect(chalkLeeSolutionLabelVariables(labels)["--chalklee-solution-label-close"]).toBe("1.76em");
    expect(chalkLeeSolutionLabelVariables({ ...labels, words: { fontSizePt: 10 } })["--chalklee-solution-label-close"]).toBe("22pt");
    expect(chalkLeeSolutionLabelVariables({ analysis: "解：", place: "number" })["--chalklee-solution-label-close"]).toBeUndefined();
  });

  it("puts ChalkLee AI's mark before a colon", () => {
    expect(chalkLeeSolutionLabelVariables({ analysis: "解：" })).toMatchObject({ "--chalklee-analysis-label": '"解："', "--chalklee-analysis-label-ai": '"解（AI）："' });
    expect(chalkLeeSolutionLabelVariables({ answer: "答" })["--chalklee-answer-label-ai"]).toBe('"答（AI）"');
  });
});
