import { describe, expect, it } from "vitest";
import { agentContentBlocks } from "../../main/agent/content";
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

describe("a drawing ChalkLee AI sets beside the text", () => {
  const svg = "<svg viewBox='0 0 10 10'><path d='M0 0L10 10'/></svg>";
  it("is written beside the lines after it, and moved or put back on a line of its own", () => {
    const [made]: any = agentContentBlocks([{ type: "graphic", svg, widthPercent: 34, beside: "right" }]);
    expect(made.attrs).toMatchObject({ layout: "wrap-right", widthPercent: 34 });
    const document = paper();
    document.content.content.splice(1, 0, { type: "graphic", attrs: { id: "graph", svg } });
    const left = updateAgentBlocks(document, [{ id: "graph", beside: "left" }]).document as any;
    expect(left.content.content[1].attrs.layout).toBe("wrap-left");
    const alone = updateAgentBlocks(left, [{ id: "graph", beside: null }]).document as any;
    expect(alone.content.content[1].attrs.layout).toBeUndefined();
  });

  it("is set beside the steps in a box as well", () => {
    const document = paper();
    boxOf(document).content.unshift({ type: "graphic", attrs: { id: "graph", svg } });
    const right = updateAgentBlocks(document, [{ id: "graph", beside: "right" }]).document as any;
    expect(boxOf(right).content[0].attrs.layout).toBe("wrap-right");
    expect(boxOf(right).attrs.layout).toBeUndefined();
  });
});

describe("a table without lines ChalkLee AI makes", () => {
  it("is written without lines, and drawn again or left so on request", () => {
    const [made]: any = agentContentBlocks([{ type: "table", rows: [["①分式的", "②对数的"]], borderless: true }]);
    expect(made.attrs.borderless).toBe(true);
    const document = paper();
    document.content.content.push({ ...made, attrs: { ...made.attrs, id: "items" } });
    const drawn = updateAgentBlocks(document, [{ id: "items", borderless: false }]).document as any;
    expect(drawn.content.content.at(-1).attrs.borderless).toBeUndefined();
    expect((updateAgentBlocks(drawn, [{ id: "items", borderless: true }]).document as any).content.content.at(-1).attrs.borderless).toBe(true);
    expect(() => updateAgentBlocks(document, [{ id: "box", borderless: true }])).toThrow("不是表格");
  });
});
