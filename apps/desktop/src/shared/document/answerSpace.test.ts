import { describe, expect, it } from "vitest";
import { reserveInsertedAnswerSpace } from "./answerSpace";

type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; text?: string };

let next = 0;
const paragraph = (text: string): Json => ({ type: "paragraph", attrs: { id: `p${next++}` }, content: text ? [{ type: "text", text }] : [] });
const answer = (...lines: string[]): Json => ({ type: "questionAnswer", attrs: { id: `a${next++}` }, content: lines.map(paragraph) });
const analysis = (...lines: string[]): Json => ({ type: "questionAnalysis", attrs: { id: `n${next++}` }, content: lines.map(paragraph) });
const options: Json = { type: "optionGroup", attrs: { id: "options" }, content: ["A", "B"].map(label => ({ type: "option", attrs: { id: `o${label}`, label }, content: [paragraph("x")] })) };
const figure: Json = { type: "paragraph", attrs: { id: "fig" }, content: [{ type: "imageInline", attrs: { id: "img", assetId: "figure" } }] };
const math = (latex: string): Json => ({ type: "paragraph", attrs: { id: `m${next++}` }, content: [{ type: "mathInline", attrs: { latex } }] });
const stemOf = (blocks: Array<Json | string>): Json => ({ type: "questionStem", attrs: { id: `s${next++}` }, content: blocks.map(block => typeof block === "string" ? paragraph(block) : block) });
const question = (stem: Array<Json | string>, more: Json[] = [], attrs: Record<string, unknown> = {}): Json =>
  ({ type: "question", attrs: { id: `q${next++}`, number: { mode: "auto" }, ...attrs }, content: [stemOf(stem), ...more] });
const worked = (stem: Array<Json | string>, more: Json[] = []) => question(stem, more, { typeName: "解答题" });

/** The room a question's stem ends with, as its rows, or 0 when it has none. */
const rows = (question: Json) => {
  const last = question.content![0].content!.at(-1)!;
  return last.type === "answerLines" && last.attrs?.style === "blank" ? last.content!.length : 0;
};
const reserved = (question: Json, typeGiven = true) => {
  reserveInsertedAnswerSpace(question, typeGiven);
  return rows(question);
};

