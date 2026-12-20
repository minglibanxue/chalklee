import { describe, expect, it } from "vitest";
import { chalkLeeSolutionWritesNumber } from "./solutionNumbers";

const formula = { type: "mathInline" };
const region = (...content: Array<string | { type: string }>) => ({ type: "questionAnswer", content: [{ type: "paragraph", content: content.map(part => typeof part === "string" ? { type: "text", text: part } : part) }] });

describe("an answer that opens with its subquestion's number", () => {
  it.each([
    ["(1)", "（1）15 米"], ["(1)", " (1) 8, 7 (2) 大于"], ["（2）", "(2)"], ["(2)", "⑵ 解不等式"], ["(1)", "1）略"], ["(1)", "26.（1）水资源"],
    ["(3)", "（3）小球做匀速运动"], ["(7)", "(7)(a)结构较稳定"], ["33", "33. A"], ["33.", "33．A"], ["(33)", "（33）A"],
    ["①", "①相等"], ["①", "（2）①相等"], ["(ⅰ)", "（i）恰有两人"], ["(ⅰ)", "（2）（i）恰有两人"], ["第一问", "第一问：略"]
  ])("is seen under %s in “%s”", (label, text) => expect(chalkLeeSolutionWritesNumber(region(text), label)).toBe(true));

  it.each([
    ["(1)", "15 米"], ["(1)", "（2）略"], ["(1)", "①角相等；②边相等"], ["(1)", "1.5"], ["(1)", "1. 先画图"], ["(1)", "（1）和（2）都对"], ["(1)", "(1)、(2)"], ["(1)", "(1)(2)都对"],
    ["3", "3.5"], ["3", "3、4"], ["3", "3"], ["①", "(1)略"], ["①", "1. 略"], ["(ⅰ)", "（ⅱ）略"], ["A1", "A12"], ["", "（1）略"]
  ])("is not seen under %s in “%s”", (label, text) => expect(chalkLeeSolutionWritesNumber(region(text), label)).toBe(false));

  it("may have a formula or a picture right after the number, and not before it", () => {
    expect(chalkLeeSolutionWritesNumber(region("（1）", formula), "(1)")).toBe(true);
    expect(chalkLeeSolutionWritesNumber(region("33. ", formula), "33")).toBe(true);
    expect(chalkLeeSolutionWritesNumber(region(formula, "（1）"), "(1)")).toBe(false);
    expect(chalkLeeSolutionWritesNumber({ content: [{ type: "table" }] }, "(1)")).toBe(false);
  });
});
