import { getSchema, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import type { ChalkLeeSourceAnchor } from "@chalklee/format";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeFramedFigures, chalkLeeMoveFiguresPlan } from "./figureMoving";
import { questionPartOf, sourceNodesWithin, sourceQuestionRegion, withFigurePlaces } from "./sourceLinks";
import { captionNumbers, splitFigureRow } from "../conversion/figurePlaces";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ...chalkLeeStructuralExtensions
]);
const text = (value: string): JSONContent => ({ type: "text", text: value });
const picture = (id: string): JSONContent => ({ type: "imageInline", attrs: { id, assetId: id, widthPt: 90 } });
const question = (id: string, number: string, ...stem: JSONContent[]): JSONContent => ({
  type: "question", attrs: { id, number: { mode: "fixed", label: number } },
  content: [{ type: "questionStem", attrs: { id: `${id}-stem` }, content: [{ type: "paragraph", attrs: { id: `${id}-p` }, content: [text(`第${number}题题干`)] }, ...stem] }]
});
/** Question 8 holding the row of figures printed under it: those of 5, 6, 8 and 10, as a conversion read them. */
const paper = () => EditorState.create({
  doc: schema.nodeFromJSON({ type: "doc", content: [
    question("q5", "5"), question("q6", "6"),
    question("q8", "8", { type: "paragraph", attrs: { id: "row", textAlign: "center" }, content: [picture("f5"), text("   "), picture("f6"), text("   "), picture("f8"), text("   "), picture("f10")] }),
    question("q10", "10")
  ] }),
  plugins: [history()]
});
const pdf = (nodeId: string, page: number, box?: [number, number, number, number]): ChalkLeeSourceAnchor =>
  ({ nodeId, sourceId: "original", locator: { kind: "pdf", page, ...(box ? { box } : {}) } });
const anchors = [
  pdf("q5-p", 1, [80, 700, 800, 30]), pdf("q6-p", 1, [80, 800, 800, 30]), pdf("q8-p", 2, [80, 90, 300, 20]), pdf("row", 2, [60, 150, 830, 120]),
  pdf("f5", 2, [60, 150, 190, 110]), pdf("f6", 2, [270, 150, 180, 110]), pdf("f8", 2, [470, 150, 170, 120]), pdf("f10", 2, [650, 150, 240, 110]),
  pdf("q10-p", 2, [80, 400, 800, 30])
];
const stem = (doc: ProseMirrorNode, id: string) => {
  let out = "";
  doc.descendants(node => {
    if (node.attrs.id !== id) return true;
    node.firstChild!.forEach(block => { const pictures: string[] = []; block.forEach(child => { if (child.type.name === "imageInline") pictures.push(child.attrs.id); }); out += pictures.length ? `[${pictures.join(" ")}]` : block.textContent; });
    return false;
  });
  return out;
};

