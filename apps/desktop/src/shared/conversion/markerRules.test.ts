import { describe, expect, it } from "vitest";
import { compileSplitRules, matchQuestionPrefix } from "./splitRules";
import { compileMarkerRules, defaultMarkerRules, markerExample, markerFromLine, markerRuleFromExample, normalizeMarkerRules, type MarkerKind, type MarkerRuleSet } from "./markerRules";

const set = (...rules: [MarkerKind, string][]): MarkerRuleSet => ({ version: 1, rules: rules.map(([kind, example], index) => markerRuleFromExample(kind, example, `r${index}`)!) });
const compiled = (value: MarkerRuleSet) => compileSplitRules(compileMarkerRules(value));

describe("marker rules", () => {
  it("takes the number in a written marker for any number, and keeps the rest as printed", () => {
    expect(markerRuleFromExample("question", "例1．", "a")).toEqual({ id: "a", kind: "question", prefix: "例", number: "arabic", suffix: "．" });
    expect(markerRuleFromExample("question", "第一题", "a")).toMatchObject({ prefix: "第", number: "chinese", suffix: "题" });
    expect(markerRuleFromExample("analysis", "【点拨】", "a")).toMatchObject({ prefix: "【点拨】", number: "none" });
    expect(markerRuleFromExample("question", "12", "a")).toBeUndefined();
    expect(markerExample(markerRuleFromExample("question", "【例 2】", "a")!)).toBe("【例1】");
  });

  it("finds the marker with another number, either width of its marks and spaces or none", () => {
    const rules = compiled(set(["question", "【例1】"]));
    expect(matchQuestionPrefix("【例12】已知", rules)).toMatchObject({ number: "12" });
    expect(matchQuestionPrefix("[例 3] 已知", rules)).toMatchObject({ number: "3" });
    expect(matchQuestionPrefix("1. 【例3】已知", rules)).toMatchObject({ number: "3" });
    expect(matchQuestionPrefix("见【例3】", rules)).toBeUndefined();
  });

  it("keeps characters a pattern would read as syntax as printed text", () => {
    const rules = compiled(set(["question", "Q#1."], ["analysis", "(*)提示"]));
    expect(matchQuestionPrefix("Q#4． 计算", rules)).toMatchObject({ number: "4" });
    expect(matchQuestionPrefix("Q4. 计算", rules)).toBeUndefined();
    expect(rules.analysisMarkers[0].test("（*）提示：先画图")).toBe(true);
  });

  it("takes the marker a line begins with, and none from a line that begins with words", () => {
    expect(markerFromLine("【点拨】由题意可知")).toBe("【点拨】");
    expect(markerFromLine("例3．已知函数")).toBe("例3．");
    expect(markerFromLine("例 12 已知")).toBe("例 12");
    expect(markerFromLine("变式1-1 计算")).toBe("变式1");
    expect(markerFromLine("第二题 填空")).toBe("第二题");
    expect(markerFromLine("Example 4: Find x")).toBe("Example 4:");
    expect(markerFromLine("点拨：先画图")).toBe("点拨：");
    // Words with a number in them, an option, or a number alone are no marker.
    for (const line of ["共3道小题", "下列说法正确的是（  ）", "A．一", "A：甲", "3. 计算", "已知函数f(x)=x2"]) expect(markerFromLine(line)).toBeUndefined();
    // A number alone is read already: it makes no marker of its own.
    expect(markerRuleFromExample("question", markerFromLine("例3．")!)).toMatchObject({ prefix: "例", number: "arabic", suffix: "．" });
  });

  it("starts with worked examples and practice, and keeps only markers that make sense from a saved list", () => {
    expect(defaultMarkerRules().rules.map(markerExample)).toEqual(["例1", "例题1", "练习1", "变式1", "第1题"]);
    expect(normalizeMarkerRules(undefined)).toEqual(defaultMarkerRules());
    expect(normalizeMarkerRules({ rules: [{ kind: "answer", prefix: "答：", number: "none" }, { kind: "question", prefix: "", number: "none" }, { kind: "other", prefix: "x", number: "none" }] }).rules)
      .toEqual([{ id: "marker_1", kind: "answer", prefix: "答：", number: "none", suffix: "" }]);
  });
});
