import type { JSONContent } from "@tiptap/core";
import { NodeSelection, TextSelection, type EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeCanPut, chalkLeeFindPlaces, chalkLeePutPlaces, chalkLeePutStart, chalkLeePutTransaction, chalkLeePutWords, type ChalkLeePutPart } from "./intoQuestion";
import { apply, at, fixed, group, heading, image, p, paper, part, question, read, select, undone, waiting } from "./questionPaper.fixture";

const put = (state: EditorState, id: string, into: ChalkLeePutPart | null) => apply(state, chalkLeePutTransaction(state, chalkLeePutWords(state)!, id, into));
const caret = (state: EditorState, id: string) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(state.doc, id))));
/** Selects words of one line, or from words of one line to words of another. */
const words = (state: EditorState, id: string, from: string, to = from, end = id) => {
  const start = at(state.doc, id), last = at(state.doc, end), text = (position: number) => state.doc.resolve(position).parent.textContent;
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, start + text(start).indexOf(from), last + text(last).indexOf(to) + to.length)));
};
const start = (state: EditorState, last?: ChalkLeePutPart) => {
  const { place, part: into, written } = chalkLeePutStart(state.doc, chalkLeePutWords(state)!, last);
  return [place, into ?? [...written].join("+")];
};
const choice = (id: string, label: string, text: string, ...options: string[]): JSONContent => question(id, label, text, {
  type: "optionGroup", attrs: { id: `${id}-o`, layout: "auto" }, content: options.map((words, index) => part("option", `${id}-o${index}`, p(`${id}-op${index}`, words))).map((option, index) => ({ ...option, attrs: { ...option.attrs, label: "ABCDEFGH"[index] } }))
});

describe("放进题干", () => {
  it("题后漏掉的文字和图接在题干末尾；题前漏掉的接在开头", () => {
    const state = select(paper(question("q1", "1", "甲"), p("a", "如图所示"), image("fig"), p("b", "求浮力"), question("q2", "2", "乙")), "a", "b");
    const behind = put(state, "q1", "stem");
    expect(behind.notice).toBe("已放进第 1 题的题干，可撤销");
    expect(read(behind.state.doc)).toEqual([{ n: "1", stem: "甲/如图所示/[图]/求浮力" }, { n: "2", stem: "乙" }]);
    expect(read(undone(behind.state).doc)).toEqual(read(state.doc));
    expect(read(put(state, "q2", "stem").state.doc)).toEqual([{ n: "1", stem: "甲" }, { n: "2", stem: "如图所示/[图]/求浮力/乙" }]);
  });

  it("只选中一张图也能放；题干是空的就换掉空行", () => {
    const base = paper(question("q1", "1", ""), image("fig")), state = base.apply(base.tr.setSelection(NodeSelection.create(base.doc, at(base.doc, "fig") - 1)));
    expect(read(put(state, "q1", "stem").state.doc)).toEqual([{ n: "1", stem: "[图]" }]);
  });

  it("漏掉的 A、B、C、D 认成选项，已有选项时接着往下", () => {
    const none = select(paper(question("q1", "1", "正确的是"), p("a", "A．甲　B．乙"), p("b", "C．丙　D．丁")), "a", "b"), made = put(none, "q1", "stem");
    expect(made.notice).toBe("已放进第 1 题的选项，可撤销");
    expect(made.state.doc.child(0).child(1).childCount).toBe(4);
    expect(read(made.state.doc)[0]).toEqual({ n: "1", stem: "正确的是", optiongroup: "甲/乙/丙/丁" });
    const some = select(paper(choice("q1", "1", "正确的是", "甲", "乙"), p("a", "C．丙"), p("b", "D．丁"), image("fig")), "a", "fig");
    expect(read(put(some, "q1", "stem").state.doc)[0]).toEqual({ n: "1", stem: "正确的是/[图]", optiongroup: "甲/乙/丙/丁" });
    // What is not an option does not run on in the last one.
    const more = select(paper(choice("q1", "1", "正确的是", "甲", "乙"), p("a", "（g 取 10 N/kg）")), "a", "a");
    expect(read(put(more, "q1", "stem").state.doc)[0]).toEqual({ n: "1", stem: "正确的是/（g 取 10 N/kg）", optiongroup: "甲/乙" });
  });

  it("题组放进材料或某一小题；小题前面的话接在小题开头", () => {
    const base = () => paper(group("g", "2", question("g1", "(1)", "乙"), question("g2", "(2)", "丙")), p("a", "补充"));
    const material = put(caret(base(), "a"), "g", "stem");
    expect(material.notice).toBe("已放进第 2 题的材料，可撤销");
    expect(read(material.state.doc)[0]).toMatchObject({ material: "材料/补充" });
    const second = put(caret(base(), "a"), "g2", "stem");
    expect(second.notice).toBe("已放进第 2 题第 2 小题的题干，可撤销");
    expect(read(second.state.doc)[0]).toMatchObject({ material: "材料", subquestionlist: [{ stem: "乙" }, { stem: "丙/补充" }] });
    const back = second.state;
    expect(read(put(caret(back, "a"), "g1", "stem").state.doc)[0]).toMatchObject({ subquestionlist: [{ stem: "乙/补充" }, { stem: "丙" }] });
  });
});

