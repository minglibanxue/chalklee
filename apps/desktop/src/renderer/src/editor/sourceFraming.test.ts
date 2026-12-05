import { getSchema, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { ChalkLeeSourceAnchor } from "@chalklee/format";
import { describe, expect, it } from "vitest";
import type { SourceQuestionFrame } from "../viewers/types";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { figureInsertionPosition, joinedRegion, sourceFigureFrames, sourceQuestionTarget, sourceReplaceTarget, unplacedFigures } from "./sourceFraming";
import { questionPartOf, sourceQuestionRegion, withFigurePlaces } from "./sourceLinks";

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
  doc.forEach(node => { if (node.attrs.id === id) found = { id, name: `第 ${id.slice(1)} 题`, parts: sourceQuestionRegion(anchors, questionPartOf(node), "original")!.parts, splittable: false }; });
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

  it("finds the one question a box is of, and what of it the document lacks", () => {
    expect(sourceQuestionTarget(doc, anchors, frames, [{ page: 1, box: [60, 330, 860, 60] }], "original")).toEqual({ id: "q4", missing: false });
    // The figure of question 4 printed between its lines, which the document lacks.
    expect(sourceQuestionTarget(doc, anchors, frames, [{ page: 1, box: [300, 400, 300, 140] }], "original")).toEqual({ id: "q4", missing: true });
    // Two questions are for 合成.
    expect(sourceQuestionTarget(doc, anchors, frames, [{ page: 1, box: [60, 90, 860, 300] }], "original")).toBeNull();
    // Outside every question's frame, nothing.
    expect(sourceQuestionTarget(doc, anchors, frames, [{ page: 1, box: [60, 900, 860, 60] }], "original")).toBeNull();
  });

  it("frames all of a question with the box drawn, joined where they meet", () => {
    const own = frames.find(frame => frame.id === "q4")!.parts;
    expect(own).toHaveLength(1);
    const joined = joinedRegion(own, [{ page: 1, box: [300, 400, 300, 140] }, { page: 2, box: [80, 60, 400, 100] }]);
    expect(joined).toEqual([{ page: 1, box: own[0].box }, { page: 2, box: [80, 60, 400, 100] }]);
    expect(joinedRegion(own, [{ page: 1, box: [60, 320, 900, 40] }])[0].box[0]).toBe(60);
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
