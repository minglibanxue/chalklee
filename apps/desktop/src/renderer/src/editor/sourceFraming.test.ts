import { getSchema, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { ChalkLeeSourceAnchor } from "@chalklee/format";
import { describe, expect, it } from "vitest";
import type { SourceQuestionFrame } from "../viewers/types";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { documentFrameReplacement, figureInsertionPosition, heldReplacement, joinedReplacement, selectionReplacement, sourceFigureFrames, sourceFramePlaces, sourceFramePlacement, sourceFrameReplacement, sourceFrameSpan, sourceMissingQuestion, sourceReplaceTarget, unplacedFigures } from "./sourceFraming";
import { questionPartOf, sourceInsertionAfter, sourceQuestionRegion, withFigurePlaces } from "./sourceLinks";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ...chalkLeeStructuralExtensions
]);
const text = (value: string): JSONContent => ({ type: "text", text: value });
const paragraph = (id: string, ...content: JSONContent[]): JSONContent => ({ type: "paragraph", attrs: { id }, content });
const picture = (id: string): JSONContent => ({ type: "imageInline", attrs: { id, assetId: id, widthPt: 90 } });
const question = (id: string, number: string, ...stem: JSONContent[]): JSONContent => ({
  type: "question", attrs: { id, number: { mode: "fixed", label: number } },
  content: [{ type: "questionStem", attrs: { id: `${id}-stem` }, content: [paragraph(`${id}-p`, text(`第${number}题题干`)), ...stem] }]
});
const pdf = (nodeId: string, page: number, box?: [number, number, number, number]): ChalkLeeSourceAnchor =>
  ({ nodeId, sourceId: "original", locator: { kind: "pdf", page, ...(box ? { box } : {}) } });

/** Question 3 with a figure printed under its stem, question 4 whose figure the conversion left out, and question 5. */
const doc = schema.nodeFromJSON({ type: "doc", content: [
  question("q3", "3", paragraph("q3-row", picture("f3"))),
  question("q4", "4", paragraph("q4-more", text("（2）求面积"))),
  question("q5", "5")
] });
const anchors = withFigurePlaces(doc, [
  pdf("q3-p", 1, [80, 100, 800, 30]), pdf("q3-row", 1, [300, 140, 300, 160]), pdf("f3", 1, [300, 140, 300, 160]),
  pdf("q4-p", 1, [80, 340, 800, 30]), pdf("q4-more", 1, [80, 560, 800, 30]),
  pdf("q5-p", 1, [80, 640, 800, 30])
]);
const frames: SourceQuestionFrame[] = ["q3", "q4", "q5"].map(id => {
  let found: SourceQuestionFrame | null = null;
  doc.forEach(node => { if (node.attrs.id === id) found = { id, name: `第 ${id.slice(1)} 题`, parts: sourceQuestionRegion(anchors, questionPartOf(node), "original")!.parts }; });
  return found!;
});
const figures = sourceFigureFrames(doc, anchors, "original");