describe("放进答案和解析", () => {
  it("接在已有的后面，不覆盖；图照样跟过去，光标留在原处", () => {
    const base = paper(question("q1", "1", "甲", part("questionAnswer", "old", p("old-p", "3N"))), p("a", "因为"), image("fig"), p("b", "所以"), p("rest", "别的"));
    const state = select(base, "a", "b"), done = put(state, "q1", "questionAnswer");
    expect(read(done.state.doc)).toEqual([{ n: "1", stem: "甲", answer: "3N/因为/[图]/所以" }, "别的"]);
    expect(read(put(state, "q1", "questionAnalysis").state.doc)[0]).toEqual({ n: "1", stem: "甲", answer: "3N", analysis: "因为/[图]/所以" });
    expect(read(undone(done.state).doc)).toEqual(read(base.doc));
    const key = caret(paper(question("q1", "1", "甲"), p("k1", "答案是甲"), p("k2", "答案是乙")), "k2");
    expect(put(key, "q1", "questionAnswer").state.selection.$from.parent.attrs.id).toBe("k1");
  });

  it("写着【答案】【解析】的按写的分开，写在一行里也一样；老师指定一部分时整段放过去", () => {
    const state = select(paper(question("q1", "1", "甲"), p("a", "【答案】C【解析】由题意"), p("b", "得证")), "a", "b");
    expect(start(state)).toEqual(["q1", "questionAnswer+questionAnalysis"]);
    const done = put(state, "q1", null);
    expect(done.notice).toBe("已放进第 1 题，可撤销");
    expect(read(done.state.doc)[0]).toEqual({ n: "1", stem: "甲", answer: "C", analysis: "由题意/得证" });
    expect(read(put(state, "q1", "questionAnswer").state.doc)[0]).toEqual({ n: "1", stem: "甲", answer: "C【解析】由题意/得证" });
    const bare = caret(paper(question("q1", "1", "甲"), p("a", "B【解析】由题意")), "a");
    expect(read(put(bare, "q1", null).state.doc)[0]).toEqual({ n: "1", stem: "甲", answer: "B", analysis: "由题意" });
    const all = select(paper(question("q1", "1", "甲"), p("a", "A．1　B．2"), p("b", "【答案】A"), p("c", "【解析】略")), "a", "c");
    expect(start(all)).toEqual(["q1", "stem+questionAnswer+questionAnalysis"]);
    expect(read(put(all, "q1", null).state.doc)[0]).toEqual({ n: "1", stem: "甲", optiongroup: "1/2", answer: "A", analysis: "略" });
  });

  it("卷末答案前面的题号不重复写进题里，别的编号照留", () => {
    const base = paper(question("q2", "2", "乙"), question("q3", "3", "丙"), heading("h", "参考答案"), p("a", "2．B"), p("b", "3．因为 1．先看"));
    expect(start(caret(base, "a"))).toEqual(["q2", "questionAnswer"]);
    expect(read(put(caret(base, "a"), "q2", "questionAnswer").state.doc)[0]).toEqual({ n: "2", stem: "乙", answer: "B" });
    expect(read(put(caret(base, "a"), "q3", "questionAnswer").state.doc)[1]).toEqual({ n: "3", stem: "丙", answer: "2．B" });
    expect(start(caret(base, "b"), "questionAnalysis")).toEqual(["q3", "questionAnalysis"]);
    expect(read(put(caret(base, "b"), "q3", "questionAnalysis").state.doc)[1]).toEqual({ n: "3", stem: "丙", analysis: "因为 1．先看" });
  });

  it("待关联的答案换一道题放，也能指定只作解析", () => {
    const state = paper(question("q1", "1", "甲"), question("q2", "2", "乙"), ...waiting("w", "9", [p("a", "C")], [p("x", "略")]), heading("h", "二、填空题")), found = chalkLeePutWords(state, "w")!;
    expect(chalkLeePutStart(state.doc, found)).toMatchObject({ place: null, part: null });
    const done = apply(state, chalkLeePutTransaction(state, found, "q1", null));
    expect(done.placed).toEqual([{ id: "w", number: "9" }]);
    expect(read(done.state.doc)).toEqual([{ n: "1", stem: "甲", answer: "C", analysis: "略" }, { n: "2", stem: "乙" }, "二、填空题"]);
    expect(read(apply(state, chalkLeePutTransaction(state, found, "q1", "questionAnalysis")).state.doc)[0]).toEqual({ n: "1", stem: "甲", analysis: "C/略" });
  });
});

