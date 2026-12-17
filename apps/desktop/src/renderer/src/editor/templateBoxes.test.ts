import { describe, expect, it } from "vitest";
import { parseTemplateBoxKeywords, suggestQuestionBox, validateTemplateBoxName } from "./templateBoxes";

describe("template box helpers", () => {
  it("validates new and renamed template box names", () => {
    const existing = ["默认框", "学习目标", "注意"];
    expect(validateTemplateBoxName("", existing)).toBe("请输入名称");
    expect(validateTemplateBoxName("默认框", existing)).toContain("不能使用");
    expect(validateTemplateBoxName("默认盒子", existing)).toContain("不能使用");
    expect(validateTemplateBoxName("注意", existing)).toBe("已有“注意”");
    expect(validateTemplateBoxName("注意", existing, "注意")).toBeNull();
    expect(validateTemplateBoxName("实验步骤", existing)).toBeNull();
    expect(validateTemplateBoxName("一二三四五六七八九十一二三四五六七八九十一", existing)).toContain("最多 20 字");
  });

  it("suggests question boxes for exercise and example titles", () => {
    expect(suggestQuestionBox("压轴题")).toBe(true);
    expect(suggestQuestionBox("变式演练")).toBe(true);
    expect(suggestQuestionBox("实验步骤")).toBe(false);
  });

  it("parses bulk keywords separated by Chinese or English punctuation", () => {
    expect(parseTemplateBoxKeywords("实验、现象, 结论；器材 实验")).toEqual(["实验", "现象", "结论", "器材"]);
  });
});
