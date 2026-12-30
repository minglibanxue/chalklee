import { describe, expect, it } from "vitest";
import { arrangedSubquestions, canSplitQuestionParts, groupSubquestionColumns, groupSubquestionsBesideStem, splitQuestionParts, subquestionLayoutWithin, subquestionRows } from "./subquestionColumns";
import { studentAnswerRooms } from "./answerSpace";

let next = 0;
const id = () => `new_${++next}`;
const text = (value: string) => ({ type: "text", text: value });
const math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
const p = (pid: string, ...content: unknown[]) => ({ type: "paragraph", attrs: { id: pid }, content });
const question = (stem: unknown[], attrs: Record<string, unknown> = {}, ...rest: unknown[]) =>
  ({ type: "question", attrs: { id: "q", number: { mode: "fixed", label: "2" }, ...attrs }, content: [{ type: "questionStem", attrs: { id: "stem" }, content: stem }, ...rest] });
const words = (node: any): string => node.type === "text" ? node.text : node.type === "mathInline" ? `$${node.attrs.latex}$` : (node.content ?? []).map(words).join(node.type === "paragraph" ? "" : "|");
const list = (group: any) => group.content.find((part: any) => part.type === "subQuestionList");
const stems = (group: any) => list(group).content.map((part: any) => words(part.content[0]));

const calculation = [p("p1", text("计算： （1）"), math("\\sqrt{18}\\div\\sqrt2"), text("  （2）"), math("\\frac{\\sqrt{72}}{\\sqrt6}"), text("　（3）"), math("\\sqrt{2a}\\div\\sqrt{6a}"), text("; （4）"), math("x"))];