describe("room to write in for a question put into another paper", () => {
  it("is left under worked questions whose type the paper tells, not under those only their shape reads as worked", () => {
    expect(reserved(question(["已知函数 f(x)=x²，求 f(2) 的值。"], [], { typeName: "计算题" }))).toBe(6);
    expect(reserved(question(["证明：三角形内角和为 180°。"], [], { typeName: "证明题" }))).toBe(6);
    // Other spellings every subject reads as a worked type.
    expect(reserved(question(["小明有 5 个苹果，又买了 3 个，一共有几个？"], [], { typeName: "应用题" }))).toBe(6);
    expect(reserved(question(["光合作用需要哪些条件？"], [], { typeName: "问答题" }))).toBe(6);
    // Under 三、解答题 in its paper: no type is written on a copy whose shape reads the same.
    expect(reserved(question(["已知函数 f(x)=x²，求 f(2) 的值。"]))).toBe(6);
    // A workbook question to answer on its page reads as a 解答题 too when its paper tells no type.
    expect(reserved(question(["照样子，划去多余的三角形。"]), false)).toBe(0);
    expect(reserved(question(["设计实验验证猜想。"], [], { typeName: "实验探究题" }))).toBe(0);
    expect(reserved(question(["概括材料的主要内容。"], [], { typeName: "现代文阅读" }))).toBe(0);
  });

  it("takes as many rows as the answer takes to write out, or the parts the stem asks for", () => {
    const working = "解：由题意得 2x+3=7，移项得 2x=4，所以 x=2，经检验 x=2 是原方程的解，答：x 的值为 2。";
    expect(reserved(worked(["解方程 2x+3=7。"], [answer(working, working, working)]))).toBe(7);
    // Only the result in the answer: the analysis says how long the working is.
    expect(reserved(worked(["求 x。"], [answer("x=2"), analysis(...Array(10).fill(working))]))).toBe(14);
    expect(reserved(worked(["已知抛物线 y=x²+bx+c。", "(1) 求 b、c 的值；", "(2) 求顶点坐标；", "(3) 求面积。"], [answer("b=2，c=1")]))).toBe(14);
    expect(reserved(worked(["已知抛物线 y=x²+bx+c。", "(1) 求 b、c 的值；", "(2) 求顶点坐标。"]))).toBe(10);
    expect(reserved(worked(["化简。"]))).toBe(6);
  });

  it("leaves questions answered in place alone: choices, blanks, brackets, boxes, sums and marks on the figure", () => {
    const blank: Json = { type: "paragraph", attrs: { id: "pb" }, content: [{ type: "text", text: "计算 " }, { type: "blank", attrs: { id: "blank" } }] };
    const lines: Json = { type: "answerLines", attrs: { id: "lines" }, content: [{ type: "answerLine" }, { type: "answerLine" }] };
    const inPlace = [
      worked(["下列说法正确的是"], [options]), worked([blank]), worked(["介绍我自己。我叫（　　），我今年（　　）岁。"]),
      worked(["写出 3 个比 5 大的数：＿＿＿＿＿＿"]), worked(["把能在水里游的小动物圈出来。", figure]), worked(["直接写出得数。1+4=5−2=5−5="]),
      worked(["在□里填上合适的数。"]), worked([figure]), worked(["请你帮小朋友们找到他们的家，并在括号里写上名字。"]),
      worked(["请将答题卡上相应位置的答案标号涂黑。"]), worked(["想一想，接下来摆什么？", math("\\square \\bigcirc \\square")]),
      // Its answer is a choice's letter or a mark: its options or brackets were not kept.
      worked(["第一题"], [answer("B")]), worked(["说法正确吗"], [answer("×")]),
      // Already given lines to write on.
      worked(["写出理由。", lines])
    ];
    expect(inPlace.map(question => reserved(question))).toEqual(inPlace.map(() => 0));
    expect(reserved(worked(["如图，求阴影部分的面积。", figure]))).toBe(6);
    expect(reserved(worked(["已知 a=1，b=2，c=3，求 a+b+c 的值。"]))).toBe(6);
    // The passage's underlined sentence is what the question is about; translating it is written out.
    expect(reserved(question(["把材料中画横线的句子翻译成现代汉语。"], [], { typeName: "简答题" }))).toBe(6);
  });

  it("gives a worked group's written subquestions room of their own, a few lines for a passage's", () => {
    const sub = (stem: Array<Json | string>, more: Json[] = [], attrs: Record<string, unknown> = {}) => question(stem, more, attrs);
    const group = (typeName: string, material: Json[], subs: Json[]): Json => ({ type: "questionGroup", attrs: { id: `g${next++}`, number: { mode: "auto" }, typeName }, content: [
      { type: "questionMaterial", attrs: { id: `m${next++}` }, content: material },
      { type: "subQuestionList", attrs: { id: `l${next++}` }, content: subs }
    ] });
    const passage = group("材料题", [paragraph("阅读下面的材料，回答问题。")], [
      sub(["概括材料的主要内容。"]), sub(["作者的观点是"], [], { sourceBlankId: "b1" }), sub(["选出正确的一项"], [options]), sub(["补全年表"], [], { typeName: "填空题" })
    ]);
    expect(reserveInsertedAnswerSpace(passage, true)).toBe(1);
    expect(passage.content![1].content!.map(rows)).toEqual([3, 0, 0, 0]);
    // A worked problem's parts each need working; one marked on its figure is answered there.
    const grid = group("解答题", [paragraph("如图，在网格中，△ABC 的顶点都在格点上。"), { type: "image", attrs: { id: "i3", assetId: "figure" } }], [
      sub(["画出 △ABC 关于直线 l 的对称图形；"]), sub(["求 △ABC 的面积。"])
    ]);
    expect(reserveInsertedAnswerSpace(grid, true)).toBe(1);
    expect(grid.content![1].content!.map(rows)).toEqual([0, 5]);
    const reading = group("阅读理解", [paragraph("He was ...")], [sub(["Why did he leave?"])]);
    expect(reserveInsertedAnswerSpace(reading, true)).toBe(0);
  });
});
