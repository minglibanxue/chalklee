import { Schema } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { documentTextBlocks, linkWordSource, wordNodeAt, wordPlaceOf, wordQuestionRange, wordSourceLinkAt, type WordSourceLink } from "./wordSourceLinks";

const F = "\uFFFC";
const source = [
  { id: "w1", text: "一、选择题" },
  { id: "w2", text: "1．如图所示，闭合开关 S 后，电流表的示数变大，下列说法正确的是（　　）" },
  { id: "w3", text: "A．灯泡变亮　　B．灯泡变暗　　C．电压表示数变小　　D．电路总功率变大" },
  { id: "w4", text: "2．一个物体从静止开始做匀加速直线运动，加速度为 " + F + "，" },
  { id: "w5", text: "求它在第 3 s 内通过的位移大小。" },
  { id: "w6", text: "3．如图所示，闭合开关 S 后，电压表的示数为 6 V，求电阻两端的电压。" },
  { id: "w7", text: "参考答案" },
  { id: "w8", text: "【解析】由欧姆定律可知，电路中的电流增大，所以灯泡变亮。" }
];

describe("finding a document's blocks in its Word original", () => {
  it("finds blocks by their words, whatever the numbering, punctuation and widths, and options printed on one line", () => {
    const links = linkWordSource([
      { nodeId: "q1", text: "如图所示, 闭合开关S后, 电流表的示数变大, 下列说法正确的是( )" },
      { nodeId: "a", text: "灯泡变亮" }, { nodeId: "b", text: "灯泡变暗" }, { nodeId: "c", text: "电压表示数变小" }, { nodeId: "d", text: "电路总功率变大" },
      { nodeId: "q1-analysis", text: "由欧姆定律可知，电路中的电流增大，所以灯泡变亮。" }
    ], source);
    expect(links.map(link => [link.nodeId, link.block])).toEqual([["q1", "w2"], ["c", "w3"], ["d", "w3"], ["q1-analysis", "w8"]]);
    expect(links[1].at).toBeLessThan(links[2].at);
  });

  it("reads across the original's lines a paragraph joined from them, and past a formula", () => {
    const links = linkWordSource([
      { nodeId: "q2", text: "一个物体从静止开始做匀加速直线运动，加速度为" + F + "，求它在第3s内通过的位移大小。" },
      { nodeId: "formula-first", text: F + "，求它在第 3 s 内通过的位移大小。" }
    ], source);
    expect(links.map(link => [link.nodeId, link.block])).toEqual([["q2", "w4"], ["formula-first", "w5"]]);
  });

  it("takes words printed more than once where they are printed between the blocks around them, else leaves them out", () => {
    const stem = (nodeId: string) => ({ nodeId, text: "如图所示，闭合开关S后" });
    const links = linkWordSource([
      stem("first"), { nodeId: "q2", text: "一个物体从静止开始做匀加速直线运动" },
      stem("third"), { nodeId: "q3-end", text: "求电阻两端的电压。" },
      stem("nowhere"), { nodeId: "answer", text: "【答案】C" }
    ], source);
    expect(links.map(link => [link.nodeId, link.block])).toEqual([["first", "w2"], ["q2", "w4"], ["third", "w6"], ["q3-end", "w6"]]);
  });
});

describe("the block of the document at a click on its Word original", () => {
  const links: WordSourceLink[] = [
    { nodeId: "q1", block: "w2", index: 1, at: 0 },
    { nodeId: "c", block: "w3", index: 2, at: .5 }, { nodeId: "d", block: "w3", index: 2, at: .8 },
    { nodeId: "q2", block: "w4", index: 3, at: 0 },
    { nodeId: "q3", block: "w6", index: 5, at: 0 }
  ];
  it("goes to the block starting before the point on the clicked block", () => {
    expect(wordSourceLinkAt(links, 2, .9)?.nodeId).toBe("d");
    expect(wordSourceLinkAt(links, 2, .6)?.nodeId).toBe("c");
    expect(wordSourceLinkAt(links, 2, .1)?.nodeId).toBe("c");
  });
  it("goes to the nearest block found where the clicked one is not, the next one where two are as near", () => {
    expect(wordSourceLinkAt(links, 4, .5)?.nodeId).toBe("q3");
    expect(wordSourceLinkAt(links, 0, .5)?.nodeId).toBe("q1");
    expect(wordSourceLinkAt(links, 7, .5)?.nodeId).toBe("q3");
    expect(wordSourceLinkAt([links[0], links[4]], 3, .5)?.nodeId).toBe("q3");
    expect(wordSourceLinkAt([links[0], links[4]], 2, .5)?.nodeId).toBe("q1");
  });
});

