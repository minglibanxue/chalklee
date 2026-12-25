import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { markerRuleFromExample } from "../../../shared/conversion/markerRules";
import { chalkLeePlaceWaitingTransaction, chalkLeeSureAnswers, chalkLeeWaitingAnswers, chalkLeeWaitingOf, chalkLeeWaitingPlace } from "./answerPlacing";
import { chalkLeeRulesTransaction } from "./documentRules";
import { chalkLeePutTransaction, chalkLeePutWords } from "./intoQuestion";
import { chalkLeeMissedQuestions } from "./questionMarking";
import { apply, at, fixed, group, heading, image, p, paper, part, question, read, select, undone, waiting } from "./questionPaper.fixture";
import { chalkLeeTidyFindings, chalkLeeTidyTransaction } from "./tidyFindings";
import { chalkLeeMissedToQuestions, chalkLeeWordsToQuestionsTransaction } from "./wordsToQuestions";

describe("待关联的答案", () => {
  it("解析中提到带空格的例题编号仍一起放入，后面的新例题留在原位", () => {
    const state = paper(question("q", "例2", "求乙的值"), p("w", "例2 答案（待关联）"), p("a", "答案"), p("v", "200"),
      p("x", "解析"), p("m", "例2 的结果大于例1。"), p("next", "例3 中国古代数学"));
    const done = apply(state, chalkLeePlaceWaitingTransaction(state, ["w"]));
    expect(read(done.state.doc)).toEqual([
      { n: "例2", stem: "求乙的值", answer: "200", analysis: "例2 的结果大于例1。" }, "例3 中国古代数学"
    ]);
    expect(read(undone(done.state).doc)).toEqual(read(state.doc));
  });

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

  it("题号重复时只认紧挨在前面的那道；都不挨着就不猜，老师选了哪道放哪道", () => {
    const near = paper(question("a1", "1", "甲"), question("b1", "1", "乙"), ...waiting("w", "1", [p("w1", "C")]));
    expect(read(apply(near, chalkLeePlaceWaitingTransaction(near, ["w"])).state.doc)).toEqual([{ n: "1", stem: "甲" }, { n: "1", stem: "乙", answer: "C" }]);
    const far = paper(question("a1", "1", "甲题的题干"), question("b1", "1", "乙题的题干"), question("b2", "2", "丙"), ...waiting("w", "1", [p("w1", "C")]));
    expect(chalkLeeWaitingPlace(far.doc, chalkLeeWaitingAnswers(far.doc)[0])).toBeNull();
    expect(chalkLeePlaceWaitingTransaction(far, ["w"])).toBeNull();
    const done = apply(far, chalkLeePutTransaction(far, chalkLeePutWords(far, "w")!, "b1", null));
    expect(done.notice).toBe("已放进第 1 题“乙题的题干”的答案，可撤销");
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

  it("待整理列出错号和已有答案的题，批量操作只放入能确定的答案", () => {
    const state = paper(question("q1", "1", "甲"), question("q2", "2", "乙", part("questionAnswer", "qa", p("old", "原答案"))),
      ...waiting("a", "1", [p("a1", "A")]), ...waiting("b", "2", [p("b1", "B")]), ...waiting("c", "20", [p("c1", "C")]));
    const items = chalkLeeTidyFindings(state.doc).filter(item => item.group === "answer");
    expect(items.map(item => [item.id, item.manual])).toEqual([["a", false], ["b", true], ["c", true]]);
    const next = state.apply(chalkLeeTidyTransaction(state, items)!);
    expect(read(next.doc).slice(0, 2)).toEqual([{ n: "1", stem: "甲", answer: "A" }, { n: "2", stem: "乙", answer: "原答案" }]);
    expect(chalkLeeWaitingAnswers(next.doc).map(item => item.id)).toEqual(["b", "c"]);
    expect(chalkLeeTidyTransaction(next, chalkLeeTidyFindings(next.doc))).toBeNull();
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
