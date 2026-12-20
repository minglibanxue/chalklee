import type { ChalkLeeDocument } from "@chalklee/format";
import { describe, expect, it } from "vitest";
import { importText } from "../../shared/conversion/importDocument";
import { placePartSolutions } from "./partSolutions";

let next = 0;
const id = () => `node_${++next}`;
type Line = string | object[];
const paragraph = (line: Line) => ({ type: "paragraph", attrs: { id: id() }, content: typeof line === "string" ? line ? [{ type: "text", text: line }] : [] : line });
const region = (type: string, lines: readonly Line[]) => ({ type, attrs: { id: id() }, content: lines.map(paragraph) });
interface Part { number?: string; answer?: Line[]; analysis?: Line[] }

/** A question with parts, and what is printed under all of them. */
function paper(answer: Line[], analysis: Line[], parts: Part[] = [{}, {}]) {
  const questions = parts.map((part, index) => ({ type: "question", attrs: { id: id(), kind: "solution", number: { mode: "fixed", label: part.number ?? `(${index + 1})` } },
    content: [region("questionStem", [`求第${index + 1}个数`]), ...part.answer ? [region("questionAnswer", part.answer)] : [], ...part.analysis ? [region("questionAnalysis", part.analysis)] : []] }));
  const group = { type: "questionGroup", attrs: { id: id(), kind: "solution", number: { mode: "fixed", label: "17" } }, content: [region("questionMaterial", ["已知两个数"]),
    { type: "subQuestionList", attrs: { id: id() }, content: questions }, ...answer.length ? [region("questionAnswer", answer)] : [], ...analysis.length ? [region("questionAnalysis", analysis)] : []] };
  const anchors: { nodeId: string }[] = [];
  const anchor = (node: any): void => { if (node.attrs?.id) anchors.push({ nodeId: node.attrs.id, sourceId: "original", locator: { kind: "pdf", page: 3 } } as never); node.content?.forEach(anchor); };
  anchor(group);
  return { content: { type: "doc", content: [group] }, provenance: { sources: [], anchors } } as unknown as ChalkLeeDocument;
}

/** Each part's answer and solution, and those of the whole question, line by line. */
function placed(document: ChalkLeeDocument) {
  placePartSolutions(document);
  const lines = (node: any, type: string) => node.content.find((item: any) => item.type === type)?.content.map((block: any) => importText(block));
  const group = document.content.content[0] as any;
  const both = (node: any) => ({ answer: lines(node, "questionAnswer"), analysis: lines(node, "questionAnalysis") });
  return { parts: group.content[1].content.map(both), whole: both(group) };
}

