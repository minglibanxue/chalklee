import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";

const runImportAgent = vi.hoisted(() => vi.fn());
vi.mock("./model", () => ({ runImportAgent }));

const { applyAnswers, fillAnswers, unansweredQuestions } = await import("./answerFilling");

const paragraph = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const question = (id: string, stem: string, extra: unknown[] = [], kind = "choice") => ({
  type: "question", attrs: { id, kind, number: { mode: "auto" } },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, stem)] }, ...extra]
});
const answer = (id: string, text: string) => ({ type: "questionAnswer", attrs: { id: `${id}_answer` }, content: [paragraph(`${id}_a`, text)] });
function paper(): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument("期中");
  document.content.content = [
    question("q1", "1+1=?", [{ type: "optionGroup", attrs: { id: "q1_options" }, content: [
      { type: "option", attrs: { id: "q1_a", label: "A" }, content: [paragraph("q1_ap", "1")] },
      { type: "option", attrs: { id: "q1_b", label: "B" }, content: [paragraph("q1_bp", "2")] }
    ] }]),
    question("q2", "原卷有答案的题", [answer("q2", "C")]),
    question("q3", "写一篇作文", [], "writing"),
    { type: "questionGroup", attrs: { id: "g1", kind: "composite", number: { mode: "auto" } }, content: [
      { type: "questionMaterial", attrs: { id: "g1_material" }, content: [paragraph("g1_p", "已知函数 f(x)=x^2")] },
      { type: "subQuestionList", attrs: { id: "g1_subs" }, content: [question("s1", "求 f(2)", [], "free-response"), question("s2", "求 f(3)", [], "free-response")] }
    ] }
  ] as ChalkLeeDocument["content"]["content"];
  return document;
}
const regions = (document: ChalkLeeDocument, id: string): any[] => {
  let found: any;
  const visit = (node: any) => { if (node.attrs?.id === id) found = node; node.content?.forEach(visit); };
  document.content.content.forEach(visit);
  return found.content.filter((part: any) => part.type === "questionAnswer" || part.type === "questionAnalysis");
};

afterEach(() => runImportAgent.mockReset());

