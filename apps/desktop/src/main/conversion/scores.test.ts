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
