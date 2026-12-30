import type { Editor } from "@tiptap/core";
import { Schema, type Node } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { pageContentHeightPx, pageSizePx } from "./pageView";
import { chalkLeeColumnLayout } from "./pagination";
import { columnPageAt, columnPrintRanges, columnRange, columnSkips, independentColumnBlocks, independentColumnStyles, measureColumnPages, measuredColumnRules, type ColumnPages } from "./paperColumns";
import { ChalkLeePaginationGapsExtension } from "./extensions/pageGaps";
import { createPaperMeasurer } from "./paperMeasurement";
import { paperBlockOffset } from "./paperRange";

vi.mock("./paperMeasurement", () => ({ createPaperMeasurer: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

const schema = new Schema({ nodes: {
  doc: { content: "block+" }, text: {},
  paragraph: { group: "block", content: "text*", attrs: { columns: { default: 1 } } },
  heading: { group: "block", content: "text*", attrs: { columns: { default: 1 }, level: { default: 2 } } },
  pageBreak: { group: "block" },
  box: { group: "block", content: "block+", attrs: { layout: { default: null } } },
  image: { group: "block", attrs: { layout: { default: null }, freeFloat: { default: null }, pictureAnchor: { default: null } } },
  questionStem: { group: "block", content: "block+" },
  question: { group: "block", content: "block+", attrs: { runtimeStyle: { default: null } } }
} });
const paragraph = (n: number, columns = 1) => schema.nodes.paragraph.create({ columns }, schema.text(String(n)));
const paper = (blocks: Node[]) => schema.nodes.doc.create(null, blocks);

// A browser-like column flow with one paragraph per column and occasional
// long paragraphs. A range can resume in the second column at half zoom.
function columnFlow(indent = 0) {
  const { document, window } = parseHTML("<html><body></body></html>");
  vi.stubGlobal("HTMLElement", window.HTMLElement);
  vi.stubGlobal("getComputedStyle", () => ({ marginTop: "0px", marginLeft: `${indent}px` }));
  const layout = createEmptyChalkLeeDocument("练习");
  Object.assign(layout.appearance.page, {
    columnCount: 2, size: "custom", widthPt: 600, heightPt: 900, marginsPt: { top: 45, left: 45, right: 45, bottom: 45 }
  });
  const pitch = pageSizePx(layout).height + DOCUMENT_PAGE_GAP_PX, height = pageContentHeightPx(layout);
  const { widthPt, gapPt } = chalkLeeColumnLayout(layout.appearance.page);
  const blocks = new Map<number, HTMLElement>();
  const plugins = ChalkLeePaginationGapsExtension.config.addProseMirrorPlugins!.call({} as never);
  let state: EditorState;
  const content = document.createElement("div");
  let bottom = 0;
  Object.assign(content, { getBoundingClientRect: () => ({ top: 0, left: 0, height: bottom }) });
  const destroy = vi.fn(), read = vi.fn(async (range: Node, _height?: number, _current?: () => boolean, _columns?: boolean, prefix = 0) => {
    state = EditorState.create({ doc: range, plugins });
    blocks.clear();
    content.replaceChildren();
    let col = Math.round(prefix / height);
    range.forEach((node, pos) => {
      const manual = node.type.name === "pageBreak";
      const block = document.createElement(manual ? "div" : "p");
      if (manual) block.dataset.chalkleePageBreak = "";
      if (node.attrs.runtimeStyle) {
        block.className = "chalklee-question-object";
        block.style.setProperty("--chalklee-break-before", node.attrs.runtimeStyle["--chalklee-break-before"]);
      }
      if (node.attrs.level === 1 && layout.appearance.page.titleAcrossColumns) block.dataset.acrossColumns = "";
      block.dataset.pos = String(pos);
      content.append(block);
      const fragments = Array.from({ length: node.attrs.columns ?? 1 }, () => {
        const top = Math.floor(col / 2) * pitch / 2, left = col++ % 2 * (widthPt + gapPt) * 2 / 3;
        const size = block.hasAttribute("data-across-columns") ? 20 : height / 2;
        return { top, left: left + indent / 2, bottom: top + size, height: size };
      });
      if (node.attrs.freeFloat) {
        // This picture starts the following column, over the next block.
        const picture = document.createElement("figure");
        picture.setAttribute("data-chalklee-image", "");
        picture.setAttribute("data-image-free", "");
        const rect = { top: Math.floor(col / 2) * pitch / 2, left: col % 2 * (widthPt + gapPt) * 2 / 3, height: 20 };
        Object.assign(picture, { getClientRects: () => [rect] });
        block.append(picture);
      }
      if (manual) col += col % 2;
      Object.assign(block, { getClientRects: () => fragments });
      blocks.set(pos, block as unknown as HTMLElement);
    });
    bottom = (Math.floor((col - 1) / 2) * pitch + height) / 2;
    return .5;
  });
  vi.mocked(createPaperMeasurer).mockReturnValue({
    readRange: read, destroy, content, measure: { get state() { return state; }, view: {
      nodeDOM: (pos: number) => blocks.get(pos), posAtDOM: (el: HTMLElement) => Number(el.dataset.pos),
      dispatch: (tr: Transaction) => { state = state.apply(tr); }
    } }
  } as unknown as ReturnType<typeof createPaperMeasurer>);
  const measure = async (doc: Node, previous?: ColumnPages, unchanged = 0, current = () => true) => {
    let result: ColumnPages | undefined;
    await measureColumnPages({} as Editor, doc, layout, previous, unchanged, current, pages => { result = pages; });
    return result!;
  };
  return { measure, read, destroy, height, layout };
}

describe("windowed paper columns", () => {
  it("measures paragraph spacing and category frames locally but leaves joined paragraphs in full flow", () => {
    const styles = { version: 1 as const, paragraphs: {}, categories: {
      2: { label: "例", kind: "例题" }, 3: { label: "变式", numberStyle: "sub" as const }
    } };
    expect(independentColumnStyles(styles)).toBe(true);
    const body = { id: "body", name: "正文", look: { fontSizePt: 13, lineHeight: 1.4, color: "#253648" } };
    expect(independentColumnStyles({ ...styles, paragraphs: { body }, strong: { color: "#456789" } })).toBe(true);
    expect(independentColumnStyles({ ...styles, paragraphs: { body: { ...body, look: { pageBreakBefore: true } } } })).toBe(true);
    const spaced = { ...body, look: { spaceBeforePt: 6, spaceAfterPt: 4, indentLeftChars: 2, borderRadiusPt: 4 } };
    expect(independentColumnStyles({ ...styles, paragraphs: { body: spaced }, categories: {
      2: { ...styles.categories[2], boxStyleRef: "example", spaceBeforePt: 8 },
      3: { solutionSpacePt: 12 }
    } })).toBe(true);
    for (const look of [{ keepWithNext: true }, { fitWords: true }, { css: "float: left" }]) {
      expect(independentColumnStyles({ ...styles, paragraphs: { body: { ...body, look } } })).toBe(false);
    }
  });

  it("keeps deeply indented paragraphs in the original column across batches", async () => {
    const { measure, height } = columnFlow(192);
    const pages = await measure(paper(Array.from({ length: 96 }, (_, i) => paragraph(i))));
    expect(pages.all).toBe(48);
    expect(columnRange(pages, 40, 40)).toMatchObject({ page: 39, prefix: height });
  });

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

  it("keeps the opening paragraph with consecutive headings beyond the visible column", async () => {
    const { measure } = columnFlow();
    const heading = schema.nodes.heading.create(null, schema.text("标题"));
    const pages = await measure(paper([paragraph(1), paragraph(2), heading, heading, paragraph(3), paragraph(4)]));
    expect(columnRange(pages, 0, 0)).toMatchObject({ from: 0, to: 5 });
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

  it("resumes an interrupted opening before the edit and measures the unseen end", async () => {
    const { layout, read, measure } = columnFlow();
    const blocks = Array.from({ length: 220 }, (_, i) => paragraph(i));
    let interrupted: ColumnPages | undefined;
    await measureColumnPages({} as Editor, paper(blocks), layout, undefined, 0, () => !interrupted, pages => {
      if (pages.through >= 90) interrupted = pages;
    });
    expect(interrupted!.through).toBeLessThan(blocks.length);
    read.mockClear();
    blocks[75] = paragraph(75, 3);
    const edited = paper(blocks);
    const resumed = await measure(edited, interrupted, 75);
    expect(read.mock.calls.some(([range]) => range.content.content.includes(blocks[0]))).toBe(false);
    expect(read.mock.calls.some(([range]) => range.lastChild === blocks.at(-1))).toBe(true);
    const fresh = await measure(edited);
    expect(resumed.pages).toEqual(fresh.pages);
    expect(resumed.all).toBe(fresh.all);
  });

  it("moves cached manual skips with a reused suffix and retains a requested final blank sheet", async () => {
    const { measure, read } = columnFlow();
    const manual = schema.nodes.pageBreak.create();
    const blocks = Array.from({ length: 120 }, (_, i) => paragraph(i));
    blocks.splice(80, 0, manual, manual);
    blocks.push(manual, schema.nodes.paragraph.create());
    const original = await measure(paper(blocks));
    expect(original.pages.slice(80, 83)).toEqual([40, 41, 42]);
    expect(original.written).toBe(64);
    expect(columnSkips(original, 82, 89)).toEqual([]);
    read.mockClear();
    const updated = paper([paragraph(1234), paragraph(1235), ...blocks]);
    const shifted = await measure(updated, original);
    expect(read.mock.calls.some(([range]) => range.content.content.includes(manual))).toBe(false);
    expect(columnSkips(shifted, 80, 89)).toEqual([83, 84].map(index => ({ pos: paperBlockOffset(updated, index), emptyColumns: 1 })));
    expect(shifted.written).toBe(65);
  });

  it("applies a question's forced break only when the preceding block is present", async () => {
    const { measure } = columnFlow();
    const exercise = schema.nodes.question.create({ runtimeStyle: { "--chalklee-break-before": "page" } }, paragraph(2));
    const doc = paper([paragraph(1), exercise, paragraph(3)]);
    const pages = await measure(doc);
    expect(columnSkips(pages, 0, 3)).toEqual([{ pos: doc.child(0).nodeSize, emptyColumns: 1 }]);
    expect(columnSkips(pages, 1, 3)).toEqual([]);
  });

  it("prints only complete questions between forced sheet starts, including a final empty paragraph", async () => {
    const { measure } = columnFlow();
    const question = (i: number, forced = false) => schema.nodes.question.create(
      forced ? { runtimeStyle: { "--chalklee-break-before": "page" } } : null, paragraph(i));
    const doc = paper([...Array.from({ length: 15 }, (_, i) => question(i, i % 2 === 0)), schema.nodes.paragraph.create()]);
    const pages = await measure(doc);
    expect(columnPrintRanges(pages, [1, 4, 8])).toEqual([
      { index: 0, from: 0, to: 2 }, { index: 3, from: 6, to: 8 }, { index: 7, from: 14, to: 16 }
    ]);
    const flow = await measure(paper([question(1), question(2), question(3), question(4), question(5, true)]));
    // A natural column wrap can change in print, even at a question boundary.
    expect(columnPrintRanges(flow, [1])).toBeUndefined();
    expect(columnPrintRanges(flow, [2])).toBeUndefined();
    expect(columnPrintRanges({ ...pages, through: 10 }, [1])).toBeUndefined();
    pages.hints[6].skips = [{ pos: 1, emptyColumns: 1 }];
    expect(columnPrintRanges(pages, [1, 4])).toBeUndefined();
  });

  it("keeps the spanning title when the next sheet enters view and leaves its width clear of rules", async () => {
    const { measure, layout, height } = columnFlow();
    layout.appearance.page.titleAcrossColumns = true;
    const blocks = Array.from({ length: 100 }, (_, i) => paragraph(i));
    blocks[80] = schema.nodes.heading.create({ level: 1 }, schema.text("综合练习"));
    const pages = await measure(paper(blocks));
    // A title pushed to the top can still balance the preceding sheet.
    expect(columnRange(pages, 40, 40).from).toBe(78);
    expect(columnRange(pages, 41, 41).from).toBe(80);
    const rules = measuredColumnRules({ ...pages, count: pages.all }, pages.pitch, height, 2)!;
    expect(rules[0].top).toBe(2 * pages.pitch);
    expect(rules[40]).toEqual({ top: 42 * pages.pitch + 40, height: height - 40 });
    expect(rules[41]).toEqual({ top: 43 * pages.pitch, height });
  });

  it("keeps a picture that floats to the next sheet with the text beside it, including after a move", async () => {
    const { measure } = columnFlow();
    const blocks = Array.from({ length: 92 }, (_, i) => paragraph(i));
    const free = schema.nodes.image.create({ layout: "wrap-right", freeFloat: true });
    blocks[33] = free;
    const pages = await measure(paper(blocks));
    expect(columnRange(pages, 18, 18).from).toBe(35);
    expect(pages.starts.some(start => start.index === 34)).toBe(false);
    blocks[33] = paragraph(33);
    blocks[34] = free;
    const updated = await measure(paper(blocks), pages, 33);
    expect(columnRange(updated, 18, 18).from).toBe(34);
    expect(updated.pages).toEqual(pages.pages);
  });

  it("accepts column pictures with saved anchors but rejects nested breaks and unsupported wrapping", () => {
    const { question, image, pageBreak } = schema.nodes;
    const content = paper([paragraph(0), question.create(null, paragraph(1))]);
    expect(independentColumnBlocks(content)).toBe(true);
    expect(independentColumnBlocks(paper([paragraph(0), pageBreak.create(), paragraph(1)]))).toBe(true);
    const wrapped = image.create({ layout: "wrap-left" });
    const inStem = (pic: Node) => paper([question.create(null, schema.nodes.questionStem.create(null, [pic, paragraph(1)]))]);
    expect(independentColumnBlocks(inStem(wrapped))).toBe(true);
    expect(independentColumnBlocks(paper([wrapped, paragraph(2)]))).toBe(false);
    const box = schema.nodes.box.create({ layout: "wrap-right" }, paragraph(1));
    expect(independentColumnBlocks(paper([box, paragraph(2), pageBreak.create(), paragraph(3)]))).toBe(false);
    const free = image.create({ layout: "wrap-right", freeFloat: true, pictureAnchor: { blockId: "later" } });
    expect(independentColumnBlocks(inStem(free))).toBe(true);
    expect(independentColumnBlocks(paper([free, paragraph(2)]))).toBe(true);
    expect(independentColumnBlocks(paper([question.create(null, free)]))).toBe(false);
    expect(independentColumnBlocks(paper([image.create(), question.create(null, [image.create(), image.create()])]))).toBe(true);
    for (const node of [pageBreak.create(), image.create({ layout: "wrap-left" }), image.create({ pictureAnchor: { side: "left" } })]) {
      expect(independentColumnBlocks(paper([content.child(0), question.create(null, node)]))).toBe(false);
    }
    expect(independentColumnBlocks(paper([question.create({ runtimeStyle: { "--chalklee-break-before": "page" } }, paragraph(2))]))).toBe(true);
  });
});