describe("splitQuestionParts", () => {
  it("makes subquestions of parts written on in one line, losing no word or formula", () => {
    const group = splitQuestionParts(question(calculation, { score: 8, tags: ["二次根式"], note: "易错" }), 2, id)!;
    expect(group.type).toBe("questionGroup");
    expect(group.attrs).toMatchObject({ id: "q", number: { mode: "fixed", label: "2" }, score: 8, tags: ["二次根式"], note: "易错" });
    expect(words(group.content![0])).toBe("计算：");
    expect(stems(group)).toEqual(["$\\sqrt{18}\\div\\sqrt2$", "$\\frac{\\sqrt{72}}{\\sqrt6}$", "$\\sqrt{2a}\\div\\sqrt{6a}$;", "$x$"]);
    expect(list(group).attrs.columns).toBe(2);
    expect(list(group).content.every((part: any) => part.attrs.number.mode === "auto")).toBe(true);
  });

  it("keeps the first part on the line of a short stem it was written on", () => {
    const beside = (stem: unknown[]) => groupSubquestionsBesideStem(splitQuestionParts(question(stem), 2, id));
    expect(beside(calculation)).toBe(true);
    expect(beside([p("a", text("解方程：")), p("b", text("（1）x=1（2）x=2"))])).toBe(false);
    expect(beside([p("a", text("解方程："), { type: "hardBreak" }, text("（1）x=1（2）x=2"))])).toBe(false);
    // A story is no lead to a row, and one part to a row leaves nothing to choose.
    expect(beside([p("a", text("如图，在平面直角坐标系中，直线与两坐标轴分别交于两点．（1）求甲；（2）求乙"))])).toBe(null);
    expect(groupSubquestionsBesideStem(splitQuestionParts(question(calculation), 1, id))).toBe(null);
    const group = splitQuestionParts(question(calculation), 2, id)!;
    expect(list(arrangedSubquestions(group, 2, id, false)).attrs).not.toHaveProperty("besideStem");
    expect(list(arrangedSubquestions(arrangedSubquestions(group, 1, id), 4, id)).attrs).toMatchObject({ columns: 4, besideStem: true });
  });

  it("reads parts in lines of their own, in cells without lines, and numbered ①②", () => {
    expect(stems(splitQuestionParts(question([p("a", text("解方程")), p("b", text("(1) x=1")), p("c", text("(2) x=2"))]), 2, id)!)).toEqual(["x=1", "x=2"]);
    const cell = (pid: string, value: string) => ({ type: "tableCell", attrs: {}, content: [p(pid, text(value))] });
    const table = { type: "table", attrs: { id: "t", borderless: true }, content: [{ type: "tableRow", content: [cell("a", "(1) 3+4"), cell("b", "(2) 5+6")] }] };
    expect(stems(splitQuestionParts(question([p("m", text("口算")), table]), 2, id)!)).toEqual(["3+4", "5+6"]);
    expect(stems(splitQuestionParts(question([p("a", text("判断：①甲 ②乙 ③丙"))]), 3, id)!)).toEqual(["甲", "乙", "丙"]);
  });

  it("does not take a mention of a part, a figure or a function for a part", () => {
    const mentioned = splitQuestionParts(question([p("a", text("已知f(1)=2，如图(1)．（1）求a；（2）在（1）的条件下，由 (1) 求b．（3）求c"))]), 2, id)!;
    expect(words(mentioned.content![0])).toBe("已知f(1)=2，如图(1)．");
    expect(stems(mentioned)).toEqual(["求a；", "在（1）的条件下，由 (1) 求b．", "求c"]);
    expect(stems(splitQuestionParts(question([p("a", text("(1)如图(1)、(2)所示，求角(2)由(1)和(2)求b"))]), 2, id)!)).toEqual(["如图(1)、(2)所示，求角", "由(1)和(2)求b"]);
    for (const stem of ["已知f(1)=2，f(2)=3", "只有（1）一问", "如图(1)、图(2)，求x"]) expect(canSplitQuestionParts(question([p("a", text(stem))]))).toBe(false);
  });

  it("leaves a choice question and a blank of a passage alone", () => {
    const options = { type: "optionGroup", attrs: { id: "o" }, content: [{ type: "option", attrs: { id: "oa", label: "A" }, content: [p("x", text("甲"))] }] };
    expect(canSplitQuestionParts(question(calculation, {}, options))).toBe(false);
    expect(canSplitQuestionParts(question(calculation, { sourceBlankId: "b" }))).toBe(false);
  });

  it("gives each part its own answer, and keeps one that does not go through them all whole", () => {
    const answer = (...content: unknown[]) => ({ type: "questionAnswer", attrs: { id: "ans", origin: "ai" }, content });
    const shared: any = splitQuestionParts(question(calculation, {}, answer(p("k", text("（1）3；（2）$ （3）甲 （4）乙")))), 2, id)!;
    expect(list(shared).content.map((part: any) => words(part.content[1]))).toEqual(["3", "$", "甲", "乙"]);
    expect(list(shared).content[0].content[1].attrs.origin).toBe("ai");
    expect(shared.content.some((part: any) => part.type === "questionAnswer")).toBe(false);
    const whole: any = splitQuestionParts(question(calculation, {}, answer(p("k", text("（1）3（2）4")))), 2, id)!;
    expect(whole.content.at(-1)).toMatchObject({ type: "questionAnswer", attrs: { id: "ans" } });
    expect(list(whole).content.every((part: any) => part.content.length === 1)).toBe(true);
  });

  it("shares the room under the question among its rows, but not what is written on its lines", () => {
    const rows = (count: number, words?: string, auto?: number) => ({ type: "answerLines", attrs: { id: "r", spacingPt: 24, runtimeAuto: auto ?? null }, content: Array.from({ length: count }, (_, index) => ({ type: "answerLine", attrs: { id: `l${index}` }, ...(words && !index ? { content: [text(words)] } : {}) })) });
    const lines = (group: any) => list(group).content.map((part: any) => part.content[0].content.filter((block: any) => block.type === "answerLines").flatMap((block: any) => block.content).length);
    expect(lines(splitQuestionParts(question([...calculation, rows(8)]), 2, id))).toEqual([4, 4, 4, 4]);
    expect(lines(splitQuestionParts(question([...calculation, rows(8, "解：")]), 2, id))).toEqual([0, 0, 0, 8]);
    const after = splitQuestionParts(question(calculation, {}, rows(5, "解：")), 1, id);
    expect(lines(after)).toEqual([0, 0, 0, 5]);
    expect(words(list(after).content[3])).toContain("解：");
    expect(lines(splitQuestionParts(question([...calculation, rows(8, undefined, 8)]), 2, id))).toEqual([0, 0, 0, 0]);
    const blank: any = splitQuestionParts(question(calculation, { roomPt: 200 }), 2, id);
    expect(blank.attrs.roomPt).toBeUndefined();
    expect(list(blank).content.map((part: any) => part.attrs.roomPt)).toEqual([100, 100, 100, 100]);
  });

  it("keeps the figure under the last part with the whole question", () => {
    const image = { type: "image", attrs: { id: "img", assetId: "a" } };
    const group: any = splitQuestionParts(question([...calculation, image]), 2, id)!;
    expect(group.content[0].content.at(-1)).toEqual(image);
  });
});

