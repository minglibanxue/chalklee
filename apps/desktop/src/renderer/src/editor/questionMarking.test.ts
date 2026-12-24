import { getSchema, type JSONContent } from "@tiptap/core";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { chalkLeeJoinQuestionTransaction, chalkLeeMissedQuestions, chalkLeeQuestionMarkOffer, chalkLeeUnmarkQuestionTransaction } from "./questionMarking";
import { chalkLeeMissedToQuestions, chalkLeePlaceToQuestion, chalkLeeSetWritingKind, chalkLeeWordsToQuestionsTransaction } from "./wordsToQuestions";

const schema = getSchema(chalkLeeExtensions);
type Inline = string | JSONContent;
const inline = (parts: Inline[]) => parts.map(part => typeof part === "string" ? { type: "text", text: part } : part);
const p = (id: string, ...parts: Inline[]): JSONContent => ({ type: "paragraph", attrs: { id }, content: inline(parts) });
const math = (latex: string): JSONContent => ({ type: "mathInline", attrs: { latex } });
const image = (id: string): JSONContent => ({ type: "image", attrs: { id, assetId: `${id}.png` } });
const question = (id: string, number: JSONContent["attrs"], ...parts: JSONContent[]): JSONContent => ({ type: "question", attrs: { id, number }, content: parts });
const stem = (id: string, ...blocks: JSONContent[]): JSONContent => ({ type: "questionStem", attrs: { id }, content: blocks });
const options = (id: string, ...labels: Array<[string, string]>): JSONContent => ({
  type: "optionGroup", attrs: { id, layout: "auto" },
  content: labels.map(([label, text]) => ({ type: "option", attrs: { id: `${id}-${label}`, label }, content: [p(`${id}-${label}-p`, text)] }))
});
const region = (type: string, id: string, ...blocks: JSONContent[]): JSONContent => ({ type, attrs: { id }, content: blocks });

const state = (content: JSONContent[]) => EditorState.create({
  doc: schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: {} }, content }),
  plugins: [history(), chalkLeeFixedNumberRunsPlugin()]
});
const at = (doc: ProseMirrorNode, text: string, end = false) => {
  let found = -1;
  doc.descendants((node, position) => {
    if (found < 0 && node.isText && node.text!.includes(text)) found = position + node.text!.indexOf(text) + (end ? text.length : 0);
  });
  if (found < 0) throw new Error(text);
  return found;
};
const select = (current: EditorState, from: string, to: string) =>
  current.apply(current.tr.setSelection(TextSelection.create(current.doc, at(current.doc, from), at(current.doc, to, true))));