describe("the answers and solutions of a question's parts", () => {
  it("go to their parts by the numbers they open with, which are not written twice", () => {
    expect(placed(paper(["（1）3；", "(2) 见解析"], ["（1）先求第一个数.", "所以它是 3.", "（2）", "再求第二个数."]))).toEqual({
      parts: [{ answer: ["3；"], analysis: ["先求第一个数.", "所以它是 3."] }, { answer: ["见解析"], analysis: ["再求第二个数."] }], whole: {} });
  });

  it("are taken apart where they run on in one paragraph, formulas and all", () => {
    const math = { type: "mathInline", attrs: { latex: "\\sqrt{3}" } };
    expect(placed(paper([[{ type: "text", text: "（1）" }, math, { type: "text", text: "；（2）略" }]], []))).toEqual({
      parts: [{ answer: ["\\sqrt{3} ；"] }, { answer: ["略"] }], whole: {} });
  });

  it("are taken apart where only spaces, a picture or nothing parts them in an answer, where each part is there once", () => {
    const math = { type: "mathInline", attrs: { latex: "x" } }, three = [{}, {}, {}], text = (value: string) => ({ type: "text", text: value });
    expect(placed(paper(["(1) 较大 (2) 变红(3) ①. 羧基 ②. 1"], [], three))).toEqual({ parts: [{ answer: ["较大"] }, { answer: ["变红"] }, { answer: ["①. 羧基 ②. 1"] }], whole: {} });
    // Right after a formula, as after a picture.
    expect(placed(paper([[text("(1) "), math, text("(2) 5 "), text("(3) 略")]], [], three)).parts.map((part: any) => part.answer[0].trim())).toEqual(["x", "5", "略"]);
    // Only spaces before a number, after a formula: no text is left empty, which the document's format refuses.
    const spaced = paper([[text("(1) "), math, text("  (2) "), math, text(" "), text("(3) 略")]], [], three);
    expect(placed(spaced).parts.map((part: any) => part.answer[0].trim())).toEqual(["x", "x", "略"]);
    expect(JSON.stringify(spaced)).not.toContain('"text":""');
    // A solution's lines have numbers of their own, and so can an answer: one too many, one too few, or out of order.
    const whole = (answer: string[], analysis: string[] = []) => expect(placed(paper(answer, analysis)).parts).toEqual([{}, {}]);
    whole([], ["（1）先求 3 （2）再求 4"]);
    for (const line of ["(1) 3 (2) 4 (3) 5", "(1) 3 4", "(2) 3 (1) 4", "(1) 分情况 (1) 双数 (2) 单数"]) whole([line]);
    // Another part that is only spoken of is not where it begins.
    expect(placed(paper(["(1) 3 (2) 由(1)得 4，与(1)相同"], [])).parts).toEqual([{ answer: ["3"] }, { answer: ["由(1)得 4，与(1)相同"] }]);
  });

  it("begin with a number before a picture too, though the next words are “或”", () => {
    const text = (value: string) => ({ type: "text", text: value }), picture = (assetId: string) => ({ type: "imageInline", attrs: { id: id(), assetId } });
    const found = placed(paper([[text("(1) 较大 (2)  "), picture("a")], "(3) ①. 羧基 ②. 1", [text("( 4 ) "), picture("b"), text(" 或 "), picture("c")], "(5)", [picture("d")]], [], [{}, {}, {}, {}, {}]));
    expect(found.whole).toEqual({ answer: undefined, analysis: undefined });
    expect(found.parts.map((part: any) => part.answer.join("|").replace(/\s+/g, " ").trim())).toEqual(["较大", "", "①. 羧基 ②. 1", "或", ""]);
    // Without one, it still speaks of parts.
    expect(placed(paper(["（1）或（2）成立", "（2）3"], [])).parts.every((part: any) => !part.answer)).toBe(true);
  });

  it("go by the parts' names first, with what goes through the parts before them", () => {
    expect(placed(paper([], ["（1）用第一个条件；（2）用第二个条件.", "【小问1详解】", "由条件得 3.", "【小问2详解】", "（1）当它是双数时成立.", "（2）当它是单数时也成立."]))).toEqual({
      parts: [{ analysis: ["用第一个条件；", "【小问1详解】", "由条件得 3."] }, { analysis: ["用第二个条件.", "【小问2详解】", "（1）当它是双数时成立.", "（2）当它是单数时也成立."] }], whole: {} });
  });

  it("leave with the question what is about all of it", () => {
    expect(placed(paper([], ["先画出图来.", "【小问1详解】", "得 3.", "【小问2详解】", "得 4.", "【点睛】画图更清楚.", "多练习."]))).toEqual({
      parts: [{ analysis: ["【小问1详解】", "得 3."] }, { analysis: ["【小问2详解】", "得 4."] }], whole: { analysis: ["先画出图来.", "【点睛】画图更清楚.", "多练习."] } });
  });

  it("go from the first of them, given all, to the parts that have none, whether or not its own number was left out", () => {
    for (const given of ["(1) 8, 7 (2) 大于", "8, 7 (2) 大于"])
      expect(placed(paper([], [], [{ answer: [given] }, {}, { answer: ["50%"] }]))).toEqual({ parts: [{ answer: ["8, 7"] }, { answer: ["大于"] }, { answer: ["50%"] }], whole: {} });
    expect(placed(paper([], [], [{ analysis: ["先看图.", "【小问1详解】", "得 3.", "【小问2详解】", "得 4."] }, {}]))).toEqual({
      parts: [{ analysis: ["【小问1详解】", "得 3."] }, { analysis: ["【小问2详解】", "得 4."] }], whole: { analysis: ["先看图."] } });
    // From the question too, where only some parts have theirs.
    expect(placed(paper(["（1）3", "（2）4"], [], [{}, {}, { answer: ["5"] }]))).toEqual({ parts: [{ answer: ["3"] }, { answer: ["4"] }, { answer: ["5"] }], whole: {} });
    // Points of a part's own answer stay in it, as the next part has its own.
    const points = [{ answer: ["（1）双数；（2）单数"] }, { answer: ["4"] }];
    expect(placed(paper([], [], points)).parts).toEqual(points);
  });

  it("go to the question where several, given to the first part, cannot be told apart", () => {
    expect(placed(paper([], [], [{ answer: ["(1) 3 (2) 4 (2) 5"] }, {}]))).toEqual({ parts: [{}, {}], whole: { answer: ["(1) 3 (2) 4 (2) 5"] } });
    // Not where the parts before it have theirs: it would come before them.
    expect(placed(paper([], [], [{ answer: ["3"] }, { answer: ["(2) 3 (3) 4 (3) 5"] }, {}])).whole).toEqual({});
  });

  it("are written without their own number, which the paper writes", () => {
    expect(placed(paper([], [], [{ answer: ["（1）15 米"], analysis: ["(1)", "先画图."] }, { answer: ["（2）小球先落地"], analysis: ["（1）中已求出"] }]))).toEqual({
      parts: [{ answer: ["15 米"], analysis: ["先画图."] }, { answer: ["小球先落地"], analysis: ["（1）中已求出"] }], whole: {} });
  });

  it("stay where the numbers are not plainly the parts'", () => {
    const stay = (answer: Line[], analysis: Line[], parts?: Part[]) => {
      const document = paper(answer, analysis, parts), before = JSON.stringify(document);
      placePartSolutions(document);
      expect(JSON.stringify(document)).toBe(before);
    };
    // Cases further down in a solution, one number missing, one there twice, or in another order.
    stay([], ["分两种情况.", "（1）当它是双数时成立.", "（2）当它是单数时也成立."]);
    stay(["（1）3"], ["（1）得 3."]);
    stay(["（1）3", "（1）4", "（2）5"], ["（2）得 4.", "（1）得 3."]);
    stay([], ["【小问1详解】", "得 3."]);
    // A part spoken of, and not begun.
    stay([], ["（1）中已经求出 3.", "（2）中也可以这样求."]);
    stay([], ["（1）先求出 3，由（1）知它是单数；（2）的结论也成立."]);
    // Parts that are not numbered from one on, and only one.
    stay(["（1）3", "（2）4"], [], [{ number: "(2)" }, { number: "(3)" }]);
    stay(["（1）3"], [], [{}]);
  });

  it("are not put beside what a part already has, and each kind is placed by itself", () => {
    const document = paper(["（1）3", "（2）4"], ["（1）先求出 3.", "（2）再求出 4."], [{ analysis: ["已有解析"] }, {}]);
    expect(placed(document)).toEqual({
      parts: [{ answer: ["3"], analysis: ["已有解析"] }, { answer: ["4"] }], whole: { analysis: ["（1）先求出 3.", "（2）再求出 4."] } });
    // An answer stands before its solution, also before one that was there.
    expect((document.content.content[0] as any).content[1].content[0].content.map((item: any) => item.type)).toEqual(["questionStem", "questionAnswer", "questionAnalysis"]);
  });

  it("keep where they were printed, with an answer before its solution, and make none for a number alone", () => {
    const document = paper(["（1）", "（2）4"], ["（1）先求出 3；（2）再求出 4."]);
    const { parts } = placed(document);
    expect(parts).toEqual([{ analysis: ["先求出 3；"] }, { answer: ["4"], analysis: ["再求出 4."] }]);
    const second = (document.content.content[0] as any).content[1].content[1];
    expect(second.content.map((item: any) => item.type)).toEqual(["questionStem", "questionAnswer", "questionAnalysis"]);
    const ids: string[] = [], collect = (node: any): void => { if (node.attrs?.id) ids.push(node.attrs.id); node.content?.forEach(collect); };
    collect(document.content);
    expect(new Set(ids).size).toBe(ids.length);
    expect(document.provenance!.anchors!.map(anchor => anchor.nodeId).sort()).toEqual([...ids].sort());
  });
});
