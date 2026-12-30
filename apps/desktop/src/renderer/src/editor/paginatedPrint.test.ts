import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { createChalkLeePaginatedPrintRoot, printScaleOf } from "./paginatedPrint";

describe("printing the editor's sheets", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("restores the live spacers and scroll position when copying a long print fails", () => {
    const pages = Array.from({ length: 130 }, (_, i) => i + 1);
    const { document } = parseHTML(`<div class="chalklee-editor-scroll"><article class="chalklee-paper">
      <div class="chalklee-paper-sheets">${pages.map(() => '<div class="chalklee-paper-sheet"></div>').join("")}</div>
      <div class="chalklee-editor-content">${pages.slice(1).map(i =>
        `<span class="chalklee-page-gap" data-page="${i}" style="height:165px;--chalklee-gap-fill:13px;--chalklee-gap-mb:60px;--chalklee-gap-mt:60px;--chalklee-gap-band:32px"></span><p>Next sheet</p>`).join("")}</div>
    </article></div>`);
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    paper.querySelector(".chalklee-paper-sheet")!.getBoundingClientRect = () => ({ top: 0, height: 1120 }) as DOMRect;
    const scroll = paper.parentElement!;
    scroll.scrollTop = 3200;
    const spans = Array.from(paper.querySelectorAll<HTMLElement>(".chalklee-page-gap"));
    const original = spans.map(span => span.style.cssText);
    vi.spyOn(paper, "cloneNode").mockImplementation(() => {
      expect(spans[0].style.cssText).not.toBe(original[0]);
      expect(scroll.scrollTop).toBe(0);
      scroll.scrollTop = 2000;
      throw Error("Cannot copy print sheet");
    });
    expect(() => createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("Paper").appearance.page))
      .toThrow("Cannot copy print sheet");
    expect(spans.map(span => span.style.cssText)).toEqual(original);
    expect(scroll.scrollTop).toBe(3200);
  });

  it("uses only the supplied sheets in a sparse column print and never fills a missing sheet from the visible range", () => {
    const { document } = parseHTML(`<article class="chalklee-paper" data-column-count="2">
      <div class="chalklee-paper-sheets">${[0, 1100, 2200].map(top =>
        `<div class="chalklee-paper-sheet" style="top:${top}px"></div>`).join("")}</div>
      <div class="chalklee-editor-surface" style="top:1100px">
        <div class="chalklee-editor-content" contenteditable="true">Example 2</div>
      </div>
    </article>`);
    const paper = document.querySelector<HTMLElement>("article")!;
    const before = paper.outerHTML;
    const page = createEmptyChalkLeeDocument("Paper").appearance.page;
    const content = paper.querySelector<HTMLElement>(".chalklee-editor-content")!.cloneNode(false) as HTMLElement;
    content.innerHTML = '<p class="selected">Example 3</p><img src="animated.svg" data-chalklee-print-src="static.svg">';
    const columnSheets = new Map([[2, { content, top: 2199.75 }]]);
    expect(createChalkLeePaginatedPrintRoot(paper, page, { pages: [1, 3] }, { columnSheets })).toBeNull();
    const root = createChalkLeePaginatedPrintRoot(paper, page, { pages: [3] }, { columnSheets })!;
    expect(root.querySelectorAll(".chalklee-print-sheet")).toHaveLength(1);
    expect(root.querySelector<HTMLElement>(".chalklee-paper")!.style.top).toBe("-2200px");
    expect(root.querySelector<HTMLElement>(".chalklee-editor-surface")!.style.top).toBe("2199.75px");
    expect(root.querySelector(".chalklee-editor-content")!.textContent).toBe("Example 3");
    expect(root.querySelector(".selected, [contenteditable=true]")).toBeNull();
    expect(root.querySelector("img")?.getAttribute("src")).toBe("static.svg");
    expect(paper.outerHTML).toBe(before);
  });

  it("preserves each sheet's offset and the laid-out content without changing the live paper", () => {
    const { document } = parseHTML(`<article class="chalklee-paper hide-answers" style="transform:scale(.8)" data-zoom=".8">
      <div class="chalklee-paper-sheets"><div class="chalklee-paper-sheet" style="top:0px"></div><div class="chalklee-paper-sheet" style="top:1154px"></div></div>
      <div class="chalklee-editor-content" contenteditable="true">
        <h1>试卷</h1>
        <table><tbody><tr><td>第一页</td></tr><tr class="chalklee-page-gap"></tr>
          <tr class="chalklee-page-repeat-header"><td>续页表头</td></tr><tr><td>第二页</td></tr></tbody></table>
        <img src="animated.svg" data-chalklee-print-src="static.svg">
      </div>
    </article>`);
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const rect = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
    paper.querySelectorAll<HTMLElement>(".chalklee-paper-sheet").forEach((sheet, index) => {
      sheet.getBoundingClientRect = () => rect(index * 1154, index * 1154 + 1122);
    });
    paper.querySelector("h1")!.getClientRects = () => [rect(5, 20)] as unknown as DOMRectList;
    const before = paper.outerHTML;
    const options = { answers: false, analysis: true };
    const page = createEmptyChalkLeeDocument("试卷").appearance.page;
    const root = createChalkLeePaginatedPrintRoot(paper, page, options)!;
    const sheets = Array.from(root.querySelectorAll<HTMLElement>(".chalklee-print-sheet > .chalklee-paper"));
    expect(sheets.map(sheet => sheet.style.top)).toEqual(["-0px", "-1154px"]);
    expect(sheets[1].querySelector(".chalklee-page-repeat-header")?.textContent).toBe("续页表头");
    expect(sheets[1].querySelector("img")?.getAttribute("src")).toBe("static.svg");
    expect(sheets[1].querySelector("h1")?.style.visibility).toBe("hidden");
    expect(sheets[1].querySelector(".chalklee-editor-content")?.getAttribute("contenteditable")).toBe("false");
    expect(sheets[1].style.transform ?? "").toBe("");
    expect(createChalkLeePaginatedPrintRoot(paper, page, { ...options, answers: true })).toBeNull();
    expect(createChalkLeePaginatedPrintRoot(paper, page, { ...options, solutionPlacement: "end" })).toBeNull();
    expect(paper.outerHTML).toBe(before);
  });

  it("lays out a PDF's sheets larger for the printer to shrink, and draws page drawings plainly under the text", () => {
    const { document } = parseHTML(`<article class="chalklee-paper" data-layout-density="2" data-zoom="1" style="zoom:2;transform:scale(.5)">
      <div class="chalklee-paper-sheets"><div class="chalklee-paper-sheet" style="top:0px"></div><div class="chalklee-paper-sheet" style="top:1154px"></div></div>
      <div class="chalklee-page-decoration" data-place="page" style="top:0px"></div><div class="chalklee-page-decoration" data-place="left" style="top:0px"></div>
      <div class="chalklee-editor-content"><p>第一页</p></div>
    </article>`);
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const page = createEmptyChalkLeeDocument("试卷").appearance.page;
    const root = createChalkLeePaginatedPrintRoot(paper, page, {}, { printerScales: true })!;
    const sheets = Array.from(root.querySelectorAll<HTMLElement>(".chalklee-print-sheet > .chalklee-paper"));
    // Nothing inside is transformed: the whole root is zoomed, and each sheet stands at its own offset.
    expect(root.style.zoom).toBe("2");
    expect(printScaleOf(root)).toBe(.5);
    // On a 1x display the editor also zooms its paper. Every output sheet must still fit one physical page.
    const outputScale = Number(root.style.zoom) * printScaleOf(root);
    expect(sheets.map(sheet => outputScale * (Number(sheet.style.zoom) || 1))).toEqual([1, 1]);
    expect(Number(paper.style.zoom)).toBe(2);
    expect(sheets.map(sheet => sheet.style.top)).toEqual(["-0px", "-1154px"]);
    expect(sheets.map(sheet => sheet.style.transform ?? "")).toEqual(["", ""]);
    // A drawing over the page is also drawn with the sheets, under the text; one in a side margin is there already.
    expect(sheets[0].querySelectorAll('.chalklee-paper-sheets > .chalklee-page-decoration[data-under="true"]').length).toBe(1);
    // The print dialog takes the paper as drawn.
    const drawn = createChalkLeePaginatedPrintRoot(paper, page)!;
    expect(printScaleOf(drawn)).toBe(1);
    expect(drawn.querySelector<HTMLElement>(".chalklee-print-sheet > .chalklee-paper")!.style.transform).toBe("scale(0.5)");
  });

  it("leaves a page break's blank clear over a page drawing, but not where a box runs through it", () => {
    const { document } = parseHTML(`<article class="chalklee-paper">
      <div class="chalklee-paper-sheets">${[0, 1154, 2308].map(top => `<div class="chalklee-paper-sheet" style="top:${top}px"></div>`).join("")}</div>
      ${[0, 1154, 2308].map(top => `<div class="chalklee-page-decoration" data-place="page" style="top:${top}px"></div>`).join("")}
      <div class="chalklee-editor-content"><p>第一页</p><span class="chalklee-page-gap" data-page="2"></span><p>第二页</p>
        <div class="chalklee-box"><p>盒子</p><span class="chalklee-page-gap" data-page="3"></span><p>第三页</p></div></div>
    </article>`);
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const root = createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("试卷").appearance.page)!;
    const sheet = root.querySelector<HTMLElement>(".chalklee-print-sheet > .chalklee-paper")!;
    expect(Array.from(sheet.querySelectorAll<HTMLElement>(".chalklee-page-gap")).map(gap => gap.style.background ?? "")).toEqual(["none", ""]);
    // Every page has the drawing under its text; only the two the box runs between have it over their margins too.
    expect(sheet.querySelectorAll(".chalklee-page-decoration[data-under]").length).toBe(3);
    expect(Array.from(sheet.querySelectorAll<HTMLElement>(".chalklee-page-decoration:not([data-under])")).map(drawing => drawing.style.top)).toEqual(["1154px", "2308px"]);
  });

  it.each([
    { mode: "single column", columns: 1, trimColumnFlow: false, authored: false, trim: true },
    { mode: "multiple columns for preview", columns: 2, trimColumnFlow: false, authored: false, trim: false },
    { mode: "multiple columns for print and export", columns: 2, trimColumnFlow: true, authored: false, trim: true },
    { mode: "multiple columns with authored styles", columns: 2, trimColumnFlow: true, authored: true, trim: false }
  ])("keeps flowing content and its continuation in $mode", ({ columns, trimColumnFlow, authored, trim }) => {
    const count = 4;
    const sheets = Array.from({ length: count }, (_, index) => `<div class="chalklee-paper-sheet" style="top:${index * 100}px"></div>`).join("");
    const blocks = Array.from({ length: 12 }, (_, index) => index === 4
      ? '<table><tbody><tr class="chalklee-page-repeat-header"><td>续页表头</td></tr></tbody></table>'
      : `<p>卷面第 ${index + 1} 段</p>`).join("");
    const { document } = parseHTML(`<article class="chalklee-paper" data-column-count="${columns}">
      <div class="chalklee-paper-sheets">${sheets}</div>
      <div class="chalklee-editor-content">${blocks}</div>
      ${authored ? '<style data-chalklee-design-sheet>p:last-child { font-weight: bold; }</style>' : ""}
    </article>`);
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height }) as DOMRect;
    paper.querySelectorAll(".chalklee-paper-sheet").forEach((sheet, index) => {
      sheet.getBoundingClientRect = () => rect(index * 100, 90);
    });
    const original = paper.querySelector(".chalklee-editor-content")!;
    Array.from(original.children).forEach((block, index) => {
      block.getBoundingClientRect = () => rect(index * 31, index === 4 ? 120 : 20);
    });
    const page = createEmptyChalkLeeDocument("试卷").appearance.page;
    const root = createChalkLeePaginatedPrintRoot(paper, page, {}, { trimColumnFlow })!;
    const pages = Array.from(root.querySelectorAll(".chalklee-print-sheet .chalklee-editor-content"));
    expect(pages).toHaveLength(count);
    expect(pages[1].querySelector(".chalklee-page-repeat-header")?.textContent).toBe("续页表头");
    expect(pages[0].textContent?.includes("卷面第 12 段")).toBe(!trim);
    expect(pages[3].innerHTML).toBe(original.innerHTML);
  });

  it("starts a column print at a verified sheet boundary and keeps the prefix if the row moved", () => {
    const sheets = [0, 1, 2, 3].map(i => `<div class="chalklee-paper-sheet" style="top:${i * 100}px"></div>`).join("");
    const { document } = parseHTML(`<html><body><article class="chalklee-paper" data-zoom="2" data-column-count="2">
      <div class="chalklee-paper-sheets">${sheets}</div>
      <div class="chalklee-editor-content"><p>卷首</p><p>前页</p><p>跨栏题组</p><p>卷末</p></div></article></body></html>`);
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const rect = (top: number) => ({ left: 40, top, bottom: top + 180, height: 180 }) as DOMRect;
    paper.querySelectorAll(".chalklee-paper-sheet").forEach((sheet, i) => { sheet.getBoundingClientRect = () => rect(i * 200); });
    const arrange = (host: Element, zoom: number, shift: number) => {
      const body = host.querySelector(".chalklee-editor-content")!;
      body.getBoundingClientRect = () => rect(16);
      Array.from(body.children).forEach((block, i) => {
        block.getBoundingClientRect = () => {
          // The borderless cell changes size only inside the printed sheet.
          const printed = !!block.closest("#chalklee-paginated-print-root .chalklee-print-sheet");
          return rect(16 + i * 100 * zoom + (i === 2 && (host === paper || printed) ? shift : 0));
        };
        block.getClientRects = () => [block.getBoundingClientRect()] as unknown as DOMRectList;
      });
    };
    arrange(paper, 2, 0);
    const clone = paper.cloneNode.bind(paper);
    let printShift = 0;
    vi.spyOn(paper, "cloneNode").mockImplementation(deep => {
      const copy = clone(deep) as HTMLElement;
      arrange(copy, 1, printShift);
      return copy;
    });
    const print = (earlier = false) => createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("试卷").appearance.page,
      { pages: [4] }, { trimColumnFlow: true, columnRows: {
        through: 4, pitch: 100, flowHeight: 160,
        starts: (earlier ? [0, 1, 2] : [0, 2]).map(index => ({ index, page: index }))
      } })!
      .querySelector<HTMLElement>(".chalklee-editor-content")!;
    const last = print();
    expect(last.textContent).toBe("跨栏题组卷末");
    expect(parseFloat((last.firstElementChild as HTMLElement).style.height)).toBe(320);
    printShift = 10;
    expect(print().textContent).toBe("卷首前页跨栏题组卷末");
    expect(print(true).textContent).toBe("前页跨栏题组卷末");
    printShift = 0;
    arrange(paper, 2, 10);
    expect(print().textContent).toBe("卷首前页跨栏题组卷末");
    expect(document.querySelectorAll(".chalklee-paper")).toHaveLength(1);
    expect(paper.querySelector(".chalklee-editor-content")!.textContent).toBe("卷首前页跨栏题组卷末");
  });

  describe("a long single-column document", () => {
    // Each page is a heading, a numbered item and the spacer to the next page; the heading also links to another page.
    const pageCount = 8, sheetHeight = 100;
    const build = ({ floatHeight = 0, shift = 0, columns = 1, authored = false } = {}) => {
      const sheets = Array.from({ length: pageCount }, (_, index) => `<div class="chalklee-paper-sheet" style="top:${index * sheetHeight}px"></div>`).join("");
      const blocks = Array.from({ length: pageCount }, (_, index) => `<h2>第${index + 1}讲 <a href="#p">链接${index + 1}</a></h2>`
        + `<p data-chalklee-list="ordered" style="counter-reset:chalklee-list-item ${index}">第${index + 1}项${floatHeight && index === 0 ? '<img data-image-layout="wrap-left">' : ""}</p>`
        + (index < pageCount - 1 ? `<span class="chalklee-page-gap" data-page="${index + 2}"></span>` : "")).join("");
      const { document } = parseHTML(`<article class="chalklee-paper" data-column-count="${columns}" data-zoom="2">
        ${authored ? '<style data-chalklee-design-sheet>p:nth-child(2) { color: blue }</style>' : ""}
        <div class="chalklee-paper-sheets">${sheets}</div>
        <div class="chalklee-editor-surface"><div class="chalklee-editor-content">${blocks}</div></div></article>`);
      vi.stubGlobal("getComputedStyle", () => ({ paddingTop: "5px", borderTopWidth: "0px" }));
      const paper = document.querySelector("article")! as unknown as HTMLElement;
      const rect = (top: number, height: number) => ({ top, bottom: top + height, height }) as DOMRect;
      paper.querySelectorAll(".chalklee-paper-sheet").forEach((sheet, index) => { sheet.getBoundingClientRect = () => rect(index * 2 * sheetHeight, 2 * sheetHeight - 10); });
      paper.querySelector(".chalklee-editor-surface")!.getBoundingClientRect = () => rect(0, 1600);
      const content = paper.querySelector(".chalklee-editor-content")!;
      if (floatHeight) content.querySelector("img")!.getBoundingClientRect = () => rect(60, floatHeight);
      content.getBoundingClientRect = () => rect(10 + shift, 1590);
      // Three blocks a page. A spacer starts before the sheet it leads to, and its position has a remainder from the zoom.
      Array.from(content.children).forEach((block, index) => {
        const page = Math.floor(index / 3), top = page * 2 * sheetHeight + [10, 60, 170.0004][index % 3];
        block.getBoundingClientRect = () => rect(top, 20);
        block.getClientRects = () => [rect(top, 20)] as unknown as DOMRectList;
        block.querySelectorAll("a").forEach(link => { link.getClientRects = () => [rect(top, 20)] as unknown as DOMRectList; });
      });
      const before = paper.outerHTML;
      const root = createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("书").appearance.page)!;
      expect(paper.outerHTML).toBe(before);
      return Array.from(root.querySelectorAll<HTMLElement>(".chalklee-print-sheet .chalklee-editor-content"));
    };

    it("copies only the pages around each sheet and keeps their position and numbering", () => {
      const pages = build();
      const last = pages[pageCount - 1], [before, ...flow] = Array.from(last.children) as HTMLElement[];
      // Nothing on the previous sheet can push the current sheet down.
      const start = flow.findIndex(block => block.style.position !== "absolute");
      expect(flow[start].dataset.page).toBe("8");
      expect(before.style.height).toBe("680px");
      // Earlier blocks stay in order without content, so heading and list numbers go on from them.
      expect(flow.slice(0, start).map(block => block.localName)).toEqual(Array.from({ length: start }, (_, index) => ["h2", "p", "span"][index % 3]));
      expect(flow.slice(0, start).every(block => !block.childNodes.length && block.style.visibility === "hidden")).toBe(true);
      expect(flow[1].getAttribute("style")).toContain("counter-reset:chalklee-list-item 0");
      expect(pages.every((page, index) => page.textContent?.includes(`第${index + 1}项`))).toBe(true);
      expect(last.textContent).not.toContain("第1项");
    });

    it("shows each heading and link to a PDF's outline only on its own sheet", () => {
      build().forEach((page, index) => {
        const shown = Array.from(page.querySelectorAll<HTMLElement>("h2, a")).filter(node => node.textContent && node.style.visibility !== "hidden");
        expect(shown.map(node => node.textContent)).toEqual([`第${index + 1}讲 链接${index + 1}`, `链接${index + 1}`]);
        expect(page.innerHTML).not.toContain("data-chalklee-print-item");
      });
    });

    it("resumes after a float ends, retaining template selectors, page numbers and sibling order", () => {
      const pages = build({ floatHeight: 250, authored: true });
      expect(pages[1].querySelector("h2")!.style.visibility).toBe("hidden");
      const last = pages.at(-1)!;
      expect(last.children.length).toBe(pages[0].children.length);
      expect(last.querySelector("p:nth-child(2) img")).toBeTruthy();
      expect(last.querySelector<HTMLElement>("p")!.style.position).toBe("absolute");
      expect(last.style.paddingTop).toBe("680px");
      expect(last.lastElementChild!.textContent).toBe("第8项");
    });

    it.each([
      { why: "a picture is still flowing through every gap", options: { floatHeight: 1600 } },
      { why: "the first block's margin moves the flow down", options: { shift: 4 } },
      { why: "the text runs in columns", options: { columns: 2 } }
    ])("copies everything before the sheet when $why", ({ options }) => {
      const pages = build(options);
      expect(pages[pageCount - 1].textContent).toContain("第1项");
    });
  });

  it("keeps the text of a continuing solution in place when earlier paragraphs grow", () => {
    const { document } = parseHTML(`<article class="chalklee-paper" data-zoom="1.25">
      <div class="chalklee-paper-sheets"><div class="chalklee-paper-sheet"></div><div class="chalklee-paper-sheet" style="top:100px"></div></div>
      <div class="chalklee-editor-content"><div data-chalklee-region="analysis">
        <p>开头</p><p>前半段<span class="chalklee-page-gap" data-page="2"></span>续行</p><p>末行</p>
      </div></div></article>`);
    vi.stubGlobal("getComputedStyle", () => ({ display: "block", marginTop: "0px", borderTopWidth: "0px", paddingTop: "0px" }));
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const rect = (top: number, height: number) => ({ top, height, bottom: top + height }) as DOMRect;
    paper.querySelectorAll(".chalklee-paper-sheet").forEach((sheet, i) => { sheet.getBoundingClientRect = () => rect(i * 125, 120); });
    paper.querySelector("[data-chalklee-region]")!.getBoundingClientRect = () => rect(25, 160);
    paper.querySelector("p:nth-child(2)")!.getBoundingClientRect = () => rect(75, 90);
    paper.querySelector("span")!.getBoundingClientRect = () => rect(100, 35);
    const before = paper.outerHTML;
    const root = createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("解析").appearance.page)!;
    const [first, next] = root.querySelectorAll<HTMLElement>('[data-chalklee-region="analysis"]');
    expect(first.innerHTML).toContain("<p>开头</p>");
    expect(next.style.paddingTop).toBe("40px");
    expect(next.querySelector("p")!.style.position).toBe("absolute");
    expect(next.querySelector("p:nth-child(2)")!.textContent).toBe("前半段续行");
    expect(next.lastElementChild?.textContent).toBe("末行");
    expect(paper.outerHTML).toBe(before);
  });

  it("retains a formula line measured on a finer grid than the display when printing", () => {
    const { document } = parseHTML(`<article class="chalklee-paper" data-layout-density="2" data-zoom="1">
      <div class="chalklee-paper-sheets"><div class="chalklee-paper-sheet" style="top:0px"></div><div class="chalklee-paper-sheet" style="top:100px"></div></div>
      <div class="chalklee-editor-content"><p><span data-chalklee-inline-math>x</span></p></div>
    </article>`);
    vi.stubGlobal("devicePixelRatio", 1);
    vi.stubGlobal("getComputedStyle", () => ({ display: "block", height: "24.1484px" }));
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const root = createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("试卷").appearance.page)!;
    expect(parseFloat(root.querySelector("p")!.style.height)).toBe(24 + 19 / 128);
  });

  it("preserves the size of completed questions without combining column fragments or fixing the current question", () => {
    const { document } = parseHTML(`<article class="chalklee-paper" data-column-count="2" data-zoom="1.5">
      <div class="chalklee-paper-sheets"><div class="chalklee-paper-sheet"></div><div class="chalklee-paper-sheet" style="top:100px"></div></div>
      <div class="chalklee-editor-content"><div class="node-question">题一</div><div class="node-question"><div data-question-frame="top-left">带框题</div></div><div class="node-question">跨栏题</div><div class="node-question">当前题</div></div>
    </article>`);
    vi.stubGlobal("getComputedStyle", () => ({ display: "block", transform: "none", float: "none", position: "relative" }));
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const rect = (top: number, height: number) => ({ top, height, bottom: top + height }) as DOMRect;
    paper.querySelectorAll(".chalklee-paper-sheet").forEach((sheet, i) => { sheet.getBoundingClientRect = () => rect(i * 150, 145); });
    const fragments = [[rect(5, 60)], [rect(68, 32)], [rect(102, 25), rect(5, 80)], [rect(155, 75)]];
    paper.querySelectorAll(".node-question").forEach((block, i) => { block.getClientRects = () => fragments[i] as unknown as DOMRectList; });
    const root = createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("双栏").appearance.page, { pages: [2] }, { trimColumnFlow: true })!;
    const heights = Array.from(root.querySelectorAll<HTMLElement>(".node-question"), q => q.style.height || "");
    expect(heights).toEqual(["40px", "", "", ""]);
    expect(root.textContent).toContain("带框题跨栏题当前题");
  });

  it("keeps the space under a finished box on the pages after it", () => {
    const { document } = parseHTML(`<article class="chalklee-paper" data-column-count="1" data-zoom="1">
      <div class="chalklee-paper-sheets"><div class="chalklee-paper-sheet"></div><div class="chalklee-paper-sheet" style="top:100px"></div></div>
      <div class="chalklee-editor-content"><div class="node-box"><section class="spaced"><p>知识要点</p></section></div><div class="node-box"><section><p>方法</p></section></div><div class="node-question">当前题</div></div>
    </article>`);
    vi.stubGlobal("getComputedStyle", (element: Element) => ({ display: "block", transform: "none", float: "none", position: "static", overflowY: "visible",
      paddingBottom: "0px", borderBottomWidth: "0px", marginBottom: element.classList.contains("spaced") ? "22px" : "0px" }));
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const rect = (top: number, height: number) => ({ top, height, bottom: top + height }) as DOMRect;
    paper.querySelectorAll(".chalklee-paper-sheet").forEach((sheet, i) => { sheet.getBoundingClientRect = () => rect(i * 100, 95); });
    const place = (selector: string, rects: DOMRect[]) => paper.querySelectorAll(selector).forEach((block, i) => {
      block.getClientRects = () => [rects[i]] as unknown as DOMRectList;
    });
    place(".node-box", [rect(5, 30), rect(57, 30)]);
    place("p", [rect(8, 20), rect(60, 20)]);
    place(".node-question", [rect(110, 60)]);
    const root = createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("讲义").appearance.page, { pages: [2] })!;
    const heights = (selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector), block => block.style.height || "");
    // The first box's space stands below it, so only its paragraph is held to its height.
    expect(heights(".node-box")).toEqual(["", "30px"]);
    expect(heights("p")).toEqual(["20px", ""]);
  });

  it("leaves the blocks in a box's columns to break where they did, on the pages after them too", () => {
    const { document } = parseHTML(`<article class="chalklee-paper" data-column-count="1" data-zoom="1">
      <div class="chalklee-paper-sheets"><div class="chalklee-paper-sheet"></div><div class="chalklee-paper-sheet" style="top:100px"></div></div>
      <div class="chalklee-editor-content"><p>前文</p><div class="chalklee-box" data-box-columns="2"><div class="chalklee-box-content"><div data-node-view-content-react=""><p>第1步</p><p>第2步</p><p>第3步</p></div></div></div></div>
    </article>`);
    vi.stubGlobal("getComputedStyle", () => ({ display: "block", transform: "none", float: "none", position: "static", overflowY: "visible", paddingBottom: "0px", borderBottomWidth: "0px", marginBottom: "0px" }));
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const rect = (top: number, height: number) => ({ top, height, bottom: top + height }) as DOMRect;
    paper.querySelectorAll(".chalklee-paper-sheet").forEach((sheet, i) => { sheet.getBoundingClientRect = () => rect(i * 100, 95); });
    paper.querySelectorAll("p").forEach((block, i) => { block.getClientRects = () => [[rect(5, 20), rect(30, 40), rect(30, 30), rect(110, 30)][i]] as unknown as DOMRectList; });
    const root = createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("讲义").appearance.page, { pages: [2] })!;
    expect(Array.from(root.querySelectorAll<HTMLElement>("p"), block => block.style.height || "")).toEqual(["20px", "", "", ""]);
  });

  it("preserves the formula and its baseline near the measured page at a non-default zoom", () => {
    const sheets = Array.from({ length: 4 }, (_, index) => `<div class="chalklee-paper-sheet" style="top:${index * 50}px"></div>`).join("");
    const { document } = parseHTML(`<article class="chalklee-paper" data-column-count="2" data-zoom="2">
      <div class="chalklee-paper-sheets">${sheets}</div>
      <div class="chalklee-editor-content"><p><span data-chalklee-inline-math><span class="chalklee-math-render">
        <span class="ML__latex"><span class="ML__strut"></span><span class="ML__base"><span>公式</span></span></span>
      </span></span><span data-chalklee-inline-math><span class="chalklee-math-render">
        <span class="ML__latex"><span class="ML__strut"></span><span class="ML__base"><span>末页公式</span></span></span>
      </span></span></p></div>
    </article>`);
    vi.stubGlobal("getComputedStyle", () => ({ display: "inline-block", verticalAlign: "baseline", width: "20.0078px", height: "10.0078px" }));
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height, width: 40 }) as DOMRect;
    paper.querySelectorAll<HTMLElement>(".chalklee-paper-sheet").forEach((sheet, index) => {
      sheet.getBoundingClientRect = () => rect(index * 100, 90);
    });
    paper.querySelector("p")!.getBoundingClientRect = () => rect(120, 25);
    paper.querySelectorAll(".ML__strut").forEach((strut, index) => {
      strut.getBoundingClientRect = () => rect(index ? 322 : 122, 16);
    });
    paper.querySelectorAll(".ML__base").forEach((base, index) => {
      base.getClientRects = () => [rect(index ? 322 : 122, 20.015625)] as unknown as DOMRectList;
    });
    const before = paper.outerHTML;
    const page = createEmptyChalkLeeDocument("试卷").appearance.page;
    const root = createChalkLeePaginatedPrintRoot(paper, page, {}, { trimColumnFlow: true })!;
    const formulas = Array.from(root.querySelectorAll<HTMLElement>(".ML__base"));
    expect(formulas.map(formula => formula.textContent)).toEqual(["公式", "", "公式", "", "公式", "末页公式", "", "末页公式"]);
    for (const index of [1, 3, 6]) {
      expect(formulas[index].style.width).toBe("20.0078125px");
      expect(formulas[index].style.height).toBe("10.0078125px");
      expect(formulas[index].style.verticalAlign).toBe("-2.0078125px");
    }
    expect(paper.outerHTML).toBe(before);
  });

  it("omits hidden solution contents while keeping the visible link on its sheet", () => {
    const { document } = parseHTML(`<article class="chalklee-paper hide-answers">
      <div class="chalklee-paper-sheets"><div class="chalklee-paper-sheet" style="top:0px"></div></div>
      <div class="chalklee-editor-content">
        <div data-chalklee-region="answer"><a href="#hidden">答案</a><img src="answer.png"></div>
        <div data-chalklee-region="analysis"><a href="#visible">解析</a></div>
      </div>
    </article>`);
    const rect = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    paper.querySelector(".chalklee-paper-sheet")!.getBoundingClientRect = () => rect(0, 90);
    paper.querySelector('[href="#hidden"]')!.getClientRects = () => [] as unknown as DOMRectList;
    paper.querySelector('[href="#visible"]')!.getClientRects = () => [rect(10, 30)] as unknown as DOMRectList;
    const page = createEmptyChalkLeeDocument("试卷").appearance.page;
    const root = createChalkLeePaginatedPrintRoot(paper, page, { answers: false }, { trimColumnFlow: true })!;
    expect(root.querySelector('[data-chalklee-region="answer"]')?.childNodes).toHaveLength(0);
    expect(root.querySelector<HTMLElement>('[href="#visible"]')?.style.visibility || "").toBe("");
    expect(paper.querySelector('img[src="answer.png"]')).not.toBeNull();
  });

  it("emits only the requested pages while preserving each sheet's offset, flow and outline visibility", () => {
    const pageCount = 6, sheetHeight = 100;
    const sheets = Array.from({ length: pageCount }, (_, index) => `<div class="chalklee-paper-sheet" style="top:${index * sheetHeight}px"></div>`).join("");
    const blocks = Array.from({ length: pageCount }, (_, index) => `<h2>第${index + 1}讲</h2>`
      + `<p data-chalklee-list="ordered" style="counter-reset:chalklee-list-item ${index}">第${index + 1}项</p>`
      + (index < pageCount - 1 ? `<span class="chalklee-page-gap" data-page="${index + 2}"></span>` : "")).join("");
    const { document } = parseHTML(`<article class="chalklee-paper" data-column-count="1" data-zoom="1">
      <div class="chalklee-paper-sheets">${sheets}</div>
      <div class="chalklee-editor-surface"><div class="chalklee-editor-content">${blocks}</div></div></article>`);
    vi.stubGlobal("getComputedStyle", () => ({ paddingTop: "0px", borderTopWidth: "0px" }));
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height }) as DOMRect;
    paper.querySelectorAll(".chalklee-paper-sheet").forEach((sheet, index) => { sheet.getBoundingClientRect = () => rect(index * sheetHeight, sheetHeight - 10); });
    paper.querySelector(".chalklee-editor-surface")!.getBoundingClientRect = () => rect(0, pageCount * sheetHeight);
    const content = paper.querySelector(".chalklee-editor-content")!;
    content.getBoundingClientRect = () => rect(0, pageCount * sheetHeight);
    Array.from(content.children).forEach((block, index) => {
      const page = Math.floor(index / 3), top = page * sheetHeight + [5, 30, 85][index % 3];
      block.getBoundingClientRect = () => rect(top, 20);
      block.getClientRects = () => [rect(top, 20)] as unknown as DOMRectList;
    });
    const page = createEmptyChalkLeeDocument("书").appearance.page;
    const root = createChalkLeePaginatedPrintRoot(paper, page, { pages: [2, 5] }, { trimColumnFlow: true })!;
    const emitted = Array.from(root.querySelectorAll<HTMLElement>(".chalklee-print-sheet > .chalklee-paper"));
    expect(emitted.map(sheet => sheet.style.top)).toEqual(["-100px", "-400px"]);
    expect(emitted.map(sheet => Array.from(sheet.querySelectorAll<HTMLElement>("h2")).filter(h => h.textContent && h.style.visibility !== "hidden").map(h => h.textContent)))
      .toEqual([["第2讲"], ["第5讲"]]);
    expect(emitted[1].textContent).toContain("第5项");
    expect(emitted[1].textContent).not.toContain("第1项");
    expect(createChalkLeePaginatedPrintRoot(paper, page, { pages: [9] })).toBeNull();
  });

  it("leads the contents' entries to their headings, on the contents' own page alone", () => {
    const { document } = parseHTML(`<article class="chalklee-paper" data-column-count="1" data-zoom="1" data-layout-density="2">
      <div class="chalklee-paper-sheets">${[0, 100, 200].map(top => `<div class="chalklee-paper-sheet" style="top:${top}px"></div>`).join("")}</div>
      <section class="chalklee-toc-page" style="top:0px"><a class="chalklee-toc-text" href="#contents-a">定义域</a></section>
      <div class="chalklee-editor-content"><h2 data-node-id="a">定义域</h2><div><h3 data-node-id="b">框里的标题</h3></div>
        <section data-chalklee-output-appendix data-node-id="end"><h2>参考答案</h2></section></div></article>`);
    const paper = document.querySelector("article")! as unknown as HTMLElement;
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height }) as DOMRect;
    paper.querySelectorAll(".chalklee-paper-sheet").forEach((sheet, index) => { sheet.getBoundingClientRect = () => rect(index * 100, 90); });
    paper.querySelectorAll("h2, h3").forEach((heading, index) => { heading.getClientRects = () => [rect([145, 160, 218][index], 10)] as unknown as DOMRectList; });
    const page = createEmptyChalkLeeDocument("讲义").appearance.page;
    const anchors = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>(".chalklee-print-sheet")).map(sheet =>
      Array.from(sheet.querySelectorAll<HTMLElement>(".chalklee-print-anchor")).map(anchor => [anchor.id, anchor.style.top]));
    const root = createChalkLeePaginatedPrintRoot(paper, page)!;
    expect(anchors(root)).toEqual([[], [["contents-a", "50%"]], [["contents-end", "20%"]]]);
    expect(Array.from(root.querySelectorAll(".chalklee-print-sheet")).map(sheet => sheet.querySelectorAll(".chalklee-toc-page").length)).toEqual([1, 0, 0]);
    // The PDF printer shrinks the pages but not how far down them a link leads.
    expect(anchors(createChalkLeePaginatedPrintRoot(paper, page, {}, { printerScales: true })!)).toEqual([[], [["contents-a", "25%"]], [["contents-end", "10%"]]]);
  });
});