describe("answers the teacher asked for", () => {
  it("lists only questions without answers, keeping a group's material together, and leaves compositions", () => {
    const units = unansweredQuestions(paper(), false);
    expect(units.map(unit => unit.targets.map(item => [item.key, item.id, item.needs]))).toEqual([
      [["q1", "q1", ["answer"]]], [["q2", "s1", ["answer"]], ["q3", "s2", ["answer"]]]
    ]);
    expect(units[0].targets[0].text).toBe("1+1=?\nA. 1\nB. 2");
    expect(units[1].material).toContain("已知函数");
    // Asking for analyses too also reaches the question whose original has only the answer.
    expect(unansweredQuestions(paper(), true).flatMap(unit => unit.targets.map(item => item.id))).toEqual(["q1", "q2", "s1", "s2"]);
  });

  it("writes answers marked as ChalkLee AI's, never over the original's, and leaves out ones the paper cannot show", () => {
    const document = paper();
    const result = applyAnswers(document, true, [
      { key: "q1", answer: "B", analysis: "$1+1=2$" },
      { key: "q2", answer: "D", analysis: "原卷答案为 C" },
      { key: "q3", answer: "所以 $f(2)=4$ 。" },
      { key: "q4", answer: "$\\frac{1}{$" },
      { key: "q9", answer: "A" }
    ]);
    expect(result).toEqual({ answered: 3, skipped: 1, updatedQuestionIds: ["q1", "q2", "s1"], updatedTopQuestionIds: ["q1", "q2", "g1"] });
    expect(regions(document, "q1").map(part => [part.type, part.attrs.origin])).toEqual([["questionAnswer", "ai"], ["questionAnalysis", "ai"]]);
    // The original's answer stays as it was; only the missing analysis is ChalkLee AI's.
    expect(regions(document, "q2").map(part => [part.type, part.attrs.origin, part.content[0].content[0].text])).toEqual([["questionAnswer", undefined, "C"], ["questionAnalysis", "ai", "原卷答案为 C"]]);
    expect(regions(document, "s1")[0].content[0].content).toEqual([{ type: "text", text: "所以" }, { type: "mathInline", attrs: { latex: "f(2)=4" } }, { type: "text", text: "。" }]);
    expect(regions(document, "s2")).toEqual([]);
  });

  it("asks the model with thought, leaves out questions it is unsure of, and survives a failed call", async () => {
    runImportAgent.mockImplementation(async (credentials, input) => {
      expect(credentials.reasoningEffort).toBe("high");
      const ids = JSON.parse(input).questions.flatMap((unit: any) => unit.items.map((item: any) => item.id));
      return JSON.stringify({ answers: ids.filter((id: string) => id !== "q1").map((id: string) => ({ id, answer: "4" })) });
    });
    const document = paper();
    const result = await fillAnswers(document, false, { baseUrl: "", model: "m", apiKey: "k" }, new AbortController().signal);
    expect(result).toMatchObject({ answered: 2, skipped: 1 });
    expect(regions(document, "q1")).toEqual([]);
    expect(regions(document, "s2")[0].attrs.origin).toBe("ai");

    runImportAgent.mockRejectedValue(new Error("连接中断"));
    const untouched = paper();
    expect(await fillAnswers(untouched, false, { baseUrl: "", model: "m", apiKey: "k" }, new AbortController().signal)).toMatchObject({ answered: 0, skipped: 3 });
    expect(untouched.content).toEqual(paper().content);
  });

  it("supports questionIds filtering, analysis-only mode with existingAnswer context, progress and partial keep on abort", async () => {
    const doc = paper();
    // Analysis-only restricted to q2 (which already has answer "C"): passes existingAnswer and writes only analysis.
    let sentPayload: any;
    runImportAgent.mockImplementationOnce(async (_cred, input) => {
      sentPayload = JSON.parse(input);
      return JSON.stringify({ answers: [{ id: "q1", answer: "不应该改答案", analysis: "因为原答案是 C" }] });
    });
    const progress: Array<{ processed: number; total: number }> = [];
    const onlyAnalysis = await fillAnswers(doc, "analysis", { baseUrl: "", model: "m", apiKey: "k" }, new AbortController().signal, undefined, {
      questionIds: new Set(["q2"]),
      onProgress: step => progress.push(step)
    });
    expect(onlyAnalysis).toMatchObject({ answered: 1, skipped: 0, updatedTopQuestionIds: ["q2"] });
    expect(progress).toEqual([{ processed: 1, total: 1 }]);
    expect(sentPayload.questions[0].items[0]).toMatchObject({ existingAnswer: "C", needs: ["analysis"] });
    expect(regions(doc, "q2").map(part => [part.type, part.attrs.origin, part.content[0].content[0].text])).toEqual([
      ["questionAnswer", undefined, "C"],
      ["questionAnalysis", "ai", "因为原答案是 C"]
    ]);

    // Partial results kept when aborted mid-run with keepPartialOnAbort: true.
    const big = createEmptyChalkLeeDocument("多题");
    big.content.content = Array.from({ length: 12 }, (_, index) => question(`n${index + 1}`, `第 ${index + 1} 题`)) as ChalkLeeDocument["content"]["content"];
    const controller = new AbortController();
    let calls = 0;
    runImportAgent.mockImplementation(async (_cred, input) => {
      calls++;
      if (calls === 3) controller.abort();
      const ids = JSON.parse(input).questions.flatMap((unit: any) => unit.items.map((item: any) => item.id));
      return JSON.stringify({ answers: ids.map((id: string) => ({ id, answer: "A" })) });
    });
    const partial = await fillAnswers(big, "answer", { baseUrl: "", model: "m", apiKey: "k" }, controller.signal, undefined, { keepPartialOnAbort: true });
    expect(partial.aborted).toBe(true);
    expect(partial.answered).toBe(9);
    expect(partial.skipped).toBe(3);
  });
});