describe("已经在题里的内容", () => {
  const stem = (...lines: JSONContent[]): JSONContent => ({ type: "question", attrs: { id: "q2", number: fixed("2") }, content: [part("questionStem", "st", ...lines)] });

  it("从题干挪到解析、挪到别的题；整段答案挪走后不留空的，题干不会挪空", () => {
    const base = paper(question("q1", "1", "甲"), stem(p("s1", "题干"), p("s2", "3N"), p("s3", "由 G=mg 得到重力")), question("q3", "3", "丙"));
    expect(start(caret(base, "s2"))).toEqual(["q2", "questionAnswer"]);
    expect(start(caret(base, "s3"))).toEqual(["q2", "questionAnalysis"]);
    const once = put(caret(base, "s2"), "q2", "questionAnswer").state;
    expect(once.selection.$from.parent.attrs.id).toBe("s1");
    expect(start(caret(once, "s2"))).toEqual(["q2", "questionAnalysis"]);
    expect(read(once.doc)[1]).toEqual({ n: "2", stem: "题干/由 G=mg 得到重力", answer: "3N" });
    expect(read(put(caret(once, "s2"), "q1", "questionAnswer").state.doc).slice(0, 2)).toEqual([{ n: "1", stem: "甲", answer: "3N" }, { n: "2", stem: "题干/由 G=mg 得到重力" }]);
    // The end of a question that is the beginning of the next.
    expect(read(put(caret(base, "s3"), "q3", "stem").state.doc)[2]).toEqual({ n: "3", stem: "由 G=mg 得到重力/丙" });
    expect(chalkLeePutWords(select(base, "s1", "s3"))).toBeNull();
    expect(chalkLeePutWords(caret(base, "q1-p"))).toBeNull();
    expect(chalkLeePutTransaction(caret(base, "s2"), chalkLeePutWords(caret(base, "s2"))!, "q2", "stem")).toBeNull();
  });

  it("只选中一行里的几个字就只挪这几个字，剩下的留在原处", () => {
    const base = paper(stem(p("s1", "浮力是（ ） 【答案】3N"), p("s2", "a b c")));
    const tail = words(base, "s1", "【答案】3N");
    expect(start(tail)).toEqual(["q2", "questionAnswer"]);
    const done = put(tail, "q2", null);
    expect(read(done.state.doc)).toEqual([{ n: "2", stem: "浮力是（ ）/a b c", answer: "3N" }]);
    expect(read(undone(done.state).doc)).toEqual(read(base.doc));
    expect(read(put(words(base, "s2", "b "), "q2", "questionAnswer").state.doc)).toEqual([{ n: "2", stem: "浮力是（ ） 【答案】3N/a c", answer: "b" }]);
    expect(read(put(words(base, "s1", "【答案】3N", "a b", "s2"), "q2", null).state.doc)).toEqual([{ n: "2", stem: "浮力是（ ）/c", answer: "3N/a b" }]);
    const outside = paper(question("q1", "1", "甲"), p("a", "解：3N 下面一题"));
    expect(read(put(words(outside, "a", "解：3N"), "q1", "questionAnalysis").state.doc)).toEqual([{ n: "1", stem: "甲", analysis: "解：3N" }, "下面一题"]);
  });

  it("题组下面汇总的小题答案也能改到解析", () => {
    const state = caret(paper(group("g", "3", question("g1", "(1)", "甲", part("questionAnswer", "ga", p("ga1", "2"), p("ga2", "因为"))), question("g2", "(2)", "乙"))), "ga2");
    expect(start(state)).toEqual(["g1", "questionAnalysis"]);
    const list = (id: string) => (read(put(state, id, "questionAnalysis").state.doc)[0] as { subquestionlist: unknown }).subquestionlist;
    expect(list("g1")).toEqual([{ n: "(1)", stem: "甲", answer: "2", analysis: "因为" }, { n: "(2)", stem: "乙" }]);
    expect(list("g2")).toEqual([{ n: "(1)", stem: "甲", answer: "2" }, { n: "(2)", stem: "乙", analysis: "因为" }]);
  });

  it("没有题目、选中的内容里有题目或跨了两部分时不能放", () => {
    expect(chalkLeePutWords(select(paper(p("a", "只有正文")), "a", "a"))).toBeNull();
    const state = paper(question("q1", "1", "甲", part("questionAnswer", "qa", p("qa1", "2"))), p("a", "一行"), question("q2", "2", "乙"), p("b", ""));
    expect(chalkLeePutWords(select(state, "a", "q2-p"))).toBeNull();
    expect(chalkLeePutWords(select(state, "q1-p", "qa1"))).toBeNull();
    expect(chalkLeePutWords(caret(state, "b"))).toBeNull();
    // Dragged from a question on, only what follows it is meant.
    expect(chalkLeePutWords(select(state, "q1-p", "a"))!.lines.map(({ text }) => text)).toEqual(["一行"]);
  });
});

