import { getSchema, type JSONContent } from "@tiptap/core";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { markerRuleFromExample } from "../../../shared/conversion/markerRules";
import {
  CHALKLEE_ANSWERS_PLACED, chalkLeeAnswerOffer, chalkLeeGiveAnswerTransaction, chalkLeePlaceWaitingInto, chalkLeePlaceWaitingTransaction, chalkLeeSureAnswers,
  chalkLeeWaitingAnswers, chalkLeeWaitingOf, chalkLeeWaitingPlace
} from "./answerPlacing";
import { chalkLeeRulesTransaction } from "./documentRules";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { projectChalkLeeGroupSolutions, restoreChalkLeeGroupSolutions } from "./groupSolutionContent";
import { chalkLeeMissedQuestions } from "./questionMarking";
import { chalkLeeTidyFindings, chalkLeeTidyTransaction } from "./tidyFindings";
import { chalkLeeMissedToQuestions, chalkLeeWordsToQuestionsTransaction } from "./wordsToQuestions";

const schema = getSchema(chalkLeeExtensions);
const p = (id: string, text: string): JSONContent => ({ type: "paragraph", attrs: { id }, content: text ? [{ type: "text", text }] : [] });
const image = (id: string): JSONContent => ({ type: "image", attrs: { id, assetId: `${id}.png` } });
const heading = (id: string, text: string): JSONContent => ({ type: "heading", attrs: { id, level: 2 }, content: [{ type: "text", text }] });
const part = (type: string, id: string, ...blocks: JSONContent[]): JSONContent => ({ type, attrs: { id }, content: blocks });
const fixed = (label: string) => ({ mode: "fixed", label });
const question = (id: string, label: string, text: string, ...more: JSONContent[]): JSONContent =>
  ({ type: "question", attrs: { id, number: fixed(label) }, content: [part("questionStem", `${id}-stem`, p(`${id}-p`, text)), ...more] });
const group = (id: string, label: string, ...questions: JSONContent[]): JSONContent => ({
  type: "questionGroup", attrs: { id, number: fixed(label) }, content: [part("questionMaterial", `${id}-m`, p(`${id}-mp`, "材料")), { type: "subQuestionList", content: questions }]
});
const waiting = (id: string, path: string, answer: JSONContent[], analysis: JSONContent[] = []): JSONContent[] => [
  p(id, `第 ${path} 题答案（待关联）`), ...answer.length ? [p(`${id}-a`, "答案"), ...answer] : [], ...analysis.length ? [p(`${id}-x`, "解析"), ...analysis] : []
];

const paper = (...content: JSONContent[]) => {
  const state = EditorState.create({
    doc: schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: {} }, content: content.map(node => projectChalkLeeGroupSolutions(node)) }),
    plugins: [history(), chalkLeeFixedNumberRunsPlugin()]
  });
  state.doc.check();
  return state;
};
const at = (doc: ProseMirrorNode, id: string, end = false) => {
  let found = -1;
  doc.descendants((node, position) => { if (node.attrs.id === id) found = position + 1 + (end ? node.content.size : 0); });
  if (found < 0) throw new Error(id);
  return found;
};
const select = (state: EditorState, from: string, to: string) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(state.doc, from), at(state.doc, to, true))));
const text = (node: JSONContent): string => node.type === "text" ? node.text! : node.type === "image" ? "[图]" : (node.content ?? []).map(text).join(node.type === "paragraph" ? "" : "/");
/** The paper as it is saved: each block's words, a question as its number and parts. */
const read = (doc: ProseMirrorNode) => doc.content.content.map(block => {
  const show = (node: JSONContent): unknown => node.type === "question" || node.type === "questionGroup" ? Object.fromEntries([
    ["n", node.attrs!.number.label ?? node.attrs!.number.mode],
    ...node.content!.map(child => [child.type!.replace(/^question/, "").toLowerCase(), child.type === "subQuestionList" ? child.content!.map(show) : text(child)])
  ]) : text(node);
  return show(restoreChalkLeeGroupSolutions(block.toJSON() as JSONContent));
});
const apply = (state: EditorState, made: { transaction: EditorState["tr"]; notice: string } | null) => {
  if (!made) throw new Error("nothing placed");
  const next = state.applyTransaction(closeHistory(made.transaction)).state;
  next.doc.check();
  const ids: string[] = [];
  next.doc.descendants(node => { if (node.type.name !== "questionSolution" && node.attrs.id) ids.push(node.attrs.id); });
  expect(new Set(ids).size).toBe(ids.length);
  return { state: next, notice: made.notice, placed: made.transaction.getMeta(CHALKLEE_ANSWERS_PLACED) };
};
const undone = (state: EditorState) => { let next = state; undo(state, transaction => { next = state.apply(transaction); }); return next; };

