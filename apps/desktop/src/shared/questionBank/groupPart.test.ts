import { describe, expect, it } from "vitest";
import { findSubquestion, mergeQuestionGroupParts, questionGroupPart, subquestionNumber, subquestionStandsAlone, type PartNode as Node } from "./groupPart";
const text = (value: string): Node => ({ type: "text", text: value });
const paragraph = (id: string, ...content: Node[]): Node => ({ type: "paragraph", attrs: { id }, content });
const region = (type: string, id: string, ...blocks: Node[]): Node => ({ type, attrs: { id }, content: blocks });
const sub = (id: string, label: string, stem: string, ...rest: Node[]): Node => ({
  type: "question",
  attrs: { id, number: { mode: "fixed", label } },
  content: [region("questionStem", `${id}_stem`, paragraph(`${id}_p`, text(stem))), ...rest]
});
const group = (subs: Node[], extra: Node[] = [], attrs: Record<string, unknown> = {}): Node => ({
  type: "questionGroup",
  attrs: { id: "g1", number: { mode: "fixed", label: "1" }, score: 6, note: "3 班错得多", tags: ["认识11～20"], ...attrs },
  content: [
    region("questionMaterial", "g1_m", paragraph("g1_mp", text("选一选。画“√”。"))),
    { type: "subQuestionList", attrs: { id: "g1_list" }, content: subs },
    ...extra
  ]
});
const subsOf = (node: Node | null) => node?.content?.find(child => child.type === "subQuestionList")?.content ?? [];
const plain = (node: Node | undefined): string => node?.text ?? (node?.content ?? []).map(plain).join("|");
const regionText = (node: Node, type: string) => plain(node.content?.find(child => child.type === type));

const worksheet = () => group([
  sub("s1", "(1)", "猜一猜，下图中哪个点是 17？"),
  sub("s2", "(2)", "小玲用 7 颗珠子在计数器上表示一个数，这个数是多少？"),
  sub("s3", "(3)", "三名同学对“15”展开了讨论，谁的说法不正确？")
]);

