import { describe, expect, it } from "vitest";
import { chalkLeeCanSplitGroup, chalkLeeFrameQuestion, chalkLeeMergeQuestions, chalkLeeSplitQuestionGroup, type ChalkLeeGroupingBlock } from "./questionGrouping";

const paragraph = (id: string, text = ""): ChalkLeeGroupingBlock => ({ type: "paragraph", attrs: { id }, ...(text ? { content: [{ type: "text", text }] } : {}) });
const heading = (id: string, text: string): ChalkLeeGroupingBlock => ({ type: "heading", attrs: { id, level: 2 }, content: [{ type: "text", text }] });
const question = (id: string, number: string, extra: Record<string, unknown> = {}): ChalkLeeGroupingBlock => ({
  type: "question", attrs: { id, number: { mode: "fixed", label: number }, ...extra },
  content: [
    { type: "questionStem", attrs: { id: `${id}-stem` }, content: [paragraph(`${id}-p`, `第${number}题`)] },
    { type: "questionAnswer", attrs: { id: `${id}-answer` }, content: [paragraph(`${id}-a`, `答${number}`)] }
  ]
});
const group = (id: string, number: Record<string, unknown>, material: ChalkLeeGroupingBlock[], subs: ChalkLeeGroupingBlock[], rest: ChalkLeeGroupingBlock[] = []): ChalkLeeGroupingBlock => ({
  type: "questionGroup", attrs: { id, number },
  content: [{ type: "questionMaterial", attrs: { id: `${id}-material` }, content: material }, { type: "subQuestionList", attrs: { id: `${id}-list` }, content: subs }, ...rest]
});
let count = 0;
const options = { createId: () => `new${++count}`, label: (block: ChalkLeeGroupingBlock) => `第 ${(block.attrs?.number as { label?: string }).label} 题` };
const ids = (blocks: readonly ChalkLeeGroupingBlock[] | undefined) => (blocks ?? []).map(block => String(block.attrs?.id));
const part = (node: ChalkLeeGroupingBlock, type: string) => node.content!.find(child => child.type === type)!;
const merged = (blocks: ChalkLeeGroupingBlock[]) => {
  const result = chalkLeeMergeQuestions(blocks, options);
  if ("reason" in result) throw new Error(result.reason);
  return result.group;
};

