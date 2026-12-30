import { describe, expect, it, vi } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { DecorationSet } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/core";
import { parseHTML } from "linkedom";
import { chalkLeeLongTables, discardChalkLeeFlowMeasurements, measureChalkLeePagination, rememberChalkLeeDisplayedFlow } from "./paginationMeasure";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { pageContentHeightPx } from "./pageView";
import { ChalkLeePaginationGapsExtension, chalkLeePaginationGapsKey, setChalkLeeColumnPageBreaks, setChalkLeePageGaps } from "./extensions/pageGaps";
import { chalkLeeEditedTopLevelText, chalkLeeEditedInlineImageStem, chalkLeeEditedTopLevelStem, createChalkLeePaginationSettler, keepChalkLeeQuestionOpeningsTogether, keepChalkLeeQuestionStartsTogether, measureWithoutChalkLeePageGaps, replaceChalkLeeFlowRanges } from "./pagination";
import { chalkLeeLayoutAssetsLoading, keepChalkLeeFrameEdges } from "./pagination";
import { chalkLeeColumnPageCount, chalkLeeColumnsRemaining, chalkLeeNodeEndPositionAt, chalkLeeNodeStartPositionAt, currentChalkLeeViewportPage, keepChalkLeeHeadingsWithNext, keepChalkLeeOptionMarkersWithContent, keepChalkLeeShortGroupsTogether, measureChalkLeeGapHeightAbove, mergeChalkLeeFlowLines, paginateChalkLeeFlow, tableRowBreakAvailability, type ChalkLeePaginationFlowItem } from "./pagination";

