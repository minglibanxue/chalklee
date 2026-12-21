import { describe, expect, it } from "vitest";
import { updateAgentBlocks } from "./documentEditing";

const picture = (type: string, id: string, attrs = {}) => ({ type, attrs: { id, assetId: "asset", widthPt: 120, heightPt: 60, ...attrs } });
const line = (id: string, pictures: object[], attrs = {}) => ({ type: "paragraph", attrs: { id, ...attrs }, content: pictures });
const paper = () => ({
  appearance: { page: { size: "A4", orientation: "portrait", marginsPt: { top: 54, right: 54, bottom: 54, left: 54 } } },
  content: { type: "doc", content: [
    line("row", [picture("imageInline", "r1"), picture("imageInline", "r2")], { textAlign: "right" }),
    { type: "question", attrs: { id: "q" }, content: [
      { type: "questionStem", attrs: { id: "stem" }, content: [
        line("words", [{ type: "text", text: "如图" }, picture("imageInline", "inside")]), line("figure", [picture("imageInline", "f")]),
        picture("image", "wide", { widthPt: 400 }), picture("image", "a"), picture("image", "b"),
        { type: "paragraph", attrs: { id: "gap" }, content: [{ type: "text", text: "又如图" }] },
        picture("image", "wrapped", { layout: "wrap-right" }), picture("image", "dragged", { textAlign: "left", insetPt: 30 })
      ] },
      { type: "optionGroup", attrs: { id: "options" }, content: [{ type: "option", attrs: { id: "A", label: "A" }, content: [line("A-line", [picture("imageInline", "in-option")])] }] }
    ] }
  ] }
}) as any;
const attrs = (document: any, id: string): any => { let found: any; const visit = (node: any) => { if (node.attrs?.id === id) found = node.attrs; node.content?.forEach(visit); }; visit(document.content); return found; };

describe("aligning pictures for ChalkLee AI", () => {
  it("aligns every picture on a line of its own, leaving those placed beside something", () => {
    const before = paper(), { document, replaced } = updateAgentBlocks(before, [{ pictures: "all", align: "left" }]);
    expect(["row", "figure", "wide"].map(id => attrs(document, id).textAlign)).toEqual(["left", "left", "left"]);
    expect(replaced).toBe(3);
    for (const id of ["words", "a", "b", "wrapped", "dragged", "A-line"]) expect(attrs(document, id)).toEqual(attrs(before, id));
  });

  it("aligns only the pictures named, as their own buttons would", () => {
    const { document } = updateAgentBlocks(paper(), [{ pictures: ["r2", "wrapped"], align: "left" }, { pictures: ["dragged"], align: "right" }]);
    expect(attrs(document, "row").textAlign).toBe("left");
    expect(attrs(document, "wrapped").layout).toBe("wrap-left");
    expect(attrs(document, "dragged")).toMatchObject({ textAlign: "right" });
    expect(attrs(document, "dragged").insetPt).toBeUndefined();
    expect(attrs(document, "figure").textAlign).toBeUndefined();
    expect(() => updateAgentBlocks(paper(), [{ pictures: ["inside"], align: "left" }])).toThrow("夹在文字里");
    expect(() => updateAgentBlocks(paper(), [{ pictures: ["wrapped"], align: "center" }])).toThrow("文字绕排");
    expect(() => updateAgentBlocks(paper(), [{ pictures: ["nowhere"], align: "left" }])).toThrow("找不到图片");
  });
});

describe("placing pictures for ChalkLee AI", () => {
  const stem = (id: string, ...content: object[]) => ({ type: "question", attrs: { id }, content: [{ type: "questionStem", attrs: { id: `${id}-stem` }, content }] });
  const words = (id: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text: "如图所示" }] });
  const questions = () => ({ ...paper(), content: { type: "doc", content: [
    stem("q1", words("p1"), picture("image", "i1")), stem("q2", words("p2"), line("l2", [picture("imageInline", "i2")]), words("p2b")),
    stem("q3", words("p3"), picture("image", "i3", { imagePairId: "old" })), stem("q4", words("p4"), picture("image", "i4", { imagePairId: "old" })),
    { type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "二、填空题" }] }, stem("q5", words("p5"), picture("image", "i5"))
  ] } }) as any;
  const stemOf = (document: any, id: string) => document.content.content.find((block: any) => block.attrs.id === id).content[0].content.map((node: any) => node.attrs.id);

  it("places a picture beside its options or the question before, at the end of its stem, still in its own question", () => {
    const { document } = updateAgentBlocks(questions(), [{ pictures: ["i2"], place: "options" }, { pictures: ["i1"], place: "options", align: "left" }]);
    // A figure line becomes the picture itself, last in its stem.
    expect(stemOf(document, "q2")).toEqual(["p2", "p2b", "i2"]);
    expect(attrs(document, "i2")).toMatchObject({ layout: "wrap-right", textAlign: "right", freeFloat: true });
    expect(attrs(document, "i1")).toMatchObject({ layout: "wrap-left", freeFloat: true });
    const beside = updateAgentBlocks(questions(), [{ pictures: ["i4"], place: "previous" }]).document;
    expect(attrs(beside, "i4")).toMatchObject({ layout: "wrap-right", freeFloat: true, besideQuestionId: "q3" });
    expect(attrs(beside, "i4").imagePairId).toBeUndefined();
    expect(() => updateAgentBlocks(questions(), [{ pictures: ["i5"], place: "previous" }])).toThrow("上面不是一道题");
    expect(() => updateAgentBlocks(questions(), [{ pictures: ["i1"], place: "options", align: "center" }])).toThrow("左侧或右侧");
  });

  it("lines up the pictures of questions next to one another in one row, and sets one back on a line of its own", () => {
    const { document } = updateAgentBlocks(questions(), [{ pictures: ["i2", "i1", "i3"], place: "row" }]);
    const row = attrs(document, "i1").imagePairId;
    expect(row).toMatch(/^pair_/);
    expect(["i2", "i3"].map(id => attrs(document, id).imagePairId)).toEqual([row, row]);
    // The question taken into the new row leaves its old one.
    expect(attrs(document, "i4").imagePairId).toBe("old");
    expect(() => updateAgentBlocks(questions(), [{ pictures: ["i1", "i3"], place: "row" }])).toThrow("前后相连");
    expect(() => updateAgentBlocks(questions(), [{ pictures: ["i4", "i5"], place: "row" }])).toThrow("前后相连");
    const alone = updateAgentBlocks(document, [{ pictures: ["i3"], place: "line", align: "left" }]).document;
    expect(attrs(alone, "i3")).toEqual({ id: "i3", assetId: "asset", widthPt: 120, heightPt: 60, layout: "block", textAlign: "left" });
  });

  it("wraps a picture beside the words before it, as the toolbar does", () => {
    const { document } = updateAgentBlocks(questions(), [{ pictures: ["i5"], place: "text" }]);
    expect(stemOf(document, "q5")).toEqual(["i5", "p5"]);
    expect(attrs(document, "i5")).toMatchObject({ layout: "wrap-right", textAlign: "right" });
    expect(attrs(document, "i5").freeFloat).toBeUndefined();
  });
});
