import { getSchema, type JSONContent } from "@tiptap/core";
import { history, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { markerRuleFromExample, type MarkerKind, type MarkerRuleSet } from "../../../shared/conversion/markerRules";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { chalkLeeRulesPreview, chalkLeeRulesTransaction } from "./documentRules";

const schema = getSchema(chalkLeeExtensions);
let count = 0;
const p = (text: string): JSONContent => ({ type: "paragraph", attrs: { id: `p${++count}` }, ...(text ? { content: [{ type: "text", text }] } : {}) });
const heading = (text: string): JSONContent => ({ type: "heading", attrs: { id: `h${++count}`, level: 2 }, content: [{ type: "text", text }] });
const part = (type: string, lines: string[]): JSONContent => ({ type, attrs: { id: `r${++count}` }, content: lines.map(p) });
const question = (number: JSONContent["attrs"], stem: string[], more: { options?: string[][]; answer?: string[]; analysis?: string[]; attrs?: JSONContent["attrs"] } = {}): JSONContent => ({
  type: "question", attrs: { id: `q${++count}`, number, ...more.attrs }, content: [
    part("questionStem", stem),
    ...(more.options ? [{ type: "optionGroup", attrs: { id: `o${++count}`, layout: "auto" }, content: more.options.map((lines, index) => ({ type: "option", attrs: { id: `o${++count}`, label: "ABCD"[index] }, content: lines.map(p) })) }] : []),
    ...(more.answer ? [part("questionAnswer", more.answer)] : []), ...(more.analysis ? [part("questionAnalysis", more.analysis)] : [])
  ]
});
const box = (attrs: JSONContent["attrs"], ...content: JSONContent[]): JSONContent => ({ type: "box", attrs: { id: `b${++count}`, ...attrs }, content });
const auto = { mode: "auto" }, none = { mode: "none" }, fixed = (label: string) => ({ mode: "fixed", label });
const state = (...content: JSONContent[]) => EditorState.create({
  doc: schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: {} }, content }), plugins: [history(), chalkLeeFixedNumberRunsPlugin()]
});
const rules = (...markers: Array<[MarkerKind, string]>): MarkerRuleSet => ({ version: 1, rules: markers.map(([kind, text]) => markerRuleFromExample(kind, text)!) });
/** The document line by line, as the panel lists it: what each line is, a question's number, and "*" where it changes. */
const read = (current: EditorState, set: MarkerRuleSet) =>
  chalkLeeRulesPreview(current, set).lines.map(line => `${line.changed ? "*" : ""}${line.kind}${line.label ? ` ${line.label}` : ""}｜${line.text}`);
const apply = (current: EditorState, set: MarkerRuleSet) => {
  const transaction = chalkLeeRulesTransaction(current, set);
  if (!transaction) throw new Error("nothing to change");
  return current.applyTransaction(transaction).state;
};
const TRICKS = rules(["question", "巧练1"], ["analysis", "妙招："], ["answer", "故选："], ["heading", "专题一"], ["ignore", "注意1"]);