describe("ChalkLee pagination", () => {
  it("breaks before a stack that would clear past the bottom of the page, but lets pictures fit side by side", () => {
    const slot = '<div data-picture-side="left"><figure data-chalklee-image data-image-layout="wrap-left"></figure></div>';
    const { document, window } = parseHTML(`<main><p data-node-id="before"></p>${slot}${slot}<p data-node-id="beside"></p></main>`);
    const content = document.querySelector("main")!;
    const paper = createEmptyChalkLeeDocument("讲义");
    const top = pageContentHeightPx(paper) - 100;
    const schema = new Schema({ nodes: { doc: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {} } });
    const doc = schema.nodes.doc.create(null, [schema.nodes.paragraph.create(), schema.nodes.paragraph.create()]);
    const editor = { state: EditorState.create({ doc }), view: {
      dom: content, posAtDOM: (node: Element) => node === content.firstElementChild ? 1 : node.matches("div") ? 2 : 3
    } } as unknown as Editor;
    const place = (el: HTMLElement, y: number, height: number) => {
      el.getBoundingClientRect = () => ({ top: y, bottom: y + height, height, left: 0, width: 400 }) as DOMRect;
      el.getClientRects = () => [el.getBoundingClientRect()] as unknown as DOMRectList;
    };
    place(content, 0, top + 160);
    place(content.querySelector("p")!, 0, 20);
    place(content.querySelector("p:last-child")!, top, 20);
    for (const slot of content.querySelectorAll("div")) {
      slot.style.setProperty("--chalklee-image-drop", "10px");
      place(slot, top, 0);
      place(slot.firstElementChild as HTMLElement, top + 10, 75);
    }
    vi.stubGlobal("Element", window.Element);
    vi.stubGlobal("Text", window.Text);
    vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });
    try {
      const breaks = () => measureChalkLeePagination(editor, content, paper, 1).gaps.map(gap => gap.pos);
      expect(breaks()).toEqual([]);
      place(content.querySelectorAll("figure")[1], top + 85, 75);
      expect(breaks()).toEqual([2]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("breaks before styled paragraphs and keeps a subtitle with the next paragraph", () => {
    const { document, window } = parseHTML('<main><p data-node-id="a"></p><p data-node-id="b" data-pstyle="role.subtitle"></p><p data-node-id="c"></p></main>');
    const content = document.querySelector("main")!;
    const paper = createEmptyChalkLeeDocument("讲义");
    const height = pageContentHeightPx(paper);
    const paragraphs = [...content.querySelectorAll("p")];
    const schema = new Schema({ nodes: { doc: { content: "paragraph+", attrs: { runtimeLayout: {} } }, paragraph: { content: "text*" }, text: {} } });
    const rect = (top: number) => ({ top, bottom: top + 20, height: 20, left: 0, width: 400 }) as DOMRect;
    content.getBoundingClientRect = () => rect(0);
    const measure = (look: { pageBreakBefore?: boolean; keepWithNext?: boolean }, top: number) => {
      const styles = { version: 1, paragraphs: { "role.subtitle": { id: "role.subtitle", name: "副标题", look } } };
      const doc = schema.nodes.doc.create({ runtimeLayout: { styles } }, paragraphs.map(() => schema.nodes.paragraph.create()));
      paragraphs.forEach((p, i) => {
        p.getBoundingClientRect = () => rect([0, top, top + 20][i]);
        p.getClientRects = () => [p.getBoundingClientRect()] as unknown as DOMRectList;
      });
      const editor = { state: EditorState.create({ doc }), view: {
        dom: content, posAtDOM: (p: HTMLParagraphElement) => paragraphs.indexOf(p) * 2 + 1
      } } as unknown as Editor;
      return measureChalkLeePagination(editor, content, paper, 1).gaps.map(gap => gap.pos);
    };
    vi.stubGlobal("Element", window.Element);
    vi.stubGlobal("Text", window.Text);
    vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });
    try {
      expect(measure({}, 50)).toEqual([]);
      expect(measure({ pageBreakBefore: true }, 50)).toEqual([2]);
      expect(measure({}, height - 25)).toEqual([4]);
      expect(measure({ keepWithNext: true }, height - 25)).toEqual([2]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("pages the text of the solutions collected at the end, each question's label with its answer", () => {
    const entry = '<article class="chalklee-print-solution-entry"><h3 hidden></h3><h4>第 1 题</h4><div class="chalklee-output-appendix-contents"><section data-chalklee-region="answer"><p>略</p></section></div></article>';
    const { document, window } = parseHTML(`<main><p>题干</p><section data-chalklee-output-appendix contenteditable="false"><h2>参考答案</h2><div class="chalklee-output-appendix-contents">${entry.repeat(3)}</div></section></main>`);
    const content = document.querySelector("main")!;
    const paper = createEmptyChalkLeeDocument("试卷"), height = pageContentHeightPx(paper);
    const schema = new Schema({ nodes: { doc: { content: "block+" }, paragraph: { group: "block", content: "text*" }, text: {},
      outputAppendix: { group: "block", content: "outputAppendixEntry+" }, outputAppendixEntry: { content: "questionAnswer+" }, questionAnswer: { content: "paragraph+" } } });
    const { doc: root, paragraph, outputAppendix, outputAppendixEntry, questionAnswer } = schema.nodes;
    const collected = [0, 1, 2].map(() => outputAppendixEntry.create(null, questionAnswer.create(null, paragraph.create(null, schema.text("略")))));
    const doc = root.create(null, [paragraph.create(null, schema.text("题干")), outputAppendix.create(null, collected)]);
    const articles = [...content.querySelectorAll("article")], starts = articles.map((_, index) => 5 + index * collected[0].nodeSize);
    const editor = { state: EditorState.create({ doc }), view: { dom: content, posAtDOM: (node: Node, offset: number) => {
      const element = (node.nodeType === 3 ? node.parentElement : node) as Element, index = articles.findIndex(article => article.contains(element));
      if (index < 0) return 1 + offset;
      return starts[index] + (element.matches("p") ? 3 : element.matches("section") ? 2 : 1) + offset;
    } } } as unknown as Editor;
    const place = (element: Element, top: number, tall: number) => {
      element.getBoundingClientRect = () => ({ top, bottom: top + tall, height: tall, left: 0, width: 400 }) as DOMRect;
      element.getClientRects = () => (tall ? [element.getBoundingClientRect()] : []) as unknown as DOMRectList;
    };
    content.querySelectorAll("*").forEach(element => place(element, 0, 20));
    place(content, 0, height + 100);
    const measure = (tops: number[]) => {
      place(content.querySelector("[data-chalklee-output-appendix]")!, 40, height);
      articles.forEach((article, index) => {
        place(article, tops[index], 60);
        place(article.querySelector("h3")!, 0, 0);
        place(article.querySelector("h4")!, tops[index], 20);
        for (const part of article.querySelectorAll("section, p")) place(part, tops[index] + 25, 20);
      });
      return measureChalkLeePagination(editor, content, paper, 1).gaps.map(gap => gap.pos);
    };
    document.createRange = () => {
      let text: Node;
      return { selectNodeContents: (node: Node) => { text = node; }, setStart() {}, setEnd() {}, getClientRects: () => text.parentElement!.getClientRects() } as unknown as Range;
    };
    document.createTreeWalker = ((from: Node, _show: number, filter: { acceptNode(node: Node): number }) => {
      const found: Node[] = [];
      const visit = (node: Node) => node.childNodes.forEach(child => {
        const accepted = filter.acceptNode(child);
        if (accepted === 2) return;
        if (accepted === 1) found.push(child);
        visit(child);
      });
      visit(from);
      return { nextNode: () => found.shift() ?? null };
    }) as unknown as typeof document.createTreeWalker;
    vi.stubGlobal("Element", window.Element);
    vi.stubGlobal("Text", window.Text);
    vi.stubGlobal("NodeFilter", { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 });
    try {
      expect(measure([80, 160, 240])).toEqual([]);
      // Its label would still fit on the page, the answer would not.
      expect(measure([80, 160, height - 40])).toEqual([starts[2]]);
      expect(measure([80, height - 40, height + 40])).toEqual([starts[1]]);
    } finally { vi.unstubAllGlobals(); }
  });

  it.each(["chalklee-auto-image-cell", "chalklee-image-lift"])("measures %s after pictures move out of their separate blocks", async cell => {
    const { document, window } = parseHTML(`<main>
      <img><img>
      <div><div class="${cell}"></div><div class="${cell}"></div></div>
    </main>`);
    const content = document.querySelector("main")!;
    content.getClientRects = () => [] as unknown as DOMRectList;
    const images = Array.from(content.querySelectorAll("img"));
    for (const image of images) Object.defineProperty(image, "complete", { value: true });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("document", document);
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => frames.push(fn));
    try {
      const ready = vi.fn();
      const loading = chalkLeeLayoutAssetsLoading(content);
      expect(loading).not.toBeNull();
      const done = loading!.then(ready);
      const cells = content.querySelectorAll("." + cell);
      cells[0].append(images[0]);
      frames.shift()!(0);
      await Promise.resolve();
      expect(ready).not.toHaveBeenCalled();
      images[1].remove();
      const replacement = document.createElement("img");
      Object.defineProperty(replacement, "complete", { value: false });
      cells[1].append(replacement);
      frames.shift()!(16);
      await Promise.resolve();
      expect(ready).not.toHaveBeenCalled();
      replacement.dispatchEvent(new window.Event("load"));
      await done;
      expect(ready).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps three-line introductions whole and allows longer introductions to split between pairs", () => {
    const lines = Array.from({ length: 6 }, (_, index) => ({ pos: index * 10, top: index * 20, bottom: index * 20 + 20 }));
    expect(keepChalkLeeQuestionOpeningsTogether(lines, [{ from: 10, to: 40 }], 100)).toEqual([
      lines[0], { ...lines[1], bottom: lines[3].bottom }, lines[4], lines[5]
    ]);
    expect(keepChalkLeeQuestionOpeningsTogether(lines, [{ from: 10, to: 50 }], 100)).toEqual([
      lines[0], { ...lines[1], bottom: lines[2].bottom }, { ...lines[3], bottom: lines[4].bottom }, lines[5]
    ]);
  });
  it("keeps a long question's first two lines with its heading without binding the whole question", () => {
    const flow = [{ pos: 1, top: 0, bottom: 70 }, { pos: 10, top: 70, bottom: 80 },
      { pos: 20, top: 80, bottom: 95 }, { pos: 30, top: 95, bottom: 110 }, { pos: 40, top: 110, bottom: 180 }];
    const openings = [{ from: 20, to: 40 }];
    const grouped = keepChalkLeeQuestionOpeningsTogether(flow, openings, 100);
    expect(paginateChalkLeeFlow(keepChalkLeeHeadingsWithNext(grouped, [{ from: 10, to: 20 }], 100), 100)[0])
      .toMatchObject({ pos: 10, startPx: 70 });
    expect(grouped.at(-1)).toEqual(flow.at(-1));
    expect(keepChalkLeeQuestionOpeningsTogether(flow, [{ from: 20, to: 30 }], 100)).toEqual(flow);
    const manual = flow.map(item => item.pos === 30 ? { ...item, forced: true } : item);
    expect(keepChalkLeeQuestionOpeningsTogether(manual, openings, 100)).toEqual(manual);
  });
  it("goes on with an answer or analysis on the next page, two lines or more on either side", () => {
    const lines = (count: number) => Array.from({ length: count }, (_, index) => ({ pos: 12 + index * 10, top: 100 + index * 20, bottom: 120 + index * 20 }));
    const solution = (count: number) => ({ from: 11, to: 12 + count * 10, solutionBottom: 106 + count * 20, start: { pos: 10, top: 92 } });
    const paged = (items: ReturnType<typeof lines>, count = items.length) => keepChalkLeeQuestionOpeningsTogether(items, [solution(count)], 600).map(item => [item.pos, item.top, item.bottom]);
    // Its label and frame go with the first line and the last; up to three lines stay whole.
    expect(paged(lines(6))).toEqual([[10, 92, 140], [32, 140, 160], [42, 160, 180], [52, 180, 226]]);
    expect(paged(lines(3))).toEqual([[10, 92, 166]]);
    expect(paged(lines(1))).toEqual([[10, 92, 126]]);
    // An empty line is no second line, and a picture stands without one.
    const spaced = lines(5).map((line, index) => index === 1 ? { ...line, blank: true } : line);
    expect(paged(spaced)).toEqual([[10, 92, 160], [42, 160, 206]]);
    const [first, second] = lines(2);
    const drawn = [first, second, { pos: 32, top: 140, bottom: 440 }];
    expect(paged(drawn)).toEqual([[10, 92, 140], [32, 140, 440]]);
  });
  it("breaks before a long question, not inside its numbered first paragraph", () => {
    const flow = [{ pos: 1, top: 0, bottom: 90 }, { pos: 12, top: 92, bottom: 102 }, { pos: 20, top: 102, bottom: 112 }, { pos: 30, top: 112, bottom: 180 }];
    const opening = { from: 11, to: 25, start: { pos: 10, top: 90 } };
    const grouped = keepChalkLeeQuestionOpeningsTogether(flow, [opening], 100);
    expect(paginateChalkLeeFlow(grouped, 100)[0]).toMatchObject({ pos: 10 });
    // Content of the question measured above the paragraph keeps its own break.
    const leading = [flow[0], { pos: 10.5, top: 90, bottom: 92 }, ...flow.slice(1)];
    expect(keepChalkLeeQuestionOpeningsTogether(leading, [opening], 100)[2]).toMatchObject({ pos: 12 });
  });
  it("breaks before a question that starts a page when the one above it just fills the page", () => {
    // The question begins at 102, past the foot of the page, and its first line would overflow too.
    const opening = { pos: 20, top: 102, bottom: 102, forced: true };
    const lines = [{ pos: 1, top: 0, bottom: 98 }, opening, { pos: 22, top: 102, bottom: 120 }, { pos: 30, top: 120, bottom: 140 }];
    const questions = [{ from: 0, to: 20, top: 0 }, { from: 20, to: 40, top: 102 }];
    const start = { pos: 20, top: 102 };
    const flow = keepChalkLeeQuestionStartsTogether(
      keepChalkLeeQuestionOpeningsTogether(lines, [{ from: 21, to: 29, start }], 100), questions);
    expect(paginateChalkLeeFlow(flow, 100).map(({ pos, startPx, fillPx }) => ({ pos, startPx, fillPx })))
      .toEqual([{ pos: 20, startPx: 102, fillPx: -2 }]);
    // Tall glyphs can reach above the question's own top edge.
    expect(paginateChalkLeeFlow([lines[0], { pos: 22, top: 99, bottom: 120 }, opening, lines[3]], 100).map(gap => gap.pos)).toEqual([20]);
    // A line that overflows before the requested break still moves first.
    expect(paginateChalkLeeFlow([lines[0], { pos: 10, top: 98, bottom: 116 }, { pos: 20, top: 118, bottom: 118, forced: true },
      { pos: 22, top: 118, bottom: 130 }], 100).map(gap => gap.pos)).toEqual([10, 20]);
  });

  it("moves a page break at a question's first content before the question so its handle never stays behind", () => {
    // A passage starting with a centered title or an image/table has its first flow item inside the question.
    const flow = [
      { pos: 1, top: 0, bottom: 85 },
      { pos: 14, top: 88, bottom: 112 },
      { pos: 30, top: 112, bottom: 180 }
    ];
    const started = keepChalkLeeQuestionStartsTogether(flow, [{ from: 10, to: 60, top: 86 }]);
    expect(paginateChalkLeeFlow(started, 100)).toMatchObject([{ pos: 10, startPx: 86 }]);
    // Later lines inside the question still paginate normally when the first line fits.
    const split = keepChalkLeeQuestionStartsTogether([
      { pos: 14, top: 70, bottom: 92 },
      { pos: 30, top: 92, bottom: 118 }
    ], [{ from: 10, to: 60, top: 68 }]);
    expect(paginateChalkLeeFlow(split, 100)).toMatchObject([{ pos: 30, startPx: 92 }]);
    // A heading already merged before the question keeps its heading start.
    const withHeading = keepChalkLeeQuestionStartsTogether([
      { pos: 5, top: 76, bottom: 112 },
      { pos: 30, top: 112, bottom: 180 }
    ], [{ from: 10, to: 60, top: 88 }]);
    expect(withHeading[0]).toMatchObject({ pos: 5, top: 76 });
    expect(withHeading[1]).toMatchObject({ pos: 30, top: 112 });
    // A long table opening a question moves the whole question when breaking at the table's opening.
    const withTable = keepChalkLeeQuestionStartsTogether([
      { pos: 1, top: 0, bottom: 80 },
      { pos: 15, top: 84, bottom: 110, kind: "table", tableGroup: "t1", tableStart: 12 },
      { pos: 25, top: 110, bottom: 150, kind: "table", tableGroup: "t1" }
    ], [{ from: 10, to: 60, top: 82 }]);
    expect(paginateChalkLeeFlow(withTable, 100)).toMatchObject([{ pos: 10, startPx: 82 }]);
  });
  it("tracks earlier lines across adjacent questions and preserves nested and visually reordered openings", () => {
    const lines = [
      { pos: 0, top: 0, bottom: 20 }, { pos: 11, top: 18, bottom: 28 },
      { pos: 31, top: 32, bottom: 42 }, { pos: 34, top: 42, bottom: 52 },
      { pos: 61, top: 62, bottom: 72 }
    ];
    const questions = [{ from: 10, to: 20, top: 18 }, { from: 30, to: 50, top: 30 }, { from: 60, to: 70, top: 60 }];
    const grouped = keepChalkLeeQuestionStartsTogether(lines, questions);
    expect(grouped.map(line => line.pos)).toEqual([0, 11, 30, 34, 60]);
    const reordered = keepChalkLeeQuestionStartsTogether([lines[0], lines[1], lines[3], lines[2], lines[4]], questions);
    expect(reordered.map(line => line.pos)).toEqual([0, 11, 34, 30, 60]);
    expect(keepChalkLeeQuestionStartsTogether(lines, [{ from: 28, to: 55, top: 29 }, questions[1]])[2].pos).toBe(28);
    expect(keepChalkLeeQuestionOpeningsTogether(lines, [
      { from: 5, to: 7 }, { from: 30, to: 40, start: { pos: 30, top: 30 } }, { from: 60, to: 70 }
    ], 100).map(line => line.pos)).toEqual([0, 11, 30, 61]);
  });
  it("keeps opening lines together when another column is drawn first", () => {
    const lines = [5, 80, 22, 24, 52, 55, 95].map((pos, i) => ({ pos, top: i * 10, bottom: i * 10 + 10 }));
    const openings = [{ from: 10, to: 15 }, { from: 21, to: 25 },
      { from: 51, to: 56, start: { pos: 49, top: 38 } }, { from: 92, to: 96 }];
    expect(keepChalkLeeQuestionOpeningsTogether(lines, openings, 100)).toEqual([
      lines[0], lines[1], { ...lines[2], bottom: 40 }, { pos: 49, top: 38, bottom: 60 }, lines[6]
    ]);
  });
  it("keeps headings with the following visible line after a later heading has been joined", () => {
    const lines = [1, 52, 60, 22, 30, 70].map((pos, i) => ({ pos, top: i * 10, bottom: i * 10 + 10 }));
    const result = keepChalkLeeHeadingsWithNext(lines, [{ from: 21, to: 25 }, { from: 51, to: 55 }], 100);
    expect(result.map(({ pos, bottom }) => [pos, bottom])).toEqual([[1, 10], [51, 30], [21, 50], [70, 60]]);
  });
  it("moves empty lines on to the next page like written ones, and keeps a heading with the writing below them", () => {
    const line = (pos: number, top: number, blank?: true) => ({ pos, top, bottom: top + 10, ...(blank ? { blank } : {}) });
    // A run of empty lines after the text: the first one past the page's end begins the next page.
    expect(paginateChalkLeeFlow([line(1, 0), line(11, 70, true), line(12, 80, true), line(13, 90, true), line(14, 100, true)], 100))
      .toMatchObject([{ pos: 14, startPx: 100 }]);
    // A heading with empty lines below it goes along with the first written line.
    const flow = [line(1, 0), line(20, 70), line(31, 80, true), line(32, 90, true), line(40, 100)];
    const kept = keepChalkLeeHeadingsWithNext(mergeChalkLeeFlowLines(flow), [{ from: 20, to: 30 }], 100);
    expect(paginateChalkLeeFlow(kept, 100)).toMatchObject([{ pos: 20, startPx: 70 }]);
  });
  it("moves a tall inline formula with its prefix and punctuation instead of splitting the line", () => {
    const lines = mergeChalkLeeFlowLines([
      { pos: 1, top: 0, bottom: 20 },
      { pos: 30, top: 110, bottom: 130 },
      { pos: 40, top: 100, bottom: 140, inline: true },
      { pos: 41, top: 110, bottom: 130 },
      { pos: 45, top: 145, bottom: 165 }
    ]);
    expect(lines.map(({ pos, top, bottom }) => ({ pos, top, bottom }))).toEqual([
      { pos: 1, top: 0, bottom: 20 },
      { pos: 30, top: 100, bottom: 140 },
      { pos: 45, top: 145, bottom: 165 }
    ]);
    expect(paginateChalkLeeFlow(lines, 120)).toMatchObject([{ pos: 30, startPx: 100 }]);
  });

  it("measures page gaps and repeated headers once for all lines in a reflow", () => {
    const bounds = [{ top: 100, height: 40 }, { top: 140, height: 20 }, { top: 200, height: 0 }, { top: 300, height: 50 }];
    const elements = bounds.map(rect => ({ getBoundingClientRect: vi.fn(() => ({ ...rect })) }));
    const content = { querySelectorAll: vi.fn(() => elements) } as unknown as HTMLElement;
    const onGap = vi.fn();
    const above = measureChalkLeeGapHeightAbove(content, onGap);
    expect(above(90)).toBe(0);
    expect(above(120)).toBe(20);
    expect(above(150)).toBe(50);
    expect(above(160)).toBe(60);
    expect(above(325)).toBe(85);
    for (let y = 0; y < 1000; y++) above(y);
    expect(content.querySelectorAll).toHaveBeenCalledOnce();
    elements.forEach(element => expect(element.getBoundingClientRect).toHaveBeenCalledOnce());
    expect(onGap.mock.calls).toEqual([[elements[0], 40], [elements[1], 20], [elements[3], 50]]);
    bounds[0].height = 30;
    expect(above(200)).toBe(60);
    expect(measureChalkLeeGapHeightAbove(content)(200)).toBe(50);
  });

  it("reuses unchanged text and formula positions through edits and remeasures changed DOM", () => {
    const { document, window } = parseHTML(`<html><body><main class="chalklee-paper"><div class="chalklee-editor-content">
      <section><p data-line-top="20">First question</p></section>
      <section><p data-line-top="1100">Second question<span data-chalklee-inline-math></span></p></section>
    </div></main></body></html>`);
    const content = document.querySelector<HTMLElement>(".chalklee-editor-content")!;
    const [first, second] = Array.from(content.querySelectorAll("section"));
    const secondText = second.querySelector("p")!;
    const formula = secondText.querySelector<HTMLElement>("span")!;
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, width: 500 }) as DOMRect;
    content.getBoundingClientRect = () => rect(0, 1200);
    first.getBoundingClientRect = () => rect(0, 100);
    second.getBoundingClientRect = () => rect(100, 1100);
    formula.getBoundingClientRect = vi.fn(() => rect(Number(secondText.getAttribute("data-line-top")) - 10, 26));
    formula.getClientRects = () => [formula.getBoundingClientRect()] as unknown as DOMRectList;
    // Supply line geometry while exercising the real DOM and mutation records.
    const createWalker = document.createTreeWalker.bind(document);
    vi.spyOn(document, "createTreeWalker").mockImplementation(root => createWalker(root, 4));
    let measured: Node;
    const lineRects = vi.fn((node: Node) => [rect(Number(node.parentElement?.getAttribute("data-line-top")), 16)]);
    vi.spyOn(document, "createRange").mockImplementation(() => ({
      selectNodeContents: (node: Node) => { measured = node; },
      setStart() {},
      setEnd() {},
      getClientRects: () => lineRects(measured)
    }) as unknown as Range);
    for (const key of ["Element", "HTMLElement", "Text", "MutationObserver"] as const) vi.stubGlobal(key, window[key]);
    vi.stubGlobal("NodeFilter", { SHOW_ELEMENT: 1, SHOW_TEXT: 4 });
    Object.defineProperty(document, "fonts", { value: { status: "loaded", ready: Promise.resolve() } });
    const schema = new Schema({ nodes: {
      doc: { content: "question+" }, question: { content: "questionStem" },
      questionStem: { content: "paragraph" }, paragraph: { content: "(text | mathInline)*" },
      mathInline: { inline: true, atom: true }, text: {}
    }});
    const question = (text: string, math = false) => schema.nodes.question.create(null, schema.nodes.questionStem.create(null,
      schema.nodes.paragraph.create(null, math ? [schema.text(text), schema.nodes.mathInline.create()] : [schema.text(text)])));
    let state = EditorState.create({ doc: schema.nodes.doc.create(null, [question("First question"), question("Second question", true)]) });
    const editor = {
      get state() { return state; },
      view: {
        nodeDOM: (pos: number) => pos === 0 ? first : second,
        posAtDOM: (node: Node, offset: number) => (node.parentElement === secondText ? state.doc.firstChild!.nodeSize : 0)
          + 3 + (node === formula ? "Second question".length : offset)
      }
    } as unknown as Editor;
    const paper = createEmptyChalkLeeDocument("试卷");
    try {
      const initial = measureChalkLeePagination(editor, content, paper, 1, "full");
      expect(initial.gaps).toMatchObject([{ pos: state.doc.firstChild!.nodeSize + 3, startPx: 1090 }]);

      lineRects.mockClear();
      vi.mocked(formula.getBoundingClientRect).mockClear();
      state = state.apply(state.tr.insertText("x", 4));
      const edited = measureChalkLeePagination(editor, content, paper, 1, "edit");
      expect(edited.gaps).toMatchObject([{ pos: initial.gaps[0].pos + 1, startPx: 1090 }]);
      expect(lineRects).not.toHaveBeenCalledWith(secondText.firstChild);
      expect(formula.getBoundingClientRect).not.toHaveBeenCalled();

      secondText.setAttribute("data-line-top", "400");
      expect(measureChalkLeePagination(editor, content, paper, 1, "edit")).toEqual({ pageCount: 1, gaps: [] });
    } finally {
      discardChalkLeeFlowMeasurements(content);
      vi.unstubAllGlobals();
    }
  });

  it("keeps the same breaks as full measurement when an edited paragraph pushes the next page down", () => {
    const { document, window } = parseHTML(`<html><body><main class="chalklee-paper"><div class="chalklee-editor-content">${"<p>x</p>".repeat(64)}</div></main></body></html>`);
    const content = document.querySelector<HTMLElement>(".chalklee-editor-content")!;
    const paragraphs = [...content.querySelectorAll("p")];
    const schema = new Schema({ nodes: { doc: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {} } });
    const paragraph = schema.nodes.paragraph.create(null, schema.text("x"));
    let state = EditorState.create({ doc: schema.nodes.doc.create(null, paragraphs.map(() => paragraph)) });
    const editor = {
      get state() { return state; },
      view: {
        dom: content, nodeDOM: (pos: number) => paragraphs[state.doc.resolve(pos).index()],
        posAtDOM: (text: Text, offset: number) => {
          const i = paragraphs.indexOf(text.parentElement as HTMLParagraphElement);
          return state.doc.resolve(0).posAtIndex(i) + 1 + offset;
        }
      }
    } as unknown as Editor;
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, width: 500 }) as DOMRect;
    let extra = 0;
    content.getBoundingClientRect = () => rect(0, 64 * 30 + extra);
    paragraphs.forEach((p, i) => { p.getBoundingClientRect = () => rect(i * 30 + (i > 1 ? extra : 0), 30 + (i === 1 ? extra : 0)); });
    const walker = document.createTreeWalker.bind(document);
    vi.spyOn(document, "createTreeWalker").mockImplementation(root => walker(root, 4));
    let selected: Text, roundedLine: HTMLElement | undefined;
    vi.spyOn(document, "createRange").mockImplementation(() => ({
      selectNodeContents(text: Text) { selected = text; },
      setStart() {}, setEnd() {},
      getClientRects: () => {
        const bounds = selected.parentElement!.getBoundingClientRect();
        return [selected.parentElement === roundedLine ? rect(bounds.top, bounds.height + .02) : bounds];
      }
    }) as unknown as Range);
    for (const key of ["Element", "HTMLElement", "Text", "MutationObserver"] as const) vi.stubGlobal(key, window[key]);
    vi.stubGlobal("NodeFilter", { SHOW_ELEMENT: 1, SHOW_TEXT: 4 });
    Object.defineProperty(document, "fonts", { value: { status: "loaded", ready: Promise.resolve() } });
    const paper = createEmptyChalkLeeDocument("Paper");
    try {
      const before = measureChalkLeePagination(editor, content, paper, 1, "full");
      rememberChalkLeeDisplayedFlow(content);
      state = state.apply(state.tr.insertText("more", 5));
      paragraphs[1].textContent = "xmore";
      extra = 90;
      const edit = measureChalkLeePagination(editor, content, paper, 1, "edit");
      expect(edit.gaps[0].pos).toBeLessThan(before.gaps[0].pos);
      expect(edit).toEqual(measureChalkLeePagination(editor, content, paper, 1, "full"));

      // Without a displayed snapshot the whole-paper pass reuses cached line
      // rectangles. A tiny rounding change after a move can tip the last line.
      const height = pageContentHeightPx(paper);
      const last = Math.floor(height / 30) - 1;
      extra = height - (last + 1) * 30 - .51;
      measureChalkLeePagination(editor, content, paper, 1, "full");
      extra += 1;
      roundedLine = paragraphs[last];
      state = state.apply(state.tr.insertText("y", 5));
      paragraphs[1].textContent = "xymore";
      const shifted = measureChalkLeePagination(editor, content, paper, 1, "edit");
      expect(shifted.gaps[0].pos).toBe(state.doc.resolve(0).posAtIndex(last) + 1);
      expect(shifted).toEqual(measureChalkLeePagination(editor, content, paper, 1, "full"));
    } finally {
      discardChalkLeeFlowMeasurements(content);
      vi.unstubAllGlobals();
    }
  });

  it("replaces question ranges in supplied order and preserves untouched flow items", () => {
    const item = (pos: number) => ({ pos, top: pos, bottom: pos + 1 });
    const items = [30, 20, 5, 10, 29, 8].map(item);
    const body = { from: 8, to: 20, top: 7, bottom: 19 };
    const solution = { from: 20, to: 30, top: 19, bottom: 31 };
    const bodyItem = { pos: 8, top: 7, bottom: 19 };
    const solutionItem = { pos: 20, top: 19, bottom: 31 };
    expect(replaceChalkLeeFlowRanges(items, [body, solution])).toEqual([
      item(30), item(5), bodyItem, solutionItem
    ]);
    const group = { from: 4, to: 20, top: 3, bottom: 19 };
    expect(replaceChalkLeeFlowRanges(items, [body, solution, group])).toEqual([
      item(30), solutionItem, { pos: 4, top: 3, bottom: 19 }
    ]);
    expect(replaceChalkLeeFlowRanges(items, [group, body, solution])).toEqual([
      item(30), { pos: 4, top: 3, bottom: 19 }, bodyItem, solutionItem
    ]);
  });

  it("preserves block, inline and repeated header widgets through edits in a long paper", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "section+" }, section: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {}
    } });
    const paragraph = schema.nodes.paragraph.create(null, schema.text("abc"));
    const section = schema.nodes.section.create(null, [paragraph, paragraph]);
    const doc = schema.nodes.doc.create(null, Array.from({ length: 400 }, () => section));
    const plugins = ChalkLeePaginationGapsExtension.config.addProseMirrorPlugins!.call({} as never);
    let state = EditorState.create({ doc, plugins });
    const dispatch = (tr: Transaction) => { state = state.apply(tr); };
    const editor = { get state() { return state; }, view: { dispatch } } as unknown as Editor;
    const header = { rows: [parseHTML("<table><tr></tr></table>").document.querySelector("tr")!], heightPx: 18, signature: "a" };
    const positions = Array.from({ length: 400 }, (_, i) => i * section.nodeSize + [0, 3, 6][i % 3]);
    positions.push(doc.content.size);
    setChalkLeePageGaps(editor, positions.map((pos, i) => ({
      pos, page: i + 2, startPx: i * 900, fillPx: 24, marginTopPx: 80, marginBottomPx: 80,
      marginLeftPx: 80, marginRightPx: 80, bandPx: 32,
      ...(i % 3 === 2 ? { kind: "table" as const, tableHeader: header, tableColumns: 2 } : {})
    })));
    const found = chalkLeePaginationGapsKey.getState(state)!.decorations.find();
    const expected = positions.flatMap((pos, i) => i % 3 === 2 ? [pos, pos] : [pos]);
    expect(found.map(d => d.from).sort((a, b) => a - b)).toEqual(expected);
    let reference = DecorationSet.create(doc, found);
    const widgets = (set: ReturnType<DecorationSet["forChild"]>) => {
      if (!(set instanceof DecorationSet)) throw Error("Expected only point widgets");
      return set.find().map(d => [d.from, d.to, d.spec.key]);
    };
    const compare = () => {
      const plugin = plugins[0];
      const view = plugin.props.decorations!.call(plugin, state) as DecorationSet;
      expect(widgets(view)).toEqual(widgets(reference));
      state.doc.forEach((node, pos) => {
        expect(widgets(view.forChild(pos, node))).toEqual(widgets(reference.forChild(pos, node)));
      });
    };
    compare();
    const add = state.tr.insertText("x", 3);
    reference = reference.map(add.mapping, add.doc);
    dispatch(add);
    compare();
    const remove = state.tr.delete(3, 4);
    dispatch(remove);
    reference = reference.map(remove.mapping, remove.doc);
    expect(state.doc.eq(doc)).toBe(true);
    compare();
  });

  it("keeps a page spacer when editing only shifts its position and refreshes it when the margins change", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {}
    } });
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, schema.text("first and second pages")));
    const plugins = ChalkLeePaginationGapsExtension.config.addProseMirrorPlugins!.call({} as never);
    let state = EditorState.create({ doc, plugins });
    const dispatch = vi.fn((transaction: Transaction) => { state = state.apply(transaction); });
    const editor = { get state() { return state; }, view: { dispatch } } as unknown as Editor;
    const gap = { pos: 8, page: 2, startPx: 900, fillPx: 24, marginTopPx: 80, marginBottomPx: 80, marginLeftPx: 80, marginRightPx: 80, bandPx: 32 };
    setChalkLeePageGaps(editor, [gap]);
    const spacer = () => chalkLeePaginationGapsKey.getState(state)!.decorations.find()[0];
    const originalKey = spacer().spec.key;

    state = state.apply(state.tr.insertText("new ", 2));
    expect(spacer().from).toBe(12);
    setChalkLeePageGaps(editor, [{ ...gap, pos: 12 }]);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(spacer().spec.key).toBe(originalKey);

    setChalkLeePageGaps(editor, [{ ...gap, pos: 12, marginLeftPx: 90 }]);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(spacer().spec.key).not.toBe(originalKey);
    expect(state.doc.textContent).toBe("fnew irst and second pages");

    state = state.apply(state.tr.delete(13, state.doc.content.size - 1));
    setChalkLeePageGaps(editor, []);
    expect(dispatch).toHaveBeenCalledTimes(3);
    expect(spacer()).toBeUndefined();
  });

  it("identifies edits confined to one heading and remeasures changes affecting other blocks", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "heading+", attrs: { runtimeLayout: { default: null } } },
      heading: { content: "text*", attrs: { level: { default: 1 } } }, text: {}
    } });
    const heading = (text: string, level = 1) => schema.nodes.heading.create({ level }, schema.text(text));
    const paper = (first: string, second: string, level = 1, layout: object | null = null) =>
      schema.nodes.doc.create({ runtimeLayout: layout }, [heading(first, level), heading(second)]);
    const before = paper("title", "chapter");
    expect(chalkLeeEditedTopLevelText(before, paper("a title", "chapter"))).toBe(0);
    expect(chalkLeeEditedTopLevelText(before, paper("title", "chap"))).toBe(before.child(0).nodeSize);
    expect(chalkLeeEditedTopLevelText(before, paper("a title", "other"))).toBeNull();
    expect(chalkLeeEditedTopLevelText(before, paper("title", "chapter", 2))).toBeNull();
    for (const layout of [{ cover: {} }, { tableOfContents: {} }]) {
      expect(chalkLeeEditedTopLevelText(paper("title", "chapter", 1, layout), paper("renamed", "chapter", 1, layout))).toBeNull();
    }
  });

  it("accepts edits inside a single top-level paragraph but remeasures splits, joins and new alignment", () => {
    const schema = new Schema({ marks: { strong: {} }, nodes: {
      doc: { content: "paragraph+" },
      paragraph: { content: "text*", attrs: { align: { default: "left" } } }, text: {}
    } });
    const paragraph = (text: string, align = "left") => schema.nodes.paragraph.create({ align }, schema.text(text));
    const paper = (second: string, align = "left") => schema.nodes.doc.create(null, [paragraph("one"), paragraph(second, align)]);
    const before = paper("two");
    const state = EditorState.create({ doc: before });
    const edit = state.tr.insertText("!", before.child(0).nodeSize + 2);
    const typed = state.apply(edit);
    const restored = typed.apply(typed.tr.step(edit.steps[0].invert(before)));
    expect(restored.doc.eq(before)).toBe(true);
    expect(chalkLeeEditedTopLevelText(before, restored.doc)).toBe(before.child(0).nodeSize);
    expect(chalkLeeEditedTopLevelText(before, paper("two"))).toBeNull();
    expect(chalkLeeEditedTopLevelText(before, paper("two more"))).toBe(before.child(0).nodeSize);
    expect(chalkLeeEditedTopLevelText(before, paper("two", "right"))).toBeNull();
    expect(chalkLeeEditedTopLevelText(before, paper(" "))).toBeNull();
    const marked = schema.nodes.paragraph.create(null, schema.text("two", [schema.marks.strong.create()]));
    expect(chalkLeeEditedTopLevelText(before, schema.nodes.doc.create(null, [paragraph("one"), marked]))).toBeNull();
    const joined = schema.nodes.doc.create(null, paragraph("onetwo"));
    expect(chalkLeeEditedTopLevelText(before, joined)).toBeNull();
    expect(chalkLeeEditedTopLevelText(joined, before)).toBeNull();
  });

  it("keeps a calibrated spacer at its mapped anchor when an earlier page is added and removed", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {}
    } });
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, schema.text("three paper pages")));
    const plugins = ChalkLeePaginationGapsExtension.config.addProseMirrorPlugins!.call({} as never);
    let state = EditorState.create({ doc, plugins });
    const { document } = parseHTML('<main><span class="chalklee-page-gap" data-page="2" data-page-start="900" style="height:121px"></span></main>');
    const dom = document.querySelector("main")!;
    const spacer = dom.firstElementChild!;
    const editor = { get state() { return state; }, view: { dom, dispatch: (tr: Transaction) => { state = state.apply(tr); } } } as unknown as Editor;
    const gap = { pos: 12, page: 2, startPx: 900, fillPx: 24, marginTopPx: 60, marginBottomPx: 60, marginLeftPx: 60, marginRightPx: 60, bandPx: 32 };
    const widget = () => chalkLeePaginationGapsKey.getState(state)!.decorations.find().find(mark => mark.from === gap.pos)!;
    setChalkLeePageGaps(editor, [gap]);
    const key = widget().spec.key;
    setChalkLeePageGaps(editor, [{ ...gap, pos: 5 }, { ...gap, page: 3, startPx: 1800 }]);
    expect(widget().spec.key).toBe(key);
    expect(spacer.getAttribute("data-page")).toBe("3");
    expect(spacer.getAttribute("data-chalklee-page-gap")).toBe("3");
    expect(spacer.getAttribute("data-page-start")).toBe("1800");
    setChalkLeePageGaps(editor, [gap]);
    expect(widget().spec.key).toBe(key);
    expect(spacer.getAttribute("data-page")).toBe("2");
    expect(spacer.getAttribute("data-page-start")).toBe("900");
    expect(spacer.getAttribute("style")).toBe("height:121px");
    expect(state.doc.eq(doc)).toBe(true);
  });

  it("counts full sheets from wrapped column rows without a trailing rounding page", () => {
    const height = 1122.52, rowGap = 128, bodyHeight = height + 32 - rowGap;
    expect(chalkLeeColumnPageCount(bodyHeight, height, rowGap)).toBe(1);
    expect(chalkLeeColumnPageCount(bodyHeight + height + 32, height, rowGap)).toBe(2);
    expect(chalkLeeColumnPageCount(bodyHeight + height + 32 + .02, height, rowGap)).toBe(2);
    expect(chalkLeeColumnPageCount(0, height, rowGap)).toBe(1);
  });

  it("identifies changes limited to text in one existing top-level question stem paragraph", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "question+" }, question: { content: "questionStem questionAnswer" },
      questionStem: { content: "paragraph+" }, questionAnswer: { content: "paragraph+" },
      paragraph: { content: "(text|formula)*" }, formula: { inline: true, attrs: { latex: { default: "x" } } }, text: {}
    } });
    const paragraph = (text: string) => schema.nodes.paragraph.create(null, text ? schema.text(text) : []);
    const question = (stem: string, answer: string) => schema.nodes.question.create(null, [
      schema.nodes.questionStem.create(null, paragraph(stem)), schema.nodes.questionAnswer.create(null, paragraph(answer))
    ]);
    const first = question("aaa", "answer");
    const second = question("stem", "answer");
    const document = (...questions: typeof first[]) => schema.nodes.doc.create(null, questions);
    const original = document(first, second);
    expect(chalkLeeEditedTopLevelStem(original, document(question("aaaa", "answer"), second))).toBe(0);
    expect(chalkLeeEditedTopLevelStem(original, document(first, question("new stem", "answer")))).toBe(first.nodeSize);
    expect(chalkLeeEditedTopLevelStem(original, document(question("", "answer"), second))).toBeNull();
    expect(chalkLeeEditedTopLevelStem(original, document(question("aaa", "new answer"), second))).toBeNull();
    expect(chalkLeeEditedTopLevelStem(original, document(question("changed", "answer"), question("changed", "answer")))).toBeNull();
    const withFormula = EditorState.create({ doc: original }).tr.insert(4, schema.nodes.formula.create()).doc;
    expect(chalkLeeEditedTopLevelStem(original, withFormula)).toBeNull();
  });

  it("recognizes local inline image gestures without treating a cross-question move as a stem edit", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "question+" }, question: { content: "questionStem" }, questionStem: { content: "paragraph+" },
      paragraph: { content: "(text|imageInline)*" }, imageInline: { inline: true, attrs: { width: { default: 50 } } }, text: {}
    } });
    const text = schema.text("prompt");
    const image = schema.nodes.imageInline.create();
    const enlarged = schema.nodes.imageInline.create({ width: 125 });
    const question = (...children: (typeof text)[]) => schema.nodes.question.create(null,
      schema.nodes.questionStem.create(null, schema.nodes.paragraph.create(null, children)));
    const doc = (...questions: (typeof text)[]) => schema.nodes.doc.create(null, questions);
    const original = doc(question(text, image), question(text));
    expect(chalkLeeEditedInlineImageStem(original, doc(question(text, enlarged), question(text)))).toBe(0);
    expect(chalkLeeEditedInlineImageStem(original, doc(question(image, text), question(text)))).toBe(0);
    expect(chalkLeeEditedInlineImageStem(original, doc(question(text), question(text, image)))).toBeNull();
  });

  it("keeps nested question starts across reordered lines", () => {
    const items = Array.from({ length: 250 }, (_, index) => ({ pos: index * 4 + 2, top: index * 10, bottom: index * 10 + 10 }));
    // A matching layout draws two non-adjacent questions in another order.
    [items[45].pos, items[102].pos] = [items[102].pos, items[45].pos];
    const questions = [{ from: 400, to: 480, top: 1000 }, { from: 392, to: 492, top: 980 },
      { from: 748, to: 800, top: 1870 }, { from: 744, to: 820, top: 1860 }];
    const kept = keepChalkLeeQuestionStartsTogether(items, questions);
    const expected = items.map(item => ({ ...item }));
    for (const question of [...questions].sort((a, b) => (a.to - a.from) - (b.to - b.from))) {
      if (expected.some(item => item.pos < question.from && item.bottom > question.top + .5)) continue;
      const first = expected.find(item => item.pos >= question.from && item.pos < question.to);
      if (first) { first.pos = question.from; first.top = Math.min(first.top, question.top); }
    }
    expect(kept).toEqual(expected);
  });

  it("retains a mapped manual page break and updates it when the number of skipped columns changes", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "(paragraph|pageBreak)+" }, paragraph: { content: "text*" }, pageBreak: {}, text: {}
    } });
    const paragraph = schema.nodes.paragraph.create(null, schema.text("start"));
    const doc = schema.nodes.doc.create(null, [paragraph, schema.nodes.pageBreak.create(), paragraph]);
    const plugins = ChalkLeePaginationGapsExtension.config.addProseMirrorPlugins!.call({} as never);
    let state = EditorState.create({ doc, plugins });
    const dispatch = vi.fn((transaction: Transaction) => { state = state.apply(transaction); });
    const editor = { get state() { return state; }, view: { dispatch } } as unknown as Editor;
    const skips = () => chalkLeePaginationGapsKey.getState(state)!.decorations.find();
    const pos = paragraph.nodeSize + 1;
    expect(setChalkLeeColumnPageBreaks(editor, [{ pos, emptyColumns: 1 }])).toBe(true);
    const originalSkip = skips()[0].spec.key;

    state = state.apply(state.tr.insertText("x", 2));
    expect(skips()[0].from).toBe(pos + 1);
    expect(setChalkLeeColumnPageBreaks(editor, [{ pos: pos + 1, emptyColumns: 1 }])).toBe(false);
    expect(dispatch).toHaveBeenCalledTimes(1);

    expect(setChalkLeeColumnPageBreaks(editor, [{ pos: pos + 1, emptyColumns: 2 }])).toBe(true);
    expect(skips()[0].spec.key).not.toBe(originalSkip);
    expect(setChalkLeeColumnPageBreaks(editor, [{ pos: pos + 1, emptyColumns: 0 }])).toBe(true);
    expect(skips()).toHaveLength(0);
    expect(setChalkLeeColumnPageBreaks(editor, [])).toBe(false);
    expect(dispatch).toHaveBeenCalledTimes(3);
  });

  it("skips just the unused columns at manual page breaks", () => {
    expect(chalkLeeColumnsRemaining(-30, 200, 32, 3)).toBe(2);
    expect(chalkLeeColumnsRemaining(232, 200, 32, 3)).toBe(1);
    expect(chalkLeeColumnsRemaining(464, 200, 32, 3)).toBe(0);
  });

  it("places an explicit page gap after an atomic page break instead of dropping it", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "block+" },
      paragraph: { group: "block", content: "text*" },
      text: {},
      pageBreak: { group: "block", atom: true }
    } });
    const paragraph = schema.nodes.paragraph.create(null, schema.text("第一页"));
    const doc = schema.nodes.doc.create(null, [paragraph, schema.nodes.pageBreak.create(), paragraph]);
    const breakPosition = paragraph.nodeSize;
    const pos = chalkLeeNodeEndPositionAt(doc, breakPosition, "pageBreak");
    expect(pos).toBe(breakPosition + 1);
    expect(chalkLeeNodeEndPositionAt(doc, breakPosition + 1, "pageBreak")).toBe(breakPosition + 1);
    expect(chalkLeeNodeEndPositionAt(doc, 1, "pageBreak")).toBeNull();
    expect(paginateChalkLeeFlow([
      { pos: 1, top: 0, bottom: 24 },
      { pos: pos!, top: 48, bottom: 48, forced: true },
      { pos: pos! + 1, top: 48, bottom: 72 }
    ], 100)).toEqual([{ pos, startPx: 48, fillPx: 52 }]);
  });

  it("switches the current page at the visual midpoint of a paper gap", () => {
    const gapMidpoint = (page: number) => [469, 1360][page - 2];

    expect(currentChalkLeeViewportPage(170, 500, 3, gapMidpoint)).toBe(1);
    expect(currentChalkLeeViewportPage(170, 862, 3, gapMidpoint)).toBe(2);
    expect(currentChalkLeeViewportPage(123, 814, 3, gapMidpoint)).toBe(2);
    expect(currentChalkLeeViewportPage(1100, 1700, 3, gapMidpoint)).toBe(3);
  });

  it("keeps nested image and solution page breaks at their own boundaries", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "questionGroup+" },
      questionGroup: { content: "paragraph questionSolution+" },
      questionSolution: { content: "questionAnswer" },
      questionAnswer: { content: "(paragraph | image | blockMath)+" },
      paragraph: { content: "text*" }, text: {}, image: { atom: true }, blockMath: { atom: true }
    } });
    const paragraph = schema.nodes.paragraph.create(null, schema.text("解题过程"));
    const answer = schema.nodes.questionAnswer.create(null, [paragraph, schema.nodes.image.create(), schema.nodes.blockMath.create()]);
    const solution = schema.nodes.questionSolution.create(null, answer);
    const doc = schema.nodes.doc.create(null, schema.nodes.questionGroup.create(null, [paragraph, solution]));
    const positions: Record<string, number> = {};
    doc.descendants((node, pos) => { positions[node.type.name] = pos; });

    expect(chalkLeeNodeStartPositionAt(doc, positions.image)).toBe(positions.image);
    expect(chalkLeeNodeStartPositionAt(doc, positions.blockMath)).toBe(positions.blockMath);
    expect(chalkLeeNodeStartPositionAt(doc, positions.questionSolution + 1)).toBe(positions.questionSolution);
    expect(chalkLeeNodeStartPositionAt(doc, positions.paragraph + 1)).toBe(positions.paragraph);
  });

  it("breaks a long illustrated answer at the overflowing picture, keeping earlier lines in place", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "paragraph+" }, paragraph: { content: "(text | imageInline)*" },
      text: {}, imageInline: { inline: true, atom: true }
    } });
    const image = schema.nodes.imageInline.create();
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [image, schema.text(" "), image]));
    const lines = mergeChalkLeeFlowLines([
      { pos: chalkLeeNodeStartPositionAt(doc, 1), top: 0, bottom: 200, image: true },
      { pos: chalkLeeNodeStartPositionAt(doc, 3), top: 200, bottom: 420, image: true }
    ]);
    expect(paginateChalkLeeFlow(lines, 400)).toMatchObject([{ pos: 3, startPx: 200 }]);
  });

  it("locates a page in a long document without reading every sheet", () => {
    const gapMidpoint = vi.fn((page: number) => (page - 1) * 800 - 10);
    expect(currentChalkLeeViewportPage(0, 700, 1, gapMidpoint)).toBe(1);
    expect(gapMidpoint).not.toHaveBeenCalled();
    expect(currentChalkLeeViewportPage(433_000, 433_700, 1000, gapMidpoint)).toBe(542);
    expect(gapMidpoint.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it("continues ruled answer lines without moving the preceding question prompt", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "question+" },
      question: { content: "questionStem" },
      questionStem: { content: "paragraph answerLines" },
      paragraph: { content: "text*" },
      answerLines: { content: "answerLine+" },
      answerLine: { content: "text*" },
      text: {}
    } });
    const doc = schema.nodeFromJSON({ type: "doc", content: [{ type: "question", content: [{
      type: "questionStem", content: [
        { type: "paragraph", content: [{ type: "text", text: "Write a letter." }] },
        { type: "answerLines", content: [{ type: "answerLine" }, { type: "answerLine" }] }
      ]
    }] }] });
    const linePositions: number[] = [];
    doc.descendants((node, pos) => { if (node.type.name === "answerLine") linePositions.push(pos); });
    const breakPosition = chalkLeeNodeStartPositionAt(doc, linePositions[1] + 1);
    expect(breakPosition).toBe(linePositions[1]);
    expect(paginateChalkLeeFlow([
      { pos: 2, top: 0, bottom: 60 },
      { pos: linePositions[0], top: 60, bottom: 92 },
      { pos: breakPosition, top: 92, bottom: 124 }
    ], 100)).toMatchObject([{ pos: linePositions[1], startPx: 92, fillPx: 8 }]);
  });

  it("moves the first overflowing line and fills the unused page tail", () => {
    const items: ChalkLeePaginationFlowItem[] = [
      { pos: 1, top: 0, bottom: 24 },
      { pos: 2, top: 72, bottom: 96 },
      { pos: 3, top: 96, bottom: 120 },
      { pos: 4, top: 168, bottom: 192 },
      { pos: 5, top: 192, bottom: 216 }
    ];

    expect(paginateChalkLeeFlow(items, 100)).toEqual([
      { pos: 3, startPx: 96, fillPx: 4 },
      { pos: 5, startPx: 192, fillPx: 4 }
    ]);
  });

  it("checks the start and last line of a distant page when rounding could change which line fits", () => {
    const top = 280_000;
    for (const bottom of [193.48, 193.52]) {
      const lines = [
        { pos: 1, top, bottom: top + 16 },
        { pos: 2, top: top + 93, bottom: top + 109 },
        { pos: 3, top: top + 180, bottom: top + bottom },
        { pos: 4, top: top + 200, bottom: top + 216 }
      ];
      const check = new Set<ChalkLeePaginationFlowItem>();
      const breaks = paginateChalkLeeFlow(lines, 100, lines.length, top, check);
      expect(breaks.map(item => item.pos)).toEqual([2, bottom < 193.5 ? 4 : 3]);
      expect(check).toEqual(new Set([lines[1], lines[2]]));
    }
  });

  it("keeps an option's letter on the page of its opening text", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "option+" }, option: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {}
    } });
    const doc = schema.nodeFromJSON({ type: "doc", content: [{ type: "option", content: [{
      type: "paragraph", content: [{ type: "text", text: "An option." }]
    }] }] });
    // posAtDOM on a React option can resolve at its first paragraph's boundary.
    expect(chalkLeeNodeStartPositionAt(doc, 1, "option")).toBe(0);
    const flow = [{ pos: 1, top: 0, bottom: 90 }, { pos: 12, top: 98, bottom: 110 }, { pos: 18, top: 110, bottom: 122 }];
    const withMarker = keepChalkLeeOptionMarkersWithContent(flow, [{ from: 10, to: 25, top: 96 }]);
    expect(paginateChalkLeeFlow(withMarker, 100)).toMatchObject([{ pos: 10, startPx: 96 }]);
    expect(flow[1].pos).toBe(12);
  });

  it("still breaks inside a long option after its letter and opening text", () => {
    const withMarker = keepChalkLeeOptionMarkersWithContent([
      { pos: 1, top: 0, bottom: 70 }, { pos: 12, top: 80, bottom: 90 }, { pos: 18, top: 90, bottom: 110 }
    ], [{ from: 10, to: 25, top: 78 }]);
    expect(paginateChalkLeeFlow(withMarker, 100)).toMatchObject([{ pos: 18, startPx: 90 }]);
  });

  it("finds option openings by visual position while keeping flow order and explicit breaks", () => {
    const items = [
      { pos: 33, top: 20, bottom: 20, forced: true },
      { pos: 15, top: 34, bottom: 46 },
      { pos: 18, top: 25, bottom: 36 },
      { pos: 36, top: 23, bottom: 35 },
      { pos: 40, top: 44, bottom: 56 }
    ];
    expect(keepChalkLeeOptionMarkersWithContent(items, [
      { from: 10, to: 30, top: 22 }, { from: 30, to: 40, top: 18 }
    ])).toEqual([items[0], items[1], { pos: 10, top: 22, bottom: 36 }, items[3], items[4]]);
    expect(items[2].pos).toBe(18);
  });

  it("starts each later page from the snapped line instead of a global multiple", () => {
    const items = Array.from({ length: 12 }, (_, index) => ({
      pos: index + 1,
      top: index * 24,
      bottom: index * 24 + 24
    }));

    expect(paginateChalkLeeFlow(items, 100).map((item) => item.startPx)).toEqual([96, 192]);
  });

  it("honors an explicit break even when the content still fits", () => {
    const items: ChalkLeePaginationFlowItem[] = [
      { pos: 1, top: 0, bottom: 24 },
      { pos: 2, top: 48, bottom: 48, forced: true },
      { pos: 3, top: 48, bottom: 72 }
    ];

    expect(paginateChalkLeeFlow(items, 100)).toEqual([
      { pos: 2, startPx: 48, fillPx: 52 }
    ]);
  });

  it("moves a page-sized question as one atomic flow item instead of splitting its first lines", () => {
    const items: ChalkLeePaginationFlowItem[] = [
      { pos: 1, top: 0, bottom: 70 },
      { pos: 20, top: 70, bottom: 150 },
      { pos: 40, top: 150, bottom: 165 }
    ];

    expect(paginateChalkLeeFlow(items, 100)).toEqual([
      { pos: 20, startPx: 70, fillPx: 30 }
    ]);
  });

  it("absorbs whitespace that naturally extends a little beyond the page edge", () => {
    const items: ChalkLeePaginationFlowItem[] = [
      { pos: 1, top: 0, bottom: 24 },
      { pos: 2, top: 105, bottom: 129 }
    ];

    expect(paginateChalkLeeFlow(items, 100)).toEqual([
      { pos: 2, startPx: 105, fillPx: -5 }
    ]);
  });

  it("does not loop when a single item is taller than a page", () => {
    expect(paginateChalkLeeFlow([{ pos: 1, top: 0, bottom: 240 }], 100)).toEqual([]);
  });

  it("preserves a table-row break so the renderer can create a valid table widget", () => {
    expect(paginateChalkLeeFlow([
      { pos: 1, top: 0, bottom: 60, kind: "table", tableColumns: 3 },
      { pos: 2, top: 60, bottom: 120, kind: "table", tableColumns: 3 }
    ], 100)).toEqual([
      { pos: 2, startPx: 60, fillPx: 40, kind: "table", tableColumns: 3 }
    ]);
  });

  it("breaks a table longer than half a page between rows and keeps shorter ones whole, also for print", () => {
    const { document } = parseHTML(`<div id="content">
      <table data-chalklee-table id="short"><tbody><tr><td>a</td></tr></tbody></table>
      <table data-chalklee-table id="half" data-pagination-whole="true"><tbody><tr><td>b</td></tr><tr class="chalklee-page-gap chalklee-page-gap-table" id="gap"><td></td></tr></tbody></table>
      <section data-pagination-keep-together="true"><table data-chalklee-table id="kept"><tbody><tr><td>c</td></tr></tbody></table></section>
      <table data-chalklee-table id="shrunk"><tbody><tr><td>d</td></tr><tr class="chalklee-page-gap chalklee-page-gap-table" id="old-gap"><td></td></tr></tbody></table>
    </div>`);
    const height = (id: string, value: number) => { document.getElementById(id)!.getBoundingClientRect = () => ({ height: value }) as DOMRect; };
    height("short", 450); height("half", 900); height("gap", 300); height("kept", 600); height("shrunk", 700); height("old-gap", 300);
    const long = chalkLeeLongTables(document.getElementById("content") as unknown as HTMLElement, 1, 1000);
    // A page gap drawn inside a table does not make it longer.
    expect([...long].map(table => table.id)).toEqual(["half"]);
    expect(["short", "half", "kept", "shrunk"].map(id => document.getElementById(id)!.getAttribute("data-pagination-whole"))).toEqual(["true", null, "true", "true"]);
  });

  it("keeps room for a framed box's printed edges on every page it runs onto", () => {
    const frame = { pos: 50, top: 100, bottom: 300, topInsetPx: 16, bottomInsetPx: 14 };
    expect(keepChalkLeeFrameEdges([
      { pos: 1, top: 0, bottom: 90 },
      { pos: 52, top: 116, bottom: 136 },
      { pos: 60, top: 136, bottom: 156 },
      { pos: 70, top: 260, bottom: 286 }
    ], [frame])).toEqual([
      { pos: 1, top: 0, bottom: 90 },
      // A page beginning at the frame's first line starts before the frame.
      { pos: 50, top: 100, bottom: 150 },
      { pos: 60, top: 136, bottom: 170, frameTopPx: 16 },
      { pos: 70, top: 260, bottom: 300, frameTopPx: 16 }
    ]);
    // A page beginning inside the frame has its top edge to fit as well.
    expect(paginateChalkLeeFlow([
      { pos: 1, top: 0, bottom: 90 },
      { pos: 60, top: 90, bottom: 120, frameTopPx: 16 },
      { pos: 70, top: 120, bottom: 180 }
    ], 100).map(({ pos, startPx }) => ({ pos, startPx }))).toEqual([{ pos: 60, startPx: 90 }, { pos: 70, startPx: 120 }]);
  });

  it("starts a page before a table, not before its first row", () => {
    const schema = new Schema({ nodes: {
      doc: { content: "table+" }, table: { content: "tableRow+" }, tableRow: { content: "tableCell+" },
      tableCell: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {}
    } });
    const doc = schema.nodeFromJSON({ type: "doc", content: [{ type: "table", content: [{ type: "tableRow", content: [{
      type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "单词" }] }]
    }] }] }] });
    // posAtDOM on the table element inside its node view resolves just inside the table, where its first row starts.
    expect(chalkLeeNodeStartPositionAt(doc, 1)).toBe(1);
    expect(chalkLeeNodeStartPositionAt(doc, 1, "table")).toBe(0);
  });

  it("moves a long table whole when a page would begin at its first row", () => {
    expect(paginateChalkLeeFlow([
      { pos: 1, top: 0, bottom: 80 },
      { pos: 12, top: 80, bottom: 110, kind: "table", tableColumns: 3, tableGroup: "table-a", tableStart: 10 },
      { pos: 20, top: 110, bottom: 140, kind: "table", tableColumns: 3, tableGroup: "table-a" }
    ], 100)).toEqual([{ pos: 10, startPx: 80, fillPx: 20 }]);
    // Header rows never stand alone at a page's bottom: a page beginning at the first body row takes the table.
    expect(paginateChalkLeeFlow([
      { pos: 1, top: 0, bottom: 70 },
      { pos: 12, top: 70, bottom: 90, kind: "table", tableGroup: "table-a", tableStart: 10 },
      { pos: 20, top: 90, bottom: 130, kind: "table", tableGroup: "table-a", tableStart: 10 },
      { pos: 28, top: 130, bottom: 170, kind: "table", tableGroup: "table-a" }
    ], 100)).toEqual([{ pos: 10, startPx: 70, fillPx: 30 }]);
    // A heading kept with the table's header row moves with the table.
    const opening = keepChalkLeeHeadingsWithNext([
      { pos: 1, top: 0, bottom: 60 },
      { pos: 5, top: 62, bottom: 74 },
      { pos: 12, top: 76, bottom: 92, kind: "table", tableGroup: "table-a", tableStart: 10 },
      { pos: 20, top: 92, bottom: 130, kind: "table", tableGroup: "table-a", tableStart: 10 },
      { pos: 28, top: 130, bottom: 160, kind: "table", tableGroup: "table-a" }
    ], [{ from: 4, to: 10 }], 100);
    expect(paginateChalkLeeFlow(opening, 100)).toEqual([{ pos: 4, startPx: 62, fillPx: 38 }]);
    // A merged region that opens the table moves with the whole table too.
    expect(paginateChalkLeeFlow([
      { pos: 1, top: 0, bottom: 60 },
      { pos: 12, top: 60, bottom: 90, kind: "table", tableGroup: "table-a", breakAllowed: true, tableStart: 10 },
      { pos: 20, top: 90, bottom: 120, kind: "table", tableGroup: "table-a", breakAllowed: false }
    ], 100)).toEqual([{ pos: 10, startPx: 60, fillPx: 40 }]);
  });

  it("paginates the last line of a thousand-page document", () => {
    const items = Array.from({ length: 5000 }, (_, pos) => ({ pos, top: pos * 20, bottom: (pos + 1) * 20 }));
    const breaks = paginateChalkLeeFlow(items, 100);
    expect(breaks).toHaveLength(999);
    expect(breaks.at(-1)).toMatchObject({ pos: 4995, startPx: 99900 });
  });

  it("reserves repeated-header height on every table continuation page", () => {
    const tableHeader = { rows: [], heightPx: 20, signature: "header-a" };
    const breaks = paginateChalkLeeFlow(Array.from({ length: 8 }, (_, index) => ({
      pos: index + 1,
      top: index * 30,
      bottom: index * 30 + 30,
      kind: "table" as const,
      tableColumns: 3,
      tableGroup: "table-a",
      tableHeader: index === 0 ? undefined : tableHeader
    })), 100);

    expect(breaks.map(({ pos, startPx, tableHeader: repeated }) => ({
      pos,
      startPx,
      repeated: repeated?.signature ?? null
    }))).toEqual([
      { pos: 4, startPx: 90, repeated: "header-a" },
      { pos: 6, startPx: 150, repeated: "header-a" },
      { pos: 8, startPx: 210, repeated: "header-a" }
    ]);
  });

  it("moves a vertically merged table region as a unit", () => {
    const breakAllowed = tableRowBreakAvailability([
      [1, 1],
      [2, 1],
      [1],
      [1, 1]
    ]);
    expect(breakAllowed).toEqual([true, true, false, true]);

    expect(paginateChalkLeeFlow([
      { pos: 1, top: 0, bottom: 40, kind: "table", tableGroup: "table-a", breakAllowed: breakAllowed[0] },
      { pos: 2, top: 40, bottom: 80, kind: "table", tableGroup: "table-a", breakAllowed: breakAllowed[1] },
      { pos: 3, top: 80, bottom: 120, kind: "table", tableGroup: "table-a", breakAllowed: breakAllowed[2] },
      { pos: 4, top: 120, bottom: 160, kind: "table", tableGroup: "table-a", breakAllowed: breakAllowed[3] }
    ], 100).map(({ pos, startPx }) => ({ pos, startPx }))).toEqual([
      { pos: 2, startPx: 40 },
      { pos: 4, startPx: 120 }
    ]);
  });

  it("treats rowspan zero as spanning through the final row", () => {
    expect(tableRowBreakAvailability([[0], [1], [1]])).toEqual([true, false, false]);
  });
});


