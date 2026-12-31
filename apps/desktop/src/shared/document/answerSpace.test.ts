import { describe, expect, it } from "vitest";
import type { ChalkLeeDocument } from "@chalklee/format";
import { documentAnswerSpaceStyle, reserveInsertedAnswerSpace, studentAnswerRooms, studentAnswerSpace } from "./answerSpace";
import { createEmptyChalkLeeDocument } from "./newDocument";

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
    expect(reserved(question(["已知函数 f(x)=x²，求 f(2) 的值。"], [], { typeName: "计算题" }))).toBe(5);
    expect(reserved(question(["证明：三角形内角和为 180°。"], [], { typeName: "证明题" }))).toBe(5);
    // Other spellings every subject reads as a worked type.
    expect(reserved(question(["小明有 5 个苹果，又买了 3 个，一共有几个？"], [], { typeName: "应用题" }))).toBe(5);
    expect(reserved(question(["光合作用需要哪些条件？"], [], { typeName: "问答题" }))).toBe(5);
    // Under 三、解答题 in its paper: no type is written on a copy whose shape reads the same.
    expect(reserved(question(["已知函数 f(x)=x²，求 f(2) 的值。"]))).toBe(5);
    // A workbook question to answer on its page reads as a 解答题 too when its paper tells no type.
    expect(reserved(question(["照样子，划去多余的三角形。"]), false)).toBe(0);
    expect(reserved(question(["设计实验验证猜想。"], [], { typeName: "实验探究题" }))).toBe(0);
    expect(reserved(question(["概括材料的主要内容。"], [], { typeName: "现代文阅读" }))).toBe(0);
  });

  it("takes as many rows as the answer takes to write out, or the parts the stem asks for", () => {
    const working = "解：由题意得 2x+3=7，移项得 2x=4，所以 x=2，经检验 x=2 是原方程的解，答：x 的值为 2。";
    expect(reserved(worked(["解方程 2x+3=7。"], [answer(working, working, working)]))).toBe(6);
    // Only the result in the answer: the analysis says how long the working is.
    expect(reserved(worked(["求 x。"], [answer("x=2"), analysis(...Array(10).fill(working))]))).toBe(12);
    expect(reserved(worked(["已知抛物线 y=x²+bx+c。", "(1) 求 b、c 的值；", "(2) 求顶点坐标；", "(3) 求面积。"], [answer("b=2，c=1")]))).toBe(10);
    expect(reserved(worked(["已知抛物线 y=x²+bx+c。", "(1) 求 b、c 的值；", "(2) 求顶点坐标。"]))).toBe(7);
    // About a row a mark, and no more than a page's worth however long the analysis.
    expect(reserved(question(["求 x。"], [answer("x=2"), analysis(...Array(10).fill(working))], { typeName: "解答题", score: 4 }))).toBe(4);
    expect(reserved(worked(["求 x。"], [answer("x=2"), analysis(...Array(40).fill(working))]))).toBe(12);
    expect(reserved(worked(["化简。"]))).toBe(5);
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
    expect(reserved(worked(["如图，求阴影部分的面积。", figure]))).toBe(5);
    expect(reserved(worked(["已知 a=1，b=2，c=3，求 a+b+c 的值。"]))).toBe(5);
    // The passage's underlined sentence is what the question is about; translating it is written out.
    expect(reserved(question(["把材料中画横线的句子翻译成现代汉语。"], [], { typeName: "简答题" }))).toBe(5);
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
    expect(grid.content![1].content!.map(rows)).toEqual([0, 4]);
    const reading = group("阅读理解", [paragraph("He was ...")], [sub(["Why did he leave?"])]);
    expect(reserveInsertedAnswerSpace(reading, true)).toBe(0);
  });
});

