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