describe("a line of short options, too short to find by their words", () => {
  const cloze = [
    { id: "s5", text: "5. A. classes B. families C. friends D. groups" },
    { id: "s6", text: "6. A. turn B. keep C. sweep D. go" },
    { id: "s7", text: "7. A. remembered B. imagined C. explored D. answered" }
  ];
  const doc = ["classes", "families", "friends", "groups", "turn", "keep", "sweep", "go", "remembered", "imagined", "explored", "answered"].map(text => ({ nodeId: text, text }));
  const links = linkWordSource(doc, cloze);
  it("is found where it falls between the options found around it", () => {
    expect(links.map(link => link.nodeId)).not.toContain("turn");
    expect(wordNodeAt(doc, cloze, links, 1, 0)).toBe("turn");
    expect(wordNodeAt(doc, cloze, links, 1, .5)).toBe("keep");
    expect(wordPlaceOf(doc, cloze, links, ["turn"])).toMatchObject({ block: "s6", index: 1 });
    expect(wordPlaceOf(doc, cloze, links, ["go"])).toMatchObject({ block: "s6", index: 1 });
  });
  it("goes by the block found itself where it is", () => {
    expect(wordNodeAt(doc, cloze, links, 0, .9)).toBe("groups");
    expect(wordPlaceOf(doc, cloze, links, ["remembered"])).toMatchObject({ block: "s7", index: 2 });
  });
});

describe("answers printed at the back of the original", () => {
  const paper = [
    { id: "q1", text: "1．下列关于能量转化的说法中正确的是" }, { id: "q2", text: "2．用如图所示的装置测量小车的平均速度" },
    { id: "key", text: "参考答案" }, { id: "k1", text: "1．（3 分）" }, { id: "a1", text: "电能转化为内能，所以选C" }, { id: "k2", text: "2．（4 分）" }, { id: "a2", text: "小车通过全程的平均速度为" }
  ];
  const doc = [
    { nodeId: "s1", text: "下列关于能量转化的说法中正确的是" }, { nodeId: "x1", text: "电能转化为内能，所以选C", answer: true },
    { nodeId: "s2", text: "用如图所示的装置测量小车的平均速度" }, { nodeId: "c2", text: "B", answer: true }, { nodeId: "x2", text: "小车通过全程的平均速度为", answer: true }
  ];
  const links = linkWordSource(doc, paper);
  it("go to the answer printed nearest, not to a place between the questions", () => {
    expect(wordNodeAt(doc, paper, links, 3, 0)).toBe("x1");
    expect(wordNodeAt(doc, paper, links, 5, 0)).toBe("x2");
  });
  it("leave the questions' short options where they are printed, as though not between them", () => {
    const printed = [
      { id: "s1", text: "1．下列关于能量转化的说法中正确的是" }, { id: "o1", text: "A．石拱" }, { id: "o2", text: "B．木船" }, { id: "o3", text: "C．汉白玉" }, { id: "o4", text: "D．钢索" },
      { id: "s2", text: "2．用如图所示的装置测量小车的平均速度" }, { id: "key", text: "参考答案" }, { id: "w1", text: "电能转化为内能，所以选C的理由是这样的一段解析" }
    ];
    const blocks = [
      { nodeId: "q", text: "下列关于能量转化的说法中正确的是" }, ...["石拱", "木船", "汉白玉", "钢索"].map(text => ({ nodeId: text, text })),
      { nodeId: "why", text: "电能转化为内能，所以选C的理由是这样的一段解析", answer: true }, { nodeId: "next", text: "用如图所示的装置测量小车的平均速度" }
    ];
    const found = linkWordSource(blocks, printed);
    expect(wordPlaceOf(blocks, printed, found, ["钢索"])).toMatchObject({ block: "o4" });
    expect(wordQuestionRange(blocks, printed, found, ["q", "石拱", "木船", "汉白玉", "钢索"])).toEqual({ from: 0, to: 4 });
  });
  it("too short to find are placed among the answers found, not among the questions", () => {
    expect(wordPlaceOf(doc, paper, links, ["c2"])).toMatchObject({ block: "k2" });
    expect(wordQuestionRange(doc, paper, links, ["c2", "x2"])).toEqual({ from: 5, to: 6 });
  });
});

