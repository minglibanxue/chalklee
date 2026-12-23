import { describe, expect, it } from "vitest";
import { copiedSum, doubtfulSums, equationHolds, hasLongRun, numberSetApart, numbersInThrees, readingDifferences, readingTokens, sameSum, settleReading, withSign } from "./ocrReadings";

describe("two readings of the same print", () => {
  const values = (text: string) => readingTokens(text).map(token => token.value).join("");

  it("compares what is said, not how a formula or its punctuation is written", () => {
    expect(values("共有 $3\\times 5=15$（个）。")).toBe(values("共有3×5=15(个)."));
    expect(values("$a \\equiv b \\pmod{n}$")).toBe(values("a≡b(mod n)"));
    expect(readingDifferences(readingTokens("出、入口"), readingTokens("出、人口"))).toEqual([{ from: 1, to: 2, otherFrom: 1, otherTo: 2 }]);
  });

  it("does not compare readings of different words", () => {
    expect(readingDifferences(readingTokens("第一讲图形的规律"), readingTokens("共有二十五个正方形吗"))).toBeUndefined();
  });

  it("takes what two of the three say", () => {
    expect(settleReading("在括号内填人适当的数", "在括号内填入适当的数", "在括号内填入适当的数。")).toMatchObject({ text: "在括号内填入适当的数", open: [] });
    expect(settleReading("在括号内填入适当的数", "在括号内填人适当的数", "在括号内填入适当的数")).toMatchObject({ text: "在括号内填入适当的数", open: [] });
    expect(settleReading("共 $24 + 10 - 4$ 个", "共 $24 + 10 \\div 4$ 个", "共24+10÷4个").text).toBe("共 $24 + 10 \\div 4$ 个");
  });

  it("puts back what the first left out, and keeps what only it has when the third agrees", () => {
    // "=" is taken for "≈" in blurred print, and the sum tells; where it does not come out, two of three do.
    for (const [first, second] of [["$(37 - 5) \\div 4 \\approx 8$ (次)", "$(37 - 5) \\div 4 = 8$ (次)"], ["$(37 - 5) \\div 4 = 8$ (次)", "$(37 - 5) \\div 4 \\approx 8$ (次)"]])
      expect(settleReading(first, second, "$(37 - 5) \\div 4 \\approx 8$ (次)")).toMatchObject({ text: "$(37 - 5) \\div 4 = 8$ (次)", open: [] });
    expect(settleReading("$37 \\div 4 = 9$", "$37 \\div 4 \\approx 9$", "$37 \\div 4 \\approx 9$").text).toContain("approx");
    expect(settleReading("$36 \\div 4 \\approx 9$", "$36 \\div 4 \\approx 9$", "$36 \\div 4 = 9$").text).toContain("approx");
    expect(settleReading("所以红色比黄色多个", "所以红色比黄色多9个", "所以红色比黄色多9个").text).toBe("所以红色比黄色多9个");
    expect(settleReading("得到 $=1000$ 即可", "得到即可", "得到=1000即可").text).toBe("得到 $=1000$ 即可");
  });

  it("keeps the first and gives the place back when all three differ", () => {
    expect(settleReading("圈内的数是12", "圆内的数是12", "图内的数是12")).toMatchObject({ text: "圈内的数是12", open: [{ first: "圈", second: "圆" }] });
  });

  it("leaves a look-alike word as read, and gives it back, where the sentence does not ask for the other", () => {
    const read = (keep?: boolean) => settleReading("小明捉了16条鱼", "小明提了16条鱼", "小明提了16条鱼", () => !!keep);
    expect(read()).toMatchObject({ text: "小明提了16条鱼", open: [], alike: [{ first: "捉", second: "提", before: "小明" }] });
    expect(read(true)).toMatchObject({ text: "小明捉了16条鱼", open: [{ first: "捉", second: "提" }] });
  });

  it("takes the second reading whole where words were read into a formula and the third says the same", () => {
    const first = "$$\\begin{align*} y \\text{ 解析与解} & = 21 \\times 3 \\end{align*}$$";
    expect(settleReading(first, "分析与解 $= 21 \\times 3$", "分析与解 = 21×3")).toMatchObject({ text: "分析与解 $= 21 \\times 3$", open: [], whole: true });
    expect(settleReading(first, "分析与解 $= 21 \\times 3$", "分析与解 = 21×8").whole).toBeUndefined();
  });

  it("never breaks a formula", () => {
    const { text, open } = settleReading("面积是 $\\frac{1}{2}$ 平方米", "面积是 13 平方米", "面积是13平方米");
    expect(text === "面积是 $\\frac{1}{2}$ 平方米" || (text.match(/\{/g)?.length ?? 0) === (text.match(/\}/g)?.length ?? 0)).toBe(true);
    expect((text.match(/\$/g)?.length ?? 0) % 2).toBe(0);
    expect(open.length <= 1).toBe(true);
  });

  it("tells a question's number from a decimal by its spacing", () => {
    expect([numberSetApart("9. 18天 10. $3 \\times 5$", "10", "3"), numberSetApart("共10.3米", "10", "3"), numberSetApart("没有", "10", "3")]).toEqual([true, false, undefined]);
  });

  it("does not let a look-alike sign make a right sum wrong, and corrects a wrong one", () => {
    const right = "5. 乙做 $(40 + 80) \\div (3 - 1) + 10 = 70$ (个)", wrong = "重 $[(10 + 8) \\div 30] \\div 2 = 24$ (千克)";
    expect(settleReading(right, right.replace("40 +", "40 \\div"), "5. 乙做(40÷80)÷(3-1)+10=70(个)")).toMatchObject({ text: right, open: [{ first: "+", second: "÷" }] });
    expect(settleReading(wrong, wrong.replace("\\div 30", "+ 30"), "重[(10+8)+30]÷2=24(千克)")).toMatchObject({ text: wrong.replace("\\div 30", "+ 30"), open: [] });
    expect([equationHolds("共 $2 \\times 3 = 6$ 个", 6), equationHolds("共 $2 \\times 3 = 7$ 个", 6), equationHolds("设 $x \\times 3 = 6$", 6)]).toEqual([true, false, undefined]);
  });

  it("keeps a degree sign however it is written, and other marks of writing", () => {
    expect(settleReading("旋转90°而得到", "旋转 $90^{\\circ}$ 而得到", "旋转 $90^\\circ$ 而得到")).toMatchObject({ text: "旋转90°而得到", open: [] });
    expect(settleReading("第①步", "第①步", "第1步").text).toBe("第①步");
  });

  it("writes a sign put back into a formula as a formula does", () => {
    expect(settleReading("$3 \\bigcirc 3 = 7$", "3○3○3=7", "3○3○3=7").text).toMatch(/^\$3 (?:\\bigcirc ?\s*3\s*){2}= 7\$$/);
  });

  it("counts long numbers by the groups they are printed in", () => {
    expect([hasLongRun("$111111 \\times 11111$"), hasLongRun("共 1000 个"), hasLongRun("4 999 999 995")]).toEqual([true, false, true]);
    expect(numbersInThrees("$111111 \\times 11111 = ____$", "11 111 × 11 111 = ____")).toBe("$11111 \\times 11111 = ____$");
    expect(numbersInThrees("(5) $1111 + 25$", "(5) 1 111 + 25")).toBe("(5) $1111 + 25$");
  });

  it("does not take a number whose groups are not whole, or another number", () => {
    expect(numbersInThrees("111111 + 25", "11 1111 + 25")).toBeUndefined();
    expect(numbersInThrees("111111 = 25", "= 25")).toBeUndefined();
    expect(numbersInThrees("7; 111111; 8", "7; 11 111; 222 222; 8")).toBeUndefined();
  });

  it("puts back the sign two numbers were read without", () => {
    expect(numbersInThrees("(6) 637189 (7) 65", "(6) 111 222 = 333 444 555 (7) 65")).toBeUndefined();
    expect(numbersInThrees("(6) $600000 - 6371896371890$ (7) $65$", "(6) 600 000 - 637 189 =\n6 371 890 (7) 65")).toBe("(6) $600000 - 637189 = 6371890$ (7) $65$");
  });

  it("leaves short numbers as they were read", () => {
    expect(numbersInThrees("(1) 12 (2) 1111111 - 40", "(1) 13 (2) 111 111 - 40")).toBe("(1) 12 (2) 111111 - 40");
  });

  it("compares signs however wide they are written, and Roman numerals by their letters", () => {
    expect(readingTokens("甲＜乙").map(token => token.value)).toEqual(readingTokens("甲 < 乙").map(token => token.value));
    expect(readingTokens("Ⅱ 号").map(token => token.value)).toEqual(readingTokens("II 号").map(token => token.value));
  });

  it("puts what stands behind a blank back there, with its brackets, and never onto a command", () => {
    const first = "(3) 求余数 $2^{99} \\equiv$______", second = "(3) 求余数 $2^{99} \\equiv$ ______ (mod 5);";
    const settled = settleReading(first, second, "(3) 求余数 $2^{99}$ ≡ ______ (mod5)").text;
    expect(settled).toBe("(3) 求余数 $2^{99} \\equiv$______ (mod 5)");
    const part = "(2) 原式 $= 110 + 30 - 10$";
    expect(settleReading("$x$ 原式 $= 110 + 30 - 10$", part, part).text).toBe("$(2)$ 原式 $= 110 + 30 - 10$");
    expect(settleReading("(3) 原式 $= 110 + 30 - 10$", part, part).text).toBe(part);
    const quoted = "如果括号前面是“-”号，括号里的都要变号";
    expect(settleReading("如果括号前面是“”号，括号里的都要变号", quoted, quoted).text).toBe(quoted);
    const joined = settleReading("因为 $25 \\equiv 4$ 所以余数相同", "因为 $25 \\equiv k 4$ 所以余数相同", "因为 25≡k4 所以余数相同").text;
    expect(joined).not.toMatch(/\\equivk/);
  });

  it("does not let one model's two readings change a sign", () => {
    const first = "因为 $25\\equiv13(\\bmod 4)$，所以余数相同", other = "因为 25＝13(mod 4)，所以余数相同";
    expect(settleReading(first, other, other, undefined, true)).toMatchObject({ text: first, open: [{ first: "≡", second: "=" }] });
    expect(settleReading("共 12 人，每人 3 本", "共 12 人，每入 3 本", "共 12 人，每人 3 本", undefined, true).text).toBe("共 12 人，每人 3 本");
  });

  it("does not let one model's two readings put in what the first does not have", () => {
    const first = "$a \\xrightarrow{+ 5} \\textcircled{1} \\xrightarrow{\\times 4} \\textcircled{2} 30$", other = `${first}\n<u>①</u>\n<u>②</u>`;
    expect(settleReading(first, other, other, undefined, true)).toMatchObject({ text: first, open: [{ first: "", second: "12", after: "" }] });
    // Two readings that are not one model's are two of three.
    expect(settleReading("共有苹果", "共有 8 个苹果", "共有 8 个苹果").text).toMatch(/^共有 ?8 ?个 ?苹果$/);
    expect(settleReading("共有苹果", "共有 8 个苹果", "共有 8 个苹果", undefined, true)).toMatchObject({ text: "共有苹果", open: [{ first: "", second: "8个" }] });
  });

  it("puts a question's number back after the full stop before it", () => {
    const second = "两种颜色相对. 9. 由于这里有三个圆";
    expect(settleReading("两种颜色相对. 由于这里有三个圆", second, second).text).toBe("两种颜色相对. 9. 由于这里有三个圆");
  });
});