describe("a subquestion taken by itself", () => {
  it("takes preceding conditions only and shares them once when parts are put together", () => {
    const [a, b, c] = subsOf(worksheet());
    const paper = group([a, region("questionMaterial", "m1", paragraph("p1", text("条件甲"))), b,
      region("questionMaterial", "m2", paragraph("p2", text("条件乙"))), c]);
    const first = questionGroupPart(paper, "s1")!, second = questionGroupPart(paper, "s2")!, third = questionGroupPart(paper, "s3")!;
    const ids = (node: Node) => subsOf(node).map(item => item.attrs?.id);
    expect(ids(first)).toEqual(["s1"]);
    expect(ids(second)).toEqual(["m1", "s2"]);
    expect(ids(third)).toEqual(["m1", "m2", "s3"]);
    expect(ids(mergeQuestionGroupParts([first, second, third]))).toEqual(["s1", "m1", "s2", "m2", "s3"]);
  });

  it("keeps its group's material and look with only itself, numbered as the first", () => {
    const part = questionGroupPart(worksheet(), "s2")!;
    expect(regionText(part, "questionMaterial")).toBe("选一选。画“√”。");
    expect(subsOf(part).map(child => child.attrs?.id)).toEqual(["s2"]);
    expect(subsOf(part)[0].attrs?.number).toEqual({ mode: "fixed", label: "(1)" });
    // The group's score and note were for all its subquestions; its tags still describe this one.
    expect(part.attrs).toMatchObject({ id: "g1~s2", tags: ["认识11～20"], number: { mode: "fixed", label: "1" } });
    expect(part.attrs).not.toHaveProperty("score");
    expect(part.attrs).not.toHaveProperty("note");
  });

  it("takes its share of a summary answer marked for every subquestion as its own answer", () => {
    const summary = group(worksheet().content![1].content!, [
      region("questionAnswer", "g1_a", paragraph("g1_ap", text("（1）乙；（2）17　（3）小乐")))
    ]);
    const part = questionGroupPart(summary, "s2")!;
    expect(part.content!.some(child => child.type === "questionAnswer")).toBe(false);
    const own = subsOf(part)[0].content!.find(child => child.type === "questionAnswer")!;
    expect(plain(own)).toBe("17");
    expect(own.attrs?.id).toBe("g1_a~s2");
    expect(plain(subsOf(questionGroupPart(summary, "s1"))[0].content!.find(child => child.type === "questionAnswer"))).toBe("乙");
    expect(plain(subsOf(questionGroupPart(summary, "s3"))[0].content!.find(child => child.type === "questionAnswer"))).toBe("小乐");
  });

  it("cuts a summary written one paragraph each, figures and formulas included", () => {
    const figure: Node = { type: "image", attrs: { id: "fig", assetId: "a1" } };
    const formula: Node = { type: "inlineMath", attrs: { latex: "17=10+7" } };
    const summary = group(worksheet().content![1].content!, [
      region("questionAnalysis", "g1_n",
        paragraph("n1", text("⑴ 从左往右数。")),
        paragraph("n2", text("⑵ 十位 1 颗，个位 6 颗，"), formula),
        figure,
        paragraph("n3", text("⑶ 小乐说错了。")))
    ]);
    const analysis = subsOf(questionGroupPart(summary, "s2"))[0].content!.find(child => child.type === "questionAnalysis")!;
    expect(analysis.content!.map(block => block.type)).toEqual(["paragraph", "image"]);
    expect(analysis.content![0].content).toEqual([text("十位 1 颗，个位 6 颗，"), formula]);
    // Each kept block has an id of its own, so parts of one group can go into one paper together.
    expect(analysis.content!.map(block => block.attrs?.id)).toEqual(["n2~s2", "fig~s2"]);
  });

  it("keeps an analysis of the whole group with the group, and its own answer before a summary's share", () => {
    const subs = worksheet().content![1].content!;
    subs[1].content!.push(region("questionAnswer", "s2_a", paragraph("s2_ap", text("16"))));
    const passage = group(subs, [
      region("questionAnswer", "g1_a", paragraph("g1_ap", text("(1) 乙 (2) 17 (3) 小乐"))),
      region("questionAnalysis", "g1_n", paragraph("g1_np", text("本题考查 11～20 各数的认识。")))
    ]);
    const part = questionGroupPart(passage, "s2")!;
    expect(regionText(part, "questionAnalysis")).toBe("本题考查 11～20 各数的认识。");
    expect(part.content!.some(child => child.type === "questionAnswer")).toBe(false);
    expect(plain(subsOf(part)[0].content!.find(child => child.type === "questionAnswer"))).toBe("16");
  });

  it("keeps a summary that does not mark every subquestion whole with the group", () => {
    const summary = group(worksheet().content![1].content!, [
      region("questionAnswer", "g1_a", paragraph("g1_ap", text("（1）乙（3）小乐")))
    ]);
    const part = questionGroupPart(summary, "s2")!;
    expect(regionText(part, "questionAnswer")).toBe("（1）乙（3）小乐");
    expect(subsOf(part)[0].content!.some(child => child.type === "questionAnswer")).toBe(false);
  });

  it("is not offered for a blank of the material or a group sharing options", () => {
    const cloze = sub("c1", "41", "");
    cloze.attrs!.sourceBlankId = "b1";
    expect(subquestionStandsAlone(group([cloze]), cloze)).toBe(false);
    expect(questionGroupPart(group([cloze]), "c1")).toBeNull();
    const matching = group(worksheet().content![1].content!, [], {});
    matching.content!.splice(1, 0, { type: "optionGroup", attrs: { id: "o" }, content: [{ type: "option", attrs: { id: "oA", label: "A" } }] });
    expect(subquestionStandsAlone(matching, subsOf(matching)[0])).toBe(false);
    expect(subquestionStandsAlone(worksheet(), subsOf(worksheet())[1])).toBe(true);
  });

  it("keeps the numbers of a group numbered on from the paper and names subquestions after their group", () => {
    const reading = group([sub("r1", "41", "What does the writer think?"), sub("r2", "42", "Why did Tom leave?")], [], { number: { mode: "continue" } });
    expect(subsOf(questionGroupPart(reading, "r2"))[0].attrs?.number).toEqual({ mode: "fixed", label: "42" });
    expect(subquestionNumber(reading, "r2", "")).toBe("42");
    expect(subquestionNumber(worksheet(), "s2", "1")).toBe("1(2)");
  });

  it("is found inside a box, and parts of one group go in again as one group", () => {
    const paper: Node[] = [{ type: "box", attrs: { id: "box" }, content: [worksheet()] }];
    expect(findSubquestion(paper, "s3")).toMatchObject({ group: { attrs: { id: "g1" } }, sub: { attrs: { id: "s3" } } });
    expect(findSubquestion(paper, "g1")).toBeNull();
    const joined = mergeQuestionGroupParts([questionGroupPart(worksheet(), "s3")!, questionGroupPart(worksheet(), "s1")!]);
    expect(subsOf(joined).map(child => [child.attrs?.id, (child.attrs?.number as { label: string }).label])).toEqual([["s3", "(1)"], ["s1", "(2)"]]);
    expect(joined.content!.filter(child => child.type === "questionMaterial")).toHaveLength(1);
  });
});
