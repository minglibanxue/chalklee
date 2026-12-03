import { describe, expect, it } from "vitest";
import { compileSplitRules, matchQuestionPrefix } from "./splitRules";
import { compileMarkerRules, defaultMarkerRules, markerExample, markerRuleFromExample, normalizeMarkerRules, previewMarkerRules, type MarkerKind, type MarkerRuleSet } from "./markerRules";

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

  it("shows how a conversion reads the lines", () => {
    const lines = ["一、选择题", "例1．计算 3+5。", "A. 8", "B. 9", "【点拨】先算个位。", "注意：例题后面还有练习。", "2. 写出 9 的相邻数。", "【答案】8 和 10"];
    expect(previewMarkerRules(set(["question", "例1．"], ["analysis", "【点拨】"], ["ignore", "注意："]), lines).map(line => [line.kind, line.label ?? ""])).toEqual([
      ["body", ""], ["question", "例1"], ["option", ""], ["option", ""], ["analysis", ""], ["ignore", ""], ["question", "2"], ["answer", ""]
    ]);
  });

  it("shows a question whose number the rules miss, as the conversion reads it", () => {
    const lines = ["1. 甲题（  ）", "A．一", "B．二", "【答案】A", "【解析】逐项分析如下：", "A．对", "2：乙题（  ）", "A．甲", "B．乙"];
    expect(previewMarkerRules(set(), lines).map(line => [line.kind, line.label ?? ""])).toEqual([
      ["question", "1"], ["option", ""], ["option", ""], ["answer", ""], ["analysis", ""], ["body", ""], ["question", ""], ["option", ""], ["option", ""]
    ]);
  });

  it("starts with worked examples and practice, and keeps only markers that make sense from a saved list", () => {
    expect(defaultMarkerRules().rules.map(markerExample)).toEqual(["例1", "例题1", "练习1", "变式1", "第1题"]);
    expect(normalizeMarkerRules(undefined)).toEqual(defaultMarkerRules());
    expect(normalizeMarkerRules({ rules: [{ kind: "answer", prefix: "答：", number: "none" }, { kind: "question", prefix: "", number: "none" }, { kind: "other", prefix: "x", number: "none" }] }).rules)
      .toEqual([{ id: "marker_1", kind: "answer", prefix: "答：", number: "none", suffix: "" }]);
  });
});