describe("room to write in on a student's paper", () => {
  const heading = (text: string): Json => ({ type: "heading", attrs: { id: `h${next++}`, level: 2 }, content: [{ type: "text", text }] });
  const paper = (blocks: Json[]) => {
    const document = createEmptyChalkLeeDocument("期中考试", () => `node_${next++}`);
    return { ...document, content: { ...document.content, content: blocks } } as unknown as ChalkLeeDocument;
  };
  const questionsOf = (document: ChalkLeeDocument) => (document.content.content as unknown as Json[]).filter(block => block.type === "question");

  const problem = (parts: Json[], attrs: Record<string, unknown> = { typeName: "解答题" }, columns?: number): Json => ({
    type: "questionGroup", attrs: { id: "problem", number: { mode: "auto" }, ...attrs }, content: [
      { type: "questionMaterial", attrs: { id: "material" }, content: [paragraph("已知直角三角形的两条直角边。")] },
      { type: "subQuestionList", attrs: { id: "parts", columns }, content: parts }
    ]
  });

  it("keeps the parts together and gives the whole problem one area on screen and in the output", () => {
    const parts = ["求斜边长。", "求周长。", "求面积。"].map(stem => question([stem]));
    const group = problem(parts), original = paper([group]), before = structuredClone(original);
    const tail = parts[2].content![0].attrs!.id;
    const student = studentAnswerSpace(original, {});
    expect(student.rooms).toEqual([{ stemId: tail, rows: 9 }]);
    expect(studentAnswerRooms(original, {})).toEqual(student.rooms);
    expect((student.document.content.content[0] as unknown as Json).content![1].content!.map(rows)).toEqual([0, 0, 9]);
    expect(original).toEqual(before);
    expect(studentAnswerRooms(original, { answerSpace: false })).toEqual([]);
    group.attrs!.score = 7;
    original.appearance.answerSpaceAmount = "less";
    expect(studentAnswerRooms(original, {})).toEqual([{ stemId: tail, rows: 5 }]);
    expect(reserveInsertedAnswerSpace(group, true)).toBe(1);
    expect(parts.map(rows)).toEqual([0, 0, 7]);
    expect(studentAnswerRooms(original, {})).toEqual([]);
  });

  it("puts an untyped handout's worked answer space after the last part, respecting manual room and removal", () => {
    const last = question(["求面积。"]);
    const original = paper([problem([question(["求边长。"], [answer("解：用勾股定理。", "所以斜边长为 5。")]), last], {})]);
    const options = { answers: false, analysis: false };
    expect(studentAnswerRooms(original, options)).toEqual([{ stemId: last.content![0].attrs!.id, rows: 2 }]);
    expect(studentAnswerRooms(original, { answers: true })).toEqual([]);
    last.attrs!.answerSpace = "none";
    expect(studentAnswerRooms(original, options)).toEqual([]);
    delete last.attrs!.answerSpace;
    last.attrs!.roomPt = 108;
    expect(studentAnswerRooms(original, options)).toEqual([]);
    delete last.attrs!.roomPt;
    last.content![0].content!.push({ type: "answerLines", attrs: { id: "ruled" }, content: [{ type: "answerLine" }] });
    expect(studentAnswerRooms(original, options)).toEqual([]);
  });

  it("keeps separate rooms for parallel exercises and material questions, leaving existing lines untouched", () => {
    const parts = [question(["计算 12×13。"]), question(["计算 21×32。"], [answer("解：先算个位。", "再算十位。")])];
    const sizes = (group: Json) => studentAnswerRooms(paper([group]), { answers: false }).map(room => room.rows);
    expect(sizes(problem(parts, { typeName: "计算题" }, 2))).toEqual([4, 4]);
    expect(sizes(problem(parts, { typeName: "材料题" }))).toEqual([3, 2]);
    parts[0].content![0].content!.push({ type: "answerLines", content: [{ type: "answerLine" }] });
    expect(sizes(problem(parts))).toEqual([2]);
  });

  it("is left under worked questions without room when no answers or analysis follow them, without changing the document", () => {
    const original = paper([
      heading("一、选择题"), question(["下列计算正确的是"], [options, answer("B")]),
      heading("二、解答题"), question(["已知函数 f(x)=x²，求 f(2) 的值。"], [answer("f(2)=4")]),
      question(["证明：三角形内角和为 180°。"], [answer("过点 A 作 BC 的平行线……", "所以内角和为 180°。")])
    ]);
    const before = JSON.stringify(original);
    const student = studentAnswerSpace(original, { answers: false, analysis: false, answerSpace: true });
    expect(questionsOf(student.document).map(rows)).toEqual([0, 5, 3]);
    expect(student.rooms.map(room => room.rows)).toEqual([5, 3]);
    expect(student.rooms[0].stemId).toBe(questionsOf(original)[1].content![0].attrs!.id);
    expect(JSON.stringify(original)).toBe(before);
    // Answers collected at the end leave the questions their room too.
    expect(studentAnswerSpace(original, { solutionPlacement: "end", answerSpace: true }).rooms).toHaveLength(2);
    // A paper without answers is the student's as it is.
    const unanswered = paper([heading("三、解答题"), question(["解方程：2x+1=5。"])]);
    expect(questionsOf(studentAnswerSpace(unanswered, { answerSpace: true }).document).map(rows)).toEqual([5]);
    // Less or more as the teacher asks, never under two rows.
    unanswered.appearance.answerSpaceAmount = "less";
    expect(studentAnswerRooms(unanswered, {}).map(room => room.rows)).toEqual([4]);
    unanswered.appearance.answerSpaceAmount = "more";
    expect(studentAnswerRooms(unanswered, {}).map(room => room.rows)).toEqual([7]);
    original.appearance.answerSpaceAmount = "less";
    expect(studentAnswerRooms(original, { answers: false, analysis: false }).map(room => room.rows)).toEqual([4, 2]);
  });

  it("tells the paper on screen where the room goes without copying it, and gives none where the teacher took it away", () => {
    const taken = question(["证明：三角形内角和为 180°。"], [answer("过点 A 作 BC 的平行线……")]);
    const original = paper([heading("二、解答题"), question(["已知函数 f(x)=x²，求 f(2) 的值。"], [answer("f(2)=4")]), taken]);
    const before = JSON.stringify(original);
    expect(studentAnswerRooms(original, { answers: false, analysis: false })).toEqual(studentAnswerSpace(original, { answers: false, analysis: false }).rooms);
    expect(JSON.stringify(original)).toBe(before);
    expect(studentAnswerRooms(original, { answers: true, analysis: true })).toEqual([]);
    taken.attrs!.answerSpace = "none";
    expect(studentAnswerRooms(original, { answers: false, analysis: false }).map(room => room.rows)).toEqual([5]);
    expect(questionsOf(studentAnswerSpace(original, { answers: false, analysis: false }).document).map(rows)).toEqual([5, 0]);
  });

  it("leaves the teacher's version, room turned off, room already there and types the paper does not tell as they are", () => {
    const answered = paper([heading("二、解答题"), question(["已知函数 f(x)=x²，求 f(2) 的值。"], [answer("f(2)=4")])]);
    // Answers printed under the questions take the place a student would write in.
    expect(studentAnswerSpace(answered, { answers: true, analysis: false, answerSpace: true }).document).toBe(answered);
    expect(studentAnswerSpace(answered, { answers: false, analysis: false, answerSpace: false }).document).toBe(answered);
    // Room the teacher sized, or the lines its original prints, are used as they are.
    const roomed = question(["求 f(2) 的值。"], [], { typeName: "解答题" });
    reserveInsertedAnswerSpace(roomed, true);
    roomed.content![0].content!.at(-1)!.content!.splice(1);
    const kept = paper([roomed]);
    expect(studentAnswerSpace(kept, { answerSpace: true }).document).toBe(kept);
    // Only its shape reads as worked: a workbook question answered on its page.
    const untold = paper([question(["照样子，划去多余的三角形。"])]);
    expect(studentAnswerSpace(untold, { answerSpace: true }).document).toBe(untold);
  });

  it("also reserves room for untyped handout questions that carry worked solutions, in the style chosen on the paper", () => {
    const handout = paper([
      heading("例题精讲"),
      question(["已知函数 f(x)=x²-2x，求 f(x) 的最小值。"], [answer("解：f(x)=(x-1)²-1", "当 x=1 时取得最小值 -1。")]),
      question(["填空：2+3=（   ）。"], [answer("5")]),
      heading("变式训练"),
      question(["证明：DE // BC。"], [answer("证明：由中位线定理得 DE // BC。")])
    ]);
    const blankOut = studentAnswerSpace(handout, { answers: false, analysis: false, answerSpace: true });
    expect(questionsOf(blankOut.document).map(rows)).toEqual([3, 0, 5]);
    expect(questionsOf(blankOut.document)[0].content![0].content!.at(-1)!.attrs?.style).toBe("blank");
    handout.appearance.answerSpaceStyle = "lines";
    const ruledOut = studentAnswerSpace(handout, { answers: false, analysis: false, answerSpace: true });
    expect(questionsOf(ruledOut.document)[0].content![0].content!.at(-1)!.attrs?.style).toBeUndefined();
  });

  it("rules the room like the document's own areas, else for subjects answered in sentences, unless the teacher chose", () => {
    const worked = () => question(["阅读材料，概括作者的观点并说明理由。"], [answer("观点：……", "理由一：……", "理由二：……")], { typeName: "简答题" });
    const styleOf = (document: ChalkLeeDocument) => questionsOf(studentAnswerSpace(document, { answers: false, analysis: false, answerSpace: true }).document)[0]
      .content![0].content!.at(-1)!.attrs?.style ?? "lines";
    expect(styleOf(paper([worked()]))).toBe("blank");
    const english = paper([worked()]);
    english.metadata.subject = "英语";
    expect(documentAnswerSpaceStyle(english)).toBe("lines");
    expect(styleOf(english)).toBe("lines");
    // Named by its title as well.
    const history = paper([worked()]);
    history.metadata.title = "七年级历史期中";
    expect(documentAnswerSpaceStyle(history)).toBe("lines");
    // Its own areas outweigh the subject: most are blank here.
    const own = (style?: string) => question(["写出过程。", { type: "answerLines", attrs: { id: `own${next++}`, ...(style ? { style } : {}) }, content: [{ type: "answerLine", attrs: { id: `own${next++}` } }] }]);
    english.content.content.push(own("blank") as never, own("blank") as never, own() as never);
    expect(documentAnswerSpaceStyle(english)).toBe("blank");
    // Chosen on the paper, it holds.
    english.appearance.answerSpaceStyle = "lines";
    expect(styleOf(english)).toBe("lines");
  });
});