describe("stable pagination", () => {
  it("measures without the current page spacers and always restores them", () => {
    const { document } = parseHTML("<div class='chalklee-editor-content'><span class='chalklee-page-gap'></span></div>");
    const content = document.querySelector(".chalklee-editor-content") as unknown as HTMLElement;
    expect(measureWithoutChalkLeePageGaps(content, () => content.classList.contains("chalklee-pagination-measuring"))).toBe(true);
    expect(content.classList.contains("chalklee-pagination-measuring")).toBe(false);
    expect(() => measureWithoutChalkLeePageGaps(content, () => { throw new Error("layout"); })).toThrow("layout");
    expect(content.classList.contains("chalklee-pagination-measuring")).toBe(false);
  });
  it("holds the breaks on screen when they would flip back and forth, and follows any real change", () => {
    let time = 0;
    const settle = createChalkLeePaginationSettler(() => time);
    const doc = {}, layout = [doc, "paper", 800, 1];
    expect(settle(layout, "A")).toBe(true);
    time = 16; expect(settle(layout, "B")).toBe(true);
    // Measured from B, the breaks would return to A, and from A to B again: keep B.
    time = 32; expect(settle(layout, "A")).toBe(false);
    time = 5000; expect(settle(layout, "A")).toBe(false);
    expect(settle(layout, "B")).toBe(true);
    // An image that finishes loading gives a third result: applied at once.
    expect(settle(layout, "C")).toBe(true);
    // A change made later is not a flip: answers hidden then shown again re-measures each time.
    time = 9000; expect(settle(layout, "B")).toBe(true);
    // Editing, page settings, view options, width or zoom start over.
    time = 9010; expect(settle([{}, "paper", 800, 1], "C")).toBe(true);
    expect(settle([doc, "paper hide-answers", 800, 1], "B")).toBe(true);
  });
});