describe("打开时停在哪道题、哪一部分", () => {
  it("挨着的前一道；自己有标题或前面没有题时是后一道；默认题干，连着放时沿用上一次的", () => {
    const state = paper(p("top", "卷首的话"), question("q1", "1", "甲"), p("a", "一"), heading("h", "二、填空题"), p("b", "二"), question("q2", "2", "乙"));
    expect(start(caret(state, "top"))).toEqual(["q1", "stem"]);
    expect(start(caret(state, "a"))).toEqual(["q1", "stem"]);
    expect(start(caret(state, "b"))).toEqual(["q2", "stem"]);
    expect(start(caret(state, "a"), "questionAnalysis")).toEqual(["q1", "questionAnalysis"]);
    // In a stem, the words themselves tell more than the ones put in before them.
    const inside = paper({ type: "question", attrs: { id: "q", number: fixed("1") }, content: [part("questionStem", "st", p("s1", "题干"), p("s2", "因为浮力不变"))] });
    expect(start(caret(inside, "s2"), "questionAnswer")).toEqual(["q", "questionAnalysis"]);
  });

  it("卷末答案写着的题号有两道题时，停在还没有答案的那道", () => {
    const state = paper(question("a", "例1", "甲", part("questionAnswer", "aa", p("a1", "2"))), question("b", "例1", "乙"), question("c", "例2", "丙"), heading("h", "参考答案"), p("k", "例1 3N"));
    expect(start(caret(state, "k"))).toEqual(["b", "questionAnswer"]);
    expect(read(put(caret(state, "k"), "b", "questionAnswer").state.doc)[1]).toEqual({ n: "例1", stem: "乙", answer: "3N" });
  });

  it("只选中题号时照写着的放，只有“【答案】”时没有可放的", () => {
    const state = paper(question("a", "例1", "甲"), heading("h", "参考答案"), p("k", "例1"), p("l", "【答案】"));
    expect(read(put(caret(state, "k"), "a", "questionAnswer").state.doc)[0]).toEqual({ n: "例1", stem: "甲", answer: "例1" });
    expect(chalkLeeCanPut(caret(state, "l"))).toBe(false);
  });
});

