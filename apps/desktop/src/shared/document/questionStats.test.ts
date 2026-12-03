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

  it("counts subquestions inside a question group", () => {
    const stats = chalkLeeQuestionStats({
      type: "doc",
      content: [{ type: "questionGroup", content: [{ type: "subQuestionList", content: [question(answer), question()] }] }]
    });
    expect(stats.total).toBe(2);
    expect(stats.withAnswer).toBe(1);
    expect(stats.withoutAnswer).toBe(1);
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

  it("lets a group's own answer cover its subquestions, and counts a group without subquestions as one", () => {
    const sub = (id: string, ...regions: unknown[]) => ({ type: "question", attrs: { id }, content: [stem, ...regions] });
    const stats = chalkLeeQuestionStats({ type: "doc", content: [
      { type: "questionGroup", attrs: { id: "reading" }, content: [{ type: "questionMaterial", content: [] }, { type: "subQuestionList", content: [sub("q1"), sub("q2", analysis)] }, answer] },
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
