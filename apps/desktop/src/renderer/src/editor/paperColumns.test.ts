import type { Editor } from "@tiptap/core";
import { Schema, type Node } from "@tiptap/pm/model";
import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { pageContentHeightPx, pageSizePx } from "./pageView";
import { chalkLeeColumnLayout } from "./pagination";
import { columnPageAt, columnRange, independentColumnBlocks, measureColumnPages, type ColumnPages } from "./paperColumns";
import { createPaperMeasurer } from "./paperMeasurement";
import { paperBlockOffset } from "./paperRange";

vi.mock("./paperMeasurement", () => ({ createPaperMeasurer: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

const schema = new Schema({ nodes: {
  doc: { content: "block+" }, text: {},
  paragraph: { group: "block", content: "text*", attrs: { columns: { default: 1 } } },
  pageBreak: { group: "block" },
  image: { group: "block", attrs: { layout: { default: null }, pictureAnchor: { default: null } } },
  question: { group: "block", content: "block+", attrs: { runtimeStyle: { default: null } } }
} });
const paragraph = (n: number, columns = 1) => schema.nodes.paragraph.create({ columns }, schema.text(String(n)));
const paper = (blocks: Node[]) => schema.nodes.doc.create(null, blocks);

// A browser-like column flow with one paragraph per column and occasional
// long paragraphs. A range can resume in the second column at half zoom.
function columnFlow() {
  const { document, window } = parseHTML("<html><body></body></html>");
  vi.stubGlobal("HTMLElement", window.HTMLElement);
  vi.stubGlobal("getComputedStyle", () => ({ marginTop: "0px" }));
  const layout = createEmptyChalkLeeDocument("练习");
  Object.assign(layout.appearance.page, {
    columnCount: 2, size: "custom", widthPt: 600, heightPt: 900, marginsPt: { top: 45, left: 45, right: 45, bottom: 45 }
  });
  const pitch = pageSizePx(layout).height + DOCUMENT_PAGE_GAP_PX, height = pageContentHeightPx(layout);
  const { widthPt, gapPt } = chalkLeeColumnLayout(layout.appearance.page);
  const blocks = new Map<number, HTMLElement>();
  const destroy = vi.fn(), read = vi.fn(async (range: Node, _height?: number, _current?: () => boolean, _columns?: boolean, prefix = 0) => {
    blocks.clear();
    let col = Math.round(prefix / height);
    range.forEach((node, pos) => {
      const block = document.createElement("p");
      const fragments = Array.from({ length: node.attrs.columns }, () => {
        const top = Math.floor(col / 2) * pitch / 2, left = col++ % 2 * (widthPt + gapPt) * 2 / 3;
        return { top, left, bottom: top + height / 2 };
      });
      Object.assign(block, { getClientRects: () => fragments });
      blocks.set(pos, block as unknown as HTMLElement);
    });
    bottom = (Math.floor((col - 1) / 2) * pitch + height) / 2;
    return .5;
  });
  let bottom = 0;
  vi.mocked(createPaperMeasurer).mockReturnValue({
    readRange: read, destroy, measure: { view: { nodeDOM: (pos: number) => blocks.get(pos) } },
    content: { getBoundingClientRect: () => ({ top: 0, left: 0, height: bottom }) }
  } as unknown as ReturnType<typeof createPaperMeasurer>);
  const measure = async (doc: Node, previous?: ColumnPages, unchanged = 0, current = () => true) => {
    let result: ColumnPages | undefined;
    await measureColumnPages({} as Editor, doc, layout, previous, unchanged, current, pages => { result = pages; });
    return result!;
  };
  return { measure, read, destroy, height, layout };
}

describe("windowed paper columns", () => {
  it("shows measured sheets past the last whole row start while later paragraphs still span columns", async () => {
    const { layout } = columnFlow();
    const doc = paper([paragraph(0, 2), paragraph(1), ...Array.from({ length: 64 }, (_, i) => paragraph(i + 2, 2))]);
    const updates: { count: number; pages: number[] }[] = [];
    await measureColumnPages({} as Editor, doc, layout, undefined, 0, () => true, pages => {
      updates.push({ count: pages.all, pages: pages.pages.slice(0, pages.through) });
    });
    const first = updates[0], final = updates.at(-1)!;
    expect(first.count).toBeGreaterThan(2);
    expect(first.count).toBeLessThan(final.count);
    expect(first.pages).toEqual(final.pages.filter(page => page < first.count));
    expect(final.count).toBe(66);
  });

  it("keeps a paragraph crossing several sheets and aligns its first fragment in the second column", async () => {
    const { measure, height } = columnFlow();
    const doc = paper([paragraph(1), paragraph(2, 6), paragraph(3), paragraph(4)]);
    const pages = await measure(doc);
    expect(pages.all).toBe(5);
    expect(columnRange(pages, 2, 2)).toMatchObject({ from: 1, page: 0, prefix: height });
    expect(columnPageAt(pages, paperBlockOffset(doc, 2) + 1)).toBe(3);
    expect(columnPageAt(pages, doc.content.size)).toBe(4);
  });

  it("preserves every second-column start when editing a long run without a whole row boundary", async () => {
    const { measure, height, read } = columnFlow();
    const blocks = [paragraph(0), ...Array.from({ length: 220 }, (_, i) => paragraph(i + 1, 2))];
    const original = await measure(paper(blocks));
    expect(original.pages).toEqual([0, ...Array.from({ length: 220 }, (_, i) => i)]);
    expect(original.hints.slice(1).every(item => item.prefix === height)).toBe(true);
    read.mockClear();
    blocks[205] = paragraph(205, 3);
    const edited = await measure(paper(blocks), original, 205);
    expect(read.mock.calls.every(([range]) => !range.content.content.includes(blocks[0]))).toBe(true);
    const full = await measure(paper(blocks));
    expect(edited.pages).toEqual(full.pages);
    expect(edited.hints).toEqual(full.hints);
    expect(edited.all).toBe(221);
    expect(edited.hints[206].prefix).toBe(0);
  });

  it("moves an unchanged suffix by whole sheets and reflows it when column alignment changes", async () => {
    const { measure, read, destroy } = columnFlow();
    const blocks = Array.from({ length: 180 }, (_, i) => paragraph(i));
    const original = await measure(paper(blocks));
    expect(original.all).toBe(90);
    read.mockClear();
    const insert = (extra: Node[]) => paper([...blocks.slice(0, 51), ...extra, ...blocks.slice(51)]);
    const shifted = await measure(insert([paragraph(-1), paragraph(-2)]), original, 51);
    expect(shifted.all).toBe(91);
    expect(shifted.pages).toEqual(Array.from({ length: 182 }, (_, i) => Math.floor(i / 2)));
    expect(read.mock.calls.some(([range]) => range.lastChild === blocks.at(-1))).toBe(false);
    const uneven = await measure(insert([paragraph(-1)]), original, 51);
    expect(uneven.pages).toEqual(Array.from({ length: 181 }, (_, i) => Math.floor(i / 2)));
    expect(uneven.hints.at(-1)?.prefix).toBe(0);
    expect(original.all).toBe(90);
    expect(destroy).toHaveBeenCalledTimes(3);
  });

  it("keeps the last written sheet when editing several sheets of trailing empty paragraphs", async () => {
    const { measure } = columnFlow();
    const text = Array.from({ length: 40 }, (_, i) => paragraph(i));
    const blanks = Array.from({ length: 12 }, () => schema.nodes.paragraph.create());
    const blocks = [...text, ...blanks, paragraph(52)];
    const original = await measure(paper(blocks));
    expect(original.written).toBe(27);
    const cleared = await measure(paper([...text, ...blanks, schema.nodes.paragraph.create()]), original, 52);
    expect(cleared.all).toBe(27);
    expect(cleared.written).toBe(20);
  });

  it("discards a measurement superseded while waiting for assets", async () => {
    const { measure, read, destroy } = columnFlow();
    let current = true;
    read.mockImplementationOnce(async () => { current = false; return .5; });
    expect(await measure(paper([paragraph(0)]), undefined, 0, () => current)).toBeUndefined();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("keeps manual breaks and pictures that affect neighbouring blocks in full flow", () => {
    const { question, image, pageBreak } = schema.nodes;
    const content = paper([paragraph(0), question.create(null, paragraph(1))]);
    expect(independentColumnBlocks(content)).toBe(true);
    expect(independentColumnBlocks(paper([image.create(), question.create(null, [image.create(), image.create()])]))).toBe(true);
    for (const node of [pageBreak.create(), image.create({ layout: "wrap-left" }), image.create({ pictureAnchor: { side: "left" } })]) {
      expect(independentColumnBlocks(paper([content.child(0), question.create(null, node)]))).toBe(false);
    }
    expect(independentColumnBlocks(paper([question.create({ runtimeStyle: { "--chalklee-break-before": "page" } }, paragraph(2))]))).toBe(false);
  });
});