describe("framing a question or picture on the original", () => {
  it("frames each picture where it was cut, in its question", () => {
    expect(figures).toEqual([{ id: "f3", page: 1, box: [300, 140, 300, 160], question: "q3" }]);
    expect(sourceFigureFrames(doc, anchors, "answers")).toEqual([]);
  });

  it("takes a box round a picture, cut short or loose, as that picture to replace", () => {
    // Drawn larger, as the conversion cut off the figure's labels.
    expect(sourceReplaceTarget(doc, anchors, figures, [{ page: 1, box: [280, 130, 360, 200] }], "original")).toBe("f3");
    // Drawn over half of it and the part left out below.
    expect(sourceReplaceTarget(doc, anchors, figures, [{ page: 1, box: [300, 220, 300, 110] }], "original")).toBe("f3");
    // A box over the stem too is not a picture.
    expect(sourceReplaceTarget(doc, anchors, figures, [{ page: 1, box: [60, 90, 840, 220] }], "original")).toBeNull();
    // Nor one over no picture, or over parts on two pages.
    expect(sourceReplaceTarget(doc, anchors, figures, [{ page: 1, box: [300, 400, 300, 140] }], "original")).toBeNull();
    expect(sourceReplaceTarget(doc, anchors, figures, [{ page: 1, box: [280, 130, 360, 200] }, { page: 2, box: [0, 0, 100, 100] }], "original")).toBeNull();
  });

  it("finds the question a picture the document lacks is printed in", () => {
    // The figure of question 4 printed between its lines, which the document lacks.
    expect(sourceMissingQuestion(doc, anchors, frames, [{ page: 1, box: [300, 400, 300, 140] }], "original")).toBe("q4");
    // A box over what the document has is not of something missing.
    expect(sourceMissingQuestion(doc, anchors, frames, [{ page: 1, box: [60, 330, 860, 60] }], "original")).toBeNull();
    // Outside every question's frame, nothing.
    expect(sourceMissingQuestion(doc, anchors, frames, [{ page: 1, box: [60, 900, 860, 60] }], "original")).toBeNull();
  });

  it("takes what a box holds as the questions all printed in it, and the lines of others", () => {
    const replaced = (box: [number, number, number, number]) => sourceFrameReplacement(doc, anchors, [{ page: 1, box }], "original").replaced;
    expect(replaced([60, 330, 860, 270])).toEqual([{ id: "q4", whole: true }]);
    expect(replaced([60, 90, 860, 520])).toEqual([{ id: "q3", whole: true }, { id: "q4", whole: true }]);
    // The second line of question 4, as the start of question 5 read into it, and question 5.
    expect(replaced([60, 550, 860, 130])).toEqual([{ id: "q4-more", whole: false, question: "q4" }, { id: "q5", whole: true }]);
    expect(replaced([60, 900, 860, 60])).toEqual([]);
    // Pages whose blocks say only the page they are on.
    expect(sourceFrameReplacement(doc, [...anchors, pdf("q5-p", 2)], [{ page: 2, box: [0, 0, 500, 500] }], "original")).toEqual({ replaced: [], unplaced: true });
  });

  it("leaves a question's answer printed at the back out of what a box over it must hold", () => {
    const answered = schema.nodeFromJSON({ type: "doc", content: [{
      type: "question", attrs: { id: "q6", number: { mode: "fixed", label: "6" } },
      content: [
        { type: "questionStem", attrs: { id: "q6-stem" }, content: [paragraph("q6-p", text("第6题题干"))] },
        { type: "questionAnswer", attrs: { id: "q6-answer" }, content: [paragraph("q6-a", text("B"))] }
      ]
    }] });
    const placed = [pdf("q6-p", 1, [80, 100, 800, 30]), pdf("q6-a", 4, [80, 100, 200, 30])];
    expect(sourceFrameReplacement(answered, placed, [{ page: 1, box: [60, 90, 860, 60] }], "original").replaced).toEqual([{ id: "q6", whole: true }]);
    const all = answered.content.size;
    expect(selectionReplacement(answered, 0, all)).toEqual([{ id: "q6", whole: true }]);
  });

  it("takes the blocks a box on a Word original holds as the questions all of whose words are in it, and the lines of others", () => {
    // A Word original keeps no places: every block of words is found printed in it.
    const words = new Set(["q3-p", "q3-row", "q4-p", "q4-more", "q5-p"]);
    expect(heldReplacement(doc, new Set(["q4-p", "q4-more"]), words)).toEqual([{ id: "q4", whole: true }]);
    expect(heldReplacement(doc, new Set(["q4-more", "q5-p"]), words)).toEqual([{ id: "q4-more", whole: false, question: "q4" }, { id: "q5", whole: true }]);
    expect(heldReplacement(doc, new Set(["q4-p"]), words)).toEqual([{ id: "q4-p", whole: false, question: "q4" }]);
    expect(heldReplacement(doc, new Set(), words)).toEqual([]);
  });

  it("takes the blocks a box on the document holds as the questions all of whose lines are in it, answers framed too", () => {
    expect(documentFrameReplacement(doc, new Set(["q4-p", "q4-more"]))).toEqual([{ id: "q4", whole: true }]);
    expect(documentFrameReplacement(doc, new Set(["q4-more", "q5-p"]))).toEqual([{ id: "q4-more", whole: false, question: "q4" }, { id: "q5", whole: true }]);
    const answered = schema.nodeFromJSON({ type: "doc", content: [{
      type: "question", attrs: { id: "q6", number: { mode: "fixed", label: "6" } },
      content: [
        { type: "questionStem", attrs: { id: "q6-stem" }, content: [paragraph("q6-p", text("第6题题干"))] },
        { type: "questionAnswer", attrs: { id: "q6-answer" }, content: [paragraph("q6-a", text("B"))] }
      ]
    }, paragraph("loose", text("第 7 题答案（待关联）"))] });
    // A wrong answer framed alone is what is to put right; the question with or without its answer is the question.
    expect(documentFrameReplacement(answered, new Set(["q6-a"]))).toEqual([{ id: "q6-a", whole: false, question: "q6" }]);
    expect(documentFrameReplacement(answered, new Set(["q6-p"]))).toEqual([{ id: "q6", whole: true }]);
    expect(documentFrameReplacement(answered, new Set(["q6-p", "q6-a", "loose"]))).toEqual([{ id: "q6", whole: true }, { id: "loose", whole: false }]);
    expect(documentFrameReplacement(answered, new Set())).toEqual([]);
  });

  it("takes what is selected in the document as what a box stands for", () => {
    const positions = new Map<string, { from: number; to: number }>();
    doc.descendants((node, position) => { if (node.isTextblock) positions.set(String(node.attrs.id), { from: position + 1, to: position + 1 + node.content.size }); return true; });
    const at = (id: string) => positions.get(id)!;
    // From the start of question 4 to the end of its last line: all of it.
    expect(selectionReplacement(doc, at("q4-p").from, at("q4-more").to)).toEqual([{ id: "q4", whole: true }]);
    // Part of its second line and of question 5's.
    expect(selectionReplacement(doc, at("q4-more").from + 2, at("q5-p").from + 2)).toEqual([{ id: "q4-more", whole: false, question: "q4" }, { id: "q5-p", whole: false, question: "q5" }]);
    // Starting at the very end of a line leaves it out.
    expect(selectionReplacement(doc, at("q4-p").to, at("q4-more").to)).toEqual([{ id: "q4-more", whole: false, question: "q4" }]);
    expect(selectionReplacement(doc, at("q4-p").from, at("q4-p").from)).toEqual([]);
  });

  it("puts what is read before what it replaces, or after the question only some of it is of", () => {
    let q4 = 0, q4End = 0;
    doc.forEach((node, offset) => { if (node.attrs.id === "q4") { q4 = offset; q4End = offset + node.nodeSize; } });
    expect(sourceFramePlacement(doc, [{ id: "q4", whole: true }])).toBe(q4);
    expect(sourceFramePlacement(doc, [{ id: "q4-more", whole: false, question: "q4" }, { id: "q5", whole: true }])).toBe(q4End);
    expect(sourceFramePlacement(doc, [])).toBeNull();
  });

  it("reads boxes over what follows on in the document as one place, and the rest each as its own", () => {
    const tops: string[][] = [];
    doc.forEach(node => { const ids = [String(node.attrs.id)]; node.descendants(inner => { if (typeof inner.attrs.id === "string") ids.push(inner.attrs.id); return true; }); tops.push(ids); });
    const span = (box: [number, number, number, number]) => {
      const part = { page: 1, box }, { replaced } = sourceFrameReplacement(doc, anchors, [part], "original");
      return sourceFrameSpan(doc, replaced, replaced.length ? undefined : sourceInsertionAfter(tops, anchors, [part], "original"));
    };
    // Counted in lines: the blocks of text up to the end of each question.
    const ends: number[] = [];
    let lines = 0;
    doc.forEach(node => { node.descendants(inner => { if (inner.isTextblock) lines++; return !inner.isTextblock; }); ends.push(lines); });
    const q3 = span([60, 90, 860, 220]), q4Start = span([60, 330, 860, 60]), q4End = span([60, 550, 860, 50]), q5 = span([60, 630, 860, 50]);
    // A question whole, and a line of one taken as all of it.
    expect(q3).toEqual([0, ends[0]]);
    expect(q4Start).toEqual([ends[0], ends[1]]);
    expect(q4End).toEqual(q4Start);
    // Lines the document lacks, printed after question 4: just after it.
    const missing = span([60, 600, 860, 25]);
    expect(missing).toEqual([ends[1], ends[1]]);
    // Questions 3 and 5 are two places; two boxes over question 4, as printed over two columns, one; question 3 and the
    // start of question 4 after it follow on, as do question 4 and what is missing after it.
    expect(sourceFramePlaces([q5, q3])).toEqual([[1], [0]]);
    expect(sourceFramePlaces([q4End, q4Start])).toEqual([[0, 1]]);
    expect(sourceFramePlaces([q3, q4Start])).toEqual([[0, 1]]);
    expect(sourceFramePlaces([missing, q4End])).toEqual([[1, 0]]);
    expect(sourceFramePlaces([q3, missing])).toEqual([[0], [1]]);
    // A box on a page whose blocks say only the page they are on is a place of its own, after the rest.
    expect(sourceFramePlaces([q3, null, q5])).toEqual([[0], [2], [1]]);
    expect(sourceFramePlaces([null, null])).toEqual([[0], [1]]);
    expect(sourceFramePlaces([q5])).toEqual([[0]]);
    expect(sourceFrameSpan(doc, [], undefined)).toBeNull();
  });

  it("reads the questions of a group each as its own place, the material next to the first", () => {
    const grouped = schema.nodeFromJSON({ type: "doc", content: [
      { type: "questionGroup", attrs: { id: "g" }, content: [
        { type: "questionMaterial", attrs: { id: "g-m" }, content: [paragraph("g-mp", text("材料"))] },
        question("a", "1"), question("b", "2", paragraph("b-more", text("（2）"))), question("c", "3")
      ] }
    ] });
    const span = (id: string, whole = true) => sourceFrameSpan(grouped, [{ id, whole, question: "g" }], undefined);
    // A line of question 2 stands for all of question 2, not the group.
    expect(span("b-more", false)).toEqual(span("b"));
    expect(sourceFramePlaces([span("a"), span("c")])).toEqual([[0], [1]]);
    expect(sourceFramePlaces([span("a"), span("b")])).toEqual([[0, 1]]);
    // The material and the question after it follow on, with only the edges of blocks between.
    expect(sourceFramePlaces([span("a"), span("g-mp", false)])).toEqual([[1, 0]]);
    expect(sourceFramePlaces([span("g-mp", false), span("b")])).toEqual([[0], [1]]);
    // A question whole with a line of it is the question once; what is gone is left out.
    expect(joinedReplacement(grouped, [{ id: "b", whole: true, question: "g" }], [{ id: "b-more", whole: false, question: "g" }, { id: "a", whole: true, question: "g" }, { id: "gone", whole: true }]))
      .toEqual([{ id: "a", whole: true, question: "g" }, { id: "b", whole: true, question: "g" }]);
  });

  it("puts a picture the document lacks where it is printed among its question's lines", () => {
    // Printed after the first line of question 4 and before the second: between them.
    const between = figureInsertionPosition(doc, "q4", anchors, { page: 1, box: [300, 400, 300, 140] }, "original")!;
    const inserted = doc.replace(between, between, schema.nodeFromJSON({ type: "doc", content: [{ type: "image", attrs: { id: "new", assetId: "new", widthPt: 120 } }] }).slice(0));
    const q4: string[] = [];
    inserted.descendants(node => { if (node.attrs.id === "q4-stem") { node.forEach(child => { q4.push(String(child.attrs.id)); }); return false; } return true; });
    expect(q4).toEqual(["q4-p", "new", "q4-more"]);
    inserted.check();
    // Printed below all of it: at the end of its stem; above all of it: first.
    const end = figureInsertionPosition(doc, "q4", anchors, { page: 1, box: [300, 600, 300, 30] }, "original")!;
    const start = figureInsertionPosition(doc, "q4", anchors, { page: 1, box: [300, 300, 300, 30] }, "original")!;
    expect(doc.resolve(end).parent.attrs.id).toBe("q4-stem");
    expect(doc.resolve(end).index()).toBe(2);
    expect(doc.resolve(start).index()).toBe(0);
    expect(figureInsertionPosition(doc, "gone", anchors, { page: 1, box: [0, 0, 10, 10] }, "original")).toBeNull();
  });

  it("knows a question's pictures whose place was not kept", () => {
    const old = anchors.filter(anchor => anchor.nodeId !== "f3" && anchor.nodeId !== "q3-row");
    expect(unplacedFigures(doc, "q3", old, "original")).toEqual(["f3"]);
    expect(unplacedFigures(doc, "q3", anchors, "original")).toEqual([]);
  });
});