describe("a figure taken to its question on the original", () => {
  it("finds each picture of a row by its own place, and the row by its page alone", () => {
    const { doc } = paper(), placed = withFigurePlaces(doc, anchors);
    expect(placed.filter(anchor => anchor.nodeId === "row").map(anchor => anchor.locator)).toEqual([{ kind: "pdf", page: 2 }]);
    // A box round the figure of 5 holds it, not the row it was read into.
    expect(sourceNodesWithin(placed, [{ page: 2, box: [55, 145, 200, 160] }]).ids).toEqual(["f5"]);
    // Until each is placed, the row stays where it is, and a box round one picture holds nothing.
    const unplaced = anchors.filter(anchor => !anchor.nodeId.startsWith("f"));
    expect(withFigurePlaces(doc, unplaced)).toBe(unplaced);
    expect(sourceNodesWithin(unplaced, [{ page: 2, box: [55, 145, 200, 160] }]).ids).toEqual([]);
  });

  it("takes the pictures to the question, leaving the rest of the row, in one step to undo", () => {
    const current = paper();
    expect(chalkLeeFramedFigures(current.doc, ["f5"])).toEqual({ figures: ["f5"], questions: ["q8"] });
    // Pictures the question joined already has, and text, are no pictures to take.
    expect(chalkLeeFramedFigures(current.doc, ["f8"], "q8")).toBeNull();
    expect(chalkLeeFramedFigures(current.doc, ["f5", "q8-p"])).toBeNull();
    expect(chalkLeeFramedFigures(current.doc, ["q5-p", "f5"], "q5")).toEqual({ figures: ["f5"], questions: ["q8"] });
    const moved = current.apply(chalkLeeMoveFiguresPlan(current, ["f5"], "q5")!);
    expect(stem(moved.doc, "q5")).toBe("第5题题干[f5]");
    expect(stem(moved.doc, "q8")).toBe("第8题题干[f6 f8 f10]");
    const row = moved.doc.child(2).firstChild!.child(1);
    expect(row.textContent).toBe("      ");
    expect(moved.doc.child(0).firstChild!.child(1).attrs.textAlign).toBe("center");
    let after = moved.apply(chalkLeeMoveFiguresPlan(moved, ["f6"], "q6")!);
    after = after.apply(chalkLeeMoveFiguresPlan(after, ["f10"], "q10")!);
    expect(stem(after.doc, "q8")).toBe("第8题题干[f8]");
    expect(stem(after.doc, "q10")).toBe("第10题题干[f10]");
    let undone = after;
    for (let step = 0; step < 3; step++) undo(undone, transaction => { undone = undone.apply(transaction); });
    expect(undone.doc.eq(current.doc)).toBe(true);
  });

  it("frames a question by the pictures it has once they are placed", () => {
    const current = paper();
    const moved = current.apply(chalkLeeMoveFiguresPlan(current, ["f5", "f6", "f10"], "q5")!);
    const placed = withFigurePlaces(moved.doc, anchors), node = (id: string) => { let found!: ProseMirrorNode; moved.doc.descendants(child => { if (child.attrs.id === id) found = child; return !found; }); return found; };
    const eight = sourceQuestionRegion(placed, questionPartOf(node("q8")), "original")!.parts.filter(part => part.page === 2);
    // Question 8's frame on page 2 holds its text and its own figure, not the figures taken away.
    const holds = (x: number, y: number) => eight.some(({ box }) => x >= box[0] && x <= box[0] + box[2] && y >= box[1] && y <= box[1] + box[3]);
    expect([holds(155, 205), holds(360, 205), holds(585, 210), holds(770, 205)]).toEqual([false, false, true, false]);
    // With one figure taken away, its stem is still as wide as the row under it, as its options are, which have no place.
    const one = current.apply(chalkLeeMoveFiguresPlan(current, ["f5"], "q5")!);
    const stemPart = sourceQuestionRegion(withFigurePlaces(one.doc, anchors), questionPartOf(one.doc.child(2)), "original")!.parts.find(part => part.page === 2 && part.box[1] <= 90)!;
    expect(stemPart.box[0] + stemPart.box[2]).toBeGreaterThanOrEqual(890);
    expect(stemPart.box[1] + stemPart.box[3]).toBeLessThan(150);
    const removed = moved.apply(chalkLeeMoveFiguresPlan(moved, ["f8"], "q5")!);
    expect(removed.doc.child(2).firstChild!.childCount).toBe(1);
  });

  it("finds a row's pictures by its widest gaps, and names the question a caption does", () => {
    const width = 100, height = 10, data = new Uint8ClampedArray(width * height * 4).fill(255);
    const ink = (from: number, to: number) => { for (let x = from; x < to; x++) for (let y = 2; y < 8; y++) data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3); };
    // Two pictures, one with a label a little apart from it.
    ink(5, 30); ink(32, 36); ink(60, 90);
    expect(splitFigureRow({ width, height, data }, [30, 30])).toEqual([[5, 2, 31, 6], [60, 2, 30, 6]]);
    // Widths far from those of the pictures: not split.
    expect(splitFigureRow({ width, height, data }, [10, 60])).toBeNull();
    expect(splitFigureRow({ width, height, data }, [30, 30, 30, 30])).toBeNull();
    expect(captionNumbers("第 5 题图\nB C D")).toEqual([5]);
    expect(captionNumbers("第8题图第10题图")).toEqual([8, 10]);
    expect(captionNumbers("9.在平面直角坐标系中")).toEqual([]);
  });
});