describe("题目列表", () => {
  const example = (id: string, label: string, text: string) => question(id, label, text);
  const state = () => paper(
    heading("h1", "第一讲 浮力"), example("a1", "例1", "一个物体浸没在水中"), example("a2", "变式1-1", "潜水艇"), heading("h2", "第二讲 压强"),
    example("b1", "例1", "一元二次方程", ), example("b2", "【例2】", "砖"), question("q1", "1", "甲", part("questionAnswer", "qa", p("qa1", "2"))), question("q12", "12", "乙"),
    group("g", "3", question("g1", "(1)", "丙", part("questionAnalysis", "ga", p("ga1", "略"))), question("g2", "(2)", "丁")), { ...question("n", "", "没有题号的题"), attrs: { id: "n", number: { mode: "none" } } });
  const find = (typed: string, nearest: string | null = null) => {
    const { found, best } = chalkLeeFindPlaces(chalkLeePutPlaces(state().doc), typed, nearest);
    return [found.map(({ id }) => id), best];
  };

  it("按标题分开同号的题，写明已有的答案，小题排在大题下面", () => {
    expect(chalkLeePutPlaces(state().doc).map(({ id, label, section, part: sub, has }) => [id, label, section, sub, [...has]])).toEqual([
      ["a1", "例1", "第一讲 浮力", false, []], ["a2", "变式1-1", "第一讲 浮力", false, []], ["b1", "例1", "第二讲 压强", false, []], ["b2", "【例2】", "第二讲 压强", false, []],
      ["q1", "第 1 题", "第二讲 压强", false, ["questionAnswer"]], ["q12", "第 12 题", "第二讲 压强", false, []], ["g", "第 3 题", "第二讲 压强", false, []],
      ["g1", "（1）", "第二讲 压强", true, ["questionAnalysis"]], ["g2", "（2）", "第二讲 压强", true, []], ["n", "", "第二讲 压强", false, []]]);
  });

  it("两讲里同名的小标题前面加上讲名", () => {
    const doc = paper(heading("h1", "第一讲"), heading3("s1", "例题"), example("a", "例1", "甲"), heading("h2", "第二讲"), heading3("s2", "例题"), example("b", "例1", "乙")).doc;
    expect(chalkLeePutPlaces(doc).map(({ section }) => section)).toEqual(["第一讲 例题", "第二讲 例题"]);
  });

  it("题号怎么写都找得到：1 找到例1、变式1-1 和第 1 题，停在第 1 题", () => {
    expect(find("1")).toEqual([["a1", "a2", "b1", "q1"], "q1"]);
    expect(find("12")).toEqual([["q12"], "q12"]);
    for (const typed of ["例1", "例 1", "【例1】", "例题1", "例一", "例题一"]) expect(find(typed, "b2")).toEqual([["a1", "b1"], "b1"]);
    expect(find("例1", "a2")[1]).toBe("a1");
    expect(find("例2")).toEqual([["b2"], "b2"]);
    for (const typed of ["1-1", "变式1-1", "变式1", "变式"]) expect(find(typed)).toEqual([["a2"], "a2"]);
    for (const typed of ["3(2)", "3（2）", "3-2", "第3题(2)"]) expect(find(typed)).toEqual([["g2"], "g2"]);
    expect(find("第3题")).toEqual([["g", "g1", "g2"], "g"]);
    expect(find("第十二题")).toEqual([["q12"], "q12"]);
  });

  it("缺这个题号时可以手选题干里有这个数的题，不能直接回车放进去", () => {
    const state = paper(question("q3", "3", "2 个物体"), ...waiting("w", "2", [p("a", "5")]));
    const places = chalkLeePutPlaces(state.doc);
    expect(chalkLeePutStart(state.doc, chalkLeePutWords(state, "w")!).place).toBeNull();
    for (const number of ["2", "２"]) {
      const result = chalkLeeFindPlaces(places, number, "q3");
      expect(result.found.map(place => place.id)).toEqual(["q3"]);
      expect(result.best).toBeNull();
    }
    expect(chalkLeeFindPlaces(places, "2 个物体", null).best).toBe("q3");
    expect(chalkLeeFindPlaces(places, "3", null).best).toBe("q3");
  });

  it("也按题干里的字找，没有题号的题也找得到", () => {
    expect(find("潜水")).toEqual([["a2"], "a2"]);
    expect(find("一元二次")).toEqual([["b1"], "b1"]);
    expect(find("没有题号")).toEqual([["n"], "n"]);
    expect(find("找不到")).toEqual([[], null]);
    expect(find(" ", "q1")[1]).toBe("q1");
  });
});

const heading3 = (id: string, text: string): JSONContent => ({ ...heading(id, text), attrs: { id, level: 3 } });