describe("arrangedSubquestions", () => {
  const group = () => splitQuestionParts(question(calculation), 1, id)!;
  it("sets how many go to a row and takes that away again", () => {
    const one = group();
    expect(list(one).attrs).not.toHaveProperty("columns");
    expect(groupSubquestionColumns(one)).toBe(1);
    const three = arrangedSubquestions(one, 3, id)!;
    expect(groupSubquestionColumns(three)).toBe(3);
    expect(arrangedSubquestions(three, 1, id)).toEqual(one);
  });
  it("offers nothing for shared options or a single subquestion", () => {
    const one: any = group();
    expect(groupSubquestionColumns({ ...one, content: [one.content[0], { type: "optionGroup", content: [{ type: "option" }] }, one.content[1]] })).toBeNull();
    expect(groupSubquestionColumns({ ...one, content: [one.content[0], { ...one.content[1], content: one.content[1].content.slice(0, 1) }] })).toBeNull();
  });
  const measure = { text: (words: string) => words.length * 10, math: (latex: string) => latex === "wide" ? 330 : 40 };
  const lined = (stem: string, columns: number, ...parts: unknown[][]) => ({ type: "questionGroup", attrs: { id: "g" }, content: [
    { type: "questionMaterial", content: [p("m", text(stem))] },
    { type: "subQuestionList", attrs: { columns, besideStem: true }, content: parts.map(part => ({ type: "question", attrs: {}, content: [{ type: "questionStem", content: [p("s", ...part)] }] })) }
  ] });
  const layout = (node: unknown, width = 500) => { const { widthsPt, stemPt } = subquestionLayoutWithin(node, width, 20, 20, measure); return { widths: widthsPt.map(Math.round), stemPt }; };

  it("sets fewer to a row where a line would run a little over its column, blanks counted", () => {
    const three = (...stem: unknown[]) => layout(lined("这道题的题干很长很长很长很长很长很长", 3, stem, stem, stem)).widths.length;
    const root = math("\\sqrt{72}="), blank = { type: "blank", attrs: { widthPt: 72 } };
    // Columns of 156 pt with 136 for the words; two to a row have 222.
    expect(three(root, blank, text("；"))).toBe(3);
    expect(three(root, blank, text("千米．"))).toBe(2);
    expect(three(text("字".repeat(30)))).toBe(3);
    expect(three(text("字".repeat(50)))).toBe(2);
  });

  it("starts measuring at the first column again after a full-width condition", () => {
    const group = lined("计算：", 4, [text("字字")], [text("字".repeat(11))], [text("字字")], [text("字字")], [text("字字字字")]);
    list(group).content.splice(1, 0, { type: "questionMaterial", content: [p("condition", text("再计算下列各式。"))] });
    expect(layout(group)).toEqual({ widths: [176, 86, 86, 106], stemPt: 0 });
  });

  it("gives a long one the room the short ones leave, with the same space after each", () => {
    const four = ["字".repeat(11), "字字", "字字", "字字字字"].map(words => [text(words)]);
    // One width would be 113 pt; what they take, their numbers with them, leaves 182 pt to share.
    expect(layout(lined("这道题的题干很长很长很长很长很长很长", 4, ...four)).widths).toEqual([130, 40, 40, 60].map(each => Math.round(each + 45.5)));
    // Not where a short one would be left a strip too narrow to work in.
    expect(layout(lined("这道题的题干很长很长很长很长很长很长", 2, [text("字")], [text("字".repeat(30))]), 400).widths.length).toBe(2);
    expect(layout(lined("这道题的题干很长很长很长很长很长很长", 2, [text("字")], [{ type: "mathInline", attrs: { latex: "wide" } }]), 400).widths.length).toBe(1);
    const table = { type: "table", content: [] };
    expect(layout({ ...lined("甲", 4, ...four), content: lined("甲", 4, ...four).content.map((part: any) => part.type === "subQuestionList" ? { ...part, content: part.content.map((each: any) => ({ ...each, content: [...each.content, table] })) } : part) }).widths.length).toBeLessThan(4);
  });

  it("puts the first row on the line of a short stem where as many still fit there", () => {
    const short = Array.from({ length: 4 }, () => [text("字字")]);
    expect(layout(lined("计算：", 4, ...short))).toEqual({ widths: [100, 100, 100, 100].map(() => Math.round((500 - 54 - 48) / 4)), stemPt: 50 });
    // Four formulas that fill the line leave the stem its own.
    expect(layout(lined("计算：", 4, ...Array.from({ length: 4 }, () => [text("字".repeat(9))]))).stemPt).toBe(0);
    expect(layout(lined("解下列方程：", 2, ...short), 180).stemPt).toBe(0);
    // Words do not take more lines for its sake than they have below the stem.
    const long = Array.from({ length: 2 }, () => [text("字".repeat(20))]);
    expect(layout(lined("计算：", 2, ...long)).stemPt).toBe(0);
    expect(layout(lined("计算：", 2, ...long), 520).stemPt).toBe(50);
    expect(layout(lined("计算：", 2, [text("字".repeat(40))], [text("字")])).stemPt).toBe(0);
  });
  it("puts them in rows", () => expect(subquestionRows([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]));
});

it("gives subquestions side by side as many rows each on the student's paper", () => {
  const long = { type: "questionAnswer", attrs: { id: "la" }, content: Array.from({ length: 6 }, (_, index) => p(`s${index}`, text("解答过程写在这里"))) };
  const group: any = splitQuestionParts(question(calculation, { typeName: "计算题" }), 2, id)!;
  list(group).content[0].content.push(long);
  const document: any = { appearance: {}, metadata: {}, content: { type: "doc", content: [group] } };
  const rows = studentAnswerRooms(document, { answers: false, analysis: false }).map(room => room.rows);
  expect(rows).toEqual([6, 6, 6, 6]);
});
