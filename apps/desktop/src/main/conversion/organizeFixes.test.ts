import { describe, expect, it } from "vitest";
import { asCited, asksForAnswer, citedBlocks, floorDifferences, splitPartAnswers, unwrapWrittenTables, type RuleQuestion } from "./organizeFixes";

const texts: Record<string, string> = {
  q15: "15. 解方程组。", p1: "(1) 写出第一步；", p2: "(2) 求出它的解。",
  a1: "15.⑴ 先消去 y；", a2: "⑵解得 x = 1，", a3: "所以 y = 2。",
  note: "1. 有理数的概念", ex: "如图，求 ∠1 的度数（  ）", exA: "A. 30°", s1: "解：因为对顶角相等，", s2: "所以 ∠1=30°。"
};
const textOf = (ref: string) => texts[ref];
const question15 = { type: "question", number: "15", stem: [{ ref: "q15", stripPrefix: "15." }], questions: [
  { type: "question", number: "(1)", stem: [{ ref: "p1", stripPrefix: "(1)" }] }, { type: "question", number: "(2)", stem: [{ ref: "p2", stripPrefix: "(2)" }] }] };

describe("what the program puts right in what the model wrote", () => {
  it("keeps where it was written a line it may not leave out, and leaves out page furniture", () => {
    const lines: Record<string, { type: string; text: string }> = { s1: { type: "paragraph", text: "第 3 页 共 7 页" }, s2: { type: "paragraph", text: "{#{ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop}#}" }, t1: { type: "table", text: "甲 乙" } };
    expect(asCited([{ ref: "s1", omit: true }, { type: "answerEntry", answer: [{ ref: "s2", omit: true }] }, { ref: "t1", omit: true }, { ref: "s1", omit: true, as: "paragraph" }], ref => lines[ref], new Set()))
      .toEqual([{ ref: "s1", omit: true }, { type: "answerEntry", answer: [{ ref: "s2" }] }, { ref: "t1" }, { ref: "s1", as: "paragraph" }]);
  });

  it("writes a paragraph cited as a block of its kind as the citation it means", () => {
    expect(citedBlocks([{ type: "heading", ref: "s1", level: 2, align: "center" }, { type: "question", stem: [{ type: "paragraph", ref: "s2", stripPrefix: "1." }] }]))
      .toEqual([{ ref: "s1", level: 2, align: "center", as: "heading" }, { type: "question", stem: [{ ref: "s2", stripPrefix: "1.", as: "paragraph" }] }]);
    // Words of its own, or set out as another kind, are not a citation: the checks send them back.
    for (const block of [{ type: "heading", ref: "s1", text: "第一部分" }, { type: "heading", ref: "s1", as: "paragraph" }, { type: "table", ref: "s1" }])
      expect(citedBlocks([block])).toEqual([block]);
  });

  it("takes the paragraphs out of a one-column table made only to hold the original's table or its parts", () => {
    const tables = new Set(["chart"]), lines = (ref: string) => ({ ...texts, chart: "距离 | 1 | 2", d1: "“I”=introverted", d2: "“E”=extroverted" } as Record<string, string>)[ref];
    const wrapped = { type: "table", rows: [[[{ ref: "chart" }]], [[{ ref: "p1" }]], [[{ ref: "p2" }]]] };
    const parts = { type: "table", rows: [[[{ ref: "p1" }]], [[{ ref: "p2" }]]] };
    expect((unwrapWrittenTables([{ type: "question", number: "15", stem: [{ ref: "q15" }, wrapped] }], tables, lines)[0] as any).stem)
      .toEqual([{ ref: "q15" }, { ref: "chart" }, { ref: "p1" }, { ref: "p2" }]);
    expect(unwrapWrittenTables([parts], tables, lines)).toEqual([{ ref: "p1" }, { ref: "p2" }]);
    // A cell written as the item itself, not a list of items.
    expect(unwrapWrittenTables([{ type: "table", rows: [[{ ref: "chart" }]] }], tables, lines)).toEqual([{ ref: "chart" }]);
    // A legend set out in rows, a table of several columns and one holding words of its own are the model's layout.
    const legend = { type: "table", rows: [[[{ ref: "d1" }]], [[{ ref: "d2" }]]] };
    const columns = { type: "table", rows: [[[{ ref: "p1" }], [{ ref: "p2" }]]] };
    const typed = { type: "table", rows: [[["写的文字"]], [[{ ref: "p1" }]]] };
    expect(unwrapWrittenTables([legend, columns, typed], tables, lines)).toEqual([legend, columns, typed]);
  });

  it("gives each part the lines of the answer printed for it, taking off its number", () => {
    const entry = { type: "answerEntry", number: "15", answer: [{ ref: "a1", stripPrefix: "15." }, { ref: "a2" }, { ref: "a3" }] };
    const [questions, answers] = splitPartAnswers([{ blocks: [question15] }, { blocks: [entry] }], textOf);
    expect(questions.blocks).toEqual([question15]);
    expect(answers.blocks).toEqual([
      { type: "answerEntry", number: "(1)", parentNumbers: ["15"], answer: [{ ref: "a1", stripPrefix: "15.⑴" }] },
      { type: "answerEntry", number: "(2)", parentNumbers: ["15"], answer: [{ ref: "a2", stripPrefix: "⑵" }, { ref: "a3" }] }]);
    // Written in the question itself, the answer goes to its parts all the same.
    const [own] = splitPartAnswers([{ blocks: [{ ...question15, answer: entry.answer }] }], textOf);
    expect((own.blocks[0] as any).answer).toBeUndefined();
    expect((own.blocks[0] as any).questions.map((part: any) => part.answer.map((line: any) => line.ref))).toEqual([["a1"], ["a2", "a3"]]);
  });

  it("gives the parts printed in a question's words their answers, as the question is divided when compiled", () => {
    const whole = { type: "question", number: "15", stem: [{ ref: "q15", stripPrefix: "15." }, { ref: "p1" }, { ref: "p2" }] };
    const entry = { type: "answerEntry", number: "15", answer: [{ ref: "a1", stripPrefix: "15." }, { ref: "a2" }, { ref: "a3" }] };
    expect(splitPartAnswers([{ blocks: [whole] }, { blocks: [entry] }], textOf)[1].blocks.map((block: any) => [block.number, block.parentNumbers, block.answer.map((line: any) => line.ref)]))
      .toEqual([["(1)", ["15"], ["a1"]], ["(2)", ["15"], ["a2", "a3"]]]);
    // Written with the question, its answer follows it under its number.
    expect(splitPartAnswers([{ blocks: [{ ...whole, answer: entry.answer }] }], textOf)[0].blocks.map((block: any) => [block.type, block.number, block.answer?.length]))
      .toEqual([["question", "15", undefined], ["answerEntry", "(1)", 1], ["answerEntry", "(2)", 2]]);
    // Its parts in its words are parts, not a difference from the rules' reading.
    const floor: RuleQuestion[] = [{ id: "R3", number: "15", refs: ["q15", "p1", "p2"], block: question15 }];
    expect(floorDifferences([whole], floor, textOf)).toEqual([]);
  });

  it("takes parts written without a type for the questions they compile to", () => {
    const untyped = { ...question15, questions: question15.questions.map(({ type: _type, ...part }) => part) };
    const entry = { type: "answerEntry", number: "15", answer: [{ ref: "a1", stripPrefix: "15." }, { ref: "a2" }, { ref: "a3" }] };
    expect(splitPartAnswers([{ blocks: [untyped] }, { blocks: [entry] }], textOf)[1].blocks.map((block: any) => block.number)).toEqual(["(1)", "(2)"]);
    // A part's first line, written joined to the line before, starts its own paragraph.
    const joined = { ...entry, answer: [entry.answer[0], { ref: "a2", join: true }, { ref: "a3", join: true }] };
    expect(splitPartAnswers([{ blocks: [untyped] }, { blocks: [joined] }], textOf)[1].blocks.map((block: any) => block.answer))
      .toEqual([[{ ref: "a1", stripPrefix: "15.⑴" }], [{ ref: "a2", stripPrefix: "⑵" }, { ref: "a3", join: true }]]);
  });

  it("leaves an answer whose printed parts do not match the question's", () => {
    const fragments = [{ blocks: [question15] }, { blocks: [{ type: "answerEntry", number: "15", answer: [{ ref: "a1" }, { ref: "a3" }] }] }];
    expect(splitPartAnswers(fragments, textOf)).toBe(fragments);
    // Two questions numbered 15 do not say which one it answers.
    const twice = [{ blocks: [question15, { ...question15 }] }, { blocks: [{ type: "answerEntry", number: "15", answer: [{ ref: "a1" }, { ref: "a2" }] }] }];
    expect(splitPartAnswers(twice, textOf)).toBe(twice);
  });

  it("finds where the model took away structure the rules found by the printed labels", () => {
    const floor: RuleQuestion[] = [
      { id: "R1", number: "1", refs: ["note"], block: { type: "question", number: "1", stem: [{ ref: "note" }] } },
      { id: "R2", number: "【典例1】", refs: ["ex"], block: { type: "question", number: "【典例1】", stem: [{ ref: "ex" }], options: [{ label: "A", content: [{ ref: "exA" }] }], analysis: [{ ref: "s1" }, { ref: "s2" }] } },
      { id: "R3", number: "15", refs: ["q15"], block: question15 }];
    // A numbered point of knowledge asks nothing: set out as text, it is not pointed out.
    expect(asksForAnswer(floor[0], textOf)).toBe(false);
    const asText = floorDifferences([{ ref: "note" }, { ref: "ex" }, { ref: "exA" }, { ref: "s1" }, { ref: "s2" }], floor, textOf);
    expect(asText.map(difference => [difference.id, difference.kind])).toEqual([["R2", "text"]]);
    const solved = floorDifferences([{ type: "question", number: "【典例1】", stem: [{ ref: "ex" }, { ref: "s1" }, { ref: "s2" }], options: [{ label: "A", content: [{ ref: "exA" }] }] }], floor, textOf);
    expect(solved.map(difference => [difference.id, difference.kind, difference.refs])).toEqual([["R2", "solution", ["s1", "s2"]]]);
    // Parts printed ⑴, ⑵ stay in the words they are written into.
    const circled = (ref: string) => ({ c1: "⑴求 a+1；", c2: "⑵求 a+2。" } as Record<string, string>)[ref] ?? textOf(ref);
    const parted: RuleQuestion = { id: "R4", number: "16", refs: ["q16", "c1", "c2"], block: { type: "question", number: "16", stem: [{ ref: "q16" }],
      questions: [{ type: "question", number: "(1)", stem: [{ ref: "c1", stripPrefix: "⑴" }] }, { type: "question", number: "(2)", stem: [{ ref: "c2", stripPrefix: "⑵" }] }] } };
    const whole = floorDifferences([{ type: "question", number: "16", stem: [{ ref: "q16" }, { ref: "c1" }, { ref: "c2" }] }], [parted], circled);
    expect(whole.map(difference => [difference.id, difference.kind])).toEqual([["R4", "parts"]]);
    expect(floorDifferences([question15], floor, textOf)).toEqual([]);
  });
});
