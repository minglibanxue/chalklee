import { describe, expect, it } from "vitest";
import type { ChalkLeeSourceAnchor } from "@chalklee/format";
import { inSourceSight, sourceNodeAt, sourcePlaceOf, sourcePlacesByNode, sourceScrollMap, sourceScrollPairs, type SourceScrollPoint } from "./sourceLinks";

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

describe("scrolling the document and its original together", () => {
  const block = (doc: number, source: number, page: number, extra: Partial<SourceScrollPoint> = {}): SourceScrollPoint => ({ doc, source, page, boxed: true, answer: false, ...extra });

  it("goes by where each block starts on the original shown", () => {
    const places = sourcePlacesByNode([...anchors, { nodeId: "answer", sourceId: "joined_1", locator: { kind: "pdf", page: 1 } }], "original");
    expect(places.get("question")).toEqual({ nodeId: "question", sourceId: "original", page: 3 });
    expect(places.get("choiceA")?.box).toEqual([100, 130, 380, 30]);
    expect(places.has("answer")).toBe(false);
  });

  it("keeps level the blocks in the same order down both, leaving out answers gathered at the original's back and blocks moved", () => {
    const points = [block(100, 80, 1), block(300, 4100, 5, { answer: true }), block(500, 400, 1), block(700, 4200, 5, { answer: true }), block(900, 1200, 2), block(950, 300, 1)];
    expect(sourceScrollPairs(points)).toEqual([{ doc: 100, source: 80 }, { doc: 500, source: 400 }, { doc: 900, source: 1200 }]);
  });

  it("follows the answers of an answer file shown beside its paper", () => {
    expect(sourceScrollPairs([block(100, 50, 1, { answer: true }), block(800, 300, 1, { answer: true })])).toEqual([{ doc: 100, source: 50 }, { doc: 800, source: 300 }]);
  });

  it("puts a page's top level with its first block where only pages are known", () => {
    const points = [block(0, 0, 1, { boxed: false }), block(400, 0, 1, { boxed: false }), block(1200, 1000, 2, { boxed: false }), block(1300, 1000, 2, { boxed: false }), block(1500, 1150, 2)];
    // Page 2 also says where its blocks are, so its page-only block does not pull its top to the middle of the page.
    expect(sourceScrollPairs(points)).toEqual([{ doc: 0, source: 0 }, { doc: 1500, source: 1150 }]);
  });

  it("leaves a block where it is while it is in sight, a tall question too", () => {
    expect(inSourceSight(500, 560, 0, 800)).toBe(true);
    expect(inSourceSight(500, 1400, 0, 800)).toBe(true);
    expect(inSourceSight(700, 760, 0, 800)).toBe(false);
    expect(inSourceSight(-300, 400, 0, 800)).toBe(true);
    expect(inSourceSight(-300, 100, 0, 800)).toBe(false);
  });

  it("goes in proportion between blocks, at their pace beyond them, and back the same way", () => {
    const map = sourceScrollMap([{ doc: 200, source: 100 }, { doc: 1200, source: 600 }], 2000, 1500)!;
    expect(map.toSource(700)).toBe(350);
    expect(map.toDoc(350)).toBe(700);
    expect(map.toSource(0)).toBe(0);
    expect(map.toSource(2000)).toBe(1000);
    // Past the last block's pace, as answer pages after the questions, the original is only reached by scrolling it.
    expect(map.toDoc(1400)).toBe(2000);
    expect(sourceScrollMap([{ doc: 200, source: 100 }], 2000, 1500)).toBeNull();
  });
});