describe("question group pagination", () => {
  it("starts a long passage in the remaining space with its heading and instructions", () => {
    const flow: ChalkLeePaginationFlowItem[] = [
      { pos: 1, top: 0, bottom: 30 },
      { pos: 11, top: 30, bottom: 34 },
      { pos: 21, top: 34, bottom: 38 },
      ...Array.from({ length: 8 }, (_, index) => ({ pos: 31 + index, top: 38 + index * 10, bottom: 48 + index * 10 })),
      { pos: 60, top: 118, bottom: 134 }
    ];
    const groups = [{ from: 30, to: 90, top: 38, bottom: 134 }];
    const grouped = keepChalkLeeShortGroupsTogether(flow, groups, 100).sort((a, b) => a.top - b.top);
    const withHeadings = keepChalkLeeHeadingsWithNext(grouped, [{ from: 10, to: 20 }, { from: 20, to: 30 }], 100);
    const breaks = paginateChalkLeeFlow(withHeadings, 100);
    expect(breaks).toMatchObject([{ pos: 37, startPx: 98, fillPx: 2 }]);
    expect(withHeadings[1]).toMatchObject({ pos: 10, top: 30, bottom: 48 });
    expect(withHeadings.at(-1)).toEqual({ pos: 60, top: 118, bottom: 134 });
  });

  it("still moves a compact group together when it does not fit the page tail", () => {
    const flow = [{ pos: 1, top: 0, bottom: 80 }, { pos: 21, top: 80, bottom: 90 }, { pos: 31, top: 90, bottom: 110 }];
    const grouped = keepChalkLeeShortGroupsTogether(flow, [{ from: 20, to: 50, top: 80, bottom: 110 }], 100)
      .sort((a, b) => a.top - b.top);
    expect(paginateChalkLeeFlow(grouped, 100)).toMatchObject([{ pos: 20, startPx: 80, fillPx: 20 }]);
    expect(flow).toHaveLength(3);
  });

  it("preserves a manual break inside an otherwise compact group", () => {
    const flow = [{ pos: 1, top: 0, bottom: 10 }, { pos: 11, top: 10, bottom: 10, forced: true }, { pos: 21, top: 10, bottom: 30 }];
    const grouped = keepChalkLeeShortGroupsTogether(flow, [{ from: 0, to: 30, top: 0, bottom: 30 }], 100);
    expect(paginateChalkLeeFlow(grouped, 100)).toMatchObject([{ pos: 11, startPx: 10, fillPx: 90 }]);
  });
  it("keeps groups beside a manual break whole even when their parent spans the break", () => {
    const lines = [5, 15, 20, 25, 35].map(pos => ({ pos, top: pos, bottom: pos + 2, forced: pos === 20 }));
    const ranges = [[0, 40], [10, 20], [20, 30], [30, 40]].map(([from, to]) => ({ from, to, top: from, bottom: to }));
    expect(keepChalkLeeShortGroupsTogether(lines, ranges, 100)).toEqual([
      lines[0], lines[2], lines[3], { pos: 10, top: 10, bottom: 20 }, { pos: 30, top: 30, bottom: 40 }
    ]);
  });
});

describe("headings follow their content", () => {
  it("moves a trailing heading with the next short question", () => {
    const flow = [{ pos: 1, top: 0, bottom: 60 }, { pos: 11, top: 70, bottom: 88 }, { pos: 21, top: 90, bottom: 140 }];
    const grouped = keepChalkLeeHeadingsWithNext(flow, [{ from: 10, to: 20 }], 100);
    expect(paginateChalkLeeFlow(grouped, 100).map(item => item.pos)).toEqual([10]);
    expect(flow).toHaveLength(3);
  });
  it("preserves explicit breaks and does not make an oversized unit", () => {
    const heading = { pos: 11, top: 70, bottom: 88 };
    const forced = [heading, { pos: 21, top: 90, bottom: 90, forced: true }, { pos: 22, top: 90, bottom: 110 }];
    expect(keepChalkLeeHeadingsWithNext(forced, [{ from: 10, to: 20 }], 100)).toEqual(forced);
    const oversized = [heading, { pos: 21, top: 90, bottom: 220 }];
    expect(keepChalkLeeHeadingsWithNext(oversized, [{ from: 10, to: 20 }], 100)).toEqual(oversized);
  });


});