describe("待关联的答案", () => {
  it("放进同题号的题：答案、解析和图各归各位，标题行去掉，一步撤销", () => {
    const state = paper(question("q3", "3", "求浮力"), ...waiting("w3", "3", [image("fig"), p("a1", "A 3N")], [p("x1", "[1]重力"), p("x2", "所以")]), question("q4", "4", "下一题"));
    const [answer] = chalkLeeWaitingAnswers(state.doc);
    expect(chalkLeeWaitingPlace(state.doc, answer)).toEqual({ name: "第 3 题", words: null });
    const done = apply(state, chalkLeePlaceWaitingTransaction(state, ["w3"]));
    expect(done.notice).toBe("已放进第 3 题，可撤销");
    expect(done.placed).toEqual([{ id: "w3", number: "3" }]);
    expect(read(done.state.doc)).toEqual([{ n: "3", stem: "求浮力", answer: "[图]/A 3N", analysis: "[1]重力/所以" }, { n: "4", stem: "下一题" }]);
    // The words keep their ids, so comparing with the original still finds them.
    expect(at(done.state.doc, "x2")).toBeGreaterThan(0);
    expect(read(undone(done.state).doc)).toEqual(read(state.doc));
  });

  it("题组的小题答案进那道小题；没有这一小题时放进大题，前面写上（2）", () => {
    const state = paper(
      group("g", "3", question("g1", "(1)", "证明"), question("g2", "(2)", "求半径")), ...waiting("a", "3 · 1", [p("a1", "证明略")]), ...waiting("b", "3 · 2", [], [p("b1", "作 DF")]),
      question("q5", "5", "一道整题"), ...waiting("c", "5 · 2", [p("c1", "8")]));
    expect(chalkLeeSureAnswers(state.doc).map(({ id }) => id)).toEqual(["a", "b", "c"]);
    const done = apply(state, chalkLeePlaceWaitingTransaction(state, ["a", "b", "c"]));
    expect(done.notice).toBe("已放好 3 处答案，可撤销");
    expect(read(done.state.doc)).toEqual([
      { n: "3", material: "材料", subquestionlist: [{ n: "(1)", stem: "证明", answer: "证明略" }, { n: "(2)", stem: "求半径", analysis: "作 DF" }] },
      { n: "5", stem: "一道整题", answer: "（2）8" }
    ]);
  });

  it("已有答案时接在后面，不覆盖，也不算在能一次放好的里", () => {
    const state = paper(question("q17", "17", "测高", part("questionAnswer", "old", p("old-p", "4.8 米"))), ...waiting("w", "17", [p("w1", "解：PO=4.8")]));
    expect(chalkLeeSureAnswers(state.doc)).toEqual([]);
    expect(read(apply(state, chalkLeePlaceWaitingTransaction(state, ["w"])).state.doc)).toEqual([{ n: "17", stem: "测高", answer: "4.8 米/解：PO=4.8" }]);
  });

  it("题号重复时只认紧挨在前面的那道；都不挨着就不猜，按老师写的题号放", () => {
    const near = paper(question("a1", "1", "甲"), question("b1", "1", "乙"), ...waiting("w", "1", [p("w1", "C")]));
    expect(read(apply(near, chalkLeePlaceWaitingTransaction(near, ["w"])).state.doc)).toEqual([{ n: "1", stem: "甲" }, { n: "1", stem: "乙", answer: "C" }]);
    const far = paper(question("a1", "1", "甲题的题干"), question("b1", "1", "乙题的题干"), question("b2", "2", "丙"), ...waiting("w", "1", [p("w1", "C")]));
    expect(chalkLeeWaitingPlace(far.doc, chalkLeeWaitingAnswers(far.doc)[0])).toBeNull();
    expect(chalkLeePlaceWaitingTransaction(far, ["w"])).toBeNull();
    expect(chalkLeePlaceWaitingInto(far, "w", "9")).toBeNull();
    const done = apply(far, chalkLeePlaceWaitingInto(far, "w", "1"));
    expect(done.notice).toBe("已放进第 1 题“乙题的题干”，可撤销");
    expect(read(done.state.doc)[1]).toEqual({ n: "1", stem: "乙题的题干", answer: "C" });
  });

  it("到下一道题、标题或下一处答案为止；答案里的编号步骤不算新题", () => {
    const state = paper(question("q1", "1", "甲"), question("q2", "2", "乙"), ...waiting("w1", "1", [p("s1", "1. 先通分"), p("s2", "2. 再约分")]), ...waiting("w2", "2", [p("t1", "D")]),
      p("n3", "3．下列正确的是"), p("n3o", "A．甲 B．乙 C．丙 D．丁"), heading("h", "二、填空题"));
    expect(chalkLeeWaitingAnswers(state.doc).map(({ id, lines }) => [id, lines.length])).toEqual([["w1", 3], ["w2", 2]]);
    expect(chalkLeeMissedQuestions(state.doc).map(({ label }) => label)).toEqual(["3"]);
    expect(read(apply(state, chalkLeePlaceWaitingTransaction(state, ["w1", "w2"])).state.doc)).toEqual([
      { n: "1", stem: "甲", answer: "1. 先通分/2. 再约分" }, { n: "2", stem: "乙", answer: "D" }, "3．下列正确的是", "A．甲 B．乙 C．丙 D．丁", "二、填空题"]);
  });
});

