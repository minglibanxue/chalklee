import { describe, expect, it } from "vitest";
import { addRemovedQuestions, followRemovedQuestions, removedQuestionMatcher, restoreRemovedQuestions, sanitizeRemovedQuestions } from "./removedQuestions";

const copy = (relativePath: string, questionId: string, contentHash = "h1") => ({ relativePath, questionId, contentHash });

describe("questions taken out of the library", () => {
  it("knows a copy by its document, or by its content once the document moved", () => {
    const records = addRemovedQuestions([], [copy("初三/期中.chalklee", "q1"), { relativePath: "初三/新卷.chalklee", questionId: "q2" }], 5);
    const removed = removedQuestionMatcher(records);
    expect(removed(copy("初三/期中.chalklee", "q1", "changed"))).toBe(true);
    expect(removed(copy("期中（移动）.chalklee", "q1"))).toBe(true);
    expect(removed(copy("期中（移动）.chalklee", "q1", "h2"))).toBe(false);
    expect(removed(copy("初三/新卷.chalklee", "q2", "any"))).toBe(true);
    expect(removed(copy("初三/期中.chalklee", "q3"))).toBe(false);
    expect(addRemovedQuestions(records, [copy("初三/期中.chalklee", "q1", "h9")])).toBe(records);
  });

  it("puts a question back by any of its records", () => {
    const records = addRemovedQuestions([], [copy("a.chalklee", "q1"), copy("b.chalklee", "q2", "h2")]);
    expect(restoreRemovedQuestions(records, [copy("moved/a.chalklee", "q1")]).map(record => record.questionId)).toEqual(["q2"]);
    expect(restoreRemovedQuestions(records, [copy("b.chalklee", "q2", "other")]).map(record => record.questionId)).toEqual(["q1"]);
    expect(restoreRemovedQuestions(records, [copy("c.chalklee", "q3")])).toBe(records);
  });

  it("follows a moved document and an edited copy, and leaves a copied document's record where it is", () => {
    const records = addRemovedQuestions([], [copy("a.chalklee", "q1"), copy("b.chalklee", "q2", "h2")], 1);
    expect(followRemovedQuestions(records, [copy("a.chalklee", "q1"), copy("b.chalklee", "q2", "h2")])).toBeNull();
    const followed = followRemovedQuestions(records, [copy("folder/a.chalklee", "q1"), copy("b.chalklee", "q2", "edited")]);
    expect(followed).toEqual([
      { relativePath: "folder/a.chalklee", questionId: "q1", contentHash: "h1", removedAt: 1 },
      { relativePath: "b.chalklee", questionId: "q2", contentHash: "edited", removedAt: 1 }
    ]);
    // Duplicating the document keeps both: the original is still where its record says.
    expect(followRemovedQuestions(records, [copy("a.chalklee", "q1"), copy("a 副本.chalklee", "q1"), copy("b.chalklee", "q2", "h2")])).toBeNull();
    // A document that cannot be read at the moment drops nothing.
    expect(followRemovedQuestions(records, [])).toBeNull();
  });

  it("reads back only well-formed records, once each", () => {
    expect(sanitizeRemovedQuestions([
      { relativePath: "a.chalklee", questionId: "q1", contentHash: "h", removedAt: 3 },
      { relativePath: "a.chalklee", questionId: "q1", contentHash: "other" },
      { relativePath: "", questionId: "q2" }, { relativePath: "b.chalklee" }, null, "x",
      { relativePath: "b.chalklee", questionId: "q3", contentHash: 4, removedAt: "soon" }
    ])).toEqual([
      { relativePath: "a.chalklee", questionId: "q1", contentHash: "h", removedAt: 3 },
      { relativePath: "b.chalklee", questionId: "q3", removedAt: 0 }
    ]);
    expect(sanitizeRemovedQuestions({ items: [] })).toEqual([]);
  });
});
