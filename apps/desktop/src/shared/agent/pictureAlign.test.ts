import { describe, expect, it } from "vitest";
import { alignNewAgentBlocks, insertAgentBlocks, updateAgentBlocks } from "./documentEditing";
import { patchAgentDesign } from "./design";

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

describe("taking the white from behind pictures for ChalkLee AI", () => {
  it("puts the remade picture in every place that showed the old one, or only in those named", () => {
    const before = paper(), remade = new Map([["asset", "clear-asset"]]);
    const all = updateAgentBlocks(before, [{ pictures: "all", background: "clear", remade }]);
    expect(all.replaced).toBe(10);
    for (const id of ["r1", "inside", "wrapped", "in-option"]) expect(attrs(all.document, id)).toEqual({ ...attrs(before, id), assetId: "clear-asset" });
    const { document } = updateAgentBlocks(before, [{ pictures: ["a"], background: "clear", align: "left", remade }]);
    expect(attrs(document, "a")).toMatchObject({ assetId: "clear-asset", textAlign: "left" });
    expect(attrs(document, "b").assetId).toBe("asset");
  });

  it("leaves a redrawn picture, and says so when nothing had a white background", () => {
    const before = paper(), remade = new Map([["asset", "clear-asset"]]);
    attrs(before, "a").redraw = { svg: "<svg/>" };
    expect(attrs(updateAgentBlocks(before, [{ pictures: "all", background: "clear", remade }]).document, "a").assetId).toBe("asset");
    expect(() => updateAgentBlocks(paper(), [{ pictures: "all", background: "clear", remade: new Map() }])).toThrow("没有白底可去");
    expect(() => updateAgentBlocks(paper(), [{ pictures: ["nowhere"], background: "clear", remade }])).toThrow("找不到图片");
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

  it("places a picture against content in its own question or at a signed distance from that question", () => {
    const { document } = updateAgentBlocks(questions(), [
      { pictures: ["i2"], place: { blockId: "p2b", insetPt: 8 }, align: "left" },
      { pictures: ["i3"], place: { offsetPt: -120 } }
    ]);
    expect(attrs(document, "i2").pictureAnchor).toEqual({ blockId: "p2b", insetPt: 8, side: "left", offsetPt: 0 });
    expect(attrs(document, "i3").pictureAnchor).toEqual({ insetPt: 0, side: "right", offsetPt: -120 });
    expect(stemOf(document, "q3")).toContain("i3");
    const adjacent = updateAgentBlocks(document, [{ pictures: ["i2"], place: { blockId: "p3" } }]).document;
    expect(attrs(adjacent, "i2").pictureAnchor.blockId).toBe("p3");
    expect(stemOf(adjacent, "q2")).toContain("i2");
    expect(() => updateAgentBlocks(document, [{ pictures: ["i2"], place: { blockId: "missing" } }])).toThrow("卷面");
    const group = questions();
    group.content.content = [{ type: "questionGroup", attrs: { id: "g" }, content: [
      { type: "questionMaterial", attrs: { id: "m" }, content: [picture("image", "material")] },
      { type: "subQuestionList", attrs: { id: "subs" }, content: group.content.content.slice(0, 2) }
    ] }];
    expect(() => updateAgentBlocks(group, [{ pictures: ["i1"], place: { blockId: "p2" } }])).toThrow("所在区域");
    const material = updateAgentBlocks(group, [{ pictures: ["material"], place: { blockId: "p2" } }]).document;
    expect(attrs(material, "material").pictureAnchor.blockId).toBe("p2");
    const reset = updateAgentBlocks(document, [{ pictures: ["i2"], place: "line" }]).document;
    expect(attrs(reset, "i2").pictureAnchor).toBeUndefined();
  });

  it("wraps a picture beside the words before it, as the toolbar does", () => {
    const { document } = updateAgentBlocks(questions(), [{ pictures: ["i5"], place: "text" }]);
    expect(stemOf(document, "q5")).toEqual(["i5", "p5"]);
    expect(attrs(document, "i5")).toMatchObject({ layout: "wrap-right", textAlign: "right" });
    expect(attrs(document, "i5").freeFloat).toBeUndefined();
  });

  it("sets where all pictures and tables stand for the paper, now and for those put in later", () => {
    const before = paper();
    before.appearance = { ...before.appearance, defaults: {}, body: { fontSizePt: 10.5 } };
    before.content.content.push({ type: "table", attrs: { id: "t", widthPt: 200 }, content: [] }, { type: "table", attrs: { id: "grid", borderless: true }, content: [] });
    const document = patchAgentDesign(before, { pictureAlign: "right", tableAlign: "center" }) as any;
    expect([document.appearance.pictureAlign, document.appearance.tableAlign]).toEqual(["right", "center"]);
    expect(["row", "figure", "wide"].map(id => attrs(document, id).textAlign)).toEqual(["right", "right", "right"]);
    expect([attrs(document, "t").align, attrs(document, "grid").align]).toEqual(["center", undefined]);
    expect(attrs(document, "wrapped")).toEqual(attrs(before, "wrapped"));
    const one = updateAgentBlocks(document, [{ id: "t", align: "left" }]).document;
    expect(attrs(one, "t").align).toBeUndefined();
    expect(() => updateAgentBlocks(document, [{ id: "row", align: "left" }])).toThrow("不是表格");
  });

  it("restores a stem table to the full line without changing its columns, contents or other tables", () => {
    const before = paper();
    const table = { type: "table", attrs: { id: "t", columnWidthsPt: [60, 120] }, content: [
      { type: "tableRow", attrs: { id: "tr" }, content: ["甲", "乙"].map(id => ({
        type: "tableCell", attrs: { id }, content: [line("p" + id, [{ type: "text", text: id }])]
      })) }
    ] };
    before.content.content[1].content[0].content.push(table);
    before.content.content.push({ type: "table", attrs: { id: "other", widthPt: 200 }, content: [] });
    const narrow = updateAgentBlocks(before, [{ id: "t", widthPt: 180, align: "center" }]).document;
    expect(attrs(narrow, "t")).toEqual({ ...table.attrs, widthPt: 180, align: "center" });
    const full = updateAgentBlocks(narrow, [{ id: "t", widthPt: null, align: "left" }]).document;
    expect(full).toEqual(before);
    expect(attrs(narrow, "t").widthPt).toBe(180);
  });

  it("puts the pictures and tables an edit brings in where the paper's settings say, leaving the others", () => {
    const before = paper();
    before.appearance = { ...before.appearance, pictureAlign: "right", tableAlign: "center" };
    const after = insertAgentBlocks(before, [
      picture("image", "new-picture") as any, picture("image", "new-wrapped", { layout: "wrap-left" }) as any,
      { type: "table", attrs: { id: "new-table", widthPt: 200 }, content: [] } as any, { type: "table", attrs: { id: "new-grid", borderless: true }, content: [] } as any
    ], { at: "end" });
    alignNewAgentBlocks(before, after);
    expect([attrs(after, "new-picture").textAlign, attrs(after, "new-wrapped").layout, attrs(after, "new-table").align, attrs(after, "new-grid").align]).toEqual(["right", "wrap-left", "center", undefined]);
    for (const id of ["row", "figure", "wide", "dragged"]) expect(attrs(after, id)).toEqual(attrs(before, id));
  });
});