describe("题目还是正文时", () => {
  const unread = () => paper(question("q2", "2", "上一题"), p("s", "3．小帆船"), p("s6", "（6）求浮力____。"), p("s7", "②压强如何改变____。"),
    ...waiting("w3", "3", [p("a1", "A 3N 4N")], [p("x1", "[1]重力")]), question("q4", "4", "下一题"));
  const settled = [{ n: "2", stem: "上一题" }, { n: "3", stem: "小帆船/（6）求浮力____。/②压强如何改变____。", answer: "A 3N 4N", analysis: "[1]重力" }, { n: "4", stem: "下一题" }];
  const numbers = (doc: ProseMirrorNode) => (read(doc) as Array<{ n: string }>).map((item, index) => item.n === "auto" ? { ...item, n: String(index + 2) } : item);

  it("选中题目设为题目，它的答案一起放进去；连答案一起选中也一样", () => {
    for (const last of ["s7", "x1"]) {
      const state = select(unread(), "s", last), done = apply(state, chalkLeeWordsToQuestionsTransaction(state, "question"));
      expect(done.notice).toBe("已设为第 3 题，答案也已放进去，可撤销");
      expect(numbers(done.state.doc)).toEqual(settled);
      expect(done.state.selection.$from.parent.attrs.id).toBe("s");
      expect(read(undone(done.state).doc)).toEqual(read(unread().doc));
    }
  });

  it("从答案那一行一点，题目设好、答案放好", () => {
    const state = unread();
    expect(chalkLeeWaitingPlace(state.doc, chalkLeeWaitingAnswers(state.doc)[0])).toMatchObject({ name: "第 3 题", words: { from: at(state.doc, "s") - 1 } });
    const done = apply(state, chalkLeePlaceWaitingTransaction(state, ["w3"]));
    expect(done.notice).toBe("已放进第 3 题，可撤销");
    expect(numbers(done.state.doc)).toEqual(settled);
  });

  it("没印题号的题按后面答案的题号编号", () => {
    const state = select(paper(question("q2", "2", "上一题"), p("s", "有的小组发现小帆船容易进水"), ...waiting("w3", "3", [p("a1", "3N")])), "s", "s");
    expect(numbers(apply(state, chalkLeeWordsToQuestionsTransaction(state, "question")).state.doc)).toEqual([{ n: "2", stem: "上一题" }, { n: "3", stem: "有的小组发现小帆船容易进水", answer: "3N" }]);
  });

  it("一次设好全部漏认的题和整理时，答案都跟着放好", () => {
    const state = paper(p("s1", "1．甲（　　）"), p("o1", "A．1 B．2 C．3 D．4"), ...waiting("w1", "1", [p("a1", "A")]), p("s2", "2．乙（　　）"), p("o2", "A．1 B．2 C．3 D．4"), ...waiting("w2", "2", [p("a2", "B")]));
    const both = (doc: ProseMirrorNode) => (read(doc) as Array<{ answer?: string }>).map(({ answer }) => answer);
    expect(both(apply(state, chalkLeeMissedToQuestions(state)).state.doc)).toEqual(["A", "B"]);
    const mixed = paper(question("q1", "1", "甲"), ...waiting("w1", "1", [p("a1", "A")]), p("s2", "2．乙（　　）"), p("o2", "A．1 B．2 C．3 D．4"), ...waiting("w2", "2", [p("a2", "B")]));
    const items = chalkLeeTidyFindings(mixed.doc);
    expect(items.map(item => [item.group, "words" in item ? item.words : ""])).toEqual([["answer", "A"], ["question", "乙（　　）"]]);
    const tidied = mixed.apply(chalkLeeTidyTransaction(mixed, items)!);
    expect(both(tidied.doc)).toEqual(["A", "B"]);
  });
});

