import { describe, expect, it } from "vitest";
import { chalkLeeCanSplitGroup, chalkLeeMergeQuestions, chalkLeeSplitQuestionGroup, type ChalkLeeGroupingBlock } from "./questionGrouping";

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
  it("leaves intervening material before the next part's number", () => {
    const result = merged([paragraph("intro", "17. 制作风筝"), question("one", "(1)"), paragraph("step", "步骤二"), question("two", "(2)")]);
    expect(result.attrs?.number).toEqual({ mode: "fixed", label: "17" });
    const list = part(result, "subQuestionList").content!;
    expect(list.map(item => item.type)).toEqual(["question", "questionMaterial", "question"]);
    expect(ids(list[1].content)).toEqual(["step"]);
    expect(ids(part(list[2], "questionStem").content)).toEqual(["two-p"]);
  });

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

  it("makes questions numbered (1)(2) the parts of one question with a number of its own", () => {
    const parts = () => [question("a", "(1)"), question("b", "（2）")];
    expect(merged([paragraph("m", "如图"), ...parts()]).attrs?.number).toEqual({ mode: "auto" });
    expect(part(merged([paragraph("m", "如图"), ...parts()]), "subQuestionList").content!.map(sub => sub.attrs?.number)).toEqual([{ mode: "fixed", label: "(1)" }, { mode: "fixed", label: "（2）" }]);
    const written = merged([paragraph("m", "15. 如图"), ...parts()]);
    expect(written.attrs?.number).toEqual({ mode: "fixed", label: "15" });
    expect(part(written, "questionMaterial").content![0].content).toEqual([{ type: "text", text: "如图" }]);
    expect(merged([paragraph("m", "3.14 是近似值"), ...parts()]).attrs?.number).toEqual({ mode: "auto" });
    // Parts left over from a question, or the paper's own numbers, are not a whole one.
    expect(merged([paragraph("m", "如图"), question("b", "(2)"), question("c", "(3)")]).attrs?.number).toEqual({ mode: "continue" });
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
