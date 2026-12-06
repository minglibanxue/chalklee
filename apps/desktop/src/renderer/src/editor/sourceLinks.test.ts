import { describe, expect, it } from "vitest";
import type { ChalkLeeSourceAnchor } from "@chalklee/format";
import { Schema } from "@tiptap/pm/model";
import { inSourceSight, missingQuestionArea, questionParts, sourceFocus, sourceInsertionAfter, sourceNodeAt, sourceNodesWithin, sourcePlaceOf, sourcePlacesByNode, sourceQuestionRegion, sourceScrollMap, sourceScrollPairs, type SourceScrollPoint } from "./sourceLinks";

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

describe("the blocks printed in an area framed on the original", () => {
  it("takes the blocks mostly inside it, over each page it covers, and not one it only grazes", () => {
    // Page 4 from just above the tail to just below choice B, and the top of page 5.
    const found = sourceNodesWithin([...anchors, at("over", 5, [100, 40, 800, 60])], [{ page: 4, box: [90, 70, 820, 100] }, { page: 5, box: [0, 0, 1000, 120] }]);
    expect(found).toEqual({ ids: ["tail", "choiceA", "choiceB", "over"], unplaced: false });
    expect(sourceNodesWithin(anchors, [{ page: 4, box: [90, 70, 820, 70] }]).ids).toEqual(["tail"]);
  });

  it("tells where the conversion knew no places on a framed page, but not where the frame only missed them", () => {
    expect(sourceNodesWithin([...anchors, at("scan", 6)], [{ page: 6, box: [0, 0, 1000, 500] }])).toEqual({ ids: [], unplaced: true });
    expect(sourceNodesWithin(anchors, [{ page: 3, box: [0, 0, 1000, 500] }])).toEqual({ ids: [], unplaced: false });
    // Only its picture cut, of all a page holds, says where it is printed: what a frame holds is still not known.
    const lines = ["l1", "l2", "l3", "l4", "l5"].map(id => at(id, 7));
    expect(sourceNodesWithin([...lines, at("figure", 7, [300, 600, 300, 200])], [{ page: 7, box: [0, 0, 1000, 500] }]).unplaced).toBe(true);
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

describe("the area of a question on a PDF original", () => {
  // As a paper's text layer places them: a stem cut short where its formulas are drawn, options it does not find, and
  // answers printed on a page at the back, each under a label of its own that is not in the document.
  const paper = [
    at("q1", 1), at("q1-stem", 1, [91, 98, 128, 12]), at("q1-a", 1), at("q1-b", 1), at("q1-key", 6, [91, 116, 82, 12]),
    at("q2-stem", 1, [91, 160, 813, 14]), at("q2-figure", 1, [91, 218, 190, 117]),
    at("q2-a", 1, [120, 344, 118, 14]), at("q2-b", 1, [528, 344, 118, 14]), at("q2-c", 1, [119, 372, 154, 14]), at("q2-d", 1, [529, 372, 154, 14]),
    at("q2-key", 6, [91, 171, 82, 12]), at("q2-why", 6), at("q3-stem", 1, [91, 401, 548, 15]), at("q3-key", 6, [91, 260, 82, 12])
  ];
  const question = (...ids: string[]) => ({ ids, answer: false }), answer = (...ids: string[]) => ({ ids, answer: true });

  it("runs as wide as its column and down to the next question, over options, figures and lines it does not know the place of", () => {
    expect(sourceQuestionRegion(paper, question("q1", "q1-stem", "q1-a", "q1-b"), "original")).toEqual({ parts: [{ page: 1, box: [91, 98, 813, 56] }], several: false });
    expect(sourceQuestionRegion(paper, question("q2-stem", "q2-figure", "q2-a", "q2-b", "q2-c", "q2-d"), "original")).toEqual({ parts: [{ page: 1, box: [91, 160, 813, 235] }], several: true });
  });

  it("of an answer printed at the back, is that answer, short of the next one's label, and down to the next where more of it is printed", () => {
    expect(sourceQuestionRegion(paper, answer("q1-key"), "original")).toEqual({ parts: [{ page: 6, box: [91, 116, 82, 12] }], several: false });
    expect(sourceQuestionRegion(paper, answer("q2-key", "q2-why"), "original")).toEqual({ parts: [{ page: 6, box: [91, 171, 82, 83] }], several: false });
  });

  it("is in a part for each column and page it runs over, down to where the text ends where it goes on, and none where nothing says where on its page", () => {
    const columns = [
      at("lowest", 1, [60, 900, 400, 40]), at("before", 2, [60, 700, 400, 40]), at("stem", 2, [60, 850, 400, 20]),
      at("options", 2, [540, 60, 400, 30]), at("after", 2, [540, 200, 400, 40]), at("end", 3, [60, 40, 400, 30])
    ];
    // The stem's second line is not in its box: the column below it is the question's, as it goes on in the next.
    expect(sourceQuestionRegion(columns, question("stem", "options", "end"), "original")?.parts).toEqual([
      { page: 2, box: [60, 850, 400, 90] }, { page: 2, box: [540, 60, 400, 134] }, { page: 3, box: [60, 40, 400, 30] }
    ]);
    expect(sourceQuestionRegion(columns, question("stem"), "original")?.parts).toEqual([{ page: 2, box: [60, 850, 400, 20] }]);
    expect(sourceQuestionRegion(paper, question("q1", "q1-a"), "original")).toBeUndefined();
    expect(sourceQuestionRegion(paper, question("q1-stem"), "joined_1")).toBeUndefined();
  });

  it("is turned to where only the page of the block is known", () => {
    const region = sourceQuestionRegion(paper, question("q1-stem", "q1-a"), "original");
    expect(sourceFocus({ page: 1, region })).toEqual({ page: 1, box: [91, 98, 813, 56] });
    expect(sourceFocus({ page: 1, box: [1, 2, 3, 4], region })).toEqual({ page: 1, box: [1, 2, 3, 4] });
    expect(sourceFocus({ page: 5 })).toEqual({ page: 5 });
  });
});

describe("the parts of questions a place is in", () => {
  const schema = new Schema({ nodes: {
    doc: { content: "block+" },
    text: { group: "inline" },
    ...Object.fromEntries(["question", "questionGroup", "questionStem", "questionMaterial", "optionGroup", "option", "subQuestionList", "questionAnswer", "questionAnalysis"].map(name => [name, { group: "block", content: "block+", attrs: { id: { default: null } } }])),
    paragraph: { group: "block", content: "inline*", attrs: { id: { default: null } } }
  } });
  const node = (type: string, id: string, ...content: ReturnType<typeof schema.node>[]) => schema.node(type, { id }, content);
  const words = (id: string) => schema.node("paragraph", { id }, [schema.text(id)]);
  const doc = schema.node("doc", null, [
    words("title"),
    node("questionGroup", "g", node("questionMaterial", "gm", words("passage")), node("subQuestionList", "gl",
      node("question", "s1", node("questionStem", "s1s", words("ask")), node("optionGroup", "s1o", node("option", "s1a", words("choice"))), node("questionAnswer", "s1k", words("key")))),
    node("questionAnalysis", "ga", words("why")))
  ]);
  const inside = (id: string) => {
    let found = -1;
    doc.descendants((child, position) => { if (child.attrs.id === id) found = position + 1; return found < 0; });
    return found;
  };

  const group = { ids: ["g", "gm", "passage", "gl", "s1", "s1s", "ask", "s1o", "s1a", "choice"], answer: false };

  it("are the sub-question without its answer, then its group without answers", () => {
    expect(questionParts(doc, inside("choice"))).toEqual([{ ids: ["s1", "s1s", "ask", "s1o", "s1a", "choice"], answer: false }, group]);
  });

  it("are the answer alone first, in an answer", () => {
    expect(questionParts(doc, inside("key"))[0]).toEqual({ ids: ["s1k", "key"], answer: true });
    expect(questionParts(doc, inside("why"))).toEqual([{ ids: ["ga", "why"], answer: true }, group]);
  });

  it("start with a question picked whole, and are none outside questions", () => {
    let question = -1;
    doc.descendants((child, position) => { if (child.attrs.id === "s1") question = position; return question < 0; });
    expect(questionParts(doc, question, doc.nodeAt(question))[0].ids[0]).toBe("s1");
    expect(questionParts(doc, inside("title"))).toEqual([]);
  });
});

describe("where something framed on the original but missing from the document goes", () => {
  // Two columns on page 2: question 5 at the top left, 6 below it; question 8 at the top right. Question 7, printed
  // below 6, did not come through.
  const placed = [at("title", 1, [100, 50, 800, 40]), at("q5", 2), at("q5-stem", 2, [60, 80, 420, 100]), at("q6-stem", 2, [60, 300, 420, 120]), at("q8-stem", 2, [520, 80, 420, 100]), at("q9-stem", 3, [60, 80, 420, 100])];
  const blocks = [["title"], ["q5", "q5-stem"], ["q6", "q6-stem"], ["q8", "q8-stem"], ["q9", "q9-stem"], ["added"]];
  it("follows the last block printed before it, column by column", () => {
    expect(sourceInsertionAfter(blocks, placed, [{ page: 2, box: [60, 460, 420, 150] }])).toBe(2);
    // Framed at the top of the right column: after everything in the left one.
    expect(sourceInsertionAfter(blocks, placed, [{ page: 2, box: [520, 20, 420, 50] }])).toBe(2);
    expect(sourceInsertionAfter(blocks, placed, [{ page: 1, box: [100, 10, 800, 30] }])).toBe(-1);
  });
  it("is unknown where the conversion kept only the pages of the framed page's blocks", () => {
    expect(sourceInsertionAfter(blocks, [at("q5", 2), at("q6", 2)], [{ page: 2, box: [60, 460, 420, 150] }])).toBeUndefined();
    // A page with nothing of the document on it follows what was printed before it.
    expect(sourceInsertionAfter(blocks, placed, [{ page: 4, box: [60, 80, 420, 100] }])).toBe(4);
  });
});


describe("where a question not converted is printed", () => {
  const anchor = (nodeId: string, page: number, box: [number, number, number, number]): ChalkLeeSourceAnchor => ({ nodeId, sourceId: "original", locator: { kind: "pdf", page, box } }) as ChalkLeeSourceAnchor;
  const questions = [{ number: "25", ids: ["q25a", "q25b"] }, { number: "27", ids: ["q27a", "q27b"] }];

  it("is between the end of the question before it and the start of the one after", () => {
    const anchors = [anchor("q25a", 6, [80, 60, 840, 40]), anchor("q25b", 6, [80, 110, 120, 20]), anchor("q27a", 6, [80, 560, 700, 20]), anchor("q27b", 6, [80, 590, 840, 20])];
    expect(missingQuestionArea(anchors, questions, "26", "original")).toEqual({ page: 6, box: [80, 130, 840, 430] });
  });

  it("runs to the foot of the page where the next question starts on a later page", () => {
    const anchors = [anchor("q25b", 5, [80, 400, 300, 20]), anchor("q27a", 6, [80, 60, 700, 20])];
    expect(missingQuestionArea(anchors, questions, "26", "original")).toEqual({ page: 5, box: [80, 420, 300, 510] });
  });

  it("is at the top of the next page where the question before ends at the foot of its page", () => {
    const anchors = [anchor("q25b", 5, [80, 900, 300, 20]), anchor("q27a", 6, [80, 500, 700, 20])];
    expect(missingQuestionArea(anchors, questions, "26", "original")).toEqual({ page: 6, box: [80, 40, 700, 460] });
  });

  it("is across the page where the questions beside it say only their page, as on a scan", () => {
    const anchors = [anchor("q24fig", 5, [541, 552, 260, 152]), { nodeId: "q25b", sourceId: "original", locator: { kind: "pdf", page: 5 } } as ChalkLeeSourceAnchor,
      { nodeId: "q27a", sourceId: "original", locator: { kind: "pdf", page: 6 } } as ChalkLeeSourceAnchor, anchor("q27b", 6, [56, 694, 312, 175])];
    // Not from the figure of question 24, the last that says where on its page before it.
    expect(missingQuestionArea(anchors, [{ number: "24", ids: ["q24fig"] }, ...questions], "26", "original")).toEqual({ page: 6, box: [30, 40, 940, 890] });
  });

  it("is not known where neither neighbour says where it is printed", () => {
    expect(missingQuestionArea([anchor("q25a", 6, [80, 60, 840, 40])], questions, "26", "answers")).toBeUndefined();
  });
});