describe("别处用到的", () => {
  it("按规则识别题目时，新设的题带上自己的答案", () => {
    const state = paper(p("s1", "巧练1 求浮力"), ...waiting("w1", "1", [p("a1", "3N")]), p("s2", "巧练2 求压强"));
    const next = state.apply(chalkLeeRulesTransaction(state, { version: 1, rules: [markerRuleFromExample("question", "巧练1")!] })!);
    next.doc.check();
    expect((read(next.doc)[0] as { answer?: string }).answer).toBe("3N");
  });

  it("转换后要核对的地方按段落或题号找到那条答案，题号对着两道题时不给", () => {
    const state = paper(question("q2", "2", "甲"), ...waiting("w2", "2", [p("a2", "A")]), p("s3", "3．乙"), ...waiting("w3", "3", [p("a3", "B")]), ...waiting("w9", "9", [p("a9", "C")]));
    expect(chalkLeeWaitingOf(state.doc, { nodeId: "w2", question: "2" })).toEqual({ ids: ["w2"], place: { name: "第 2 题", words: null } });
    expect(chalkLeeWaitingOf(state.doc, { question: "3" })).toMatchObject({ ids: ["w3"], place: { name: "第 3 题", words: {} } });
    expect(chalkLeeWaitingOf(state.doc, { question: "9" })).toBeNull();
    expect(chalkLeeWaitingOf(state.doc, { question: "4" })).toBeNull();
  });

  it("题号印了两遍、又不挨着答案的正文，不算在能一次放好的里", () => {
    const state = paper(p("s1", "1．甲（　　）"), p("o1", "A．1 B．2 C．3 D．4"), heading("h", "第二节"), p("t1", "1．乙（　　）"), p("u1", "A．1 B．2 C．3 D．4"), p("t2", "2．丙（　　）"), p("u2", "A．1 B．2 C．3 D．4"),
      ...waiting("w1", "1", [p("a1", "A")]), ...waiting("w2", "2", [p("a2", "B")]));
    expect(chalkLeeSureAnswers(state.doc).map(({ id }) => id)).toEqual(["w2"]);
  });
});

