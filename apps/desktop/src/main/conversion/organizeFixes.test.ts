import { describe, expect, it } from "vitest";
import { headingsLeftOut, headingsToParts, looseLinesBack, optionsOnce, strayPicturesBack, asCited, gatherLooseOptions, joinBroken, asksForAnswer, citedBlocks, floorDifferences, splitPartAnswers, unwrapWrittenTables, type RuleQuestion } from "./organizeFixes";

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

  it("keeps an option it was told to leave out, and gives a question the options set out after it", () => {
    const lines: Record<string, string> = { q: "6. 图中阴影部分的面积为（ ）", f: "[图片 page_1_figure_1]", A: "A. $\\frac{\\pi}{6}$", B: "B. $\\frac{\\pi}{3}$", C: "C. 1", n: "7. 计算____" };
    const [kept] = asCited([[{ ref: "A", omit: true }]], ref => ({ type: "paragraph", text: lines[ref] }), new Set());
    expect(kept).toEqual([{ ref: "A" }]);
    const question = (ref: string) => ({ type: "question", number: "6", kind: "free-response", stem: [{ ref }] }), loose = ["f", "A", "B", "C"].map(ref => ({ ref }));
    expect(gatherLooseOptions([{ blocks: [question("q"), ...loose, question("n")] }], ref => lines[ref])[0].blocks).toEqual([
      { type: "question", number: "6", kind: "choice", stem: [{ ref: "q" }, { ref: "f" }], options: ["A", "B", "C"].map(label => ({ label, content: [{ ref: label, stripPrefix: `${label}.` }] })) }, question("n")]);
    // The options a page or a column cut off go on with those the question has, in a group's last part as well.
    const half = { ...question("n"), kind: "choice", options: [{ label: "A", content: [{ ref: "A" }] }, { label: "B", content: [{ ref: "B" }] }] };
    const whole = { ...half, stem: [{ ref: "n" }, { ref: "f" }], options: [...half.options, { label: "C", content: [{ ref: "C", stripPrefix: "C." }] }] };
    expect(gatherLooseOptions([{ blocks: [half, { ref: "f" }, { ref: "C" }] }], ref => lines[ref])[0].blocks).toEqual([whole]);
    expect(gatherLooseOptions([{ blocks: [{ type: "questionGroup", questions: [question("q"), half] }, { ref: "f" }, { ref: "C" }] }], ref => lines[ref])[0].blocks).toEqual([{ type: "questionGroup", questions: [question("q"), whole] }]);
    // A question with no place for a choice is not given the lines after it.
    expect(gatherLooseOptions([{ blocks: [question("n"), ...loose] }], ref => lines[ref])[0].blocks).toEqual([question("n"), ...loose]);
  });

  it("gives each part the small heading printed over it", () => {
    const order = ["m", "h1", "p1", "h2", "p2"], lines: Record<string, string> = { m: "23. 研究视野大小与行车速度之间的关系。", h1: "【直观呈现】", p1: "(1) 描出相应的点；", h2: "【数学表达】", p2: "(2) 写出函数解析式；" };
    const group = (material: string[], ...parts: { ref: string; as?: string }[][]) => ({ type: "questionGroup", number: "23", material: material.map(ref => ({ ref })), questions: parts.map((stem, index) => ({ number: `(${index + 1})`, stem })) });
    expect(headingsToParts([{ blocks: [group(["m", "h1", "h2"], [{ ref: "p1" }], [{ ref: "p2" }])] }], ref => lines[ref], ref => order.indexOf(ref))[0].blocks)
      .toEqual([group(["m", "h1"], [{ ref: "p1" }], [{ ref: "h2", as: "paragraph" }, { ref: "p2" }])]);
  });

  it("puts a picture left between questions back into the one the rules read it in", () => {
    const lines: Record<string, string> = { a: "3. 如图，求 ∠1 的度数。", f: "[图片 page_1_figure_2]", b: "4. 计算下列各题。", g: "[图片 page_1_figure_3]" };
    const question = (...refs: string[]) => ({ type: "question", number: "3", stem: refs.map(ref => ({ ref })) }), rules = [{ block: question("a", "f") }, { block: question("b", "g") }];
    expect(strayPicturesBack([{ blocks: [question("a"), { ref: "f" }, question("b"), { ref: "g" }] }], rules, ref => lines[ref])).toEqual([{ blocks: [question("a", "f"), question("b"), { ref: "g" }] }]);
    // A label read with it goes along; words of its own are not a picture's.
    const beside = (text: string) => strayPicturesBack([{ blocks: [question("a"), { ref: "f" }, question("b")] }], rules, ref => ref === "f" ? text : lines[ref])[0].blocks;
    expect(beside("[图片 p1]  [图片 p2]  视频讲题")).toEqual([question("a", "f"), question("b")]);
    expect(beside("[图片 p1] 出错原因：步骤不完整")).toEqual([question("a"), { ref: "f" }, question("b")]);
    // One left out altogether goes where the rules have it.
    expect(strayPicturesBack([{ blocks: [question("b")] }], rules, ref => lines[ref], new Set(["g"]))).toEqual([{ blocks: [question("b", "g")] }]);
  });

  it("puts a figure or a part left between two questions back where only one can have it", () => {
    const lines: Record<string, string> = { a: "1.如图，求证：", a1: "(1)两个三角形全等；", f: "[图片 p1]", a2: "(2)四边形是平行四边形.", b: "2.计算下面的式子", c: "3.如图，求面积", n: "视频讲题" };
    const put = (...blocks: unknown[][]) => looseLinesBack(blocks.map((blocks, order) => ({ order, blocks })), ref => lines[ref], fragment => fragment.order).map(fragment => fragment.blocks);
    const question = (...refs: string[]) => ({ type: "question", stem: refs.map(ref => ({ ref })) });
    expect(put([question("a", "a1")], [{ ref: "f" }, { ref: "a2" }], [question("b")])).toEqual([[question("a", "a1", "f", "a2")], [question("b")]]);
    // Its parts set out as questions already: the line is the next of them.
    const group = { type: "questionGroup", number: "1", material: [{ ref: "a" }], questions: [{ type: "question", number: "(1)", stem: [{ ref: "a1" }] }] };
    expect(put([group], [{ ref: "a2" }])).toEqual([[{ ...group, questions: [...group.questions, { type: "question", number: "(2)", stem: [{ ref: "a2", stripPrefix: "(2)" }] }] }]]);
    expect(put([question("b")], [{ ref: "f" }], [question("c")])).toEqual([[question("b")], [question("c", "f")]]);
    // Both speak of a figure, neither does, or something else stands between: it stays.
    for (const kept of [[[question("a")], [{ ref: "f" }], [question("c")]], [[question("b")], [{ ref: "f" }], [question("b")]], [[question("a", "a1")], [{ ref: "n" }, { ref: "a2" }]]]) expect(put(...kept)).toEqual(kept);
  });

  it("sets out the headings left out as the rules read them, and an option written twice once", () => {
    const items = [{ blocks: [{ ref: "h", as: "heading", level: 3 }] }, { blocks: [{ type: "question", stem: [{ ref: "q" }] }, { ref: "n" }] }];
    expect(headingsLeftOut(items, new Set(["h", "q", "n"]), ref => ref === "h")).toEqual([{ ref: "h", as: "heading", level: 3 }]);
    expect(headingsLeftOut(items, new Set(["q"]), ref => ref === "h")).toEqual([]);
    expect(headingsLeftOut(items, new Set(["h"]), ref => ref === "h", ref => ref === "h")).toEqual([{ ref: "h", as: "heading", level: 3, align: "center" }]);
    const options = [{ label: "A", content: [{ ref: "a", stripPrefix: "A." }] }];
    expect(optionsOnce([{ type: "question", stem: [{ ref: "q" }, { ref: "a" }], options }])).toEqual([{ type: "question", stem: [{ ref: "q" }], options }]);
  });

  it("joins a sentence the end of a column broke, and leaves whole lines apart", () => {
    const lines: Record<string, string> = { a: "(3)若两人的速度保持不变,小聪能否在到达观景台3前追上小", b: "明？请通过计算说明.", t: "26.(2026 内蒙古)综合与探究", u: "问题情境:有一张边长为15的正方形纸片ABCD", v: "求证：四边形ABCD是平行四边形。", w: "请写出证明过程，并说明理由", x: "各路口红绿灯变化情况示意图" };
    const joined = (...refs: string[]) => (joinBroken([{ blocks: [{ type: "question", stem: refs.map(ref => ({ ref })) }] }], ref => lines[ref], () => true)[0].blocks[0] as any).stem;
    expect(joined("a", "b")).toEqual([{ ref: "a" }, { ref: "b", join: true }]);
    expect(joined("t", "u")).toEqual([{ ref: "t" }, { ref: "u" }]);
    expect(joined("v", "w")).toEqual([{ ref: "v" }, { ref: "w" }]);
    expect(joined("x", "w")).toEqual([{ ref: "x" }, { ref: "w" }]);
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
