import { describe, expect, it } from "vitest";
import { addPicked, knowledgePickKey, pickItemKey, pickKey, pickRange, removePicked, togglePicked, type PickedItem, type PickedKnowledge, type PickedQuestion } from "./questionPicks";

const question = (questionId: string, path = "/w/期中.chalklee"): PickedQuestion => ({ path, questionId, label: null, document: "期中" });
const knowledge = (knowledgeId: string, path = "/w/讲义.chalklee"): PickedKnowledge => ({
  kind: "knowledge", path, relativePath: path.replace(/^\/w\//, ""), questionId: knowledgeId, label: knowledgeId, document: "讲义", contentHash: "h1"
});
const ids = (picks: readonly PickedItem[]) => picks.map(item => item.questionId);

describe("question picks", () => {
  it("keeps the order questions were ticked in, so a new paper follows it", () => {
    let picks = togglePicked([], question("q5"));
    picks = togglePicked(picks, question("q2"));
    picks = togglePicked(picks, question("q9"));
    expect(ids(picks)).toEqual(["q5", "q2", "q9"]);
    expect(ids(togglePicked(picks, question("q2")))).toEqual(["q5", "q9"]);
  });

  it("tells the same question in two papers apart", () => {
    const picks = addPicked([question("q1")], [question("q1"), question("q1", "/w/月考.chalklee")]);
    expect(picks.map(item => pickKey(item.path, item.questionId))).toEqual([pickKey("/w/期中.chalklee", "q1"), pickKey("/w/月考.chalklee", "q1")]);
    expect(ids(removePicked(picks, new Set([pickKey("/w/月考.chalklee", "q1")])))).toEqual(["q1"]);
  });

  it("keeps knowledge and questions distinct in one ordered staging list", () => {
    let picks: PickedItem[] = togglePicked([], knowledge("k1"));
    picks = addPicked(picks, [question("q1"), knowledge("k1"), knowledge("k2")]);
    expect(picks.map(pickItemKey)).toEqual([
      knowledgePickKey("/w/讲义.chalklee", "k1"),
      pickKey("/w/期中.chalklee", "q1"),
      knowledgePickKey("/w/讲义.chalklee", "k2")
    ]);
    expect(ids(removePicked(picks, new Set([knowledgePickKey("/w/讲义.chalklee", "k1")])))).toEqual(["q1", "k2"]);
  });

  it("ticks a Shift range in the order shown, whichever way it runs, and only from a question ticked in the same list", () => {
    const shown = ["a", "b", "c", "d", "e"];
    expect(pickRange(shown, item => item, "b", "d")).toEqual(["b", "c", "d"]);
    expect(pickRange(shown, item => item, "d", "b")).toEqual(["b", "c", "d"]);
    expect(pickRange(shown, item => item, null, "d")).toBeNull();
    expect(pickRange(shown, item => item, "elsewhere", "d")).toBeNull();
    // Questions already ticked keep their place; the rest of the range follows.
    expect(ids(addPicked([question("c"), question("x")], ["b", "c", "d"].map(id => question(id))))).toEqual(["c", "x", "b", "d"]);
  });
});