describe("the teacher's markers on a document already converted", () => {
  it("makes questions of the words they open and leaves the questions read right alone", () => {
    const current = state(question(auto, ["计算 1+1"], { answer: ["2"] }), p("巧练1 求值域"), p("妙招：先求定义域"), p("故选：B"), p("巧练2 求单调区间"), question(auto, ["计算 2+2"]));
    expect(read(current, TRICKS)).toEqual(["question 1｜计算 1+1", "answer｜2", "*question｜巧练1 求值域", "*answer｜故选：B", "*analysis｜妙招：先求定义域", "*question｜巧练2 求单调区间", "question 2｜计算 2+2"]);
    const after = apply(current, TRICKS);
    // 2 is still printed 2 after questions without a number, and one undo takes it all back.
    expect(chalkLeeRulesPreview(after, TRICKS).lines.some(line => line.changed)).toBe(false);
    let undone = after;
    expect(undo(after, transaction => { undone = after.apply(transaction); })).toBe(true);
    expect(undone.doc.eq(current.doc)).toBe(true);
  });

  it("parts a question that took in the next one, the first keeping its tags and the second its options and solution", () => {
    const current = state(question(fixed("7"), ["求最小值", "巧练2 求最大值"], { options: [["1"], ["2"]], answer: ["B"], analysis: ["配方"], attrs: { tags: ["函数"] } }));
    expect(read(current, TRICKS)).toEqual(["question 7｜求最小值", "*question｜巧练2 求最大值", "option｜A．1", "option｜B．2", "answer｜B", "analysis｜配方"]);
    const after = apply(current, TRICKS);
    expect(after.doc.childCount).toBe(2);
    expect(after.doc.child(0).attrs).toMatchObject({ id: current.doc.child(0).attrs.id, tags: ["函数"], number: { mode: "fixed", label: "7" } });
  });

  it("puts a solution left in the stem, an option or the answer where it belongs, before what is there already", () => {
    const current = state(
      question(auto, ["求值域", "妙招：先求定义域", "再看单调"], { analysis: ["完毕"] }),
      question(auto, ["选一个"], { options: [["1"], ["2", "故选：A", "妙招：代入"]] }),
      question(auto, ["填空"], { answer: ["3", "妙招：估算"] })
    );
    expect(read(current, TRICKS)).toEqual([
      "question 1｜求值域", "*analysis｜妙招：先求定义域", "*analysis｜再看单调", "analysis｜完毕",
      "question 2｜选一个", "option｜A．1", "option｜B．2", "*answer｜故选：A", "*analysis｜妙招：代入",
      "question 3｜填空", "answer｜3", "*analysis｜妙招：估算"
    ]);
  });

  it("joins a solution left after its question, as words or as a question of its own", () => {
    const current = state(question(auto, ["求值域"]), p("妙招：先求定义域"), p("再看单调"), question(auto, ["求最值"]), question(none, ["妙招：配方"]), p(""), p("课后小结"));
    expect(read(current, TRICKS)).toEqual(["question 1｜求值域", "*analysis｜妙招：先求定义域", "*analysis｜再看单调", "question 2｜求最值", "*analysis｜妙招：配方", "paragraph｜课后小结"]);
  });

  it("sets titles, also one a question took in, and writes out what is no question", () => {
    const current = state(question(auto, ["计算"], { analysis: ["略", "专题二 图像", "看图回答"] }), question(fixed("3"), ["注意2 审题"]), question(fixed("4"), ["专题三 应用"]), p("专题四 复习"));
    expect(read(current, TRICKS)).toEqual(["question 1｜计算", "analysis｜略", "*heading｜专题二 图像", "*paragraph｜看图回答", "*ignore｜3．注意2 审题", "*heading｜4．专题三 应用", "*heading｜专题四 复习"]);
  });

  it("keeps steps of a solution in it when the marker is a number alone", () => {
    const current = state(question(auto, ["计算", "1）化简"], { analysis: ["1）去括号", "2）合并"] }));
    expect(read(current, rules(["question", "1）"]))).toEqual(["question 1｜计算", "*question｜1）化简", "analysis｜1）去括号", "analysis｜2）合并"]);
  });

  it("takes questions and titles out of words set as knowledge without a title, and leaves them in a frame that has one", () => {
    const untitled = state(box({ kind: "知识要点", label: "" }, p("函数的三要素"), p("巧练1 求值域"), p("妙招：先求定义域")));
    const lifted = apply(untitled, TRICKS);
    expect(Array.from({ length: lifted.doc.childCount }, (_, index) => lifted.doc.child(index).type.name)).toEqual(["box", "question"]);
    const parted = apply(state(box({ kind: "知识要点", label: "" }, p("函数的三要素"), p("专题二 图像"), p("看开口方向"))), TRICKS);
    expect(Array.from({ length: parted.doc.childCount }, (_, index) => parted.doc.child(index).type.name)).toEqual(["box", "heading", "box"]);
    expect(parted.doc.child(0).attrs.id).not.toBe(parted.doc.child(2).attrs.id);
    const titled = apply(state(box({ kind: "知识要点", label: "典型题" }, p("巧练1 求值域"), p("巧练2 求最值"))), TRICKS);
    expect(titled.doc.childCount).toBe(1);
    expect(titled.doc.child(0).childCount).toBe(2);
  });

  it("leaves a marker that is only a title over questions, and a document it says nothing about", () => {
    const current = state(heading("巧练1"), question(auto, ["计算"]));
    expect(chalkLeeRulesTransaction(current, TRICKS)).toBeNull();
    expect(chalkLeeRulesTransaction(current, rules())).toBeNull();
  });

  it("also makes questions of printed numbers left as words, with no marker written", () => {
    const current = state(question(auto, ["计算"]), p("2．选一个（　　）"), p("A．1　B．2　C．3　D．4"));
    expect(read(current, rules())).toEqual(["question 1｜计算", "*question 2｜选一个（　　）", "*option｜A．1", "*option｜B．2", "*option｜C．3", "*option｜D．4"]);
  });
});
