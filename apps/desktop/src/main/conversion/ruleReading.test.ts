import { describe, expect, it } from "vitest";
import type { ImportUnit } from "../../shared/conversion/types";
import { wordSourceText } from "../../shared/conversion/wordSource";
import { boxedSolutionLabels, pointQuestionNumbers } from "./ruleReading";

const read = (...lines: string[]) => readWith(pointQuestionNumbers, lines);
const readWith = (reading: (units: ImportUnit[]) => void, lines: string[]) => {
  const unit = { blocks: lines.map((text, at) => ({ type: "paragraph", attrs: { id: `l${at}` }, content: [{ type: "text", text: text.slice(0, 1), marks: [{ type: "bold" }] }, { type: "text", text: text.slice(1) }] })) } as unknown as ImportUnit;
  reading([unit]);
  return unit.blocks.map(wordSourceText);
};

describe("question numbers printed without their point", () => {
  it("reads them with it where the whole handout numbers its questions so, two runs side by side included", () => {
    expect(read("1 如图，在△ABC中，求AC的长.", "【解析】作高即可.", "1 已知正方形ABCD，求证：AP=PF.", "2 如图，AB=AC，求面积.", "【解析】边长为", "4 个单位长度.", "2 计算 14+6 的值.", "3 如图，点P是BC上一点."))
      .toEqual(["1．如图，在△ABC中，求AC的长.", "【解析】作高即可.", "1．已知正方形ABCD，求证：AP=PF.", "2．如图，AB=AC，求面积.", "【解析】边长为", "4 个单位长度.", "2．计算 14+6 的值.", "3．如图，点P是BC上一点."]);
  });
  it("reads a 2 and a 3 printed before the first 1 that could be read", () => {
    expect(read("2 先阅读下列材料，再解决问题:", "【解析】略", "3 计算下式的值.", "【解析】略", "1 如图，求AC的长.", "2 如图，求面积.", "3 如图，求周长.", "4 如图，点P是BC上一点.").filter(line => line !== "【解析】略"))
      .toEqual(["2．先阅读下列材料，再解决问题:", "3．计算下式的值.", "1．如图，求AC的长.", "2．如图，求面积.", "3．如图，求周长.", "4．如图，点P是BC上一点."]);
  });
  it("leaves a paper that numbers them with a point, the contents, and a few numbers opening a line as they are", () => {
    const paper = ["1．如图，求AC的长.", "2．计算.", "3．解方程.", "4．证明.", "1 球与 2 球碰撞，动量守恒.", "2 球速度为零.", "3 球静止.", "1 球被弹回."];
    expect(read(...paper)).toEqual(paper);
    const contents = ["1 正比例函数图像与性质 54", "2 一次函数的图像与性质 56", "3 一次函数的应用 60", "4 综合 66"];
    expect(read(...contents)).toEqual(contents);
    expect(read("1 沿直线通过磁场后打在 M 点.", "2 如图所示.")).toEqual(["1 沿直线通过磁场后打在 M 点.", "2 如图所示."]);
  });
});

describe("solution labels printed in small boxes, with no bracket or colon", () => {
  const labels = (...lines: string[]) => readWith(boxedSolutionLabels, lines);
  it("reads them as labels where the whole handout prints its solutions so", () => {
    expect(labels("1. 下列各数中为无理数的是（ ）", "答案 D", "2. 用科学记数法可表示为（ ）", "答 案  C", "解析 移动小数点即可.", "3. 解集是____．", "答案", "x > 2", "解析"))
      .toEqual(["1. 下列各数中为无理数的是（ ）", "【答案】D", "2. 用科学记数法可表示为（ ）", "【答案】C", "【解析】移动小数点即可.", "3. 解集是____．", "【答案】", "x > 2", "【解析】"]);
  });
  it("leaves the rows of an answer table, a few such words, and a paper that labels them otherwise as they are", () => {
    for (const lines of [
      ["题号 1 2 3", "答案 A B C", "题号 4 5 6", "答案 D A B", "题号 7 8 9", "答案 C C D"],
      ["1. 解方程.", "答案 见下页", "解析 几何的基本思想"],
      ["【答案】A", "【解析】略", "【答案】B", "【解析】略", "答案 A 正确", "答案 B 不对", "答案 C 不对"]
    ]) expect(labels(...lines)).toEqual(lines);
  });
});
