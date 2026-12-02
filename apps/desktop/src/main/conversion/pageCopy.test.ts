import { describe, expect, it } from "vitest";
import { copyTokens, differencesFromCopy, sideOf, withReading } from "./pageCopy";

const differences = (text: string, copy: string) => differencesFromCopy(text, copyTokens(copy)) ?? [];
const found = (text: string, copy: string) => differences(text, copy).map(({ mine, theirs }) => `${mine.join("")}|${theirs.join("")}`);

describe("a page copied without seeing a reading", () => {
  const page = "第一页上面的文字。\n小红每天读三页书，一共要读七天。\n下面还有别的文字。";

  it("finds a block anywhere in the page, and what the two do not share", () => {
    expect(found("小红每天读二页书，一共要读七天", page)).toEqual(["二|三"]);
    expect(found("小红每天读三页书一共读七天。", page)).toEqual(["|要"]);
    expect(found("小红每天读三页书，一共要读七天", page)).toEqual([]);
    expect(differencesFromCopy("这一段文字在那一页上根本就找不到", copyTokens(page))).toBeUndefined();
  });

  it("counts what a block has more of at either end as its own", () => {
    expect(found("甲小红每天读三页书，一共要读七天", page)).toEqual(["甲|"]);
    expect(found("小红每天读三页书，一共要读七天乙", page)).toEqual(["乙|"]);
  });

  it("leaves aside how a formula is written, and what other steps tell better", () => {
    expect(found("一共是 $\\frac{1}{2}\\times 6−1\\leq 8$ 千米的路", "一共是 1/2×6-1⩽8 千米的路")).toEqual([]);
    expect(found("这个括号的前面是“”号，里面的都要变", "这个括号的前面是“-”号，里面的都要变")).toEqual(["|-"]);
    expect(found("第一讲图形的规律---------第二讲", "第一讲图形的规律第二讲")).toEqual([]);
    expect(found("从左边算 $8\\rightarrow 9$ 是加一的规律", "从左边算 8→9 是加一的规律")).toEqual([]);
    expect(found("请把得数填人每个空格里面，再算 $8 \\div 2$", "请把得数填入每个空格里面，再算 8+2")).toEqual([]);
  });

  it("asks a third reading, and takes the copy's words only where that has them too", () => {
    const text = "这时姓类的同学穿白色的衣服", [difference] = differences(text, "这时姓龚的同学穿白色的衣服");
    expect(sideOf(difference, "这时姓龚的同学穿白色的衣服")).toBe("theirs");
    expect(withReading(text, difference, "这时姓龚的同学穿白色的衣服")).toBe("这时姓龚的同学穿白色的衣服");
    // The book's own mistake, which the copy put right.
    expect(sideOf(difference, "这时姓类的同学穿白色的衣服")).toBe("mine");
    expect(sideOf(difference, "这时姓黄的同学穿白色的衣服")).toBeUndefined();
    expect(withReading(text, difference, "这时姓类的同学穿白色的衣服")).toBeUndefined();
  });

  it("brings a number's brackets with it, and does not double them", () => {
    // On the line above, "数" is no reading of the letter; on the same line "(2)" is.
    expect(found("a 原式 $= 110 + 30 - 10$", "以八十为标准数.\n原式 = 110+30-10")).toEqual(["a|"]);
    const text = "x 原式 $= 110 + 30 - 10$", [difference] = differences(text, "第一行\n(2) 原式 = 110+30-10");
    expect(withReading(text, difference, "(2) 原式 $= 110 + 30 - 10$")).toBe("(2) 原式 $= 110 + 30 - 10$");
    const marked = "(3) 原式 $= 110 + 30 - 10$", [other] = differences(marked, "(2) 原式 = 110+30-10");
    expect(withReading(marked, other, "(2) 原式 $= 110 + 30 - 10$")).toBe("(2) 原式 $= 110 + 30 - 10$");
  });

  it("puts back what stood between quotes that were read empty", () => {
    const text = "如果括号前面是“”号，括号里都要变号", right = "如果括号前面是“-”号，括号里都要变号", [difference] = differences(text, right);
    expect(withReading(text, difference, right)).toBe(right);
  });

  it("looks further where a repeated pattern fits both", () => {
    const text = "共有 $1 \\times 2 \\times 2 \\times 2 = 8$ 米长的绳子", [difference] = differences(text, "共有 1×2×2×2×2=8 米长的绳子");
    expect(difference.mine).toEqual([]);
    expect(sideOf(difference, "共有 $1 \\times 2 \\times 2 \\times 2 = 8$ 米长的绳子")).toBe("mine");
    expect(sideOf(difference, "共有 $1 \\times 2 \\times 2 \\times 2 \\times 2 = 8$ 米长的绳子")).toBe("theirs");
  });

  it("puts back what was left out, and keeps the formulas whole", () => {
    const text = "四次测验平均分是 $90 + 2$ 分左右", [difference] = differences(text, "四次测验的平均分是 90+2 分左右");
    expect(withReading(text, difference, "四次测验的平均分是 $90 + 2$ 分左右")).toBe("四次测验的平均分是 $90 + 2$ 分左右");
    const power = "算一算 $2^{99} + 1$ 除以三的余数", [digits] = differences(power, "算一算 2^{999}+1 除以三的余数");
    expect(withReading(power, digits, "算一算 $2^{999} + 1$ 除以三的余数")).toBe("算一算 $2^{999} + 1$ 除以三的余数");
  });
});