describe("equations that do not come out", () => {
  it("looks again only where one sign or digit like the one read would make it come out", () => {
    const spans = (text: string, confirmed?: Set<number>) => doubtfulSums(text, confirmed).map(({ start, end, sign }) => [text.slice(start, end), sign]);
    expect(spans("共 $(20 \\div 30) - 10 = 40$ 个")).toEqual([["(20 \\div 30) - 10 = 40", true]]);
    expect(spans("(1) $12 + 13 = 25$ (2) $75825 + 24675 = 100000$ (3) $2 + 3 = 5$")).toEqual([["75825 + 24675 = 100000", false]]);
    expect(spans("$12 + 13 = 25$")).toEqual([]);
    expect(spans("$12 + 13 = 99$")).toEqual([]);
    // Only the end of an equation.
    expect(spans("3 \\square 3 = 9")).toEqual([]);
    // The print has that sign: the book is wrong.
    expect(spans("13 ÷ 3 = 39", new Set([3]))).toEqual([]);
  });

  it("takes a copy's digits, never its signs", () => {
    const text = "得 $75825 + 24675 = 100000$ 元", span = doubtfulSums(text)[0];
    expect(copiedSum(text, span, "75 325 + 24 675 = 100 000")).toBe("得 $75325 + 24675 = 100000$ 元");
    expect(copiedSum(text, span, "75 825 + 24 675 = 100 600")).toBeUndefined();
    const sign = "共 13 ÷ 3 = 39 棵";
    expect(copiedSum(sign, doubtfulSums(sign)[0], "13 × 3 = 39")).toBeUndefined();
    expect(sameSum("6 - (1 + 2) = 3", "2 + 8 × 9 = 74")).toBe(false);
  });

  it("writes a sign as its place needs", () => {
    expect(withSign("$12 \\div 3$", { start: 4, end: 8 }, "+")).toBe("$12 + 3$");
    expect(withSign("$12 + 3$", { start: 4, end: 5 }, "÷")).toBe("$12 \\div 3$");
    expect(withSign("12 + 3", { start: 3, end: 4 }, "÷")).toBe("12 ÷ 3");
    expect(withSign("$a+b$", { start: 2, end: 3 }, "×")).toBe("$a\\times b$");
  });

  it("is quick with a long row of numbers", () => {
    const started = Date.now();
    equationHolds(`${"12 34 ".repeat(40)}+ = 5`, 0);
    doubtfulSums(`(1) ${"1 2 3 4 5 6 7 8 9 ".repeat(8)} = 45`);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

it("takes out an arrow read for words, however it is written", () => {
  const right = "于是排成下面的一个三阶幻方";
  for (const arrow of ["↑", "$\\uparrow$", "$\\to$"]) expect(settleReading(`于是排成下面的一 ${arrow} 阶幻方`, right, right).text.replace(/\s/g, "")).toBe(right);
  // The formulas on either side keep their own ends.
  expect(settleReading("得 $a=1$ 个二 $b=2$ 成立", "得 $a=1$ 个三 $b=2$ 成立", "得 $a=1$ 个三 $b=2$ 成立").text).toBe("得 $a=1$ 个三 $b=2$ 成立");
  // An arrow that is printed is the same however it is written.
  expect(readingDifferences(readingTokens("密码 6→19"), readingTokens("密码 $6 \\rightarrow 19$"))).toEqual([]);
});

it("leaves words that two of the three have not for the print to settle", () => {
  expect(settleReading("再独自划回把羊带过来就可以", "再独自划回把羊带过来就可", "再独自划回把羊带过来就可")).toMatchObject({
    text: "再独自划回把羊带过来就可以", open: [{ first: "以", second: "" }]
  });
  expect(settleReading("再独自划回把羊带过来就可", "再独自划回把羊带过来就可以", "再独自划回把羊带过来就可以").text).toBe("再独自划回把羊带过来就可以");
});
