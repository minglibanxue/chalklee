import { describe, expect, it } from "vitest";
import type { ChalkLeeSourceAnchor } from "@chalklee/format";
import { sourceNodeAt, sourcePlaceOf } from "./sourceLinks";

const at = (nodeId: string, page: number, box?: [number, number, number, number]): ChalkLeeSourceAnchor => ({ nodeId, sourceId: "original", locator: { kind: "pdf", page, ...(box ? { box } : {}) } });
const anchors = [at("question", 3), at("question", 4), at("stem", 3, [100, 700, 800, 60]), at("tail", 4, [100, 80, 800, 40]), at("choiceA", 4, [100, 130, 380, 30]), at("choiceB", 4, [520, 130, 380, 30]), at("next", 4, [100, 300, 800, 60])];
const order = ["question", "stem", "tail", "choiceA", "choiceB", "next"];

describe("the original's place of the block the caret is in", () => {
  it("is the innermost block's own place, before its question's pages", () => {
    expect(sourcePlaceOf(anchors, ["choiceB", "question"])).toEqual({ nodeId: "choiceB", sourceId: "original", page: 4, box: [520, 130, 380, 30] });
    expect(sourcePlaceOf(anchors, ["somethingNew", "question"])).toEqual({ nodeId: "question", sourceId: "original", page: 3 });
    expect(sourcePlaceOf(anchors, ["somethingNew"])).toBeUndefined();
  });
});

describe("the block printed at a point of the original", () => {
  it("is the smallest place that holds the point", () => {
    expect(sourceNodeAt(anchors, { page: 4, x: 600, y: 140 }, order)?.nodeId).toBe("choiceB");
    expect(sourceNodeAt(anchors, { page: 3, x: 500, y: 720 }, order)?.nodeId).toBe("stem");
  });

  it("is the one on the nearest line between blocks, and leaves out blocks no longer in the document", () => {
    expect(sourceNodeAt(anchors, { page: 4, x: 950, y: 135 }, order)?.nodeId).toBe("choiceB");
    expect(sourceNodeAt(anchors, { page: 4, x: 500, y: 250 }, order)?.nodeId).toBe("next");
    expect(sourceNodeAt(anchors, { page: 4, x: 500, y: 250 }, order.filter(id => id !== "next"))?.nodeId).toBe("choiceA");
  });

  it("is one printed on the original shown, of the paper and the answer file converted with it", () => {
    const answer = { nodeId: "answer", sourceId: "joined_1", locator: { kind: "pdf" as const, page: 4, box: [100, 130, 800, 30] as [number, number, number, number] } };
    expect(sourceNodeAt([...anchors, answer], { page: 4, x: 600, y: 140 }, [...order, "answer"], "joined_1")?.nodeId).toBe("answer");
    expect(sourceNodeAt([...anchors, answer], { page: 4, x: 600, y: 140 }, [...order, "answer"], "original")?.nodeId).toBe("choiceB");
    expect(sourcePlaceOf([answer], ["answer"])?.sourceId).toBe("joined_1");
  });

  it("is the page's first block in the document where only pages are known", () => {
    const pagesOnly = [at("q1", 7), at("p1", 7), at("q2", 7)];
    expect(sourceNodeAt(pagesOnly, { page: 7, x: 500, y: 900 }, ["q1", "p1", "q2"])?.nodeId).toBe("q1");
    expect(sourceNodeAt(pagesOnly, { page: 8, x: 500, y: 500 }, ["q1", "p1", "q2"])).toBeUndefined();
  });
});
