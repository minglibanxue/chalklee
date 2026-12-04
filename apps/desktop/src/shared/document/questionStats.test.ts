import { describe, expect, it } from "vitest";
import { chalkLeeQuestionStats, nextQuestionAmong } from "./questionStats";

const stem = { type: "questionStem", content: [{ type: "paragraph", content: [{ type: "text", text: "题干" }] }] };
const answer = { type: "questionAnswer", content: [{ type: "paragraph", content: [{ type: "text", text: "B" }] }] };
const analysis = { type: "questionAnalysis", content: [{ type: "paragraph", content: [{ type: "text", text: "解析" }] }] };
const question = (...regions: unknown[]) => ({ type: "question", content: [stem, ...regions] });

describe("chalkLeeQuestionStats", () => {
  it("counts written answers and analyses, and leaves placeholders uncounted", () => {
    const stats = chalkLeeQuestionStats({
      type: "doc",
      content: [
        question(answer, analysis),
        question(analysis),
        question(answer),
        question({ type: "questionAnswer", content: [{ type: "paragraph", content: [] }] })
      ]
    });
    expect(stats).toMatchObject({ total: 4, withAnswer: 2, withAnalysis: 2, withoutAnswer: 2, withoutAnalysis: 2 });
  });

  it("counts a question with subquestions as one, with an answer or analysis anywhere in it", () => {
    const stats = chalkLeeQuestionStats({
      type: "doc",
      content: [
        { type: "questionGroup", attrs: { id: "g1" }, content: [{ type: "subQuestionList", content: [question(answer), question()] }] },
        { type: "questionGroup", attrs: { id: "g2" }, content: [{ type: "subQuestionList", content: [question(), question(analysis)] }, answer] },
        { type: "questionGroup", attrs: { id: "g3" }, content: [{ type: "subQuestionList", content: [question(), question()] }] }
      ]
    });
    expect(stats).toMatchObject({ total: 3, withAnswer: 2, ids: ["g1", "g2", "g3"], withoutAnswerIds: ["g3"], withoutAnalysisIds: ["g1", "g3"] });
  });

  it("finds a group's answers and analyses where the editor puts them, after its subquestions", () => {
    const sub = (id: string) => ({ type: "question", attrs: { id }, content: [stem] });
    const solution = (questionId: string, region: { type: string }) => ({ type: "questionSolution", attrs: { questionId, regionType: region.type }, content: [region] });
    const group = (id: string, mode: string, ...solutions: unknown[]) => ({ type: "questionGroup", attrs: { id, number: { mode } }, content: [
      { type: "questionMaterial", content: [] }, { type: "subQuestionList", content: [sub(`${id}_1`), sub(`${id}_2`)] }, ...solutions
    ] });
    const stats = chalkLeeQuestionStats({ type: "doc", content: [
      group("math", "auto", solution("math_1", answer)),
      group("reading", "continue", solution("reading_1", answer), solution("reading", analysis))
    ] });
    expect(stats).toMatchObject({
      total: 3, ids: ["math", "reading_1", "reading_2"],
      withoutAnswerIds: ["reading_2"], withoutAnalysisIds: ["math"]
    });
  });

  it("counts non-text regions such as formulas as written content", () => {
    const stats = chalkLeeQuestionStats({ type: "doc", content: [question({ type: "questionAnswer", content: [{ type: "blockMath", attrs: { latex: "x>3" } }] })] });
    expect(stats.withAnswer).toBe(1);
  });

  it("counts the same on a live ProseMirror node (NodeType object + Fragment children)", () => {
    // editor.state.doc exposes `type` as a NodeType ({ name }) and `content` as a
    // Fragment ({ content: Node[] }), not the plain JSON shape used above.
    const pm = (name: string, content: unknown[] = [], text?: string): Record<string, unknown> => ({
      type: { name },
      content: { content },
      ...(text === undefined ? {} : { text })
    });
    const p = (text: string) => pm("paragraph", [], text);
    const region = (name: string, text: string) => pm(name, [p(text)]);
    const doc = pm("doc", [
      pm("question", [pm("questionStem", [p("题干")]), region("questionAnswer", "B"), region("questionAnalysis", "解析")]),
      pm("question", [pm("questionStem", [p("题干")])])
    ]);
    expect(chalkLeeQuestionStats(doc)).toMatchObject({ total: 2, withAnswer: 1, withAnalysis: 1, withoutAnswer: 1, withoutAnalysis: 1 });
  });

  it("counts each subquestion that takes the paper's number, the group's own answer covering them, and a group without subquestions as one", () => {
    const sub = (id: string, ...regions: unknown[]) => ({ type: "question", attrs: { id }, content: [stem, ...regions] });
    const stats = chalkLeeQuestionStats({ type: "doc", content: [
      { type: "questionGroup", attrs: { id: "reading", number: { mode: "continue" } }, content: [{ type: "questionMaterial", content: [] }, { type: "subQuestionList", content: [sub("q1"), sub("q2", analysis)] }, answer] },
      { type: "questionGroup", attrs: { id: "cloze" }, content: [{ type: "questionMaterial", content: [] }, { type: "optionGroup", content: [] }] }
    ] });
    expect(stats).toMatchObject({ total: 3, withAnswer: 2, ids: ["q1", "q2", "cloze"], withoutAnswerIds: ["cloze"], withoutAnalysisIds: ["q1", "cloze"] });
  });

  it("goes on from the teacher's question to the next one without an answer, and round to the first", () => {
    const stats = chalkLeeQuestionStats({ type: "doc", content: ["a", "b", "c", "d"].map(id => ({ type: "question", attrs: { id }, content: id === "a" || id === "c" ? [stem] : [stem, answer] })) });
    expect(stats.withoutAnswerIds).toEqual(["a", "c"]);
    expect(nextQuestionAmong(stats, stats.withoutAnswerIds, null)).toBe("a");
    expect(nextQuestionAmong(stats, stats.withoutAnswerIds, "a")).toBe("c");
    expect(nextQuestionAmong(stats, stats.withoutAnswerIds, "b")).toBe("c");
    expect(nextQuestionAmong(stats, stats.withoutAnswerIds, "d")).toBe("a");
    expect(nextQuestionAmong(stats, [], "a")).toBeUndefined();
  });
});
