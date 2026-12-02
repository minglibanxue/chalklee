import { describe, expect, it } from "vitest";
import { misprintedQuestionStarts } from "./pdfReferenceSource";

const entries = (...lines: string[]) => lines.map((text, index) => ({ ref: `s${index + 1}`, role: text.startsWith("【答】") ? "answer" : "body", text: text.replace("【答】", "") }));
const found = (...lines: string[]) => misprintedQuestionStarts(entries(...lines));

describe("a question with a mark misprinted before its number", () => {
  it("is the one the numbers around it leave out, with the lines up to the next", () => {
    expect(found("21. 先化简，再求值.", "(1) 22. 网格画图：如图.", "[图片 a]", "（1）画中线 BF；", "（2）找到一点 M；", "23. 三月是文明礼貌月."))
      .toEqual([{ number: "22", refs: ["s2", "s3", "s4", "s5"] }]);
    expect(found("7．计算.", "（2）8．如图，求证.", "9．解方程.")).toEqual([{ number: "8", refs: ["s2"] }]);
    expect(found("14．简要概括。", "醉落魄", "15，下列理解和赏析，不正确的一项是", "A．词人有约", "16．分析。")).toEqual([{ number: "15", refs: ["s3", "s4"] }]);
    expect(found("1. Read.", "2, What is it?", "3. Write.")).toEqual([{ number: "2", refs: ["s2"] }]);
  });

  it("is no part with a number of its own, a decimal or a solution's result", () => {
    expect(found("21. 求值.", "(1) 22.5 米长的绳子.", "23. 三月.")).toEqual([]);
    expect(found("21. 求值.", "(1) 36. (2) 48.", "23. 三月.")).toEqual([]);
    expect(found("21. 求值.", "【答】(1) 22. 由题意得.", "23. 三月.")).toEqual([]);
    expect(found("21. 求值.", "(1) 22 个苹果", "23. 三月.")).toEqual([]);
    expect(found("14. 计算.", "15，20，25 的和", "16. 三月.")).toEqual([]);
    expect(found("14. 计算.", "0，所以乘数是 5.", "16. 三月.")).toEqual([]);
    expect(found("14. 计算.", "(1) 15，求证.", "16. 三月.")).toEqual([]);
  });

  it("is not looked for where the numbers around it do not leave just this one out", () => {
    expect(found("21. 求值.", "(1) 22. 网格画图.", "22. 网格画图.", "23. 三月.")).toEqual([]);
    expect(found("21. 求值.", "(1) 22. 网格画图.", "24. 三月.")).toEqual([]);
    expect(found("21. 求值.", "(1) 22. 网格画图.")).toEqual([]);
    expect(found("(1) 22. 网格画图.", "23. 三月.")).toEqual([]);
    expect(found("21. 求值.", "(1) 25. 网格画图.", "23. 三月.")).toEqual([]);
    expect(found("21. 求值.", "(1) 22. 网格画图.", "(2) 22. 网格作图.", "23. 三月.")).toEqual([]);
    // 22 is elsewhere, as in another part of the paper.
    expect(found("21. 求值.", "(1) 22. 网格画图.", "23. 三月.", "22. 另一题.")).toEqual([]);
  });
});