describe("合成一道题", () => {
  it("makes the material and the questions after it one question that keeps their numbers and answers", () => {
    const group = merged([paragraph("flow", "流程如下图所示"), paragraph("chart"), paragraph("known", "已知 Ksp"), question("q7", "7"), question("q8", "8")]);
    expect(group.type).toBe("questionGroup");
    expect(group.attrs?.number).toEqual({ mode: "continue" });
    // An empty line in the middle of the material stays: it may be where a picture sits.
    expect(ids(part(group, "questionMaterial").content)).toEqual(["flow", "chart", "known"]);
    const subs = part(group, "subQuestionList").content!;
    expect(ids(subs)).toEqual(["q7", "q8"]);
    expect(subs.map(sub => sub.attrs?.number)).toEqual([{ mode: "fixed", label: "7" }, { mode: "fixed", label: "8" }]);
    expect(ids(part(subs[1], "questionAnswer").content)).toEqual(["q8-a"]);
  });

  it("keeps what lies between questions at the start of the next one's stem, in its order", () => {
    const group = merged([paragraph("m1", "材料一"), question("q11", "11"), paragraph("m2", "电池示意图"), paragraph("blank"), question("q12", "12")]);
    expect(ids(part(part(group, "subQuestionList").content![1], "questionStem").content)).toEqual(["m2", "q12-p"]);
  });

  it("passes the notes of the questions to the group after their numbers", () => {
    const group = merged([question("q7", "7", { note: "3 班错得多" }), question("q8", "8")]);
    expect(group.attrs?.note).toBe("第 7 题：3 班错得多");
    expect(part(group, "subQuestionList").content![0].attrs).not.toHaveProperty("note");
  });

  it("adds questions to a group that continues the paper's numbers, which keeps its id, answer and analysis", () => {
    const base = group("g", { mode: "continue" }, [paragraph("m", "材料")], [question("q7", "7"), question("q8", "8")],
      [{ type: "questionAnalysis", attrs: { id: "g-analysis" }, content: [paragraph("lead", "导语")] }]);
    const later = group("h", { mode: "continue" }, [paragraph("m2", "第二段材料")], [question("q10", "10")],
      [{ type: "questionAnalysis", attrs: { id: "h-analysis" }, content: [paragraph("lead2", "导语二")] }]);
    const result = merged([paragraph("before", "前面漏掉的材料"), base, question("q9", "9"), later]);
    expect(result.attrs?.id).toBe("g");
    expect(ids(part(result, "questionMaterial").content)).toEqual(["before", "m"]);
    const subs = part(result, "subQuestionList").content!;
    expect(ids(subs)).toEqual(["q7", "q8", "q9", "q10"]);
    expect(ids(part(subs[3], "questionStem").content)).toEqual(["m2", "q10-p"]);
    expect(ids(part(result, "questionAnalysis").content)).toEqual(["lead", "lead2"]);
  });

  it("gives material before a question with parts of its own to that question, and nothing more", () => {
    const parts = group("g9", { mode: "fixed", label: "9" }, [paragraph("m", "电压与电流关系")], [question("s1", "(1)"), question("s2", "(2)")]);
    const result = merged([paragraph("intro", "滑动变阻器是电路元件"), parts]);
    expect(result.attrs?.id).toBe("g9");
    expect(ids(part(result, "questionMaterial").content)).toEqual(["intro", "m"]);
    expect(chalkLeeMergeQuestions([question("q8", "8"), parts], options)).toEqual({ reason: "第 9 题有自己的小题，不能再并进一道题" });
  });

  it("says why it cannot, and leaves out nothing it was not given", () => {
    expect(chalkLeeMergeQuestions([heading("h", "二、磷酸亚铁锂"), question("q7", "7")], options)).toMatchObject({ reason: expect.stringContaining("标题") });
    expect(chalkLeeMergeQuestions([question("q7", "7")], options)).toMatchObject({ reason: expect.any(String) });
    expect(chalkLeeMergeQuestions([question("q7", "7"), paragraph("after", "后面的话")], options)).toMatchObject({ reason: expect.any(String) });
    const shared = group("g", { mode: "continue" }, [paragraph("m", "短文")], [question("q36", "36")],
      [{ type: "optionGroup", attrs: { id: "o" }, content: [{ type: "option", attrs: { id: "oa", label: "A" }, content: [paragraph("oa-p", "句子")] }] }]);
    expect(chalkLeeMergeQuestions([shared, question("q41", "41")], options)).toMatchObject({ reason: expect.stringContaining("共用选项") });
  });
});

