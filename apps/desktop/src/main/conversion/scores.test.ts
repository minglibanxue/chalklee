import { expect, it } from "vitest";
import { applyImportScores } from "./scores";

it("applies printed section scores across page boundaries without inferring from totals or answers", () => {
  const p = (text: string): any => ({ type: "paragraph", attrs: {}, content: [{ type: "text", text }] });
  const q = (text: string, score?: number): any => ({ type: "question", attrs: { score }, content: [{ type: "questionStem", content: [p(text)] }, { type: "questionAnalysis", content: [p("……99分")] }] });
  const content = [p("一、选择题（每小题2.5分，共10分）"), q("第一题"), { type: "pageBreak", attrs: {} }, q("第二题"), p("二、解答题（共20分）"), q("（7分）计算"), q("无单独分值"), q("（8分）已有分值", 8)];
  applyImportScores({ content: { content } } as any);
  expect(content.filter(n => n.type === "question").map(n => n.attrs.score)).toEqual([2.5, 2.5, 7, undefined, 8]);
});

it("gives a section's points to each question of a passage without a number, and to a numbered group itself", () => {
  const paragraph = (text: string) => ({ type: "paragraph", attrs: { id: text }, content: [{ type: "text", text }] });
  const question = (label: string, stem = "题干") => ({ type: "question", attrs: { id: label, number: { mode: "fixed", label } }, content: [{ type: "questionStem", attrs: {}, content: [paragraph(stem)] }] });
  const group = (number: object, ...questions: object[]) => ({ type: "questionGroup", attrs: { id: "group", number }, content: [
    { type: "questionMaterial", attrs: {}, content: [paragraph("材料")] }, { type: "subQuestionList", attrs: {}, content: questions }] });
  const content: any[] = [{ ...paragraph("一、单项选择题：共23题，每题2分，共46分。"), type: "heading" }, group({ mode: "continue" }, question("1"), question("2", "（3分）题干")), question("3"),
    group({ mode: "fixed", label: "4" }, question("(1)"))];
  applyImportScores({ content: { content } } as any);
  expect(content.slice(1).map(node => [node.attrs.score, ...(node.content[1]?.content ?? []).map((child: any) => child.attrs.score)])).toEqual([[undefined, 2, 3], [2], [2, undefined]]);
});

it("reads a score printed at the end of a question's words, and gives each blank its points where the section's total agrees", () => {
  const p = (...content: any[]): any => ({ type: "paragraph", attrs: {}, content: content.map(part => typeof part === "string" ? { type: "text", text: part } : { type: "mathInline", attrs: { latex: part.latex } }) });
  const q = (label: string, ...stem: any[]): any => ({ type: "question", attrs: { number: { mode: "fixed", label } }, content: [{ type: "questionStem", attrs: {}, content: stem }, { type: "questionAnswer", attrs: {}, content: [p("( )")] }] });
  const sub = (label: string, text: string) => ({ ...q(label, p(text)), attrs: { number: { mode: "fixed", label } } });
  const group = (label: string, material: string, ...questions: any[]): any => ({ type: "questionGroup", attrs: { number: { mode: "fixed", label } }, content: [{ type: "questionMaterial", attrs: {}, content: [p(material)] }, { type: "subQuestionList", attrs: {}, content: questions }] });
  const blanks = [
    { ...p("一、填空。(第3题4分，其余每空1分，共9分)"), type: "heading" },
    q("1", p("0.618的计数单位是( )，它含有（ ）个这样的计数单位。")),
    q("2", p("在○里填上“>”“<”或“=”。"), p({ latex: "0.56 \\bigcirc 0.65" }), p({ latex: "\\frac{3}{7} \\div 2 = (\\quad)" }), p("____")),
    q("3", p("在□里填上合适的数。"), p({ latex: "237 = 100 \\times \\square + 37" }))
  ];
  const worked = [{ ...p("二、计算。(共20分)"), type: "heading" }, q("4", p("直接写出得数。(8分)")), group("5", "张叔叔每小时骑行 17.5 千米。", sub("(1)", "骑行 1.2 小时，骑行了多少千米? (3 分)"), sub("(2)", "骑行半小时呢？")),
    q("6", p("(1) 算一算。(2分)"), p("(2) 再算一算。(3分)"))];
  const content = [...blanks, ...worked];
  applyImportScores({ content: { content } } as any);
  const scores = (node: any) => [node.attrs.score, ...(node.content.find((region: any) => region.type === "subQuestionList")?.content ?? []).map((child: any) => child.attrs.score)];
  // 2 + 3 + 4 = 9: words' "○" and "□" say where to write, and the answer's "( )" is no blank of the question.
  expect(content.filter(node => node.type !== "heading").map(scores)).toEqual([[2], [3], [4], [8], [undefined, 3, undefined], [undefined]]);

  // Blanks that do not come to the printed total give no points; the question named in the title keeps its own.
  const wrong = [{ ...p("一、填空。(第3题4分，其余每空1分，共10分)"), type: "heading" }, q("1", p("( )和( )")), q("3", p("在□里填上合适的数。"))];
  applyImportScores({ content: { content: wrong } } as any);
  expect(wrong.slice(1).map((node: any) => node.attrs.score)).toEqual([undefined, 4]);
});
