import { describe, expect, it } from "vitest";
import { chalkLeeHeadingTypedNumber } from "./headingNumberParts";

const part = (text: string) => {
  const found = chalkLeeHeadingTypedNumber(text);
  return found ? text.slice(found.from, found.to) : null;
};

describe("标题开头打的号", () => {
  it("finds the number a heading starts with, with what separates it and not the space", () => {
    expect(part("第 1 讲 平面向量（9大题型）")).toBe("第 1 讲");
    expect(part("第三章 函数")).toBe("第三章");
    // The whole of its counting word, which begins as another does.
    expect(["第一部分 选择题", "第一单元 小数乘法", "第 1 课时 认识分数", "第二节课 练习"].map(part)).toEqual(["第一部分", "第一单元", "第 1 课时", "第二节课"]);
    expect(part("题型一：向量的概念")).toBe("题型一：");
    expect(part("专题 2 数列")).toBe("专题 2");
    expect(part("一、选择题")).toBe("一、");
    expect(part("（二）填空题")).toBe("（二）");
    expect(part("1. 函数的单调性")).toBe("1.");
    expect(part("1.2 集合的运算")).toBe("1.2");
    expect(part("  3、解答题")).toBe("3、");
  });

  it("leaves words that only begin like a number, and a heading that is nothing but one", () => {
    expect(part("2024年中考真题")).toBeNull();
    expect(part("1.5倍速训练")).toBeNull();
    expect(part("一元二次方程")).toBeNull();
    expect(part("第1讲")).toBeNull();
    expect(part("第一部分")).toBeNull();
    expect(part("题型分析")).toBeNull();
  });
});
