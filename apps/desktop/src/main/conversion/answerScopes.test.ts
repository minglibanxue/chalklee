import { describe, expect, it } from "vitest";
import { chapterLabel, importPartKey, testSetLabel } from "../../shared/conversion/answerSource";
import { answerFitsScope, answerScopes } from "./answerScopes";

const heading = (id: string, text: string): any => ({ type: "heading", attrs: { id, level: 2 }, content: [{ type: "text", text }] });
const line = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const question = (id: string): any => ({ type: "question", attrs: { id, number: { mode: "fixed", label: "1" } }, content: [] });

describe("where a book's answers belong", () => {
  it("reads chapter titles, however they are numbered, and not sentences that begin like one", () => {
    expect(chapterLabel("第一讲 图形的规律")).toBe("第1讲");
    expect(chapterLabel("第 24 讲")).toBe("第24讲");
    expect(chapterLabel("第二十四讲　解应用题")).toBe("第24讲");
    expect(chapterLabel("第一百零二课")).toBe("第102课");
    expect(chapterLabel("第十单元")).toBe("第10单元");
    for (const text of ["第3课时 平行线", "第一讲我们学习了找规律，现在继续。", "第一节 听力", "一、选择题", "讲一讲"]) expect(chapterLabel(text)).toBeUndefined();
  });

  it("does not take the table of contents for chapters", () => {
    expect(answerScopes([line("toc", "第一讲 图形的规律………………1"), line("toc2", "第二讲 数的规律 ...... 9"), question("q")], () => false)).toBeUndefined();
  });

  it("leaves papers without chapters alone", () => {
    expect(answerScopes([heading("h", "一、选择题"), question("q"), heading("k", "一、选择题"), question("a")], id => id === "a")).toBeUndefined();
  });

  const book = [
    heading("c1", "第一讲 图形的规律"), heading("c1s", "二、例题精讲"), question("q1e"), line("c1p", "练 习 题"), line("c1a", "A 组"), question("q1p"), line("c1b", "B 组"), question("q1b"), heading("c1t", "三、测试题"), question("q1t"),
    heading("c9", "第九讲 火柴棒"), line("c9p", "练习题"), question("q9p"),
    heading("k", "习题解答"), heading("k1", "第1讲"), line("k1p", "练习题"), question("a1p"), line("k1t", "测试题"), question("a1t"),
    heading("k2", "第二讲 数的规律"), line("k2p", "练习题"), question("a2p")
  ];
  const scopes = answerScopes(book, id => /^a\d/.test(id))!;

  it("matches a part within its own chapter, whatever groups the questions are printed in", () => {
    const fits = (answer: string) => ["q1e", "q1p", "q1b", "q1t", "q9p"].filter(id => answerFitsScope(scopes, answer, id, false));
    expect(fits("a1p")).toEqual(["q1p", "q1b"]);
    expect(fits("a1t")).toEqual(["q1t"]);
  });

  it("matches a part numbered over the questions only, a test set, and the part whose title is lost", () => {
    const found = answerScopes([
      heading("c1", "第一讲 找规律"), line("p1", "练习题"), question("q1"), heading("t1", "测试题五"), question("q2"), heading("s", "综合测试题(一)"), question("q3"),
      heading("k", "习题解答"), heading("k1", "第一讲"), question("a1"), line("kt", "测试题"), question("a2"), heading("ks", "综合测试题（一）"), question("a3")
    ], id => /^a\d/.test(id))!;
    const fits = (answer: string) => ["q1", "q2", "q3"].filter(id => answerFitsScope(found, answer, id, false));
    expect([fits("a1"), fits("a2"), fits("a3")]).toEqual([["q1"], ["q2"], ["q3"]]);
    expect([importPartKey("三、练 习 题"), importPartKey("练习题（二）"), importPartKey("B 组"), importPartKey("测试成绩")]).toEqual(["练习题", "练习题", undefined, undefined]);
    expect([testSetLabel("综合测试题（一）"), testSetLabel("综合测试的意义，在于检查")]).toEqual(["综合测试题(一)", undefined]);
  });

  it("leaves a chapter without questions of its own out of the key printed after it", () => {
    // Chapter 9 was kept as ordinary text; its titles are still the chapter's, not the key's.
    const chapters = [heading("c1", "第一讲"), line("p1", "练习题"), question("q1"), line("b1", "B 组"), question("q7"),
      heading("c9", "第九讲"), line("p9", "练习题"), line("b9", "B 组"), line("t9", "测试题"),
      heading("k", "习题解答"), heading("k1", "第一讲"), line("kp1", "练习题"), question("a1"), question("a7")];
    const found = answerScopes(chapters, id => /^a\d/.test(id))!;
    expect(found.keyTitles).toEqual(["k1", "kp1"]);
    expect(answerFitsScope(found, "a7", "q7", true)).toBe(true);
  });

  it("never gives a question the answer of a chapter that isn't here", () => {
    for (const partial of [true, false]) {
      for (const id of ["q1e", "q1p", "q1b", "q1t", "q9p"]) expect(answerFitsScope(scopes, "a2p", id, partial)).toBe(false);
    }
    // One lesson's questions with another's answers: every title appears once on each side.
    const mixed = answerScopes([heading("c9", "第九讲"), line("p9", "练习题"), question("q9"), heading("k1", "第一讲"), line("p1", "练习题"), question("a1")], id => id === "a1")!;
    expect(answerFitsScope(mixed, "a1", "q9", true)).toBe(false);
  });

  it("keeps answers from the middle of a key back until the page with their chapter is there", () => {
    const rest = [heading("c1", "第一讲"), question("q1"), question("a1")];
    expect(answerFitsScope(answerScopes(rest, id => id === "a1")!, "a1", "q1", true)).toBe(false);
    // A whole worksheet named after a chapter has its answers without repeating the name.
    expect(answerFitsScope(answerScopes(rest, id => id === "a1")!, "a1", "q1", false)).toBe(true);
  });

  it("does not let an answer into a part whose title the questions don't have", () => {
    const missing = answerScopes([heading("c1", "第一讲"), line("p", "练习题"), question("q1"),
      heading("k1", "第一讲"), line("kp", "练习题"), question("a1"), heading("kt", "测试题"), question("a2")], id => /^a/.test(id))!;
    expect(answerFitsScope(missing, "a1", "q1", false)).toBe(true);
    expect(answerFitsScope(missing, "a2", "q1", false)).toBe(false);
  });

  it("knows the key's titles from the questions' own", () => {
    expect(scopes.keyTitles).toEqual(["k1", "k1p", "k1t", "k2", "k2p"]);
  });
});
