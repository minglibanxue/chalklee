import { describe, expect, it } from "vitest";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import { wordSourceEntries } from "./wordSource";

const paper = (...texts: string[]) => texts.map((text, index) => ({ type: "paragraph", attrs: { id: `s${index + 1}` }, content: text ? [{ type: "text", text }] : [] })) as unknown as ChalkLeeBlockNode[];
const roles = (blocks: ChalkLeeBlockNode[]) => wordSourceEntries(blocks).map(entry => entry.role);

describe("a paper that numbers its points of knowledge and then its questions", () => {
  it("does not take question 2 for another solution of point 2", () => {
    expect(roles(paper("1．求倾斜角的方法", "2．求斜率的方法", "1．过原点的直线的倾斜角为（　）", "【答案】B", "【解析】由图可知。", "2．若直线的斜率为 1，则 a =（　）", "【答案】C", "【解析】代入可得。")))
      .toEqual(["body", "body", "body", "answer", "analysis", "body", "answer", "analysis"]);
  });
  it("still tells apart the solutions that name their questions again under a shared answer", () => {
    const entries = wordSourceEntries(paper("6．第一问", "7．第二问", "【答案】6．A　7．D", "【分析】本组考查函数。", "6．由题意得选 A。", "7．由题意得选 D。"));
    expect(entries.slice(4).map(entry => [entry.role, entry.questionNumber])).toEqual([["analysis", "6"], ["analysis", "7"]]);
    // A question's own list, numbered twice over, takes none of the questions with it.
    const listed = wordSourceEntries(paper("6．阅读材料：", "1．甲", "2．乙", "7．阅读材料：", "1．丙", "2．丁", "【答案】6．A　7．D", "6．由题意得选 A。", "7．由题意得选 D。"));
    expect(listed.slice(7).map(entry => [entry.role, entry.questionNumber])).toEqual([["answer", "6"], ["answer", "7"]]);
  });
  it("takes the points of knowledge printed over a solution for part of it", () => {
    expect(roles(paper("1．下列说法正确的是（　）", "A．甲", "B．乙", "【知识点】平均速度", "和加速度", "【详解】A．由图可知。", "2．下列说法正确的是（　）")))
      .toEqual(["body", "body", "body", "analysis", "analysis", "analysis", "body"]);
    // Points printed for the questions after them are no solution.
    expect(roles(paper("1．下列说法正确的是（　）", "【知识点】平均速度", "2．下列说法正确的是（　）", "【详解】由图可知。")).slice(0, 3)).toEqual(["body", "body", "body"]);
    expect(roles(paper("【知识点】平均速度", "【分析】本节讲速度。"))[0]).toBe("body");
  });
  it("keeps an answer that is a picture, its label alone over the solution's, with its question", () => {
    expect(roles(paper("3．求直线的倾斜角。", "【答案】", "", "【解析】", "由斜率可得。", "5．求直线的方程。", "【答案】y = x")))
      .toEqual(["body", "answer", "answer", "analysis", "analysis", "body", "answer"]);
    expect(roles(paper("3．求直线的倾斜角。", "【答案】", "三分之二派", "【解析】", "由斜率可得。", "5．求直线的方程。", "【答案】y = x")).slice(-2)).toEqual(["body", "answer"]);
    // Where the numbers could not be read, a paper that answers every question still has no key.
    expect(roles(paper("题干一", "【答案】A", "题干二", "【答案】", "故选 D．", "5．题干五（　）", "【答案】B", "6．题干六（　）", "【答案】C"))).toEqual(["body", "answer", "answer", "answer", "answer", "body", "answer", "body", "answer"]);
  });
});

describe("questions numbered from 1 again after a solution", () => {
  it("opens the next question at a number used before when a solution of its own follows it", () => {
    expect(roles(paper("1．如图，求AC的长.", "【解析】作高即可.", "1．已知正方形ABCD，求证AP=PF.", "(1) 求证；", "【解析】取中点.", "2．求面积.", "【解析】割补.", "1．计算.", "【解析】略.")))
      .toEqual(["body", "analysis", "body", "body", "analysis", "body", "analysis", "body", "analysis"]);
  });
  it("ends a solution at the title of the next topic, set as plain text", () => {
    const entries = wordSourceEntries(paper("1．化简下式.", "【解析】配方即可.", "专题3 平方差公式化简根式", "计算下式的值.", "【解析】先平方.", "1．求周长.", "【解析】相加."));
    expect(entries.map(entry => [entry.role, entry.questionNumber])).toEqual([["body", "1"], ["analysis", "1"], ["heading", undefined], ["body", undefined], ["analysis", undefined], ["body", "1"], ["analysis", "1"]]);
    // In a key at the end the titles of its chapters stay in it, as does one with no solutions of its own under it.
    expect(roles(paper("1．求周长.", "参考答案", "专题1 根式", "1．【答案】A", "专题2 勾股定理", "1．【答案】B")).slice(1)).not.toContain("body");
    expect(roles(paper("1．化简下式.", "【解析】见下面的专题.", "专题3 平方差公式", "多练习."))).toEqual(["body", "analysis", "analysis", "analysis"]);
  });
  it("keeps the points of a solution, and one that explains its questions one by one, in it", () => {
    expect(roles(paper("1．求AC的长.", "2．求面积.", "【解析】方法如下.", "1．先作高.", "2．再用勾股定理.", "3．求周长.", "【解析】相加.")).slice(2, 5)).toEqual(["analysis", "analysis", "analysis"]);
    expect(roles(paper("1．选词义.", "2．选主旨.", "【答案】1．B 2．C", "【解析】", "1．根据第一段可知.", "2．根据全文可知.", "阅读短文，从选项中选出最佳选项.", "【答案】A")).slice(4, 6)).toEqual(["analysis", "analysis"]);
  });
});
