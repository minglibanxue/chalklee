import { getSchema, type JSONContent } from "@tiptap/core";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { chalkLeeMarkQuestionsTransaction, chalkLeeQuestionMarkOffer, chalkLeeUnmarkQuestionTransaction } from "./questionMarking";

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
  doc: schema.nodeFromJSON({ type: "doc", content }),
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
  const result = chalkLeeMarkQuestionsTransaction(current);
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
    expect(notice).toBe("已设为 2 道题；可撤销");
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
    expect(notice).toBe("已设为第 2 题；可撤销");
    expect(next.doc.child(1).attrs.number).toEqual({ mode: "auto" });
    expect(parts(next.doc.child(1))).toEqual({ stem: "计算：$1+1$＝______" });
    const lone = select(next, "下面这段", "没有题号");
    const plain = lone.apply(lone.tr.setSelection(TextSelection.create(lone.doc, at(lone.doc, "下面"), at(lone.doc, "题号", true))));
    const { state: last, notice: said } = mark(plain);
    expect(said).toBe("已设为一道题；可撤销");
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
    expect(notice).toBe("已设为【例1】；可撤销");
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

describe("并入第 N 题", () => {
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
    expect(notice).toBe("已并入第 3 题；可撤销");
    const joined = next.doc.firstChild!;
    expect(joined.attrs).toEqual(expect.objectContaining({ id: "q3", number: { mode: "fixed", label: "3" } }));
    expect(parts(joined)).toEqual({ stem: "下列运算正确的是", A: "a", B: "b", C: "c", D: "d", answer: "D" });
    expect(next.doc.child(1).attrs.id).toBe("next");
  });

  it("is not offered when the words after the question start a question of their own", () => {
    expect(chalkLeeQuestionMarkOffer(select(strayed(), "下列", "4．下一题"))).toBeNull();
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