describe("选中的文字作为某题的答案", () => {
  it("题后的几行归前一题，图和表照样跟过去；光标留在原来的位置", () => {
    const base = paper(question("q1", "1", "甲"), p("a", "因为"), image("fig"), p("b", "所以"), p("rest", "别的"));
    const state = select(base, "a", "b"), offer = chalkLeeAnswerOffer(state)!;
    expect([offer.name, offer.labelled, offer.inside]).toEqual(["第 1 题", false, null]);
    const done = apply(state, chalkLeeGiveAnswerTransaction(state, "questionAnalysis"));
    expect(done.notice).toBe("已放进第 1 题的解析，可撤销");
    expect(read(done.state.doc)).toEqual([{ n: "1", stem: "甲", analysis: "因为/[图]/所以" }, "别的"]);
    expect(read(undone(done.state).doc)).toEqual(read(base.doc));
  });

  it("写题号放进别的题：卷末答案逐条放，小题写 2(1)", () => {
    const state = select(paper(question("q1", "1", "甲"), group("g", "2", question("g1", "(1)", "乙"), question("g2", "(2)", "丙")), p("k1", "答案是甲"), p("k2", "答案是乙")), "k2", "k2");
    const offer = chalkLeeAnswerOffer(state)!;
    expect(["1", "2", "2(1)", "2（2）", "第1题", "9", ""].map(offer.accepts)).toEqual([true, true, true, true, true, false, false]);
    const done = apply(state, chalkLeeGiveAnswerTransaction(state, "questionAnswer", "2（1）"));
    expect(done.notice).toBe("已放进第 2 题第 1 小题的答案，可撤销");
    expect(read(done.state.doc)).toEqual([{ n: "1", stem: "甲" }, { n: "2", material: "材料", subquestionlist: [{ n: "(1)", stem: "乙", answer: "答案是乙" }, { n: "(2)", stem: "丙" }] }, "答案是甲"]);
    // The next answer of the key is where the caret stays.
    expect(done.state.selection.$from.parent.attrs.id).toBe("k1");
  });

  it("自己写着【答案】【解析】的按写的分开；已经在题里的挪到解析或别的题", () => {
    const labelled = select(paper(question("q1", "1", "甲"), p("a", "【答案】C【解析】由题意"), p("b", "得证")), "a", "b");
    expect(chalkLeeAnswerOffer(labelled)!.labelled).toBe(true);
    expect(read(apply(labelled, chalkLeeGiveAnswerTransaction(labelled, null)).state.doc)).toEqual([{ n: "1", stem: "甲", answer: "C", analysis: "由题意/得证" }]);

    const inStem = () => paper(question("q1", "1", "甲"), { type: "question", attrs: { id: "q2", number: fixed("2") }, content: [part("questionStem", "st", p("s1", "题干"), p("s2", "3N"), p("s3", "由 G=mg"))] });
    const moved = select(inStem(), "s2", "s2");
    expect(chalkLeeAnswerOffer(moved)).toMatchObject({ name: "第 2 题", inside: "questionStem" });
    const once = apply(moved, chalkLeeGiveAnswerTransaction(moved, "questionAnswer")).state;
    const again = select(once, "s3", "s3"), twice = apply(again, chalkLeeGiveAnswerTransaction(again, "questionAnalysis")).state;
    expect(read(twice.doc)[1]).toEqual({ n: "2", stem: "题干", answer: "3N", analysis: "由 G=mg" });
    // The whole answer sent to another question leaves none behind.
    const whole = select(twice, "s2", "s2");
    expect(read(apply(whole, chalkLeeGiveAnswerTransaction(whole, "questionAnswer", "1")).state.doc)).toEqual([{ n: "1", stem: "甲", answer: "3N" }, { n: "2", stem: "题干", analysis: "由 G=mg" }]);
    // A stem is never emptied.
    const all = select(inStem(), "s1", "s3");
    expect(chalkLeeAnswerOffer(all)).toBeNull();
  });

  it("题组下面汇总的小题答案也能改到解析", () => {
    const state = select(paper(group("g", "3", question("g1", "(1)", "甲", part("questionAnswer", "ga", p("ga1", "2"), p("ga2", "因为"))), question("g2", "(2)", "乙"))), "ga2", "ga2");
    expect(chalkLeeAnswerOffer(state)).toMatchObject({ name: "第 3 题第 1 小题", inside: "questionAnswer" });
    expect(read(apply(state, chalkLeeGiveAnswerTransaction(state, "questionAnalysis")).state.doc)).toEqual([
      { n: "3", material: "材料", subquestionlist: [{ n: "(1)", stem: "甲", answer: "2", analysis: "因为" }, { n: "(2)", stem: "乙" }] }]);
  });

  it("没有题目、只选中一部分文字或题目本身时不给", () => {
    expect(chalkLeeAnswerOffer(select(paper(p("a", "只有正文")), "a", "a"))).toBeNull();
    const state = paper(question("q1", "1", "甲"), p("a", "一整行"));
    expect(chalkLeeAnswerOffer(state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(state.doc, "a"), at(state.doc, "a") + 1))))).toBeNull();
    expect(chalkLeeAnswerOffer(select(state, "q1-p", "q1-p"))).toBeNull();
  });
});