const mark = (current: EditorState) => {
  const result = chalkLeeQuestionMarkOffer(current)?.kind === "join" ? chalkLeeJoinQuestionTransaction(current) : chalkLeeWordsToQuestionsTransaction(current, "question");
  if (!result) throw new Error("nothing to mark");
  return { state: current.applyTransaction(closeHistory(result.transaction)).state, notice: result.notice };
};
/** A question as the teacher reads it: its number and each part's words, formulas as $…$, pictures as [图]. */
const words = (node: ProseMirrorNode): string => {
  let text = "";
  node.descendants(child => {
    if (child.isText) text += child.text;
    else if (child.type.name === "mathInline") text += `$${child.attrs.latex}$`;
    else if (child.type.name === "image") text += "[图]";
    else if (child.isTextblock && text && !text.endsWith("|")) text += "/";
    return true;
  });
  return text;
};
const parts = (node: ProseMirrorNode) => {
  const out: Record<string, string> = {};
  node.forEach(part => {
    if (part.type.name === "optionGroup") part.forEach(option => { out[option.attrs.label] = words(option).replace(/^\//, ""); });
    else out[part.type.name.replace(/^question/, "").toLowerCase()] = words(part).replace(/^\//, "");
  });
  return out;
};

describe("设为题目", () => {
  const unread = () => state([
    p("h", "一、选择题（每题 3 分）"),
    p("s5", "5．已知 ", math("x^2=4"), "，则 x 的值是（　　）"),
    p("o5", "A．2 B．", math("-2"), " C．±2 D．4"),
    p("a5", "【答案】C【解析】由 ", math("x^2=4"), " 得 x=±2。"),
    p("s6", "6．如图，下列说法正确的是"),
    { type: "image", attrs: { id: "fig6", assetId: "fig6.png" } },
    p("oa", "A．甲"), p("ob", "B．乙"),
    p("a6", "答案：B"),
    p("after", "二、填空题")
  ]);

  it("reads selected words into questions with their numbers, options, answers and analyses, formulas and pictures kept", () => {
    const current = select(unread(), "一、选择题", "答案：B");
    expect(chalkLeeQuestionMarkOffer(current)?.kind).toBe("make");
    const { state: next, notice } = mark(current);
    expect(notice).toBe("已设为 2 道题，可撤销");
    const blocks = next.doc.content.content;
    expect(blocks.map(block => block.type.name)).toEqual(["paragraph", "question", "question", "paragraph"]);
    // The section title stays a line of its own.
    expect(blocks[0].attrs.id).toBe("h");
    expect(parts(blocks[1])).toEqual({ stem: "已知 $x^2=4$，则 x 的值是（　　）", A: "2", B: "$-2$", C: "±2", D: "4", answer: "C", analysis: "由 $x^2=4$ 得 x=±2。" });
    // The picture after the stem is the stem's; the paragraph keeps its id for comparing with the original.
    expect(parts(blocks[2])).toEqual({ stem: "如图，下列说法正确的是[图]", A: "甲", B: "乙", answer: "B" });
    expect(blocks[1].firstChild!.firstChild!.attrs.id).toBe("s5");
    // Numbers as printed: 5 and 6 here stand alone in the paper, so they stay fixed.
    expect(blocks.filter(block => block.type.name === "question").map(block => block.attrs.number)).toEqual([{ mode: "fixed", label: "5" }, { mode: "fixed", label: "6" }]);
    // The caret goes into the first question.
    expect(next.selection.$from.parent.attrs.id).toBe("s5");
    // One step undoes it.
    expect(undo(next, tr => { const back = next.apply(tr); expect(back.doc.eq(unread().doc)).toBe(true); })).toBe(true);
  });

  it("takes the answer filled in the brackets before a number as the question's answer", () => {
    const current = select(state([p("s1", "(B) 1.A.rainy B.sunny C.snowy D.cloudy"), p("s2", "( C )2. What does he do?"), p("o2", "A.cook B.walk C.read")]), "(B) 1.", "C.read");
    const blocks = mark(current).state.doc.content.content;
    expect(blocks.map(block => block.type.name)).toEqual(["question", "question"]);
    expect(parts(blocks[0])).toEqual({ stem: "", A: "rainy", B: "sunny", C: "snowy", D: "cloudy", answer: "B" });
    expect(parts(blocks[1])).toEqual({ stem: "What does he do?", A: "cook", B: "walk", C: "read", answer: "C" });
  });

  it("makes one question of words without a number, and numbers that carry on the paper's become automatic", () => {
    const current = select(state([
      question("q1", { mode: "auto" }, stem("q1s", p("q1p", "第一题"))),
      p("s2", "2．计算：", math("1+1"), "＝______"),
      p("x", "下面这段没有题号")
    ]), "2．", "计算");
    // A whole line only counts when all its words are selected.
    expect(chalkLeeQuestionMarkOffer(current)).toBeNull();
    const whole = current.apply(current.tr.setSelection(TextSelection.create(current.doc, at(current.doc, "2．"), at(current.doc, "______", true))));
    const { state: next, notice } = mark(whole);
    expect(notice).toBe("已设为第 2 题，可撤销");
    expect(next.doc.child(1).attrs.number).toEqual({ mode: "auto" });
    expect(parts(next.doc.child(1))).toEqual({ stem: "计算：$1+1$＝______" });
    const lone = select(next, "下面这段", "没有题号");
    const plain = lone.apply(lone.tr.setSelection(TextSelection.create(lone.doc, at(lone.doc, "下面"), at(lone.doc, "题号", true))));
    const { state: last, notice: said } = mark(plain);
    expect(said).toBe("已设为一道题，可撤销");
    expect(last.doc.lastChild!.attrs.number).toEqual({ mode: "none" });
  });

  it("keeps a lone option-like line in the words, and a numbered step of a solution in its solution", () => {
    const current = select(state([
      p("s", "7．A、B 两地相距 10 km，求速度。"),
      p("x", "A．甲先出发"),
      p("sol", "解：设速度为 v"),
      p("step", "1．列方程"),
      p("end", "2．解方程")
    ]), "7．", "解方程");
    const { state: next } = mark(current);
    expect(next.doc.childCount).toBe(1);
    expect(parts(next.doc.firstChild!)).toEqual({ stem: "A、B 两地相距 10 km，求速度。/A．甲先出发", analysis: "解：设速度为 v/1．列方程/2．解方程" });
  });

  it("reads 例1 as the question's number and takes a printed source as its citation", () => {
    const current = select(state([p("e", "【例1】（2018 蛟川二模）若 a+b=3，求 a 的值。"), p("sol", "【解析】由题意得 a=1")]), "【例1】", "a=1");
    const { state: next, notice } = mark(current);
    expect(notice).toBe("已设为【例1】，可撤销");
    const made = next.doc.firstChild!;
    expect(made.attrs.number).toEqual({ mode: "fixed", label: "【例1】" });
    expect(made.attrs.citation).toBe("2018 蛟川二模");
    expect(parts(made)).toEqual({ stem: "若 a+b=3，求 a 的值。", analysis: "由题意得 a=1" });
  });

  it("is not offered for a selection holding a question or a box, nor for a title alone", () => {
    const withQuestion = select(state([p("x", "材料"), question("q", { mode: "fixed", label: "1" }, stem("qs", p("qp", "题干")))]), "材料", "题干");
    expect(chalkLeeQuestionMarkOffer(withQuestion)).toBeNull();
    const title = state([{ type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "第一节 函数" }] }, { type: "paragraph", attrs: { id: "e" } }]);
    expect(chalkLeeQuestionMarkOffer(title.apply(title.tr.setSelection(TextSelection.create(title.doc, 1, title.doc.content.size - 1))))).toBeNull();
  });
});

describe("一段讲义里没认出的题", () => {
  // A handout's labels with a dot in them, 【变式▪17】, and 【练习▪19】, each with its answer and solution under it.
  const handout = (...before: JSONContent[]) => state([
    ...before,
    p("s17", "【变式▪17】（2022•江苏苏州高一校考）已知 ", math("abc=1"), "，求证："), p("f17", math("x"), "。"),
    p("a17", "【答案】证明见解析"), p("n17", "解析：因为 ", math("a>0")), p("m17", "1．先通分"), p("e17", "三式相加得证"),
    p("s18", "【变式▪18】已知 a+b=1，求证：a>b"), p("blank", " "), p("a18", "【答案】略"),
    p("s19", "【练习▪19】（1）已知 a>0"), p("t19", "（2）求证 b>0"), p("n19", "解析：（1）略"),
    p("gap"), p("after", "下面讲一讲均值不等式的由来")
  ]);
  const caret = (current: EditorState, text: string) => current.apply(current.tr.setSelection(TextSelection.create(current.doc, at(current.doc, text) + 1)));
  const kinds = (current: EditorState) => current.doc.content.content.map(block => block.type.name === "question" ? `${block.attrs.number.label ?? block.attrs.number.mode}` : block.textContent.trim().slice(0, 6));

  it("reads every one of them at once, each number as printed", () => {
    const { state: next, notice } = mark(select(handout(), "【变式▪17】", "（1）略"));
    expect(notice).toBe("已设为 3 道题，可撤销");
    expect(kinds(next)).toEqual(["【变式▪17】", "【变式▪18】", "【练习▪19】", "", "下面讲一讲均"]);
    expect(parts(next.doc.child(0))).toEqual({ stem: "已知 $abc=1$，求证：/$x$。", answer: "证明见解析", analysis: "因为 $a>0$/1．先通分/三式相加得证" });
    expect(next.doc.child(0).attrs.citation).toBe("2022•江苏苏州高一校考");
    expect(parts(next.doc.child(2))).toEqual({ stem: "（1）已知 a>0/（2）求证 b>0", analysis: "（1）略" });
  });

  it("with only the caret there, takes the whole question it is in and nothing else", () => {
    for (const text of ["已知 a+b", "略"]) {
      const { state: next, notice } = mark(caret(handout(), text));
      expect(notice).toBe("已设为【变式▪18】，可撤销");
      expect(parts(next.doc.child(6))).toEqual({ stem: "已知 a+b=1，求证：a>b", answer: "略" });
      expect(next.doc.content.content.filter(block => block.type.name === "question")).toHaveLength(1);
      expect(undo(next, tr => { expect(next.apply(tr).doc.eq(handout().doc)).toBe(true); })).toBe(true);
    }
    // Words after a blank line that are no part of the question are a line of their own.
    const { state: next } = mark(caret(handout(), "由来"));
    expect(next.doc.lastChild!.type.name).toBe("question");
    expect(parts(next.doc.lastChild!)).toEqual({ stem: "下面讲一讲均值不等式的由来" });
  });

  it("keeps an exercise a solution speaks of in the solution", () => {
    const { state: next } = mark(select(state([p("s", "15．展示两道习题的解答过程"), p("n", "【解析】习题1中第二步出错；"), p("m", "习题2 中第三步应为 x=3；"), p("t", "例3 已知 a>0")]), "15．", "a>0"));
    expect(kinds(next)).toEqual(["15", "例3"]);
    expect(parts(next.doc.firstChild!).analysis).toBe("习题1中第二步出错；/习题2 中第三步应为 x=3；");
  });

  it("does not take a point of the text for the question a line under it is in", () => {
    const { state: next } = mark(caret(state([p("k", "1．集合的概念"), p("t", "把研究对象统称为元素")]), "研究对象"));
    expect(kinds(next)).toEqual(["1．集合的概", "auto"]);
  });

  it("makes them the kind chosen, or, among questions that have kinds, the one each is printed as", () => {
    const chosen = chalkLeeWordsToQuestionsTransaction(select(handout(), "【变式▪17】", "【答案】略"), "kind:question:变式")!;
    expect(chosen.notice).toBe("已设为 2 道变式，可撤销");
    expect(chosen.transaction.doc.content.content.slice(0, 2).map(block => [block.attrs.category, block.attrs.number.mode])).toEqual([[4, "auto"], [4, "auto"]]);
    const example = { ...question("q1", { mode: "auto" }, stem("q1s", p("q1p", "第一题"))) };
    example.attrs = { ...example.attrs, category: 2 };
    const { state: next } = mark(select(handout(example), "第一题", "（1）略"));
    expect(next.doc.content.content.slice(0, 4).map(block => [block.attrs.category, block.attrs.number.label ?? block.attrs.number.mode]))
      .toEqual([[2, "auto"], [4, "【变式▪17】"], [4, "【变式▪18】"], [null, "【练习▪19】"]]);
  });

  it("counts a list item from the items above it, and keeps a number that begins again as printed", () => {
    const item = (id: string, text: string): JSONContent => ({ ...p(id, text), attrs: { id, listType: "ordered" } });
    const listed = mark(caret(state([item("i1", "第一问"), item("i2", "计算下列各式"), p("i2a", "【答案】2")]), "计算下列")).state;
    expect(listed.doc.lastChild!.attrs.number).toEqual({ mode: "fixed", label: "2" });
    const again = mark(caret(state([question("q1", { mode: "auto" }, stem("q1s", p("q1p", "甲"))), p("t", "二、填空题"), p("s", "1．计算"), p("a", "【答案】2")]), "1．计算")).state;
    expect(again.doc.lastChild!.attrs.number).toEqual({ mode: "fixed", label: "1" });
  });
});

describe("放进第 N 题", () => {
  const strayed = () => state([
    question("q3", { mode: "fixed", label: "3" }, stem("q3s", p("q3p", "下列运算正确的是")), options("q3o", ["A", "a"], ["B", "b"])),
    p("c", "C．c D．d"),
    p("ans", "【答案】D"),
    p("next", "4．下一题")
  ]);

  it("puts options and an answer left after a question back into it, the question's own parts and number kept", () => {
    const current = select(strayed(), "下列", "【答案】D");
    expect(chalkLeeQuestionMarkOffer(current)).toEqual(expect.objectContaining({ kind: "join", name: "第 3 题" }));
    const { state: next, notice } = mark(current);
    expect(notice).toBe("已放进第 3 题，可撤销");
    const joined = next.doc.firstChild!;
    expect(joined.attrs).toEqual(expect.objectContaining({ id: "q3", number: { mode: "fixed", label: "3" } }));
    expect(parts(joined)).toEqual({ stem: "下列运算正确的是", A: "a", B: "b", C: "c", D: "d", answer: "D" });
    expect(next.doc.child(1).attrs.id).toBe("next");
  });

  it("is not offered when the words after the question start a question of their own, which can be made one", () => {
    const current = select(strayed(), "下列", "4．下一题");
    expect(chalkLeeQuestionMarkOffer(current)?.kind).toBe("make");
    const { state: next } = mark(current);
    // The question selected with it and the words before the number stay as they were.
    expect(next.doc.firstChild!.eq(current.doc.firstChild!)).toBe(true);
    expect(next.doc.content.content.map(block => block.type.name)).toEqual(["question", "paragraph", "paragraph", "question"]);
    expect(next.doc.lastChild!.attrs.number).toEqual({ mode: "fixed", label: "4" });
  });

  it("keeps the options and room a question has when only its answer is added", () => {
    const room: JSONContent = { type: "answerLines", attrs: { id: "room", style: "blank" }, content: [{ type: "answerLine" }, { type: "answerLine" }] };
    const current = select(state([
      question("q", { mode: "fixed", label: "2" }, stem("qs", p("qp", "下列计算正确的是")), options("qo", ["A", "a"], ["B", "b"]), room),
      p("ans", "【答案】A")
    ]), "下列", "【答案】A");
    const joined = mark(current).state.doc.firstChild!;
    expect(joined.content.content.map(part => part.type.name)).toEqual(["questionStem", "optionGroup", "answerLines", "questionAnswer"]);
    expect(parts(joined)).toEqual({ stem: "下列计算正确的是", A: "a", B: "b", answerlines: "", answer: "A" });
  });

  it("adds a stray line to the analysis the question ends with", () => {
    const current = select(state([
      question("q", { mode: "fixed", label: "9" }, stem("qs", p("qp", "求证")), region("questionAnalysis", "qa", p("qap", "证明：连接 AC"))),
      p("more", "所以 △ABC≌△ADC")
    ]), "求证", "ADC");
    const { state: next } = mark(current);
    expect(parts(next.doc.firstChild!)).toEqual({ stem: "求证", analysis: "证明：连接 AC/所以 △ABC≌△ADC" });
  });
});

describe("不是题目", () => {
  it("writes a question back as its words, number, letters and labels printed, and 设为题目 reads it back", () => {
    const original = state([
      question("q", { mode: "fixed", label: "5" }, stem("qs", p("qp", "已知 ", math("x>0"), "，则")), options("qo", ["A", "1"], ["B", "2"]),
        region("questionAnswer", "qa", p("qap", "B")), region("questionAnalysis", "qn", p("qnp", "略"))),
      question("q6", { mode: "fixed", label: "6" }, stem("q6s", p("q6p", "下一题")))
    ]);
    const transaction = chalkLeeUnmarkQuestionTransaction(original, 0)!;
    const plain = original.applyTransaction(closeHistory(transaction)).state;
    expect(plain.doc.content.content.slice(0, 5).map(block => words(block))).toEqual(["5．已知 $x>0$，则", "A．1", "B．2", "【答案】B", "【解析】略"]);
    // Its paragraphs keep their ids; the next question keeps its printed number.
    expect(plain.doc.firstChild!.attrs.id).toBe("qp");
    expect(plain.doc.lastChild!.attrs.number).toEqual({ mode: "fixed", label: "6" });
    const again = plain.apply(plain.tr.setSelection(TextSelection.create(plain.doc, 1, at(plain.doc, "略", true))));
    const { state: back } = mark(again);
    expect(parts(back.doc.firstChild!)).toEqual({ stem: "已知 $x>0$，则", A: "1", B: "2", answer: "B", analysis: "略" });
    expect(back.doc.firstChild!.attrs.number).toEqual({ mode: "fixed", label: "5" });
  });

  it("writes an automatic number as the paper shows it, and a group's material and subquestions", () => {
    const group: JSONContent = {
      type: "questionGroup", attrs: { id: "g", number: { mode: "auto" } }, content: [
        region("questionMaterial", "gm", p("gmp", "阅读材料")),
        { type: "subQuestionList", attrs: { id: "gl" }, content: [
          question("g1", { mode: "auto" }, stem("g1s", p("g1p", "第一问")), region("questionAnswer", "g1a", p("g1ap", "甲"))),
          question("g2", { mode: "auto" }, stem("g2s", p("g2p", "第二问")))
        ] }
      ]
    };
    const original = state([question("q1", { mode: "auto" }, stem("q1s", p("q1p", "一"))), group]);
    const position = original.doc.firstChild!.nodeSize;
    expect(original.doc.nodeAt(position)!.type.name).toBe("questionGroup");
    const plain = original.applyTransaction(chalkLeeUnmarkQuestionTransaction(original, position)!).state;
    expect(plain.doc.content.content.slice(1).map(block => words(block))).toEqual(["2．阅读材料", "（1）第一问", "【答案】甲", "（2）第二问"]);
  });

  it("does not write the number twice when the words already begin with it", () => {
    const original = state([question("q", { mode: "fixed", label: "1" }, stem("qs", p("qp", "1.一次函数综合")))]);
    const plain = original.applyTransaction(chalkLeeUnmarkQuestionTransaction(original, 0)!).state;
    expect(words(plain.doc.firstChild!)).toBe("1.一次函数综合");
  });

  it("is offered for whole questions only, and lets a selected question go too", () => {
    const original = state([question("q", { mode: "fixed", label: "1" }, stem("qs", p("qp", "题干")))]);
    const selected = original.apply(original.tr.setSelection(NodeSelection.create(original.doc, 0)));
    expect(chalkLeeUnmarkQuestionTransaction(selected, 0)).not.toBeNull();
    expect(chalkLeeUnmarkQuestionTransaction(original, 2)).toBeNull();
  });
});

describe("还是正文的题", () => {
  const missed = (...content: JSONContent[]) => chalkLeeMissedQuestions(state(content).doc).map(item => item.label);
  const shown = (doc: ProseMirrorNode) => doc.content.content.map(node => node.type.name === "question" ? `${node.attrs.number.label ?? node.attrs.number.mode}｜${Object.keys(parts(node)).join(" ")}` : words(node));

  it("finds the questions printed on the paper, by a label only a question has or by what their lines ask", () => {
    expect(missed(p("a", "【变式▪17】已知 a>b，求证 a+c>b+c。"), p("b", "【答案】略"), p("c", "例2 化简下列各式"))).toEqual(["【变式▪17】", "例2"]);
    expect(missed(p("a", "1．下列各数最大的是（　）"), p("b", "A．1 B．2 C．3 D．4"), p("c", "2．计算 1+1=____"), p("d", "3．(6分) 解方程"), p("e", "4．你最喜欢哪一个？"))).toEqual(["1", "2", "3", "4"]);
    // After a question, the paper's next number.
    expect(missed(question("q", { mode: "fixed", label: "7" }, stem("s", p("sp", "计算"))), p("a", "8．计算 2+2=____"))).toEqual(["8"]);
  });

  it("leaves points of knowledge, instructions, keys and a passage's blanks as they are", () => {
    expect(missed(p("a", "1．三角形的内角和为 180°。"), p("b", "2．外角等于不相邻的两个内角的和。"))).toEqual([]);
    expect(missed(p("h", "一、知识梳理"), p("a", "1．两点之间____最短。"), p("b", "2．两点确定一条____。"))).toEqual([]);
    expect(missed(p("a", "1．some 用于肯定句____"), p("b", "例：I have some milk."))).toEqual([]);
    expect(missed(p("h", "注意事项："), p("a", "1．答题前请填写姓名____。"), p("b", "2．本卷共 4 页，请检查（　）。"))).toEqual([]);
    expect(missed(p("h", "参考答案"), p("a", "1．D"), p("b", "2．____ 见解析"))).toEqual([]);
    expect(missed(p("a", "1．D"), p("b", "2．C"), p("c", "第 3 题答案"), p("d", "【答案】A"))).toEqual([]);
    expect(missed(p("a", "28．____We go out more on holiday."), p("b", "People are active."), p("c", "30．____We look forward to it!"))).toEqual([]);
  });

  it("ends a question where the passage of the next ones follows its options", () => {
    const current = state([p("a", "1．甲题（　）"), p("b", "A．一"), p("c", "B．二"), p("d", "C．三"), p("e", "阅读短文，回答第 2 题。"), p("f", "2．乙题（　）"), p("g", "A．甲 B．乙 C．丙")]);
    const made = chalkLeeMissedToQuestions(current)!;
    expect(shown(made.transaction.doc)).toEqual(["auto｜stem A B C", "阅读短文，回答第 2 题。", "auto｜stem A B C"]);
    expect(made.notice).toBe("已设为 2 道题，可撤销");
  });

  it("makes them all questions in one step a single undo takes back", () => {
    let current = state([p("a", "【变式17】已知"), p("b", "解析：因为"), p("c", "【变式18】求证"), p("d", "二、作业"), p("e", "正文")]);
    const before = current.doc;
    current = current.applyTransaction(closeHistory(chalkLeeMissedToQuestions(current)!.transaction)).state;
    expect(shown(current.doc)).toEqual(["【变式17】｜stem analysis", "【变式18】｜stem", "二、作业", "正文"]);
    expect(chalkLeeMissedToQuestions(current)).toBeNull();
    undo(current, transaction => { current = current.apply(transaction); });
    expect(current.doc.eq(before)).toBe(true);
  });

  const placeOf = (current: EditorState, id: string) => {
    let found = -1;
    current.doc.descendants((node, position) => { if (node.attrs.id === id) found = position; });
    return found;
  };

  it("makes a place a conversion left as words a question, the run of them, or more of the question before it", () => {
    const current = state([
      question("q1", { mode: "fixed", label: "1" }, stem("s1", p("sp", "甲题（　）"))), p("more", "先算乘法，再算加法。"),
      p("h", "二、计算题"), p("six", "6．计算 4+4 的结果。"), p("seven", "7．计算 5+5 的结果。"), p("eight", "8．计算 6+6 的结果。"),
      p("lead", "阅读短文，选出最佳选项。"), p("a", "A．甲"), p("b", "B．乙")
    ]);
    const join = chalkLeePlaceToQuestion(current, placeOf(current, "more"))!;
    expect(join.label).toBe("放进第 1 题");
    expect(parts(join.transaction.doc.firstChild!)).toEqual({ stem: "甲题（　）/先算乘法，再算加法。" });
    expect(chalkLeePlaceToQuestion(current, placeOf(current, "six"))).toMatchObject({ label: "设为题目", notice: "已设为第 6 题，可撤销" });
    const run = chalkLeePlaceToQuestion(current, placeOf(current, "six"), 7)!;
    expect(shown(run.transaction.doc).slice(3)).toEqual(["6｜stem", "7｜stem", "8．计算 6+6 的结果。", "阅读短文，选出最佳选项。", "A．甲", "B．乙"]);
    const unnumbered = chalkLeePlaceToQuestion(current, placeOf(current, "lead"))!;
    expect(shown(unnumbered.transaction.doc).at(-1)).toBe("none｜stem A B");
    // A paragraph of a question already is no such place, nor is a title.
    expect(chalkLeePlaceToQuestion(current, placeOf(current, "sp"))).toBeNull();
  });

  it("makes lines opening with words the teacher typed questions of the kind, but not a title of those words alone", () => {
    const current = state([p("t", "巧练"), p("a", "巧练1 求函数的值域"), p("b", "【答案】略"), p("c", "巧练2 求函数的单调区间"), question("q", { mode: "none" }, stem("s", p("sp", "巧练3 求最小值")))]);
    const made = chalkLeeSetWritingKind(current, "巧练", "练习", true)!;
    const questions = made.transaction.doc.content.content.slice(1);
    expect(words(made.transaction.doc.firstChild!)).toBe("巧练");
    expect(questions.map(node => [node.type.name, parts(node).stem])).toEqual([["question", "求函数的值域"], ["question", "求函数的单调区间"], ["question", "求最小值"]]);
    expect(new Set(questions.map(node => node.attrs.category)).size).toBe(1);
    expect(parts(questions[0]).answer).toBe("略");
  });
});
