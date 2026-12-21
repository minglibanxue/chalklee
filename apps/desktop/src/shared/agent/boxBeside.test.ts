import { describe, expect, it } from "vitest";
import { updateAgentBlocks } from "./documentEditing";

const words = (id: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text: "函数问题，定义域优先" }] });
const paper = (attrs: Record<string, unknown> = {}) => ({
  appearance: { page: { size: "A4", orientation: "portrait", marginsPt: { top: 54, right: 54, bottom: 54, left: 54 } }, boxStyles: {}, defaults: {} },
  content: { type: "doc", content: [{ type: "box", attrs: { id: "box", kind: "注意", ...attrs }, content: [words("p")] }, words("after")] }
}) as any;
const boxOf = (document: any) => document.content.content[0];

describe("a block ChalkLee AI sets beside the text", () => {
  it("stands on the side asked, as wide as given, and goes back to a line of its own", () => {
    const right = updateAgentBlocks(paper(), [{ id: "box", beside: "right", widthPt: 150 }]).document;
    expect(boxOf(right).attrs).toMatchObject({ layout: "wrap-right", widthPt: 150, kind: "注意" });
    const left = updateAgentBlocks(right, [{ id: "box", beside: "left" }]).document;
    expect(boxOf(left).attrs).toMatchObject({ layout: "wrap-left", widthPt: 150 });
    const alone = updateAgentBlocks(left, [{ id: "box", beside: null }]).document;
    expect(boxOf(alone).attrs.layout).toBeUndefined();
    expect(boxOf(alone).attrs.widthPt).toBeUndefined();
  });

  it("refuses a width for a block on a line of its own and one in columns", () => {
    expect(() => updateAgentBlocks(paper(), [{ id: "box", widthPt: 120 }])).toThrow("widthPt 和 beside 一起写");
    expect(() => updateAgentBlocks(paper({ columns: { count: 2 } }), [{ id: "box", beside: "right" }])).toThrow("分了栏");
  });
});