describe("the blocks a question runs over in its Word original", () => {
  it("are from the first of its blocks' places to where the last runs on to, those not found too", () => {
    const doc = [
      { nodeId: "q1", text: "如图所示, 闭合开关S后, 电流表的示数变大, 下列说法正确的是( )" },
      { nodeId: "a", text: "灯泡变亮" }, { nodeId: "b", text: "灯泡变暗" }, { nodeId: "c", text: "电压表示数变小" }, { nodeId: "d", text: "电路总功率变大" },
      { nodeId: "q2", text: "一个物体从静止开始做匀加速直线运动，加速度为" + F + "，求它在第3s内通过的位移大小。" }
    ];
    const links = linkWordSource(doc, source);
    expect(wordQuestionRange(doc, source, links, ["question", "q1", "options", "a", "b", "c", "d"])).toEqual({ from: 1, to: 2 });
    // Printed over two lines.
    expect(wordQuestionRange(doc, source, links, ["q2"])).toEqual({ from: 3, to: 4 });
    expect(wordQuestionRange(doc, source, links, ["question"])).toBeUndefined();
  });

  it("end before the number printed in front of the next question's words", () => {
    const paper = [{ id: "n6", text: "6．做好防腐是发展海上风电的基础。下列措施不能达到防腐目的的是（）" }, { id: "la", text: "A" }, { id: "lb", text: "B" }, { id: "n7", text: "7．设NA为阿伏加德罗常数的值" }];
    // Pictures for options, and words the original does not print, put the last option where the next number is.
    const doc = [{ nodeId: "stem6", text: "做好防腐是发展海上风电的基础。下列措施不能达到防腐目的的是（）另加的说明文字很长" }, { nodeId: "a", text: F }, { nodeId: "b", text: F }, { nodeId: "stem7", text: "设NA为阿伏加德罗常数的值" }];
    const links = linkWordSource(doc, paper);
    expect(wordPlaceOf(doc, paper, links, ["b"])).toMatchObject({ block: "lb" });
    expect(wordQuestionRange(doc, paper, links, ["stem6", "a", "b"])).toEqual({ from: 0, to: 2 });
  });
});

describe("a document's blocks of words", () => {
  const schema = new Schema({ nodes: {
    doc: { content: "block+" },
    question: { group: "block", content: "block+", attrs: { id: { default: null } } },
    questionAnswer: { group: "block", content: "block+", attrs: { id: { default: null } } },
    paragraph: { group: "block", content: "inline*", attrs: { id: { default: null } } },
    inlineMath: { group: "inline", inline: true, atom: true, attrs: { latex: { default: "" } } },
    hardBreak: { group: "inline", inline: true },
    text: { group: "inline" }
  } });
  it("keeps a formula's place among the words, reads across line breaks, and knows an answer's blocks", () => {
    const doc = schema.node("doc", null, [schema.node("question", { id: "q" }, [
      schema.node("paragraph", { id: "stem" }, [schema.text("设"), schema.node("inlineMath", { latex: "x" }), schema.text("为正数，"), schema.node("hardBreak"), schema.text("求最小值")]),
      schema.node("questionAnswer", { id: "qa" }, [schema.node("paragraph", { id: "answer" }, [schema.text("2")])])
    ])]);
    const blocks = documentTextBlocks(doc);
    expect(blocks.map(({ nodeId, text, answer }) => ({ nodeId, text, answer }))).toEqual([
      { nodeId: "stem", text: "设" + F + "为正数，求最小值", answer: false },
      { nodeId: "answer", text: "2", answer: true }
    ]);
    expect(doc.nodeAt(blocks[1].position)?.attrs.id).toBe("answer");
    expect(documentTextBlocks(doc)).toBe(blocks);
  });
});
