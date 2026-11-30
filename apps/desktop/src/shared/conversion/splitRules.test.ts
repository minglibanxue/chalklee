import { describe, expect, it } from "vitest";
import { compileSplitRules, isConfiguredNonQuestion, matchQuestionPrefix, questionStartAt, type SplitRules } from "./splitRules";

const rules = (value: Partial<SplitRules>): SplitRules => ({ version: 1, questionPrefixes: [], answerMarkers: [], analysisMarkers: [], nonQuestionPatterns: [], ...value });

describe("split rules", () => {
  it("captures the number a question marker prints", () => {
    const compiled = compileSplitRules(rules({ questionPrefixes: ["^[ \\t]*例[ \\t]*(\\d{1,3})"] }));
    expect(matchQuestionPrefix("例12 计算", compiled)).toEqual({ label: "例12", number: "12" });
    expect(matchQuestionPrefix("见例1", compiled)).toBeUndefined();
  });

  it("reads the teacher's markers first, then the printed numbers the built-in reading knows", () => {
    const compiled = compileSplitRules(rules({ questionPrefixes: ["^[ \\t]*例[ \\t]*(\\d{1,3})[ \\t]*[.．]"], nonQuestionPatterns: ["^[ \\t]*注意事项"] }));
    expect(questionStartAt("例3. 如图", compiled)).toBe("例3");
    expect(questionStartAt("6. 已知", compiled)).toBe("6");
    expect(questionStartAt("1.36 的平方根", compiled)).toBeUndefined();
    expect(isConfiguredNonQuestion("1. 注意事项：请涂写答题卡", compiled)).toBe(true);
    expect(questionStartAt("1. 注意事项：请涂写答题卡", compiled)).toBeUndefined();
  });

  it("leaves out a source that does not compile or is too long", () => {
    const compiled = compileSplitRules(rules({ questionPrefixes: ["([", "x".repeat(400), "^练"] }));
    expect(compiled.questionPrefixes).toHaveLength(1);
  });
});