describe("a question framed on the original", () => {
  const framed = (blocks: ChalkLeeGroupingBlock[]) => {
    const result = chalkLeeFrameQuestion(blocks, options);
    if (!result || "reason" in result) throw new Error(result?.reason ?? "nothing to do");
    return result.question;
  };
  const figure = (id: string): ChalkLeeGroupingBlock => ({ type: "image", attrs: { id, assetId: id } });

  it("puts material and questions together as 合成一道题 does", () => {
    const group = framed([paragraph("flow", "流程"), question("q7", "7"), question("q8", "8")]);
    expect(ids(part(group, "questionMaterial").content)).toEqual(["flow"]);
    expect(ids(part(group, "subQuestionList").content)).toEqual(["q7", "q8"]);
  });

  it("gives what is framed after the last question, as its figure left out of it, to that question's stem", () => {
    const one = framed([question("q13", "13"), figure("cart"), paragraph("caption", "第13题图"), paragraph("blank")]);
    expect(one.attrs?.id).toBe("q13");
    expect(ids(part(one, "questionStem").content)).toEqual(["q13-p", "cart", "caption"]);
    // In a group, the figure printed after its last subquestion is that subquestion's.
    const group = framed([paragraph("scene", "情境"), question("q5", "5"), question("q6", "6"), figure("orbit")]);
    expect(ids(part(part(group, "subQuestionList").content![1], "questionStem").content)).toEqual(["q6-p", "orbit"]);
  });

  it("makes paragraphs alone a question numbered as printed at their start, or without a number", () => {
    const twelve = framed([paragraph("lead", "12．如图所示，小球从静止释放"), figure("ball"), paragraph("choices", "A．1 m  B．2 m")]);
    expect(twelve.type).toBe("question");
    expect(twelve.attrs?.number).toEqual({ mode: "fixed", label: "12" });
    const stem = part(twelve, "questionStem").content!;
    expect(ids(stem)).toEqual(["lead", "ball", "choices"]);
    expect(stem[0].content).toEqual([{ type: "text", text: "如图所示，小球从静止释放" }]);
    expect(framed([paragraph("loose", "如图所示")]).attrs?.number).toEqual({ mode: "none" });
  });

  it("does nothing with one question framed alone, and says why it cannot", () => {
    expect(chalkLeeFrameQuestion([paragraph("blank"), question("q7", "7")], options)).toBeNull();
    expect(chalkLeeFrameQuestion([question("q7", "7"), heading("h", "二、实验题"), question("q8", "8")], options)).toEqual({ reason: "标题不能放进题目，请只框材料和题目" });
    const parts = group("g8", { mode: "fixed", label: "8" }, [paragraph("m")], [question("s1", "(1)"), question("s2", "(2)")]);
    expect(chalkLeeFrameQuestion([question("q7", "7"), parts], options)).toEqual({ reason: "第 8 题有自己的小题，不能再并进一道题" });
  });
});

describe("拆开", () => {
  it("leaves the material in place and makes the subquestions questions again, numbered as they were", () => {
    const original = [paragraph("flow", "流程"), question("q7", "7"), question("q8", "8")];
    const result = chalkLeeSplitQuestionGroup(merged(original), options);
    if ("reason" in result) throw new Error(result.reason);
    expect(result.blocks).toEqual(original);
  });

  it("gives the group's answer, analysis and note to its first question, and its tags and difficulty to each", () => {
    const shared = group("g", { mode: "continue" }, [paragraph("m", "材料")], [question("q7", "7"), question("q8", "8", { difficulty: 2 })], [
      { type: "questionAnalysis", attrs: { id: "g-analysis" }, content: [paragraph("lead", "导语")] }
    ]);
    shared.attrs = { ...shared.attrs, note: "整组讲评", tags: ["工艺流程"], difficulty: 4 };
    const result = chalkLeeSplitQuestionGroup(shared, options);
    if ("reason" in result) throw new Error(result.reason);
    const [, first, second] = result.blocks;
    expect(ids(part(first, "questionAnalysis").content)).toEqual(["lead"]);
    expect(first.attrs).toMatchObject({ note: "整组讲评", tags: ["工艺流程"], difficulty: 4 });
    expect(second.attrs).toMatchObject({ tags: ["工艺流程"], difficulty: 2 });
  });

  it("is only for questions that share material, not a question in parts or one with shared options", () => {
    const parts = group("g9", { mode: "fixed", label: "9" }, [paragraph("m", "材料")], [question("s1", "(1)")]);
    expect(chalkLeeCanSplitGroup(parts)).toBe(false);
    expect(chalkLeeSplitQuestionGroup(parts, options)).toMatchObject({ reason: expect.any(String) });
    expect(chalkLeeCanSplitGroup(group("g", { mode: "continue" }, [paragraph("m", "材料")], [question("q7", "7")]))).toBe(true);
  });
});
